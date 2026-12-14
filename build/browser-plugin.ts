import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

export const BROWSER_CSP = "default-src 'none'; script-src 'self'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'none'; frame-src blob:; object-src 'none'; base-uri 'self'; form-action 'none'; manifest-src 'self'";

export function browserPlugin(base: string): Plugin {
  return {
    name: 'opentax-private-browser',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        return html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${BROWSER_CSP}">\n    <meta name="referrer" content="no-referrer">\n    <link rel="manifest" href="${base}manifest.webmanifest">\n    <link rel="icon" type="image/svg+xml" href="${base}icon.svg">\n    <link rel="apple-touch-icon" href="${base}icon-192.png">`);
      },
    },
    generateBundle(_options, bundle) {
      const assets = Object.keys(bundle);
      const walk = (directory: string, prefix = ''): string[] => readdirSync(directory, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? walk(path.join(directory, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`]);
      const publicFiles = walk('public');
      assets.push(...publicFiles);
      const files = [...new Set(['index.html', 'manifest.webmanifest', ...assets])].sort();
      const fingerprint = createHash('sha256').update(files.join('\n'));
      for (const entry of Object.values(bundle)) fingerprint.update(entry.type === 'chunk' ? entry.code : entry.source);
      for (const file of publicFiles) fingerprint.update(readFileSync(path.join('public', file)));
      const version = fingerprint.digest('hex').slice(0, 16);
      this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: JSON.stringify({
        id: base, name: 'OpenTax — Private Tax Workspace', short_name: 'OpenTax', description: 'Prepare 2025 federal tax drafts on your device. No account. No tax-data uploads.',
        start_url: base, scope: base, display: 'standalone', background_color: '#f7f8f5', theme_color: '#205c47',
        icons: [{ src: `${base}icon-192.png`, sizes: '192x192', type: 'image/png' }, { src: `${base}icon-512.png`, sizes: '512x512', type: 'image/png', purpose: 'any maskable' }],
      }) });
      // Deliberately precache only the public build files. No runtime caching,
      // upload handlers, analytics, or storage of return data exists here.
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: `
const PREFIX = 'opentax-static-' + ${JSON.stringify(base)};
const CACHE = PREFIX + ${JSON.stringify(version)};
const ROOT = new URL(${JSON.stringify(base)}, self.location.origin).href;
const FILES = ${JSON.stringify(files)}.map(file => ROOT + file);
const ALLOWED = new Set(FILES);
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES)));
  // No skipWaiting: updates wait until the user closes the existing app.
});
self.addEventListener('activate', event => {
  event.waitUntil(Promise.all([
    caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith(PREFIX) && key !== CACHE).map(key => caches.delete(key)))),
    self.clients.claim(),
  ]));
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  const address = url.href === ROOT ? ROOT + 'index.html' : url.href;
  if (!ALLOWED.has(address)) return;
  event.respondWith(caches.open(CACHE).then(async cache => (await cache.match(address)) || fetch(event.request)));
});
` });
    },
  };
}
