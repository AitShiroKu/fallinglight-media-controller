import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:6140',
        changeOrigin: true,
      },
      '/uploads': {
        target: 'http://localhost:6140',
        changeOrigin: true,
      },
      '/stream': {
        target: 'http://localhost:6140',
        changeOrigin: true,
        ws: true,
      },
    },
  },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const norm = id.replace(/\\/g, '/');
          if (!norm.includes('/node_modules/')) return undefined;
          if (/\/node_modules\/(react|react-dom|scheduler|zustand)\//.test(norm)) {
            return 'vendor-react';
          }
          if (norm.includes('/node_modules/lucide-react/')) {
            return 'vendor-icons';
          }
          return undefined;
        },
      },
    },
  },
});
