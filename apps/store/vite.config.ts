import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The online store (ADR-024) is served by the API under /shop/, and at / on kashkha.sy (the
// server rewrites it), so the store and /api/v1 always share one origin. The server writes each
// page's head between the <!--seo--> markers. In development Vite proxies /api to :3000.
export default defineConfig({
  base: '/shop/',
  plugins: [react(), tailwindcss()],
  server: {
    port: 5182,
    proxy: { '/api': 'http://127.0.0.1:3000' },
  },
});
