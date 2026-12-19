/**
 * CashFlow Manager - Lightweight PWA Service Worker (Phase 3)
 * - Enables standalone PWA installation on Android Chrome & Edge
 * - Caches static CDN libraries (React, ReactDOM, Babel, Tailwind, Fonts) for instant repeat boots
 * - Bypasses all Firebase / Firestore / Auth network traffic to keep realtime sync untouched
 */

const CACHE_VERSION = 'jlw-cf-v1';
const CDN_HOSTS = [
    'cdnjs.cloudflare.com',
    'cdn.tailwindcss.com',
    'fonts.googleapis.com',
    'fonts.gstatic.com'
];

// Never intercept Firebase or Google API traffic
const BYPASS_HOSTS = [
    'firestore.googleapis.com',
    'identitytoolkit.googleapis.com',
    'securetoken.googleapis.com',
    'firebaseinstallations.googleapis.com',
    'www.gstatic.com'
];

// Install: activate immediately without waiting for old tabs to close
self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_VERSION)
            .then((cache) => cache.addAll(['./cf-manifest.json', './cf-icon.svg']).catch(() => {}))
            .then(() => self.skipWaiting())
    );
});

// Activate: remove outdated cache buckets and take control of open clients
self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(
                keys.filter((key) => key !== CACHE_VERSION).map((key) => caches.delete(key))
            ))
            .then(() => self.clients.claim())
    );
});

// Fetch: Network-First for HTML navigation, Stale-While-Revalidate for CDN libraries
self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;

    const url = new URL(req.url);

    // 1. Always bypass Firebase / Firestore / Auth requests
    if (BYPASS_HOSTS.some((host) => url.hostname.includes(host))) {
        return;
    }

    // 2. HTML page navigations: Network-First (always gets latest GitHub deploy, falls back to cache offline)
    if (req.mode === 'navigate') {
        event.respondWith(
            fetch(req)
                .then((networkRes) => {
                    if (networkRes && networkRes.ok) {
                        const copy = networkRes.clone();
                        caches.open(CACHE_VERSION).then((cache) => cache.put(req, copy));
                    }
                    return networkRes;
                })
                .catch(() => caches.match(req))
        );
        return;
    }

    // 3. Static CDN assets & same-origin manifest/icons: Stale-While-Revalidate (instant boot)
    const isCdnAsset = CDN_HOSTS.includes(url.hostname);
    const isSameOriginStatic = url.origin === self.location.origin &&
        (url.pathname.endsWith('.json') || url.pathname.endsWith('.svg') || url.pathname.endsWith('.png'));

    if (isCdnAsset || isSameOriginStatic) {
        event.respondWith(
            caches.open(CACHE_VERSION).then((cache) =>
                cache.match(req).then((cachedRes) => {
                    const fetchPromise = fetch(req)
                        .then((networkRes) => {
                            if (networkRes && (networkRes.ok || networkRes.type === 'opaque')) {
                                cache.put(req, networkRes.clone());
                            }
                            return networkRes;
                        })
                        .catch(() => cachedRes);

                    return cachedRes || fetchPromise;
                })
            )
        );
    }
});
