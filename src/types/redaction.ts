export type RegionShape = 'rect' | 'rounded' | 'oval';

export interface RegionEffect {
  blurEnabled: boolean;
  /** 0–100, scaled proportionally to image size */
  blurStrength: number;
  coverEnabled: boolean;
  /** Hex color, e.g. #111114 */
  coverColor: string;
  /** 0–100 */
  coverOpacity: number;
  shape: RegionShape;
  /** -20 to +50 (percent of smaller box side, expands/shrinks effect area) */
  padding: number;
  /** 0 to 100 (softens edges smoothly into the photo) */
  softEdges: number;
}

export interface RedactionRegion {
  id: string;
  label: string;
  /** Normalized 0..1 coordinates relative to natural image dimensions */
  x: number;
  y: number;
  w: number;
  h: number;
  visible: boolean;
  source: 'ai' | 'manual';
  confidence?: number;
  prompt?: string;
  effect: RegionEffect;
}

export type WorkerPhase =
  | 'idle'
  | 'downloading'
  | 'initializing'
  | 'detecting'
  | 'ready'
  | 'error';

export interface ModelStatus {
  phase: WorkerPhase;
  device: 'webgpu' | 'wasm' | 'detecting';
  /** 0..1 overall progress */
  progress: number;
  stageLabel: string;
  detailLabel: string;
  loadedBytes: number;
  totalBytes: number;
  cached?: boolean;
  error?: string;
}

export interface LoadedPhoto {
  name: string;
  url: string;
  width: number;
  height: number;
  fileSize?: number;
  bitmap: HTMLImageElement;
  exifSegments?: Uint8Array[] | null;
}

export type CanvasViewMode = 'edit' | 'final' | 'original';

export const DEFAULT_EFFECT: RegionEffect = {
  blurEnabled: false,
  blurStrength: 62,
  coverEnabled: true,
  coverColor: '#000000',
  coverOpacity: 100,
  shape: 'rect',
  padding: 4,
  softEdges: 0,
};
