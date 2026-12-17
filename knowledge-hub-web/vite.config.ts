import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

// Each production build gets an id; the app compares it with the deployed /version.json to offer an update.
const BUILD_ID = Date.now().toString(36);

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), {
    name: 'athena-build-version',
    apply: 'build',
    generateBundle() {
      const revision = process.env['ATHENA_RELEASE_SHA'];
      if (revision !== undefined && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(revision)) {
        throw new Error('ATHENA_RELEASE_SHA must be a full Git commit ID.');
      }
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: BUILD_ID, revision }) });
    },
  }],
  define: { __APP_BUILD_ID__: JSON.stringify(BUILD_ID) },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // Carbon's font-face rules use webpack-style `~@ibm/plex` URLs.
      '~@ibm': fileURLToPath(new URL('./node_modules/@ibm', import.meta.url)),
    },
  },
  // In production VITE_API_URL is set to the deployed backend URL in the .env build.
  // In development the proxy below forwards /api → the local backend (used when VITE_API_URL is empty).
  // KH_API_PORT overrides the backend port for when 3000 is taken by another project.
  optimizeDeps: {
    include: ['react-force-graph-2d', '@blocknote/core/extensions'],
  },
  server: {
    port: parseInt(process.env['KH_WEB_PORT'] ?? '5173', 10),
    strictPort: true,
    proxy: {
      // Microsoft sign-in redirects (OneDrive/Alliance) go through the backend too.
      '/auth': {
        target: `http://localhost:${process.env['KH_API_PORT'] ?? '3000'}`,
        changeOrigin: true,
      },
      '/api': {
        target: `http://localhost:${process.env['KH_API_PORT'] ?? '3000'}`,
        changeOrigin: true,
        // Voice Live relay (/api/voice/live) is a WebSocket.
        ws: true,
        // Matches the longest client timeout (Athena spec drafting) so slow AI calls are not cut off in dev.
        proxyTimeout: 300_000,
        timeout: 300_000,
        configure: (proxy) => {
          proxy.on('error', (err) => {
            console.warn('[vite-proxy] backend unreachable:', err.message);
          });
        },
      },
    },
  },
});
