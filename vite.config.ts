import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

function normalizeViteBase(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed || trimmed === '/') return '/';
  if (trimmed === './' || trimmed === '.') return './';
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

export default defineConfig(() => {
  const base = normalizeViteBase(process.env.VITE_BASE_PATH || process.env.BASE_PATH || '/');

  return {
    base,
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ and emits GitHub Pages SPA helpers
      // (.nojekyll + 404.html redirect) so both root deployments and
      // GitHub Pages subpath deployments resolve assets & deep routes cleanly.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }

          if (fs.existsSync(distDir)) {
            // Prevent GitHub Pages Jekyll processing
            fs.writeFileSync(path.resolve(distDir, '.nojekyll'), '');

            // Generate GitHub Pages SPA 404 redirect preserving deep routes
            const safeBaseLiteral = JSON.stringify(base === './' ? '/' : base);
            const spa404Html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>DineOS — Redirecting...</title>
    <script>
      (function () {
        var configuredBase = ${safeBaseLiteral};
        var l = window.location;
        var basePath = configuredBase;
        if (basePath === '/' && l.hostname.endsWith('.github.io')) {
          var firstSeg = l.pathname.split('/').filter(Boolean)[0];
          if (firstSeg && !['menu', 'owner-login', 'owner-dashboard', 'super-admin-login', 'super-admin', 'super-admin-recovery', 'register-hotel', 'registration-status', 'dashboard'].includes(firstSeg)) {
            basePath = '/' + firstSeg + '/';
          }
        }
        var normalizedBase = basePath.endsWith('/') ? basePath : basePath + '/';
        var routePath = l.pathname.indexOf(normalizedBase) === 0
          ? l.pathname.slice(normalizedBase.length)
          : l.pathname.replace(/^\\/+/, '');
        var target =
          l.protocol + '//' + l.hostname + (l.port ? ':' + l.port : '') +
          normalizedBase +
          '?p=' + encodeURIComponent('/' + routePath) +
          (l.search ? '&q=' + encodeURIComponent(l.search.slice(1)) : '') +
          l.hash;
        l.replace(target);
      })();
    </script>
  </head>
  <body></body>
</html>
`;
            fs.writeFileSync(path.resolve(distDir, '404.html'), spa404Html, 'utf8');
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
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
