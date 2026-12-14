import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';

// GitHub Pages user site: served from the root. 404.html is a copy of index.html (SPA deep links).
export default defineConfig({
  plugins: [react(), {
    name: 'spa-404',
    closeBundle() {
      fs.copyFileSync('dist/index.html', 'dist/404.html');
    },
  }],
  base: '/',
  build: { chunkSizeWarningLimit: 900 },
});
