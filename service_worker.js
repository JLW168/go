/**
 * Smart HR Management System - Service Worker (0ms Phase 5C)
 * Configured for GitHub (hr.html) + Cloudflare Pages (jlwapp.us/hr)
 *
 * Strategy:
 *  - HR App Shell (/hr, /hr.html, /manifest.json) & Core CDN Libraries: Stale-While-Revalidate (0ms repeat boots)
 *  - Firestore, Firebase Auth, Non-GET, & Other Domain Routes: Network-Only Bypass
 */

const CACHE_VERSION = 'hr-app-shell-v5c-hr';
const CDN_CACHE_NAME = 'hr-cdn-assets-v5c';
const ACTIVE_CACHES = [CACHE_VERSION, CDN_CACHE_NAME];

// Core HR app shell files to pre-cache on install
const APP_SHELL_URLS = [
    './hr',
    './hr.html',
    './manifest.json'
];

// Core CDN hosts used by hr.html (React, Tailwind, Firebase v11 SDK, idb-keyval, Fonts, Icons)
const CDN_HOSTS = new Set([
    'cdnjs.cloudflare.com',
    'cdn.tailwindcss.com',
    'www.gstatic.com',
    'cdn.jsdelivr.net',
    'fonts.googleapis.com',
    'fonts.gstatic.com',
    'unpkg.com'
]);

// Live Firebase/Google API hosts that must NEVER be intercepted or cached by the Service Worker
const BYPASS_HOSTS = new Set([
    'firestore.googleapis.com',
    'identitytoolkit.googleapis.com',
    'securetoken.googleapis.com',
    'firebaseinstallations.googleapis.com',
    'www.googleapis.com'
]);

// Helper: Check if a same-origin path belongs to the HR app
function isHrAppShellPath(pathname) {
    return (
        pathname === '/hr' ||
        pathname === '/hr/' ||
        pathname === '/hr.html' ||
        pathname === '/manifest.json' ||
        pathname.endsWith('/hr.html') ||
        pathname.endsWith('/manifest.json')
    );
}

// Helper: Stale-While-Revalidate with safe cache updates
async function staleWhileRevalidate(request, cacheName, fallbackUrls = []) {
    const cache = await caches.open(cacheName);
    const cachedResponse = await cache.match(request);

    const networkPromise = fetch(request)
        .then((networkResponse) => {
            // Cache valid same-origin (200) or CORS/opaque CDN responses
            if (networkResponse && (networkResponse.status === 200 || networkResponse.type === 'opaque')) {
                cache.put(request, networkResponse.clone()).catch(() => {});
            }
            return networkResponse;
        })
        .catch(() => null);

    // Return cached response immediately (0ms) while refreshing in the background
    if (cachedResponse) {
        return cachedResponse;
    }

    const networkResponse = await networkPromise;
    if (networkResponse) {
        return networkResponse;
    }

    // Offline fallback for navigation requests
    for (const fallbackUrl of fallbackUrls) {
        const fallback = await cache.match(fallbackUrl);
        if (fallback) return fallback;
    }

    return new Response('Offline', { status: 503, statusText: 'Offline' });
}

// 1. INSTALL: Pre-cache HR app shell safely (won't fail if a single route redirects)
self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_VERSION).then(async (cache) => {
            await Promise.allSettled(
                APP_SHELL_URLS.map((url) =>
                    fetch(url, { cache: 'reload' })
                        .then((res) => {
                            if (res && res.ok) return cache.put(url, res);
                        })
                        .catch(() => {})
                )
            );
        })
    );
    self.skipWaiting();
});

// 2. ACTIVATE: Clean up old cache versions and take control immediately
self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((cacheNames) =>
            Promise.all(
                cacheNames
                    .filter((name) => !ACTIVE_CACHES.includes(name))
                    .map((name) => caches.delete(name))
            )
        ).then(() => self.clients.claim())
    );
});

// 3. FETCH: Stale-While-Revalidate for HR App Shell + Core CDNs; bypass Firebase & other routes
self.addEventListener('fetch', (event) => {
    const { request } = event;

    // Never intercept non-GET requests (POST/PUT/DELETE)
    if (request.method !== 'GET') return;

    const url = new URL(request.url);

    // Always bypass live Firestore & Firebase Auth APIs
    if (BYPASS_HOSTS.has(url.hostname)) return;

    // Never cache the service worker script itself
    if (url.origin === self.location.origin && url.pathname.endsWith('service-worker.js')) return;

    // Same-origin HR app shell (/hr, /hr.html, /manifest.json)
    if (url.origin === self.location.origin) {
        if (isHrAppShellPath(url.pathname)) {
            event.respondWith(
                staleWhileRevalidate(request, CACHE_VERSION, ['./hr', './hr.html'])
            );
        }
        return;
    }

    // Core CDN libraries (React, Tailwind, Firebase v11, idb-keyval, Fonts, Icons)
    if (CDN_HOSTS.has(url.hostname)) {
        event.respondWith(staleWhileRevalidate(request, CDN_CACHE_NAME));
    }
});

// 4. MESSAGE: Support instant activation from the in-app "Check for Updates" button
self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
});