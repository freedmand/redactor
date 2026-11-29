import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CanvasStage } from './components/CanvasStage';
import { ExportModal } from './components/ExportModal';
import { Inspector } from './components/Inspector';
import { Sidebar } from './components/Sidebar';
import { StatusBar } from './components/StatusBar';
import { Toast } from './components/Toast';
import { Toolbar } from './components/Toolbar';
import { extractJpegExifSegments } from './lib/exif';
import { GROUNDING_DINO } from './lib/models';
import { sampleBorderColor } from './lib/renderer';
import type {
  CanvasViewMode,
  LoadedPhoto,
  ModelStatus,
  RedactionRegion,
  RegionEffect,
} from './types/redaction';
import { DEFAULT_EFFECT } from './types/redaction';

function uid(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function makeDetectionBlob(img: HTMLImageElement, maxSide: number): Promise<Blob> {
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0, w, h);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        canvas.width = 0;
        canvas.height = 0;
        if (blob) resolve(blob);
        else reject(new Error('Failed to prepare image for detection'));
      },
      'image/jpeg',
      0.85
    );
  });
}

function getInitialTheme(): 'light' | 'dark' {
  if (typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

export const App: React.FC = () => {
  const [theme, setTheme] = useState<'light' | 'dark'>(getInitialTheme);
  const [photo, setPhoto] = useState<LoadedPhoto | null>(null);
  const photoBlobRef = useRef<Blob | null>(null);
  const photoIdRef = useRef<string>('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [regions, setRegions] = useState<RedactionRegion[]>([]);
  const regionsRef = useRef<RedactionRegion[]>([]);
  regionsRef.current = regions;

  const [history, setHistory] = useState<RedactionRegion[][]>([[]]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const historyIndexRef = useRef(0);
  historyIndexRef.current = historyIndex;

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [defaultEffect, setDefaultEffect] = useState<RegionEffect>(DEFAULT_EFFECT);

  const [zoomMode, setZoomMode] = useState<'fit' | 'actual'>('fit');
  const [viewMode, setViewMode] = useState<CanvasViewMode>('edit');
  const prevViewModeBeforeSpaceRef = useRef<CanvasViewMode>('edit');
  const [isScrubbing, setIsScrubbing] = useState(false);

  const [drawMode, setDrawMode] = useState(false);
  const [leftOpen, setLeftOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > 900 : true
  );
  const [rightOpen, setRightOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > 900 : true
  );
  const [prompt, setPrompt] = useState('');
  const [replaceAi, setReplaceAi] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const [status, setStatus] = useState<ModelStatus>({
    phase: 'downloading',
    device: 'detecting',
    progress: 0.02,
    stageLabel: `Loading ${GROUNDING_DINO.name}…`,
    detailLabel: `First load downloads ${GROUNDING_DINO.sizeLabel} and caches it in your browser`,
    loadedBytes: 0,
    totalBytes: GROUNDING_DINO.sizeMB * 1024 * 1024,
  });

  const workerRef = useRef<Worker | null>(null);
  const activeRequestIdRef = useRef<string | null>(null);
  const replaceAiRef = useRef(replaceAi);
  const defaultEffectRef = useRef(defaultEffect);
  replaceAiRef.current = replaceAi;
  defaultEffectRef.current = defaultEffect;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3600);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  // Clean history commit (never nests setState inside another updater)
  const commitRegions = useCallback((next: RedactionRegion[]) => {
    setRegions(next);
    const idx = historyIndexRef.current;
    setHistory((prev) => {
      const sliced = prev.slice(0, idx + 1);
      const updated = [...sliced, next].slice(-50);
      setHistoryIndex(updated.length - 1);
      return updated;
    });
  }, []);

  const canUndo = historyIndex > 0;
  const canRedo = historyIndex < history.length - 1;

  const handleUndo = useCallback(() => {
    if (!canUndo) return;
    const nextIdx = historyIndex - 1;
    setHistoryIndex(nextIdx);
    setRegions(history[nextIdx]);
  }, [canUndo, history, historyIndex]);

  const handleRedo = useCallback(() => {
    if (!canRedo) return;
    const nextIdx = historyIndex + 1;
    setHistoryIndex(nextIdx);
    setRegions(history[nextIdx]);
  }, [canRedo, history, historyIndex]);

  // Initialize Web Worker and preload the default model ONCE on startup
  useEffect(() => {
    const worker = new Worker(new URL('./workers/detector.worker.ts', import.meta.url), {
      type: 'module',
    });
    workerRef.current = worker;

    worker.onmessage = (event: MessageEvent) => {
      const msg = event.data;
      if (msg.type === 'status') {
        setStatus((prev) => ({
          ...prev,
          phase: msg.phase,
          device: msg.device ?? prev.device,
          progress: msg.progress ?? prev.progress,
          stageLabel: msg.stageLabel ?? prev.stageLabel,
          detailLabel: msg.detailLabel ?? prev.detailLabel,
          loadedBytes: msg.loadedBytes ?? prev.loadedBytes,
          totalBytes: msg.totalBytes ?? prev.totalBytes,
          cached: msg.cached ?? prev.cached,
          error: msg.error,
        }));
      } else if (msg.type === 'result') {
        if (msg.requestId !== activeRequestIdRef.current) return;
        activeRequestIdRef.current = null;
        const found: Array<{
          label: string;
          x: number;
          y: number;
          w: number;
          h: number;
          confidence: number;
        }> = msg.regions ?? [];

        if (found.length === 0) {
          showToast(
            `No matches found for "${msg.prompt}". Try rephrasing or draw a box manually.`
          );
          return;
        }

        const isFaceQuery = /\b(face|faces|head|heads)\b/i.test(msg.prompt);
        const newRegions: RedactionRegion[] = found.map((f, idx) => ({
          id: uid(),
          label: found.length > 1 ? `${f.label} ${idx + 1}` : f.label,
          x: f.x,
          y: f.y,
          w: f.w,
          h: f.h,
          visible: true,
          source: 'ai',
          confidence: f.confidence,
          prompt: msg.prompt,
          effect: {
            ...defaultEffectRef.current,
            shape: isFaceQuery ? 'oval' : defaultEffectRef.current.shape,
          },
        }));

        const current = regionsRef.current;
        const base = replaceAiRef.current ? current.filter((r) => r.source !== 'ai') : current;
        commitRegions([...base, ...newRegions]);
        setSelectedIds(new Set(newRegions.map((r) => r.id)));
        showToast(
          `Found ${newRegions.length} ${newRegions.length === 1 ? 'region' : 'regions'} for "${msg.prompt}"`
        );
      } else if (msg.type === 'error') {
        if (msg.requestId === activeRequestIdRef.current) {
          activeRequestIdRef.current = null;
        }
        showToast(`Detection failed: ${msg.error}`);
      }
    };

    // Start downloading & warming up Grounding DINO Tiny immediately at startup
    worker.postMessage({ type: 'preload' });

    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, [commitRegions, showToast]);

  // Load a photo file (and extract optional JPEG EXIF segments so user can choose to keep them)
  const loadPhotoFile = useCallback(
    async (file: File) => {
      const url = URL.createObjectURL(file);
      let exifSegments: Uint8Array[] | null = null;
      try {
        if (file.type === 'image/jpeg' || /\.jpe?g$/i.test(file.name)) {
          const buf = await file.arrayBuffer();
          exifSegments = extractJpegExifSegments(buf);
        }
      } catch {
        exifSegments = null;
      }

      const img = new Image();
      img.onload = () => {
        setPhoto((prev) => {
          if (prev?.url) URL.revokeObjectURL(prev.url);
          return {
            name: file.name || 'Pasted Photo.png',
            url,
            width: img.naturalWidth,
            height: img.naturalHeight,
            fileSize: file.size,
            bitmap: img,
            exifSegments,
          };
        });
        photoBlobRef.current = file;
        photoIdRef.current = uid();
        setRegions([]);
        setHistory([[]]);
        setHistoryIndex(0);
        setSelectedIds(new Set());
        setDrawMode(false);
        setZoomMode('fit');
        setViewMode('edit');
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        showToast('Could not read that image file.');
      };
      img.src = url;
    },
    [showToast]
  );

  // Paste image from clipboard (⌘V)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void loadPhotoFile(file);
            showToast('Loaded photo from clipboard');
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [loadPhotoFile, showToast]);

  // Run AI detection (sends a compact downscaled copy to avoid mobile OOM; export stays full-res)
  const runDetect = useCallback(
    async (overridePrompt?: string) => {
      const query = (overridePrompt ?? prompt).trim();
      if (!query || !photo || !workerRef.current) return;
      if (overridePrompt) setPrompt(overridePrompt);

      const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
      const maxSide = isMobile ? 640 : 800;

      try {
        const detectBlob = await makeDetectionBlob(photo.bitmap, maxSide);
        const requestId = uid();
        activeRequestIdRef.current = requestId;
        workerRef.current.postMessage({
          type: 'detect',
          requestId,
          prompt: query,
          imageBlob: detectBlob,
        });
      } catch (err) {
        showToast(
          `Could not prepare photo: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    },
    [photo, prompt, showToast]
  );

  // Region selection & editing
  const selectedRegions = useMemo(
    () => regions.filter((r) => selectedIds.has(r.id)),
    [regions, selectedIds]
  );

  const handleSelectRegion = useCallback((id: string | null, additive: boolean) => {
    if (id === null) {
      setSelectedIds(new Set());
      return;
    }
    setSelectedIds((prev) => {
      if (!additive) return new Set([id]);
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleUpdateRegionBox = useCallback(
    (id: string, box: { x: number; y: number; w: number; h: number }, commit: boolean) => {
      const next = regionsRef.current.map((r) => (r.id === id ? { ...r, ...box } : r));
      if (commit) commitRegions(next);
      else setRegions(next);
    },
    [commitRegions]
  );

  const handleCreateManualRegion = useCallback(
    (box: { x: number; y: number; w: number; h: number }) => {
      const current = regionsRef.current;
      const manualCount = current.filter((r) => r.source === 'manual').length + 1;
      const newRegion: RedactionRegion = {
        id: uid(),
        label: `Region ${manualCount}`,
        ...box,
        visible: true,
        source: 'manual',
        effect: { ...defaultEffectRef.current },
      };
      commitRegions([...current, newRegion]);
      setSelectedIds(new Set([newRegion.id]));
      setDrawMode(false);
    },
    [commitRegions]
  );

  // Fully reactive effect updates:
  // - If regions are selected, updates those regions immediately.
  // - If no region is selected but regions exist (e.g. while previewing Final!), updates ALL regions immediately!
  const handleUpdateEffect = useCallback(
    (patch: Partial<RegionEffect>, commitHistory = false) => {
      if (Object.keys(patch).length > 0) {
        setDefaultEffect((prev) => ({ ...prev, ...patch }));
      }

      const current = regionsRef.current;
      if (current.length === 0) return;

      const applyToAll = selectedIds.size === 0;
      const next =
        Object.keys(patch).length === 0
          ? current
          : current.map((r) =>
              applyToAll || selectedIds.has(r.id)
                ? { ...r, effect: { ...r.effect, ...patch } }
                : r
            );

      if (commitHistory) commitRegions(next);
      else setRegions(next);
    },
    [commitRegions, selectedIds]
  );

  const handleRenameRegion = useCallback((id: string, label: string) => {
    setRegions((prev) => prev.map((r) => (r.id === id ? { ...r, label } : r)));
  }, []);

  const handleToggleVisible = useCallback(
    (id: string) => {
      const next = regionsRef.current.map((r) =>
        r.id === id ? { ...r, visible: !r.visible } : r
      );
      commitRegions(next);
    },
    [commitRegions]
  );

  const handleDeleteRegion = useCallback(
    (id: string) => {
      commitRegions(regionsRef.current.filter((r) => r.id !== id));
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    },
    [commitRegions]
  );

  const handleDeleteSelected = useCallback(() => {
    if (selectedIds.size === 0) return;
    commitRegions(regionsRef.current.filter((r) => !selectedIds.has(r.id)));
    setSelectedIds(new Set());
  }, [commitRegions, selectedIds]);

  const handleDuplicateSelected = useCallback(() => {
    if (selectedIds.size === 0) return;
    const current = regionsRef.current;
    const dupes: RedactionRegion[] = [];
    for (const r of current) {
      if (selectedIds.has(r.id)) {
        dupes.push({
          ...r,
          id: uid(),
          label: `${r.label} copy`,
          x: Math.min(1 - r.w, r.x + 0.025),
          y: Math.min(1 - r.h, r.y + 0.025),
          source: 'manual',
          effect: { ...r.effect },
        });
      }
    }
    if (dupes.length === 0) return;
    commitRegions([...current, ...dupes]);
    setSelectedIds(new Set(dupes.map((d) => d.id)));
  }, [commitRegions, selectedIds]);

  const handleApplyToAll = useCallback(() => {
    const sourceEffect = selectedRegions[0]?.effect ?? defaultEffect;
    const next = regionsRef.current.map((r) => ({ ...r, effect: { ...sourceEffect } }));
    commitRegions(next);
    showToast(`Applied style to all ${next.length} regions`);
  }, [commitRegions, defaultEffect, selectedRegions, showToast]);

  const handleMatchBackground = useCallback(() => {
    const targetRegion = selectedRegions[0] ?? regionsRef.current[0];
    if (!photo || !targetRegion) return;
    const sampled = sampleBorderColor(photo.bitmap, targetRegion);
    handleUpdateEffect({ coverEnabled: true, coverColor: sampled }, true);
    showToast(`Matched border color ${sampled.toUpperCase()}`);
  }, [handleUpdateEffect, photo, selectedRegions, showToast]);

  const handleClearAll = useCallback(() => {
    if (regionsRef.current.length === 0) return;
    commitRegions([]);
    setSelectedIds(new Set());
  }, [commitRegions]);

  // Keyboard shortcuts
  useEffect(() => {
    const isTypingTarget = (el: EventTarget | null) => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName.toLowerCase();
      return tag === 'input' || tag === 'textarea' || el.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const meta = e.metaKey || e.ctrlKey;
      if (meta && e.key.toLowerCase() === 'z') {
        if (isTypingTarget(e.target)) return;
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (meta && e.key.toLowerCase() === 'd') {
        if (isTypingTarget(e.target)) return;
        e.preventDefault();
        handleDuplicateSelected();
        return;
      }
      if (meta && e.key.toLowerCase() === 'a') {
        if (isTypingTarget(e.target) || regionsRef.current.length === 0) return;
        e.preventDefault();
        setSelectedIds(new Set(regionsRef.current.map((r) => r.id)));
        return;
      }
      if (isTypingTarget(e.target)) return;

      if (e.key.toLowerCase() === 'p' && photo) {
        e.preventDefault();
        setViewMode((m) => (m === 'final' ? 'edit' : 'final'));
      } else if (e.key.toLowerCase() === 'e' && photo) {
        e.preventDefault();
        setViewMode('edit');
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        if (selectedIds.size > 0) {
          e.preventDefault();
          handleDeleteSelected();
        }
      } else if (e.key === 'Escape') {
        setSelectedIds(new Set());
        setDrawMode(false);
        setShowExport(false);
      } else if (e.key === ' ' && photo && !e.repeat) {
        e.preventDefault();
        setViewMode((curr) => {
          prevViewModeBeforeSpaceRef.current = curr;
          return 'original';
        });
      } else if (
        selectedIds.size > 0 &&
        ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 0.015 : 0.003;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        const next = regionsRef.current.map((r) =>
          selectedIds.has(r.id)
            ? {
                ...r,
                x: Math.max(0, Math.min(1 - r.w, r.x + dx)),
                y: Math.max(0, Math.min(1 - r.h, r.y + dy)),
              }
            : r
        );
        commitRegions(next);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === ' ' && photo) {
        setViewMode(prevViewModeBeforeSpaceRef.current);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    commitRegions,
    handleDeleteSelected,
    handleDuplicateSelected,
    handleRedo,
    handleUndo,
    photo,
    selectedIds,
  ]);

  const isDetecting = status.phase === 'detecting';

  const isNarrowViewport = () =>
    typeof window !== 'undefined' && window.innerWidth <= 900;

  const handleToggleLeft = () => {
    setLeftOpen((prev) => {
      const next = !prev;
      if (next && isNarrowViewport()) setRightOpen(false);
      return next;
    });
  };

  const handleToggleRight = () => {
    setRightOpen((prev) => {
      const next = !prev;
      if (next && isNarrowViewport()) setLeftOpen(false);
      return next;
    });
  };

  return (
    <div className="app-shell">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void loadPhotoFile(file);
          e.target.value = '';
        }}
      />

      <Toolbar
        photo={photo}
        regionCount={regions.length}
        zoomMode={zoomMode}
        onZoomModeChange={setZoomMode}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onOpenPhoto={() => fileInputRef.current?.click()}
        onExport={() => setShowExport(true)}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        leftOpen={leftOpen}
        rightOpen={rightOpen}
        onToggleLeft={handleToggleLeft}
        onToggleRight={handleToggleRight}
      />

      <div className="workspace">
        {(leftOpen || rightOpen) && (
          <div
            className="mobile-drawer-backdrop"
            onClick={() => {
              setLeftOpen(false);
              setRightOpen(false);
            }}
          />
        )}

        <div className={`drawer-slot drawer-left ${leftOpen ? 'open' : 'collapsed'}`}>
          <Sidebar
            hasPhoto={Boolean(photo)}
            isBusy={isDetecting}
            regions={regions}
            selectedIds={selectedIds}
            drawMode={drawMode}
            onToggleDrawMode={() => {
              setViewMode('edit');
              setDrawMode((v) => !v);
              if (isNarrowViewport()) setLeftOpen(false);
            }}
            onQuickDetect={(q) => {
              if (isNarrowViewport()) setLeftOpen(false);
              void runDetect(q);
            }}
            onSelectRegion={(id, additive) => {
              handleSelectRegion(id, additive);
            }}
            onToggleVisible={handleToggleVisible}
            onDeleteRegion={handleDeleteRegion}
            onClearAll={handleClearAll}
          />
        </div>

        <CanvasStage
          photo={photo}
          regions={regions}
          selectedIds={selectedIds}
          zoomMode={zoomMode}
          viewMode={viewMode}
          isScrubbing={isScrubbing}
          drawMode={drawMode}
          prompt={prompt}
          replaceAi={replaceAi}
          status={status}
          onPromptChange={setPrompt}
          onReplaceAiChange={setReplaceAi}
          onRunPrompt={() => void runDetect()}
          onOpenPhoto={() => fileInputRef.current?.click()}
          onDropFile={(f) => void loadPhotoFile(f)}
          onSelectRegion={handleSelectRegion}
          onUpdateRegionBox={handleUpdateRegionBox}
          onCreateManualRegion={handleCreateManualRegion}
        />

        <div className={`drawer-slot drawer-right ${rightOpen ? 'open' : 'collapsed'}`}>
          <Inspector
            selectedRegions={selectedRegions}
            allRegions={regions}
            defaultEffect={defaultEffect}
            hasPhoto={Boolean(photo)}
            onUpdateEffect={handleUpdateEffect}
            onScrubChange={setIsScrubbing}
            onRenameRegion={handleRenameRegion}
            onDuplicateSelected={handleDuplicateSelected}
            onDeleteSelected={handleDeleteSelected}
            onApplyToAll={handleApplyToAll}
            onMatchBackground={handleMatchBackground}
          />
        </div>
      </div>

      <StatusBar status={status} regionCount={regions.length} />

      {showExport && photo && (
        <ExportModal
          photo={photo}
          regions={regions}
          onClose={() => setShowExport(false)}
          onSuccess={showToast}
        />
      )}

      <Toast message={toast} onDismiss={() => setToast(null)} />
    </div>
  );
};

export default App;
