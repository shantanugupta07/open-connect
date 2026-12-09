import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  envPrefix: ['VITE_', 'TAURI_'],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8120',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://127.0.0.1:8120',
        ws: true,
        configure: (proxy) => {
          proxy.on('error', () => {
            // Suppress benign EPIPE / ECONNRESET when browser closes WS during reload/logout
          });
          proxy.on('proxyReqWs', (_proxyReq, _req, socket) => {
            socket.on('error', () => {});
          });
        },
      },
    },
  },
});
