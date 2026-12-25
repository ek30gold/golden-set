import { defineConfig } from 'vite';

// Relative base: the same build runs from a GitHub Pages sub-path and from
// Capacitor's local server inside the iOS app.
export default defineConfig({
  base: './',
  build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 900 },
});
