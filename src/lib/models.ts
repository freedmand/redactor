export const GROUNDING_DINO = {
  name: 'Grounding DINO Tiny',
  repo: 'onnx-community/grounding-dino-tiny-ONNX',
  sizeLabel: '~151 MB',
  sizeMB: 151,
} as const;

export const QUICK_DETECT_PROMPTS = [
  { label: 'Faces', prompt: 'face' },
  { label: 'License Plates', prompt: 'license plate' },
  { label: 'Screens', prompt: 'tv, monitor, laptop, phone' },
  { label: 'Text & Signs', prompt: 'text, sign' },
];
