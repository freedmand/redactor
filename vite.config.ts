import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// ONNX Runtime WASM binaries (>25 MiB) are loaded from jsDelivr CDN at runtime
// so the static dist/ bundle stays under Cloudflare Pages' 25 MiB per-file limit.
function stripLargeOrtWasm(): Plugin {
  return {
    name: 'strip-large-ort-wasm',
    generateBundle(_options, bundle) {
      for (const fileName of Object.keys(bundle)) {
        if (/ort-wasm.*\.wasm$/i.test(fileName)) {
          delete bundle[fileName];
        }
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), stripLargeOrtWasm()],
  worker: {
    format: 'es',
    plugins: () => [stripLargeOrtWasm()],
  },
  build: {
    target: 'esnext',
  },
});
