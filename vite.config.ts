import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, type Plugin, type ResolvedConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

function ffmpegAssetsPlugin(): Plugin {
  const assetSources: Record<string, string> = {
    'ffmpeg-core.js': path.resolve(__dirname, 'node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.js'),
    'ffmpeg-core.wasm': path.resolve(__dirname, 'node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.wasm'),
    'worker.js': path.resolve(__dirname, 'node_modules/@ffmpeg/ffmpeg/dist/esm/worker.js'),
    'const.js': path.resolve(__dirname, 'node_modules/@ffmpeg/ffmpeg/dist/esm/const.js'),
    'errors.js': path.resolve(__dirname, 'node_modules/@ffmpeg/ffmpeg/dist/esm/errors.js'),
    'utils.js': path.resolve(__dirname, 'node_modules/@ffmpeg/ffmpeg/dist/esm/utils.js'),
  };

  let resolvedConfig: ResolvedConfig | null = null;

  const createMiddleware = () => {
    return (
      req: {url?: string},
      res: {
        setHeader: (k: string, v: string) => void;
        end: (data?: Buffer) => void;
      },
      next: () => void,
    ) => {
      const cleanUrl = (req.url || '').split('?')[0];
      if (!cleanUrl.startsWith('/ffmpeg/')) {
        next();
        return;
      }
      const fileName = path.posix.basename(cleanUrl);
      const srcPath = assetSources[fileName];
      if (!srcPath || !fs.existsSync(srcPath)) {
        next();
        return;
      }
      res.setHeader(
        'Content-Type',
        fileName.endsWith('.wasm') ? 'application/wasm' : 'application/javascript; charset=utf-8',
      );
      res.setHeader('Access-Control-Allow-Origin', '*');
      fs.createReadStream(srcPath).pipe(res as unknown as NodeJS.WritableStream);
    };
  };

  return {
    name: 'symphony-ffmpeg-assets',
    configResolved(config) {
      resolvedConfig = config;
    },
    configureServer(server) {
      server.middlewares.use(createMiddleware());
    },
    configurePreviewServer(server) {
      server.middlewares.use(createMiddleware());
    },
    closeBundle() {
      if (!resolvedConfig || resolvedConfig.command !== 'build') return;
      const outDir = path.resolve(resolvedConfig.root, resolvedConfig.build.outDir, 'ffmpeg');
      fs.mkdirSync(outDir, {recursive: true});
      for (const [fileName, srcPath] of Object.entries(assetSources)) {
        if (fs.existsSync(srcPath)) {
          fs.copyFileSync(srcPath, path.join(outDir, fileName));
        }
      }
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      ffmpegAssetsPlugin(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [
          'favicon.png',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
        ],
        manifest: {
          id: '/',
          name: 'Symphony No. 9',
          short_name: 'Symphony 9',
          description:
            'Lightweight OLED local audio player, real-time device file manager, 4K GIF wallpaper studio, and themed PDF reader.',
          theme_color: '#09090b',
          background_color: '#09090b',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2,mjs}'],
          globIgnores: ['**/symphony-no-9.html', '**/ffmpeg/**'],
          runtimeCaching: [
            {
              urlPattern: /\/ffmpeg\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'ffmpeg-wasm-cache',
                expiration: {
                  maxEntries: 12,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: process.env.DISABLE_HMR !== 'true',
          type: 'module',
        },
      }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      target: ['es2020', 'chrome87', 'safari14'],
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
