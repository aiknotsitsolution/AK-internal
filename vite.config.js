import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Renderer-only build. The Electron main process is plain Node.js and is not bundled.
export default defineConfig({
  root: 'src/renderer',
  // Relative base so the production build works when loaded via file:// in Electron.
  base: './',
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: '../../dist/renderer',
    emptyOutDir: true,
  },
});
