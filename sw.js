const CACHE_NAME = 'dwithease-discover-v3';

const STATIC_ASSETS = [
    './',
    'index.html',
    'manifest.webmanifest',
    'assets/discover.css',
    'assets/discover-page.js',
    'assets/feed-model.js',
    'assets/dwithease-logo.svg',
    'assets/dwithease-logo-on-dark.svg',
    'assets/discover-fallback.png',
    'assets/sources/source-fallback.svg',
    'assets/sources/intentfusion.svg',
    'assets/sources/intentfusion-dark.svg',
    'assets/sources/github.svg',
    'assets/sources/github-dark.svg',
    'sources.json',
    'feed-archive.json',
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) => Promise.all(
            keys.filter((key) => key.startsWith('dwithease-discover-') && key !== CACHE_NAME)
                .map((key) => caches.delete(key))
        )).then(() => self.clients.claim())
    );
});

async function refresh(request) {
    const response = await fetch(request);
    if (response.ok) {
        try {
            const cache = await caches.open(CACHE_NAME);
            await cache.put(request, response.clone());
        } catch {
            // A full cache must not prevent a successful network response.
        }
    }
    return response;
}

self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.method !== 'GET') return;

    const url = new URL(request.url);

    if (url.origin !== self.location.origin) return;
    const cached = caches.match(request, { cacheName: CACHE_NAME });
    const network = refresh(request).catch(() => undefined);
    event.waitUntil(network);

    if (url.pathname.endsWith('.json')) {
        event.respondWith(network.then(async response => {
            if (!response || response.status >= 500 || [408, 429].includes(response.status)) {
                return await cached || response || Response.error();
            }
            return response;
        }));
        return;
    }

    event.respondWith(cached.then(async response => response || await network || Response.error()));
});
