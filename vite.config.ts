/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' => relative asset paths so the build works under any GitHub Pages subpath
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        /**
         * ECharts KENDİ chunk'ında yayımlanır. Grafik motoru yalnızca grafik
         * render eden tembel route'lardan erişilebilir olduğu için giriş
         * paketine (ve modulepreload listesine) girmez; ayrı chunk olması
         * `npm run verify:build` tarafından da doğrulanır.
         */
        manualChunks(id: string) {
          if (id.includes('node_modules/echarts') || id.includes('node_modules/zrender')) {
            return 'echarts';
          }
          return undefined;
        },
      },
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/tests/setup.ts'],
    css: false,
  },
});
