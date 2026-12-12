/* ============================================
   Service Worker — SecureVault PWA
   ============================================ */

const CACHE_NAME = 'piyh-v4';
const ASSETS_TO_CACHE = [
    './',
    './index.html',
    './css/style.css?v=4',
    './js/app.js?v=4',
    './js/auth.js?v=4',
    './js/crypto.js?v=4',
    './js/gsheets.js?v=4',
    './js/password-gen.js?v=4',
    './js/utils.js?v=4',
    './js/i18n.js?v=4',
    './manifest.json?v=4',
];

// Install — fetch fresh assets (bypassing HTTP cache) and cache them
self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then(async (cache) => {
            await Promise.all(
                ASSETS_TO_CACHE.map(async (url) => {
                    const response = await fetch(url, { cache: 'reload' });
                    if (!response.ok) {
                        throw new Error(`Failed to cache ${url}: ${response.status}`);
                    }
                    await cache.put(url, response);
                })
            );
        })
    );
    self.skipWaiting();
});

// Activate — clean old caches
self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) => {
            return Promise.all(
                keys
                    .filter((key) => key !== CACHE_NAME)
                    .map((key) => caches.delete(key))
            );
        })
    );
    self.clients.claim();
});

// Fetch — revalidate with network first, cache fallback
self.addEventListener('fetch', (event) => {
    // Skip non-GET and external API requests
    if (event.request.method !== 'GET') return;
    if (event.request.url.includes('googleapis.com')) return;
    if (event.request.url.includes('accounts.google.com')) return;
    if (event.request.url.includes('fonts.googleapis.com')) return;
    if (event.request.url.includes('fonts.gstatic.com')) return;

    event.respondWith(
        fetch(event.request, { cache: 'no-cache' })
            .then((response) => {
                // Cache successful responses
                if (response.ok) {
                    const clone = response.clone();
                    caches.open(CACHE_NAME).then((cache) => {
                        cache.put(event.request, clone);
                    });
                }
                return response;
            })
            .catch(() => {
                // Fallback to cache
                return caches.match(event.request);
            })
    );
});
