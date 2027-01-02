import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const rawBase = process.env.VITE_BASE_PATH ?? '/';
const base = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;

export default defineConfig({
  base,
  define: {
    __APP_VERSION__: JSON.stringify('1.3.12'),
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      includeManifestIcons: false,
      manifest: {
        id: base,
        name: 'CellStudio',
        short_name: 'CellStudio',
        description: 'Cross-platform VASP crystal structure viewer and editor',
        start_url: base,
        scope: base,
        theme_color: '#0B0D10',
        background_color: '#0B0D10',
        display: 'standalone',
        icons: [
          {
            src: 'icons/app-icon-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'icons/app-icon-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'icons/app-icon-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2,wasm}'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'google-fonts-stylesheets',
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-webfonts',
              cacheableResponse: {
                statuses: [0, 200],
              },
              expiration: {
                maxEntries: 20,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
            },
          },
          {
            urlPattern: /\/samples\/.+/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'cellstudio-samples-cache',
              cacheableResponse: {
                statuses: [0, 200],
              },
              expiration: {
                maxEntries: 32,
                maxAgeSeconds: 30 * 24 * 3600,
              },
            },
          },
        ],
      },
    }),
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replace(/\\/g, '/');
          if (
            normalized.includes('/node_modules/react/') ||
            normalized.includes('/node_modules/react-dom/') ||
            normalized.includes('/node_modules/scheduler/')
          ) {
            return 'react-vendor';
          }
          if (normalized.includes('/node_modules/three/examples/')) {
            return 'three-addons';
          }
          if (normalized.includes('/node_modules/three/')) {
            return 'three-vendor';
          }
          if (normalized.includes('/node_modules/lucide-react/')) {
            return 'lucide-vendor';
          }
          if (normalized.includes('/src/i18n/')) {
            return 'i18n';
          }
          if (normalized.includes('/src/motion/')) {
            return 'motion';
          }
          if (normalized.includes('/src/project/')) {
            return 'project-engine';
          }
          if (
            normalized.includes('/src/core/') ||
            normalized.includes('/src/io/') ||
            normalized.includes('/src/viewer/') ||
            normalized.includes('/src/editor/')
          ) {
            return 'crystal-core';
          }
          if (normalized.includes('/src/analysis/structure/')) {
            return 'structure-analysis';
          }
          if (
            normalized.includes('/src/analysis/electronic/') ||
            normalized.includes('/src/hooks/electronic/')
          ) {
            return 'electronic-engine';
          }
          if (
            normalized.includes('/src/hooks/project/') ||
            (normalized.includes('/src/components/project/') &&
              !normalized.includes('/src/components/project/ProjectFileViewerContent'))
          ) {
            return 'project-workspace';
          }
          return undefined;
        },
      },
    },
  },
  optimizeDeps: {
    exclude: ['@spglib/moyo-wasm'],
  },
  worker: {
    format: 'es',
  },
});
