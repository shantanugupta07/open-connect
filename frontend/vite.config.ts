import { existsSync, readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const keyPath = './certs/key.pem';
const certPath = './certs/cert.pem';
const hasCerts = existsSync(keyPath) && existsSync(certPath);

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  envPrefix: ['VITE_', 'TAURI_'],
  server: {
    port: 5173,
    strictPort: true,
    https:
      hasCerts && mode !== 'tauri'
        ? {
            key: readFileSync(keyPath, 'utf-8'),
            cert: readFileSync(certPath, 'utf-8'),
          }
        : undefined,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8120',
        changeOrigin: true,
      },
      '/storage': {
        target: 'http://192.168.100.104:9000',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/storage/, ''),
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
}));
