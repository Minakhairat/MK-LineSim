import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

function resolveBasePath(): string {
  const envBase = process.env.VITE_BASE_PATH?.trim();
  if (envBase) {
    const withLeading = envBase.startsWith('/') ? envBase : `/${envBase}`;
    return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
  }
  if (process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY) {
    const repo = process.env.GITHUB_REPOSITORY.split('/')[1] || '';
    if (repo && !repo.endsWith('.github.io')) {
      return `/${repo}/`;
    }
  }
  return '/';
}

export default defineConfig(() => {
  const base = resolveBasePath();
  return {
    base,
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [
          'favicon.svg',
          'favicon-32x32.png',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
        ],
        manifest: {
          id: base,
          name: 'MK LineSim',
          short_name: 'MK LineSim',
          description:
            'Industrial Layout Design, Digital Factory Modeling & Real-Time Discrete-Event Production Simulation Platform.',
          theme_color: '#0F172A',
          background_color: '#0F172A',
          display: 'standalone',
          orientation: 'any',
          start_url: base,
          scope: base,
          categories: ['productivity', 'utilities', 'engineering'],
          icons: [
            {
              src: `${base}pwa-192x192.png`,
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: `${base}pwa-512x512.png`,
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: `${base}pwa-maskable-512x512.png`,
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
          skipWaiting: true,
          clientsClaim: true,
          navigateFallbackDenylist: [/\/wasm\//],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
      // Serve & bundle LibreDWG WebAssembly binary + legacy PDF.js worker under <base>wasm/
      // without committing large binary files into git.
      {
        name: 'cad-and-pdf-wasm-assets',
        configureServer(server) {
          const wasmFile = path.resolve(
            import.meta.dirname,
            'node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.wasm'
          );
          const pdfWorkerFile = path.resolve(
            import.meta.dirname,
            'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs'
          );
          server.middlewares.use((req, res, next) => {
            const urlPath = (req.url || '').split('?')[0];
            if (urlPath.endsWith('/wasm/libredwg-web.wasm') && fs.existsSync(wasmFile)) {
              res.setHeader('Content-Type', 'application/wasm');
              fs.createReadStream(wasmFile).pipe(res);
              return;
            }
            if (
              (urlPath.endsWith('/wasm/pdf.worker.min.js') || urlPath.endsWith('/wasm/pdf.worker.min.mjs')) &&
              fs.existsSync(pdfWorkerFile)
            ) {
              res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
              fs.createReadStream(pdfWorkerFile).pipe(res);
              return;
            }
            next();
          });
        },
        closeBundle(error?: Error): void {
          if (error) return;
          const distWasmDir = path.resolve(import.meta.dirname, 'dist/wasm');
          const wasmSrc = path.resolve(
            import.meta.dirname,
            'node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.wasm'
          );
          const pdfWorkerSrc = path.resolve(
            import.meta.dirname,
            'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs'
          );
          if (fs.existsSync(path.resolve(import.meta.dirname, 'dist'))) {
            fs.mkdirSync(distWasmDir, { recursive: true });
            if (fs.existsSync(wasmSrc)) {
              fs.copyFileSync(wasmSrc, path.join(distWasmDir, 'libredwg-web.wasm'));
            }
            if (fs.existsSync(pdfWorkerSrc)) {
              fs.copyFileSync(pdfWorkerSrc, path.join(distWasmDir, 'pdf.worker.min.js'));
              fs.copyFileSync(pdfWorkerSrc, path.join(distWasmDir, 'pdf.worker.min.mjs'));
            }
          }
        },
      },
    ],
    build: {
      chunkSizeWarningLimit: 900,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: 'vite-preload', test: /vite[\\/]preload-helper/, priority: 100 },
              { name: 'vendor-three', test: /[\\/]node_modules[\\/]three[\\/]/ },
              { name: 'vendor-charts', test: /[\\/]node_modules[\\/]chart\.js[\\/]/ },
              { name: 'vendor-pdf', test: /[\\/]node_modules[\\/](jspdf|html2canvas|canvg|dompurify)[\\/]/ },
              { name: 'vendor-pdfjs', test: /[\\/]node_modules[\\/]pdfjs-dist[\\/]/ },
              { name: 'vendor-cad', test: /[\\/]node_modules[\\/]@mlightcad[\\/]/ },
              { name: 'vendor-react', test: /[\\/]node_modules[\\/](react|react-dom|zustand|lucide-react)[\\/]/ },
            ],
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
