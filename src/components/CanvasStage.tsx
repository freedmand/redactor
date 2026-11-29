import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ImagePlus, Loader2, Search, ShieldCheck } from 'lucide-react';
import { ACTIVE_MODEL_INFO } from '../lib/models';
import { RedactionCompositor } from '../lib/renderer';
import type { CanvasViewMode, LoadedPhoto, ModelStatus, RedactionRegion } from '../types/redaction';

interface CanvasStageProps {
  photo: LoadedPhoto | null;
  regions: RedactionRegion[];
  selectedIds: Set<string>;
  zoomMode: 'fit' | 'actual';
  viewMode: CanvasViewMode;
  isScrubbing: boolean;
  drawMode: boolean;
  prompt: string;
  replaceAi: boolean;
  status: ModelStatus;
  onPromptChange: (v: string) => void;
  onReplaceAiChange: (v: boolean) => void;
  onRunPrompt: () => void;
  onOpenPhoto: () => void;
  onDropFile: (file: File) => void;
  onSelectRegion: (id: string | null, additive: boolean) => void;
  onUpdateRegionBox: (
    id: string,
    box: { x: number; y: number; w: number; h: number },
    commit: boolean
  ) => void;
  onCreateManualRegion: (box: { x: number; y: number; w: number; h: number }) => void;
}

type HandleDir = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

interface InteractionState {
  kind: 'move' | 'resize' | 'draw';
  regionId?: string;
  handle?: HandleDir;
  startClientX: number;
  startClientY: number;
  startBox: { x: number; y: number; w: number; h: number };
  currentBox: { x: number; y: number; w: number; h: number };
}

const HANDLES: HandleDir[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

export const CanvasStage: React.FC<CanvasStageProps> = ({
  photo,
  regions,
  selectedIds,
  zoomMode,
  viewMode,
  isScrubbing,
  drawMode,
  prompt,
  replaceAi,
  status,
  onPromptChange,
  onReplaceAiChange,
  onRunPrompt,
  onOpenPhoto,
  onDropFile,
  onSelectRegion,
  onUpdateRegionBox,
  onCreateManualRegion,
}) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const compositorRef = useRef<RedactionCompositor | null>(null);

  const [viewportSize, setViewportSize] = useState({ w: 800, h: 600 });
  const [dragOver, setDragOver] = useState(false);
  const [interaction, setInteraction] = useState<InteractionState | null>(null);

  if (!compositorRef.current) {
    compositorRef.current = new RedactionCompositor();
  }

  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setViewportSize({
          w: Math.max(200, entry.contentRect.width - 48),
          h: Math.max(200, entry.contentRect.height - 48),
        });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const displaySize = useMemo(() => {
    if (!photo) return { w: 0, h: 0 };
    if (zoomMode === 'actual') {
      return { w: photo.width, h: photo.height };
    }
    const scale = Math.min(viewportSize.w / photo.width, viewportSize.h / photo.height, 1);
    return {
      w: Math.max(1, Math.round(photo.width * scale)),
      h: Math.max(1, Math.round(photo.height * scale)),
    };
  }, [photo, zoomMode, viewportSize]);

  useEffect(() => {
    compositorRef.current?.clearCache();
  }, [photo?.url]);

  const showOriginal = viewMode === 'original';
  const showOverlayBoxes = viewMode === 'edit';

  // Reactive 60fps canvas rendering via requestAnimationFrame
  useEffect(() => {
    if (!photo || !canvasRef.current || displaySize.w <= 0 || displaySize.h <= 0) return;

    const raf = requestAnimationFrame(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.round(displaySize.w * dpr);
      const targetH = Math.round(displaySize.h * dpr);

      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      compositorRef.current?.render(ctx, photo.bitmap, targetW, targetH, regions, {
        showOriginal,
        sourceKey: `${photo.url}:${targetW}x${targetH}`,
      });
    });

    return () => cancelAnimationFrame(raf);
  }, [photo, regions, showOriginal, displaySize.w, displaySize.h]);

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!interaction || displaySize.w <= 0 || displaySize.h <= 0) return;
    const dx = (e.clientX - interaction.startClientX) / displaySize.w;
    const dy = (e.clientY - interaction.startClientY) / displaySize.h;
    const s = interaction.startBox;
    let next = { ...s };

    if (interaction.kind === 'move' && interaction.regionId) {
      const x = Math.max(0, Math.min(1 - s.w, s.x + dx));
      const y = Math.max(0, Math.min(1 - s.h, s.y + dy));
      next = { x, y, w: s.w, h: s.h };
      setInteraction({ ...interaction, currentBox: next });
      onUpdateRegionBox(interaction.regionId, next, false);
    } else if (interaction.kind === 'resize' && interaction.regionId && interaction.handle) {
      const h = interaction.handle;
      const minSize = 0.02;
      let left = s.x;
      let top = s.y;
      let right = s.x + s.w;
      let bottom = s.y + s.h;

      if (h.includes('w')) left = Math.max(0, Math.min(right - minSize, s.x + dx));
      if (h.includes('e')) right = Math.min(1, Math.max(left + minSize, s.x + s.w + dx));
      if (h.includes('n')) top = Math.max(0, Math.min(bottom - minSize, s.y + dy));
      if (h.includes('s')) bottom = Math.min(1, Math.max(top + minSize, s.y + s.h + dy));

      next = { x: left, y: top, w: right - left, h: bottom - top };
      setInteraction({ ...interaction, currentBox: next });
      onUpdateRegionBox(interaction.regionId, next, false);
    } else if (interaction.kind === 'draw') {
      const x1 = s.x;
      const y1 = s.y;
      const x2 = Math.max(0, Math.min(1, x1 + dx));
      const y2 = Math.max(0, Math.min(1, y1 + dy));
      next = {
        x: Math.min(x1, x2),
        y: Math.min(y1, y2),
        w: Math.abs(x2 - x1),
        h: Math.abs(y2 - y1),
      };
      setInteraction({ ...interaction, currentBox: next });
    }
  };

  const handlePointerUp = () => {
    if (!interaction) return;
    if ((interaction.kind === 'move' || interaction.kind === 'resize') && interaction.regionId) {
      onUpdateRegionBox(interaction.regionId, interaction.currentBox, true);
    } else if (interaction.kind === 'draw') {
      if (interaction.currentBox.w > 0.015 && interaction.currentBox.h > 0.015) {
        onCreateManualRegion(interaction.currentBox);
      }
    }
    setInteraction(null);
  };

  const startDraw = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!photo || !showOverlayBoxes || e.button !== 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    e.currentTarget.setPointerCapture(e.pointerId);
    onSelectRegion(null, false);
    setInteraction({
      kind: 'draw',
      startClientX: e.clientX,
      startClientY: e.clientY,
      startBox: { x, y, w: 0, h: 0 },
      currentBox: { x, y, w: 0, h: 0 },
    });
  };

  const startMove = (e: React.PointerEvent, region: RedactionRegion) => {
    if (drawMode || !showOverlayBoxes || e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    onSelectRegion(region.id, e.shiftKey || e.metaKey || e.ctrlKey);
    const box = { x: region.x, y: region.y, w: region.w, h: region.h };
    setInteraction({
      kind: 'move',
      regionId: region.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startBox: box,
      currentBox: box,
    });
  };

  const startResize = (e: React.PointerEvent, region: RedactionRegion, handle: HandleDir) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const box = { x: region.x, y: region.y, w: region.w, h: region.h };
    setInteraction({
      kind: 'resize',
      regionId: region.id,
      handle,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startBox: box,
      currentBox: box,
    });
  };

  // Only show the prominent progress banner during initial model download/init!
  const isInitialLoading = status.phase === 'downloading' || status.phase === 'initializing';
  const isDetecting = status.phase === 'detecting';
  const pct = Math.round(Math.max(0, Math.min(1, status.progress)) * 100);

  return (
    <main className="stage">
      <div
        ref={viewportRef}
        className={`stage-viewport ${dragOver ? 'drag-over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const file = e.dataTransfer.files?.[0];
          if (file && file.type.startsWith('image/')) {
            onDropFile(file);
          }
        }}
        onClick={(e) => {
          if (e.target === viewportRef.current) {
            onSelectRegion(null, false);
          }
        }}
      >
        {photo && viewMode === 'original' && <div className="compare-pill">Showing Original</div>}
        {photo && viewMode === 'final' && <div className="compare-pill">Final Preview</div>}

        {!photo ? (
          <div className="empty-dropzone">
            <div className="empty-icon-wrap">
              <ImagePlus size={24} />
            </div>
            <h2 className="empty-title">Drop a photo to redact</h2>
            <p className="empty-desc">
              Describe what you want blurred or covered in plain English. Everything runs
              locally in your browser — your photo never leaves this device.
            </p>
            <button type="button" className="btn btn-primary" onClick={onOpenPhoto}>
              <ImagePlus size={14} />
              Choose Photo…
            </button>
            <span className="empty-note">
              You can also drag &amp; drop an image here or paste from clipboard (⌘V).
              <br />
              {ACTIVE_MODEL_INFO.name} ({ACTIVE_MODEL_INFO.sizeLabel}) loads once in the background and
              stays cached in your browser.
            </span>
          </div>
        ) : (
          <div
            className={`canvas-frame ${drawMode && showOverlayBoxes ? 'draw-mode' : ''}`}
            style={{ width: displaySize.w, height: displaySize.h }}
            onPointerDown={startDraw}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
          >
            <canvas
              ref={canvasRef}
              className="photo-canvas"
              style={{ width: displaySize.w, height: displaySize.h }}
            />

            {showOverlayBoxes && (
              <div className={`overlay-layer ${isScrubbing ? 'overlay-faded' : ''}`}>
                {regions.map((region) => {
                  const isSelected = selectedIds.has(region.id);
                  const left = region.x * displaySize.w;
                  const top = region.y * displaySize.h;
                  const width = region.w * displaySize.w;
                  const height = region.h * displaySize.h;

                  const padPx = (region.effect.padding / 100) * Math.min(width, height);
                  const showPadGuide = isSelected && region.effect.padding !== 0;

                  const borderRadius =
                    region.effect.shape === 'oval'
                      ? '50%'
                      : region.effect.shape === 'rounded'
                        ? `${Math.min(width, height) * 0.22}px`
                        : '2px';

                  return (
                    <React.Fragment key={region.id}>
                      {showPadGuide && (
                        <div
                          className="region-padding-guide"
                          style={{
                            left: left - padPx,
                            top: top - padPx,
                            width: Math.max(4, width + padPx * 2),
                            height: Math.max(4, height + padPx * 2),
                            borderRadius,
                          }}
                        />
                      )}

                      <div
                        className={`region-box ${isSelected ? 'selected' : ''} ${
                          !region.visible ? 'hidden-box' : ''
                        }`}
                        style={{
                          left,
                          top,
                          width,
                          height,
                          borderRadius:
                            region.effect.shape === 'oval' && !isSelected ? '50%' : '3px',
                        }}
                        onPointerDown={(e) => startMove(e, region)}
                        onPointerMove={handlePointerMove}
                        onPointerUp={handlePointerUp}
                      >
                        {isSelected && (
                          <>
                            <span className="region-tag">{region.label}</span>
                            {HANDLES.map((dir) => (
                              <div
                                key={dir}
                                className={`resize-handle handle-${dir}`}
                                onPointerDown={(e) => startResize(e, region, dir)}
                                onPointerMove={handlePointerMove}
                                onPointerUp={handlePointerUp}
                              />
                            ))}
                          </>
                        )}
                      </div>
                    </React.Fragment>
                  );
                })}

                {interaction?.kind === 'draw' && interaction.currentBox.w > 0.005 && (
                  <div
                    className="draft-draw-box"
                    style={{
                      left: interaction.currentBox.x * displaySize.w,
                      top: interaction.currentBox.y * displaySize.h,
                      width: interaction.currentBox.w * displaySize.w,
                      height: interaction.currentBox.h * displaySize.h,
                    }}
                  />
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Prompt Dock + Initial-Load-Only Progress Banner */}
      <div className="prompt-dock-wrap">
        {isInitialLoading && (
          <div className="progress-banner" role="status" aria-live="polite">
            <div className="progress-banner-top">
              <span className="progress-banner-title">
                <Loader2 size={14} className="spin" style={{ color: 'var(--accent)' }} />
                {status.stageLabel}
              </span>
              <span className="tabular" style={{ fontSize: 12, fontWeight: 600, color: 'var(--accent)' }}>
                {pct}%
              </span>
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${Math.max(4, pct)}%` }} />
            </div>
            <span className="progress-banner-detail">{status.detailLabel}</span>
          </div>
        )}

        <form
          className="prompt-dock"
          onSubmit={(e) => {
            e.preventDefault();
            onRunPrompt();
          }}
        >
          <Search size={15} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
          <input
            type="text"
            className="prompt-input"
            placeholder={
              photo
                ? 'Describe what to hide… (e.g. faces, laptop screen, white car on the left)'
                : 'Open a photo first, then describe what to hide…'
            }
            value={prompt}
            onChange={(e) => onPromptChange(e.target.value)}
            disabled={!photo}
          />
          {photo && regions.some((r) => r.source === 'ai') && (
            <label className="replace-toggle" title="Replace previous AI regions instead of adding">
              <input
                type="checkbox"
                checked={replaceAi}
                onChange={(e) => onReplaceAiChange(e.target.checked)}
              />
              Replace AI
            </label>
          )}
          <button
            type="submit"
            className="btn btn-primary"
            disabled={!photo || !prompt.trim() || isDetecting}
          >
            {isDetecting ? (
              <>
                <Loader2 size={13} className="spin" />
                Finding…
              </>
            ) : (
              <>
                <ShieldCheck size={13} />
                Find &amp; Hide
              </>
            )}
          </button>
        </form>
      </div>
    </main>
  );
};
