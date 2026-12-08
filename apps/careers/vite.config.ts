import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The careers page (ADR-023) is served by the API under /jobs/, and at / on its own domain (the
// server rewrites it), so the page and /api/v1 always share one origin. In development Vite
// proxies /api to the API on :3000.
export default defineConfig({
  base: '/jobs/',
  plugins: [react(), tailwindcss()],
  server: {
    port: 5181,
    proxy: { '/api': 'http://127.0.0.1:3000' },
  },
});
