import { defineConfig } from 'vite';
export default defineConfig({
  worker: { format: 'es' },
  optimizeDeps: { include: ['@huggingface/transformers', '@mediapipe/tasks-vision', '@techstark/opencv-js'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 1800 },
  server: { port: 5173, strictPort: true },
});
