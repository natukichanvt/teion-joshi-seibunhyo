import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: false,
    emptyOutDir: true
  },
  worker: {
    format: 'es'
  },
  server: {
    port: 5173,
    strictPort: false
  }
});
