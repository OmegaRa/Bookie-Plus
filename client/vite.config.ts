import type { Plugin } from 'vite'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

function hashString(input: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 0x01000193)
    h2 = Math.imul(h2 ^ ch, 0x85ebca6b)
  }
  return ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')).slice(0, 12)
}

function buildServiceWorkerSource(cacheVersion: string, precacheAssets: string[]): string {
  const assetsJson = JSON.stringify(precacheAssets, null, 2)
  return `/* =========================================================
   Bookie+ Service Worker (generated at build time)
   - Precaches the full React app shell, JS/CSS bundles, and PDF worker
   - Navigation: network-first (3.5s timeout) with instant offline app-shell fallback
   - Hashed /assets/* and /static/*: cache-first
   - /api/*: network-only (offline books & metadata live in IndexedDB)
   ========================================================= */

/* eslint-disable no-restricted-globals */
const CACHE_VERSION = ${JSON.stringify(cacheVersion)};
const STATIC_CACHE  = \`\${CACHE_VERSION}-static\`;
const FONT_CACHE    = 'bookie-fonts-v1';

const PRECACHE_ASSETS = ${assetsJson};

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then(async cache => {
      await Promise.all(
        PRECACHE_ASSETS.map(async url => {
          try {
            const req = new Request(url, { cache: 'reload' });
            const res = await fetch(req);
            if (res.ok) {
              await cache.put(url, res);
            }
          } catch {
            // Skip individual optional assets (e.g. icons unavailable in dev)
          }
        })
      );
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys =>
        Promise.all(
          keys
            .filter(k => k.startsWith('bookie-') && k !== STATIC_CACHE && k !== FONT_CACHE)
            .map(k => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Never intercept SW script itself or API endpoints (offline books use IndexedDB)
  if (url.origin === location.origin) {
    if (url.pathname === '/sw.js' || url.pathname.startsWith('/api/')) {
      return;
    }

    // HTML navigation -> network-first with fast offline fallback to cached app shell
    if (request.mode === 'navigate') {
      event.respondWith(navigationNetworkFirst(request));
      return;
    }

    // Vite hashed assets & static icons/manifest -> cache-first
    if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/static/')) {
      event.respondWith(cacheFirst(request, STATIC_CACHE));
      return;
    }

    return;
  }

  // Google Fonts -> cache-first in dedicated long-lived cache
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(cacheFirst(request, FONT_CACHE));
  }
});

async function cacheFirst(request, cacheName) {
  const cached = await caches.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(cacheName);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    return new Response('Offline – asset not cached', { status: 503 });
  }
}

async function navigationNetworkFirst(request) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const response = await fetch(request, { signal: controller.signal });
    clearTimeout(timer);
    if (response.ok) {
      const cache = await caches.open(STATIC_CACHE);
      cache.put('/', response.clone());
    }
    return response;
  } catch {
    clearTimeout(timer);
    const cachedExact = await caches.match(request);
    if (cachedExact) return cachedExact;
    const shell = await caches.match('/');
    if (shell) return shell;
    const indexFallback = await caches.match('/index.html');
    if (indexFallback) return indexFallback;
    return new Response(
      '<!doctype html><html><body style="font-family:system-ui,sans-serif;background:#16161e;color:#eeeef8;padding:2rem;text-align:center"><h1>Bookie+ is offline</h1><p>Open the app once while connected to enable offline access.</p></body></html>',
      { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }
}
`
}

function serviceWorkerPrecachePlugin(): Plugin {
  return {
    name: 'bookie-sw-precache',
    apply: 'build',
    generateBundle(_options, bundle) {
      const builtPaths = Object.keys(bundle)
        .filter(fileName => !fileName.endsWith('.map') && fileName !== 'sw.js')
        .map(fileName => `/${fileName}`)
        .sort()

      const precacheAssets = Array.from(
        new Set([
          '/',
          '/static/favicon.png',
          '/static/icon-192.png',
          '/static/icon-512.png',
          '/static/site.webmanifest',
          ...builtPaths,
        ])
      )

      const hash = hashString(precacheAssets.join('\n'))

      const source = buildServiceWorkerSource(`bookie-${hash}`, precacheAssets)

      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source,
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), serviceWorkerPrecachePlugin()],
  server: {
    proxy: {
      '/api': 'http://localhost:5000',
      '/sw.js': 'http://localhost:5000',
    },
  },
  build: {
    outDir: '../static/dist',
    emptyOutDir: true,
  },
})
