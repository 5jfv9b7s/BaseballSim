import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  cacheDir: '.tmp/vite-reboot',
  server: {
    host: '127.0.0.1',
    port: 5174,
    strictPort: true,
    watch: { ignored: ['**/Docs/**', '**/.tmp/**'] },
  },
  build: { outDir: 'dist-reboot', rollupOptions: { input: 'reboot.html' } },
});
