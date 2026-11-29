export const GROUNDING_DINO = {
  name: 'Grounding DINO Tiny',
  repo: 'onnx-community/grounding-dino-tiny-ONNX',
  sizeLabel: '~151 MB',
  sizeMB: 151,
} as const;

export const MOBILE_LIGHTWEIGHT = {
  name: 'D-FINE + TinyCLIP',
  detectorRepo: 'onnx-community/dfine_n_coco-ONNX',
  clipRepo: 'onnx-community/TinyCLIP-ViT-8M-16-Text-3M-YFCC15M-ONNX',
  sizeLabel: '~29 MB',
  sizeMB: 28.8,
} as const;

export const IS_MOBILE_DEVICE =
  typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);

export const ACTIVE_MODEL_INFO = IS_MOBILE_DEVICE ? MOBILE_LIGHTWEIGHT : GROUNDING_DINO;

export const QUICK_DETECT_PROMPTS = [
  { label: 'Faces', prompt: 'face' },
  { label: 'License Plates', prompt: 'license plate' },
  { label: 'Screens', prompt: 'tv, monitor, laptop, phone' },
  { label: 'Text & Signs', prompt: 'text, sign' },
];
