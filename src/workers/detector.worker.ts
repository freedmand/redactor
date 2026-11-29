import { env, pipeline, RawImage } from '@huggingface/transformers';
import { GROUNDING_DINO, IS_MOBILE_DEVICE, MOBILE_LIGHTWEIGHT } from '../lib/models';
import type { WorkerPhase } from '../types/redaction';

env.allowLocalModels = false;
env.useBrowserCache = true;
if (env.backends?.onnx?.wasm) {
  env.backends.onnx.wasm.wasmPaths =
    'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/';
  if (IS_MOBILE_DEVICE) {
    env.backends.onnx.wasm.numThreads = 1;
  }
}

interface DetectRequest {
  type: 'detect';
  requestId: string;
  photoId?: string;
  prompt: string;
  imageBlob: Blob;
}

interface PreloadRequest {
  type: 'preload';
}

interface CancelRequest {
  type: 'cancel';
  requestId: string;
}

type WorkerRequest = DetectRequest | PreloadRequest | CancelRequest;

interface RawBox {
  label: string;
  score: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

let detectorPipe: any = null;
let clipPipe: any = null;
let loadingPromise: Promise<void> | null = null;
let activeDevice: 'webgpu' | 'wasm' = 'wasm';
const cancelledRequests = new Set<string>();

// Mobile Stage-1 cache so follow-up prompts on the same photo are near-instant
let cachedMobilePhotoId = '';
let cachedMobileBoxes: RawBox[] = [];

function postStatus(payload: {
  phase: WorkerPhase;
  device: 'webgpu' | 'wasm' | 'detecting';
  progress: number;
  stageLabel: string;
  detailLabel: string;
  loadedBytes?: number;
  totalBytes?: number;
  cached?: boolean;
  error?: string;
}) {
  self.postMessage({ type: 'status', ...payload });
}

function formatMB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function hasWebGPU(): Promise<boolean> {
  try {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
    if (!gpu) return false;
    const adapter = await gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

async function ensureModelLoaded(): Promise<void> {
  if (detectorPipe && (!IS_MOBILE_DEVICE || clipPipe)) {
    const name = IS_MOBILE_DEVICE ? MOBILE_LIGHTWEIGHT.name : GROUNDING_DINO.name;
    postStatus({
      phase: 'ready',
      device: activeDevice,
      progress: 1,
      stageLabel: `${name} ready`,
      detailLabel: 'Cached locally',
      cached: true,
    });
    return;
  }

  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    const fileProgress = new Map<string, { loaded: number; total: number }>();

    const makeProgressCallback = (label: string, fallbackTotalBytes: number, sizeLabel: string) => {
      return (info: {
        status?: string;
        file?: string;
        loaded?: number;
        total?: number;
        progress?: number;
      }) => {
        if (
          info.file &&
          typeof info.loaded === 'number' &&
          typeof info.total === 'number' &&
          info.total > 0
        ) {
          fileProgress.set(info.file, { loaded: info.loaded, total: info.total });
        }
        let loadedBytes = 0;
        let totalBytes = 0;
        for (const entry of fileProgress.values()) {
          loadedBytes += entry.loaded;
          totalBytes += entry.total;
        }
        const denom = Math.max(totalBytes, fallbackTotalBytes);
        const ratio = denom > 0 ? Math.min(0.98, loadedBytes / denom) : (info.progress ?? 0) / 100;

        if (info.status === 'progress' || info.status === 'download' || info.status === 'initiate') {
          postStatus({
            phase: 'downloading',
            device: activeDevice,
            progress: Math.max(0.02, ratio),
            stageLabel: label,
            detailLabel:
              loadedBytes > 0
                ? `${formatMB(loadedBytes)} / ${formatMB(denom)} · First load may take a moment, then cached locally`
                : `Downloading ${sizeLabel} · First load may take a moment`,
            loadedBytes,
            totalBytes: denom,
          });
        }
      };
    };

    if (IS_MOBILE_DEVICE) {
      // Mobile: lightweight ~29 MB two-stage pipeline (~150 MB peak RAM, safe for iOS Safari)
      activeDevice = 'wasm';
      const estimatedBytes = MOBILE_LIGHTWEIGHT.sizeMB * 1024 * 1024;
      const lowMem = { enableCpuMemArena: false, enableMemPattern: false };

      postStatus({
        phase: 'downloading',
        device: 'wasm',
        progress: 0.02,
        stageLabel: 'Loading local model (1/2)…',
        detailLabel: `First load downloads ${MOBILE_LIGHTWEIGHT.sizeLabel} and caches it in your browser`,
        loadedBytes: 0,
        totalBytes: estimatedBytes,
      });

      detectorPipe = await pipeline('object-detection', MOBILE_LIGHTWEIGHT.detectorRepo, {
        dtype: 'int8',
        device: 'wasm',
        session_options: lowMem,
        progress_callback: makeProgressCallback(
          'Loading local model (1/2)…',
          estimatedBytes,
          MOBILE_LIGHTWEIGHT.sizeLabel
        ),
      });

      clipPipe = await pipeline('zero-shot-image-classification', MOBILE_LIGHTWEIGHT.clipRepo, {
        dtype: 'int8',
        device: 'wasm',
        session_options: lowMem,
        progress_callback: makeProgressCallback(
          'Loading local model (2/2)…',
          estimatedBytes,
          MOBILE_LIGHTWEIGHT.sizeLabel
        ),
      });

      postStatus({
        phase: 'ready',
        device: 'wasm',
        progress: 1,
        stageLabel: `${MOBILE_LIGHTWEIGHT.name} ready`,
        detailLabel: 'Cached locally',
        cached: true,
      });
      return;
    }

    // Desktop: Grounding DINO Tiny (WebGPU q4f16 with automatic WASM int8 fallback)
    const estimatedBytes = GROUNDING_DINO.sizeMB * 1024 * 1024;
    const webgpuAvailable = await hasWebGPU();
    activeDevice = webgpuAvailable ? 'webgpu' : 'wasm';

    postStatus({
      phase: 'downloading',
      device: activeDevice,
      progress: 0.02,
      stageLabel: `Loading ${GROUNDING_DINO.name}…`,
      detailLabel: `First load downloads ${GROUNDING_DINO.sizeLabel} and caches it in your browser`,
      loadedBytes: 0,
      totalBytes: estimatedBytes,
    });

    try {
      detectorPipe = await pipeline('zero-shot-object-detection', GROUNDING_DINO.repo, {
        dtype: activeDevice === 'webgpu' ? 'q4f16' : 'int8',
        device: activeDevice,
        progress_callback: makeProgressCallback(
          `Loading ${GROUNDING_DINO.name}…`,
          estimatedBytes,
          GROUNDING_DINO.sizeLabel
        ),
      });
    } catch {
      activeDevice = 'wasm';
      fileProgress.clear();
      detectorPipe = await pipeline('zero-shot-object-detection', GROUNDING_DINO.repo, {
        dtype: 'int8',
        device: 'wasm',
        progress_callback: makeProgressCallback(
          `Loading ${GROUNDING_DINO.name} (WASM)…`,
          estimatedBytes,
          GROUNDING_DINO.sizeLabel
        ),
      });
    }

    postStatus({
      phase: 'ready',
      device: activeDevice,
      progress: 1,
      stageLabel: `${GROUNDING_DINO.name} ready`,
      detailLabel: 'Cached locally',
      cached: true,
    });
  })();

  try {
    await loadingPromise;
  } finally {
    loadingPromise = null;
  }
}

const IRREGULAR_SINGULARS: Record<string, string> = {
  people: 'person',
  men: 'man',
  women: 'woman',
  children: 'child',
  feet: 'foot',
  teeth: 'tooth',
  mice: 'mouse',
};

function singularizePhrase(phrase: string): string {
  const cleaned = phrase.replace(/^(all|every|the|any)\s+/i, '').trim();
  const words = cleaned.split(/\s+/);
  if (words.length === 0) return cleaned;

  const last = words[words.length - 1];
  let singularLast = last;

  if (IRREGULAR_SINGULARS[last]) {
    singularLast = IRREGULAR_SINGULARS[last];
  } else if (last.length > 3 && !/(ss|us|is|glasses|pants|jeans|shorts|shoes)$/i.test(last)) {
    if (/ies$/i.test(last)) {
      singularLast = last.slice(0, -3) + 'y';
    } else if (/(ches|shes|xes|zes|ses)$/i.test(last) && !/faces$/i.test(last)) {
      singularLast = last.slice(0, -2);
    } else if (/s$/i.test(last)) {
      singularLast = last.slice(0, -1);
    }
  }

  words[words.length - 1] = singularLast;
  return words.join(' ');
}

function formatGroundingDinoPrompt(prompt: string): [string] {
  const rawPhrases = prompt
    .split(/[,;.]+|\band\b|&/i)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);

  const expanded: string[] = [];
  const seen = new Set<string>();
  const pushUnique = (p: string) => {
    if (p && !seen.has(p)) {
      seen.add(p);
      expanded.push(p);
    }
  };

  for (const p of rawPhrases) {
    pushUnique(singularizePhrase(p));
    pushUnique(p);
  }

  const combined =
    expanded.length > 0 ? `${expanded.join(' . ')} .` : `${prompt.trim().toLowerCase()} .`;
  return [combined];
}

function computeIoU(a: RawBox, b: RawBox): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  if (inter <= 0) return 0;
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

function deduplicateBoxes(boxes: RawBox[], iouThreshold = 0.55): RawBox[] {
  const sorted = [...boxes].sort((a, b) => b.score - a.score);
  const kept: RawBox[] = [];
  for (const box of sorted) {
    if (!kept.some((k) => computeIoU(k, box) > iouThreshold)) {
      kept.push(box);
    }
  }
  return kept;
}

// --- Mobile two-stage detection helpers (D-FINE Nano + TinyCLIP) ---

const MOBILE_SYNONYMS: Array<{ keywords: string[]; labels: string[] }> = [
  { keywords: ['person', 'people', 'human', 'man', 'woman', 'kid', 'child'], labels: ['person'] },
  { keywords: ['face', 'faces', 'head', 'heads', 'eyes'], labels: ['face_subcrop'] },
  { keywords: ['license plate', 'number plate', 'plate'], labels: ['plate_subcrop'] },
  { keywords: ['car', 'cars', 'vehicle', 'suv', 'truck', 'bus'], labels: ['car', 'truck', 'bus', 'motorcycle'] },
  { keywords: ['screen', 'screens', 'tv', 'monitor', 'laptop', 'phone'], labels: ['tv', 'laptop', 'cell phone'] },
  { keywords: ['dog', 'dogs'], labels: ['dog'] },
  { keywords: ['cat', 'cats'], labels: ['cat'] },
  { keywords: ['sign', 'signs', 'text'], labels: ['stop sign', 'traffic light'] },
  { keywords: ['book', 'books'], labels: ['book'] },
  { keywords: ['bag', 'backpack', 'handbag', 'suitcase'], labels: ['backpack', 'handbag', 'suitcase'] },
];

function synthesizeFaceBox(person: RawBox): RawBox {
  const aspect = person.h / Math.max(0.01, person.w);
  const headH = aspect > 2.0 ? 0.22 : aspect > 1.3 ? 0.28 : 0.4;
  const headW = aspect > 2.0 ? 0.52 : aspect > 1.3 ? 0.5 : 0.58;
  const w = Math.min(person.w, person.w * headW);
  const h = Math.min(person.h, person.h * headH);
  const x = Math.max(0, person.x + (person.w - w) / 2);
  const y = Math.max(0, person.y + person.h * 0.02);
  return { label: 'face_subcrop', score: person.score, x, y, w: Math.min(1 - x, w), h: Math.min(1 - y, h) };
}

function synthesizePlateBox(car: RawBox): RawBox {
  const w = car.w * 0.34;
  const h = car.h * 0.18;
  const x = Math.max(0, car.x + (car.w - w) / 2);
  const y = Math.max(0, car.y + car.h * 0.66);
  return { label: 'plate_subcrop', score: car.score * 0.9, x, y, w: Math.min(1 - x, w), h: Math.min(1 - y, h) };
}

async function runMobileDetect(msg: DetectRequest, rawImg: RawImage) {
  let baseBoxes: RawBox[] = [];
  if (msg.photoId && cachedMobilePhotoId === msg.photoId && cachedMobileBoxes.length > 0) {
    baseBoxes = cachedMobileBoxes;
  } else {
    const rawOutputs: Array<{
      label: string;
      score: number;
      box: { xmin: number; ymin: number; xmax: number; ymax: number };
    }> = await detectorPipe(rawImg, { threshold: 0.22 });

    baseBoxes = rawOutputs
      .map((o) => {
        const x = Math.max(0, o.box.xmin / rawImg.width);
        const y = Math.max(0, o.box.ymin / rawImg.height);
        const w = Math.min(1 - x, Math.max(0.01, (o.box.xmax - o.box.xmin) / rawImg.width));
        const h = Math.min(1 - y, Math.max(0.01, (o.box.ymax - o.box.ymin) / rawImg.height));
        return { label: o.label.toLowerCase(), score: o.score, x, y, w, h };
      })
      .filter((b) => b.w > 0.015 && b.h > 0.015);

    cachedMobilePhotoId = msg.photoId ?? '';
    cachedMobileBoxes = baseBoxes;
  }

  const clauses = msg.prompt
    .split(/[,;.]+|\band\b|&/i)
    .map((s) => s.trim())
    .filter(Boolean);

  const results: Array<{ label: string; x: number; y: number; w: number; h: number; confidence: number }> = [];

  for (const clause of clauses) {
    const lower = clause.toLowerCase();
    const directTargets = new Set<string>();
    for (const g of MOBILE_SYNONYMS) {
      if (g.keywords.some((kw) => new RegExp(`\\b${kw}\\b`, 'i').test(lower))) {
        g.labels.forEach((l) => directTargets.add(l));
      }
    }

    const pool: RawBox[] = [];
    if (directTargets.has('face_subcrop')) {
      for (const b of baseBoxes) if (b.label === 'person') pool.push(synthesizeFaceBox(b));
    }
    if (directTargets.has('plate_subcrop')) {
      for (const b of baseBoxes) {
        if (['car', 'truck', 'bus', 'motorcycle'].includes(b.label)) pool.push(synthesizePlateBox(b));
      }
    }
    for (const b of baseBoxes) {
      if (directTargets.size === 0 || directTargets.has(b.label) || b.label.includes(lower)) {
        pool.push(b);
      }
    }

    if (directTargets.size > 0 && pool.length > 0 && lower.split(/\s+/).length <= 2) {
      for (const item of deduplicateBoxes(pool, 0.55)) {
        results.push({ label: clause, x: item.x, y: item.y, w: item.w, h: item.h, confidence: item.score });
      }
      continue;
    }

    const scoringPool = (pool.length > 0 ? pool : baseBoxes).slice(0, 12);
    const scored: Array<RawBox & { clipScore: number }> = [];
    for (const cand of scoringPool) {
      const xmin = Math.max(0, Math.floor(cand.x * rawImg.width));
      const ymin = Math.max(0, Math.floor(cand.y * rawImg.height));
      const xmax = Math.min(rawImg.width, Math.ceil((cand.x + cand.w) * rawImg.width));
      const ymax = Math.min(rawImg.height, Math.ceil((cand.y + cand.h) * rawImg.height));
      const crop = await rawImg.crop([xmin, ymin, Math.max(xmin + 4, xmax), Math.max(ymin + 4, ymax)]);
      const cls: Array<{ label: string; score: number }> = await clipPipe(crop, [
        clause,
        'plain background',
        'unrelated object',
      ]);
      const match = cls.find((r) => r.label === clause)?.score ?? 0;
      scored.push({ ...cand, clipScore: match });
    }
    scored.sort((a, b) => b.clipScore - a.clipScore);
    const winners = scored.filter((s) => s.clipScore >= 0.42);
    const pick = winners.length > 0 ? winners : scored.slice(0, 1).filter((s) => s.clipScore >= 0.28);
    for (const item of deduplicateBoxes(pick.map((p) => ({ ...p, score: p.clipScore })), 0.55)) {
      results.push({ label: clause, x: item.x, y: item.y, w: item.w, h: item.h, confidence: item.score });
    }
  }

  return results;
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'cancel') {
    cancelledRequests.add(msg.requestId);
    return;
  }

  if (msg.type === 'preload') {
    try {
      await ensureModelLoaded();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      postStatus({
        phase: 'error',
        device: activeDevice,
        progress: 0,
        stageLabel: 'Model load failed',
        detailLabel: message,
        error: message,
      });
    }
    return;
  }

  if (msg.type === 'detect') {
    cancelledRequests.delete(msg.requestId);
    const modelName = IS_MOBILE_DEVICE ? MOBILE_LIGHTWEIGHT.name : GROUNDING_DINO.name;
    try {
      await ensureModelLoaded();
      if (cancelledRequests.has(msg.requestId)) return;

      postStatus({
        phase: 'detecting',
        device: activeDevice,
        progress: 0.5,
        stageLabel: `Finding "${msg.prompt}"…`,
        detailLabel: `Running ${modelName} locally`,
      });

      const rawImg = await RawImage.fromBlob(msg.imageBlob);
      let regions: Array<{
        label: string;
        x: number;
        y: number;
        w: number;
        h: number;
        confidence: number;
      }> = [];

      if (IS_MOBILE_DEVICE) {
        regions = await runMobileDetect(msg, rawImg);
      } else {
        const candidateLabels = formatGroundingDinoPrompt(msg.prompt);
        const outputs: Array<{
          label: string;
          score: number;
          box: { xmin: number; ymin: number; xmax: number; ymax: number };
        }> = await detectorPipe(rawImg, candidateLabels, { threshold: 0.25 });

        const normalized: RawBox[] = outputs
          .map((o) => {
            const x = Math.max(0, o.box.xmin / rawImg.width);
            const y = Math.max(0, o.box.ymin / rawImg.height);
            const w = Math.min(1 - x, Math.max(0.01, (o.box.xmax - o.box.xmin) / rawImg.width));
            const h = Math.min(1 - y, Math.max(0.01, (o.box.ymax - o.box.ymin) / rawImg.height));
            return {
              label: o.label.replace(/\.$/, '').trim() || msg.prompt,
              score: o.score,
              x,
              y,
              w,
              h,
            };
          })
          .filter((b) => b.w > 0.01 && b.h > 0.01);

        regions = deduplicateBoxes(normalized, 0.55).map((b) => ({
          label: b.label,
          x: b.x,
          y: b.y,
          w: b.w,
          h: b.h,
          confidence: b.score,
        }));
      }

      if (cancelledRequests.has(msg.requestId)) {
        postStatus({
          phase: 'ready',
          device: activeDevice,
          progress: 1,
          stageLabel: `${modelName} ready`,
          detailLabel: 'Cancelled',
        });
        return;
      }

      postStatus({
        phase: 'ready',
        device: activeDevice,
        progress: 1,
        stageLabel: `${modelName} ready`,
        detailLabel: `Found ${regions.length} ${regions.length === 1 ? 'region' : 'regions'}`,
        cached: true,
      });

      self.postMessage({
        type: 'result',
        requestId: msg.requestId,
        prompt: msg.prompt,
        regions,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      postStatus({
        phase: 'error',
        device: activeDevice,
        progress: 0,
        stageLabel: 'Detection error',
        detailLabel: message,
        error: message,
      });
      self.postMessage({
        type: 'error',
        requestId: msg.requestId,
        error: message,
      });
    }
  }
};
