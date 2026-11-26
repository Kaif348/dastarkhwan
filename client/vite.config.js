import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Dev server on :5173. Requests to /api are forwarded to the Express API on
// :3000, so the browser sees one origin and no CORS setup is needed.
export default defineConfig({
  plugins: [react()],
  build: { chunkSizeWarningLimit: 1500 },   // one bundle is fine for a project this size
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:3000' },
  },
  // same proxy for `npm run preview` (serves the production build on :4173)
  preview: {
    port: 4173,
    proxy: { '/api': 'http://localhost:3000' },
  },
});
