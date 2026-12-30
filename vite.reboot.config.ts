import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'reboot-entry',
      configureServer(server) {
        // 専用ポートのトップから旧版index.htmlを開かないようにする。
        server.middlewares.use((request, response, next) => {
          const url = new URL(request.url ?? '/', 'http://127.0.0.1');
          if (url.pathname !== '/' && url.pathname !== '/index.html') return next();
          response.writeHead(302, {
            Location: `/reboot.html${url.search}`,
            'Cache-Control': 'no-store',
          });
          response.end();
        });
      },
    },
  ],
  // 2026年度の名簿を新規開始時にだけ取得する。
  worker: { format: 'es' },
  cacheDir: '.tmp/vite-reboot',
  server: {
    host: '127.0.0.1',
    port: 5174,
    strictPort: true,
    watch: { ignored: ['**/Docs/**', '**/.tmp/**'] },
  },
  build: { outDir: 'dist-reboot', rollupOptions: { input: 'reboot.html' } },
});
