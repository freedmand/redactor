import {
  AutoModelForZeroShotObjectDetection,
  AutoProcessor,
  env,
  RawImage,
} from '@huggingface/transformers';
import { GROUNDING_DINO } from '../lib/models';
import type { WorkerPhase } from '../types/redaction';

const isMobileUA =
  typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);

env.allowLocalModels = false;
env.useBrowserCache = true;
if (env.backends?.onnx?.wasm) {
  env.backends.onnx.wasm.wasmPaths =
    'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/';
  if (isMobileUA) {
    env.backends.onnx.wasm.numThreads = 1;
  }
}

interface DetectRequest {
  type: 'detect';
  requestId: string;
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

let processor: any = null;
let model: any = null;
let loadingPromise: Promise<void> | null = null;
let activeDevice: 'webgpu' | 'wasm' = 'wasm';
const cancelledRequests = new Set<string>();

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
  if (processor && model) {
    postStatus({
      phase: 'ready',
      device: activeDevice,
      progress: 1,
      stageLabel: `${GROUNDING_DINO.name} ready`,
      detailLabel: 'Cached locally',
      cached: true,
    });
    return;
  }

  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    const fileProgress = new Map<string, { loaded: number; total: number }>();
    // Mobile forces WASM (int8 ~204 MB) to avoid iOS Safari WebGPU Metal crashes;
    // Desktop uses WebGPU (q4f16 ~151 MB) with automatic WASM fallback.
    const webgpuAvailable = isMobileUA ? false : await hasWebGPU();
    activeDevice = webgpuAvailable ? 'webgpu' : 'wasm';
    const estimatedBytes = (activeDevice === 'webgpu' ? 151 : 204) * 1024 * 1024;

    const makeProgressCallback = (label: string) => {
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
        const denom = Math.max(totalBytes, estimatedBytes);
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
                : `Downloading ${GROUNDING_DINO.name} · First load may take a moment`,
            loadedBytes,
            totalBytes: denom,
          });
        }
      };
    };

    postStatus({
      phase: 'downloading',
      device: activeDevice,
      progress: 0.02,
      stageLabel: `Loading ${GROUNDING_DINO.name}…`,
      detailLabel: `First load downloads ${GROUNDING_DINO.sizeLabel} and caches it in your browser`,
      loadedBytes: 0,
      totalBytes: estimatedBytes,
    });

    processor = await AutoProcessor.from_pretrained(GROUNDING_DINO.repo, {
      progress_callback: makeProgressCallback(`Loading ${GROUNDING_DINO.name}…`),
    });

    // On mobile, reduce Grounding DINO's internal inference tensor from 800×1333 to 480×640
    // (~3× fewer attention tokens / ~65% lower activation RAM) while keeping exports full-res.
    if (isMobileUA && processor?.image_processor) {
      processor.image_processor.size = { shortest_edge: 480, longest_edge: 640 };
    }

    const lowMemSessionOptions = isMobileUA
      ? { enableCpuMemArena: false, enableMemPattern: false }
      : undefined;

    try {
      model = await AutoModelForZeroShotObjectDetection.from_pretrained(GROUNDING_DINO.repo, {
        dtype: activeDevice === 'webgpu' ? 'q4f16' : 'int8',
        device: activeDevice,
        session_options: lowMemSessionOptions,
        progress_callback: makeProgressCallback(`Loading ${GROUNDING_DINO.name}…`),
      });
    } catch {
      activeDevice = 'wasm';
      fileProgress.clear();
      model = await AutoModelForZeroShotObjectDetection.from_pretrained(GROUNDING_DINO.repo, {
        dtype: 'int8',
        device: 'wasm',
        session_options: lowMemSessionOptions,
        progress_callback: makeProgressCallback(`Loading ${GROUNDING_DINO.name} (WASM)…`),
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

function formatGroundingDinoPrompt(prompt: string): string {
  // Grounding DINO expects a SINGLE lowercased period-separated string (batch size 1)
  // and strongly prefers singular nouns (e.g. "face" > "faces").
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

  return expanded.length > 0 ? `${expanded.join(' . ')} .` : `${prompt.trim().toLowerCase()} .`;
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
    try {
      await ensureModelLoaded();
      if (cancelledRequests.has(msg.requestId)) return;

      postStatus({
        phase: 'detecting',
        device: activeDevice,
        progress: 0.5,
        stageLabel: `Finding "${msg.prompt}"…`,
        detailLabel: `Running ${GROUNDING_DINO.name} locally`,
      });

      const rawImg = await RawImage.fromBlob(msg.imageBlob);
      const text = formatGroundingDinoPrompt(msg.prompt);

      const inputs = await processor(rawImg, text);
      const outputs = await model(inputs);

      if (cancelledRequests.has(msg.requestId)) {
        postStatus({
          phase: 'ready',
          device: activeDevice,
          progress: 1,
          stageLabel: `${GROUNDING_DINO.name} ready`,
          detailLabel: 'Cancelled',
        });
        return;
      }

      // Passing target_sizes: null returns boxes directly in normalized [0..1] [xmin, ymin, xmax, ymax]
      const processed: Array<{
        scores: number[];
        boxes: number[][];
        labels: string[];
      }> = processor.post_process_grounded_object_detection(outputs, inputs.input_ids, {
        box_threshold: 0.25,
        text_threshold: 0.25,
        target_sizes: null,
      });

      const first = processed[0] ?? { scores: [], boxes: [], labels: [] };
      const normalized: RawBox[] = [];
      for (let i = 0; i < first.boxes.length; i++) {
        const [xmin, ymin, xmax, ymax] = first.boxes[i];
        const x = Math.max(0, Math.min(1, xmin));
        const y = Math.max(0, Math.min(1, ymin));
        const w = Math.min(1 - x, Math.max(0.01, xmax - x));
        const h = Math.min(1 - y, Math.max(0.01, ymax - y));
        if (w > 0.01 && h > 0.01) {
          normalized.push({
            label: (first.labels[i] || msg.prompt).replace(/\.$/, '').trim() || msg.prompt,
            score: first.scores[i] ?? 0.5,
            x,
            y,
            w,
            h,
          });
        }
      }

      const regions = deduplicateBoxes(normalized, 0.55).map((b) => ({
        label: b.label,
        x: b.x,
        y: b.y,
        w: b.w,
        h: b.h,
        confidence: b.score,
      }));

      postStatus({
        phase: 'ready',
        device: activeDevice,
        progress: 1,
        stageLabel: `${GROUNDING_DINO.name} ready`,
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
