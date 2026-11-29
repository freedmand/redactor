import type { RedactionRegion, RegionShape } from '../types/redaction';

/**
 * Shared live + full-res compositor so preview and exported image match pixel-for-pixel.
 * Uses a per-blur-radius offscreen cache so dragging/resizing/scrubbing runs at 60fps.
 */
export class RedactionCompositor {
  private blurCache = new Map<string, HTMLCanvasElement>();
  private maskCanvas: HTMLCanvasElement;
  private maskCtx: CanvasRenderingContext2D;
  private regionCanvas: HTMLCanvasElement;
  private regionCtx: CanvasRenderingContext2D;
  private lastSourceKey = '';

  constructor() {
    this.maskCanvas = document.createElement('canvas');
    this.maskCtx = this.maskCanvas.getContext('2d')!;
    this.regionCanvas = document.createElement('canvas');
    this.regionCtx = this.regionCanvas.getContext('2d')!;
  }

  clearCache() {
    this.blurCache.clear();
    this.lastSourceKey = '';
  }

  private getBlurredImage(
    image: HTMLImageElement,
    width: number,
    height: number,
    blurPx: number,
    sourceKey: string
  ): HTMLCanvasElement {
    if (this.lastSourceKey !== sourceKey) {
      this.blurCache.clear();
      this.lastSourceKey = sourceKey;
    }

    // Quantize blur radius to 1px buckets for instant cache hits while scrubbing
    const bucket = Math.max(1, Math.round(blurPx));
    const key = `${width}x${height}:${bucket}`;
    const existing = this.blurCache.get(key);
    if (existing) return existing;

    // Keep cache bounded so memory stays tiny (especially on mobile Safari)
    if (this.blurCache.size > 4) {
      const firstKey = this.blurCache.keys().next().value;
      if (firstKey) {
        const old = this.blurCache.get(firstKey);
        if (old) {
          old.width = 0;
          old.height = 0;
        }
        this.blurCache.delete(firstKey);
      }
    }

    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    const ctx = c.getContext('2d')!;

    // Draw slightly padded/clamped via edge extension so Gaussian blur doesn't pull dark transparent edges inward
    const pad = Math.min(Math.ceil(bucket * 2), 96);
    const padded = document.createElement('canvas');
    padded.width = width + pad * 2;
    padded.height = height + pad * 2;
    const pctx = padded.getContext('2d')!;
    pctx.drawImage(image, pad, pad, width, height);
    // Stretch 1px border strips outward
    pctx.drawImage(image, 0, 0, image.naturalWidth, 1, pad, 0, width, pad);
    pctx.drawImage(image, 0, image.naturalHeight - 1, image.naturalWidth, 1, pad, pad + height, width, pad);
    pctx.drawImage(image, 0, 0, 1, image.naturalHeight, 0, pad, pad, height);
    pctx.drawImage(image, image.naturalWidth - 1, 0, 1, image.naturalHeight, pad + width, pad, pad, height);

    ctx.filter = `blur(${bucket}px)`;
    ctx.drawImage(padded, -pad, -pad);
    ctx.filter = 'none';

    this.blurCache.set(key, c);
    return c;
  }

  render(
    ctx: CanvasRenderingContext2D,
    image: HTMLImageElement,
    width: number,
    height: number,
    regions: RedactionRegion[],
    options: { showOriginal?: boolean; sourceKey?: string } = {}
  ) {
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(image, 0, 0, width, height);

    if (options.showOriginal) return;

    const visibleRegions = regions.filter(
      (r) => r.visible && (r.effect.blurEnabled || r.effect.coverEnabled)
    );
    if (visibleRegions.length === 0) return;

    const sourceKey = options.sourceKey ?? `${image.src}:${width}x${height}`;
    const minDim = Math.min(width, height);

    for (const region of visibleRegions) {
      const { effect } = region;
      const baseX = region.x * width;
      const baseY = region.y * height;
      const baseW = region.w * width;
      const baseH = region.h * height;

      // Padding ("extrusion"): expands or shrinks the region relative to its smaller dimension
      const padPx = (effect.padding / 100) * Math.min(baseW, baseH);
      const rx = baseX - padPx;
      const ry = baseY - padPx;
      const rw = Math.max(4, baseW + padPx * 2);
      const rh = Math.max(4, baseH + padPx * 2);

      // Soft edges ("feathering"): smooth alpha falloff scaled to region size
      const featherPx =
        effect.softEdges > 0
          ? Math.max(1, (effect.softEdges / 100) * Math.min(rw, rh) * 0.32)
          : 0;

      const margin = Math.ceil(featherPx * 2.5) + 4;
      const boxX = Math.max(0, Math.floor(rx - margin));
      const boxY = Math.max(0, Math.floor(ry - margin));
      const boxRight = Math.min(width, Math.ceil(rx + rw + margin));
      const boxBottom = Math.min(height, Math.ceil(ry + rh + margin));
      const boxW = Math.max(1, boxRight - boxX);
      const boxH = Math.max(1, boxBottom - boxY);

      // 1. Build feathered alpha mask in local patch coordinates
      if (this.maskCanvas.width !== boxW || this.maskCanvas.height !== boxH) {
        this.maskCanvas.width = boxW;
        this.maskCanvas.height = boxH;
      } else {
        this.maskCtx.clearRect(0, 0, boxW, boxH);
      }

      this.maskCtx.save();
      if (featherPx > 0) {
        this.maskCtx.filter = `blur(${featherPx.toFixed(1)}px)`;
      }
      this.maskCtx.fillStyle = '#ffffff';
      drawShapePath(this.maskCtx, rx - boxX, ry - boxY, rw, rh, effect.shape);
      this.maskCtx.fill();
      this.maskCtx.filter = 'none';
      this.maskCtx.restore();

      // 2. Render effect (Blur and/or Color Cover) into local patch canvas
      if (this.regionCanvas.width !== boxW || this.regionCanvas.height !== boxH) {
        this.regionCanvas.width = boxW;
        this.regionCanvas.height = boxH;
      } else {
        this.regionCtx.clearRect(0, 0, boxW, boxH);
      }

      if (effect.blurEnabled && effect.blurStrength > 0) {
        // Scale blur radius proportionally to image dimensions (max ~4.5% of minDim)
        const blurPx = Math.max(1, (effect.blurStrength / 100) * minDim * 0.045);
        const blurred = this.getBlurredImage(image, width, height, blurPx, sourceKey);
        this.regionCtx.drawImage(blurred, boxX, boxY, boxW, boxH, 0, 0, boxW, boxH);
      }

      if (effect.coverEnabled && effect.coverOpacity > 0) {
        this.regionCtx.save();
        this.regionCtx.globalAlpha = Math.max(0, Math.min(1, effect.coverOpacity / 100));
        this.regionCtx.fillStyle = effect.coverColor;
        this.regionCtx.fillRect(0, 0, boxW, boxH);
        this.regionCtx.restore();
      }

      // 3. Apply feathered mask to the effect patch
      this.regionCtx.save();
      this.regionCtx.globalCompositeOperation = 'destination-in';
      this.regionCtx.drawImage(this.maskCanvas, 0, 0);
      this.regionCtx.restore();

      // 4. Composite masked effect onto main canvas
      ctx.drawImage(this.regionCanvas, boxX, boxY);
    }
  }
}

export function drawShapePath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  shape: RegionShape
) {
  ctx.beginPath();
  if (shape === 'oval') {
    ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  } else if (shape === 'rounded') {
    const r = Math.min(w, h) * 0.22;
    ctx.roundRect(x, y, w, h, r);
  } else {
    ctx.rect(x, y, w, h);
  }
  ctx.closePath();
}

/**
 * Sample the average color around the border of a region for the "Match Background" button.
 */
export function sampleBorderColor(image: HTMLImageElement, region: RedactionRegion): string {
  const sampleSize = 128;
  const c = document.createElement('canvas');
  c.width = sampleSize;
  c.height = sampleSize;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(image, 0, 0, sampleSize, sampleSize);

  const x0 = Math.max(0, Math.floor((region.x - 0.02) * sampleSize));
  const y0 = Math.max(0, Math.floor((region.y - 0.02) * sampleSize));
  const x1 = Math.min(sampleSize - 1, Math.ceil((region.x + region.w + 0.02) * sampleSize));
  const y1 = Math.min(sampleSize - 1, Math.ceil((region.y + region.h + 0.02) * sampleSize));

  const data = ctx.getImageData(0, 0, sampleSize, sampleSize).data;
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let count = 0;

  const samplePx = (px: number, py: number) => {
    const idx = (py * sampleSize + px) * 4;
    rSum += data[idx];
    gSum += data[idx + 1];
    bSum += data[idx + 2];
    count++;
  };

  for (let x = x0; x <= x1; x++) {
    samplePx(x, y0);
    samplePx(x, y1);
  }
  for (let y = y0; y <= y1; y++) {
    samplePx(x0, y);
    samplePx(x1, y);
  }

  if (count === 0) return '#1c1c1e';
  const toHex = (n: number) => Math.round(n / count).toString(16).padStart(2, '0');
  return `#${toHex(rSum)}${toHex(gSum)}${toHex(bSum)}`;
}

/**
 * Render full-resolution redacted photo to a Blob (strips EXIF automatically via canvas re-encode).
 */
export async function exportRedactedImage(
  image: HTMLImageElement,
  regions: RedactionRegion[],
  format: 'image/png' | 'image/jpeg',
  quality = 0.92
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext('2d')!;
  const compositor = new RedactionCompositor();
  compositor.render(ctx, image, canvas.width, canvas.height, regions, {
    sourceKey: `export:${image.src}`,
  });

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to encode image'));
      },
      format,
      format === 'image/jpeg' ? quality : undefined
    );
  });
}
