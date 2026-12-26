import { defineConfig } from 'vite';
// Relative paths let the built site work from any address or subfolder
export default defineConfig({ base: './', build: { chunkSizeWarningLimit: 800 }, preview: { host: '127.0.0.1', port: 4173, strictPort: true, allowedHosts: ['.ngrok-free.app', '.ngrok-free.dev', '.ngrok.app', '.ngrok.dev', '.ngrok.io'] } });
