import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Proxy API calls to backend services in dev
    proxy: {
      '/api/orchestrator': {
        target: 'http://localhost:3002',
        rewrite: (path) => path.replace(/^\/api\/orchestrator/, ''),
        ws: true,
      },
      '/api/metrics': {
        target: 'http://localhost:3004',
        rewrite: (path) => path.replace(/^\/api\/metrics/, ''),
      },
    },
  },
});
