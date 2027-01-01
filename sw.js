/* ============================================================================
 * JLW CashFlow Manager — Same-Origin Service Worker (Phase 5A)
 * Scope: https://jlwapp.us/
 * ============================================================================ */
 
const SW_VERSION = 'jlw-cf-v1';
const SHELL_CACHE = `jlw-cf-shell-${SW_VERSION}`;
const ASSET_CACHE = `jlw-cf-assets-${SW_VERSION}`;
const VALID_CACHES = [SHELL_CACHE, ASSET_CACHE];
 
// App shell paths served with Stale-While-Revalidate + background update detection
const APP_SHELL_PATHS = new Set([
    '/cf',
    '/cf.html',
    '/cf-manifest.webmanifest'
]);
// JLW App Center (index.html): opened from the saved copy at once, renewed in the background
const CENTER_PATH = new URL('./', self.registration.scope).pathname;
const isCenter = (url) => url.origin === self.location.origin && (url.pathname === CENTER_PATH || url.pathname === CENTER_PATH + 'index.html');
 
async function handleCenterRequest(event) {
    const cache = await caches.open(SHELL_CACHE);
    const cached = await cache.match(CENTER_PATH);
    const before = cached ? cached.clone() : null; // the page uses up 'cached' itself
    const update = (async () => {
        try {
            const fresh = await fetch(CENTER_PATH, { cache: 'no-cache' });
            if (!fresh || fresh.status !== 200 || fresh.redirected) return fresh || null;
            const changed = before ? (await before.text()) !== (await fresh.clone().text()) : false;
            await cache.put(CENTER_PATH, fresh.clone());
            if (changed) {
                // The page that is just opening may need a moment before it can receive the message
                for (let i = 0; i < 50; i++) {
                    if (!event.resultingClientId || await self.clients.get(event.resultingClientId)) break;
                    await new Promise((done) => setTimeout(done, 100));
                }
                const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
                pages.forEach((page) => page.postMessage({ type: 'JLW_CENTER_UPDATED' }));
            }
            return fresh;
        } catch (err) {
            return null;
        }
    })();
    if (cached) {
        event.waitUntil(update);
        return cached;
    }
    return (await update) || new Response('Offline. Please connect to the internet and open the App Center again.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
 
// Core files pre-warmed on install (fault-tolerant via Promise.allSettled)
const PRECACHE_SHELL = [
    '/cf',
    '/cf-manifest.webmanifest'
];
 
const PRECACHE_ASSETS = [
    '/cf-icon-180.png',
    '/cf-icon-512.png',
    'https://cdnjs.cloudflare.com/ajax/libs/react/18.3.1/umd/react.production.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/react-dom/18.3.1/umd/react-dom.production.min.js',
    'https://www.gstatic.com/firebasejs/9.6.10/firebase-app.js',
    'https://www.gstatic.com/firebasejs/9.6.10/firebase-firestore.js',
    'https://www.gstatic.com/firebasejs/9.6.10/firebase-auth.js'
];
 
// STRICT NETWORK-ONLY BYPASS: Never intercept Auth, Firestore, Storage, or Webhooks
const NETWORK_ONLY_HOSTS = new Set([
    'firestore.googleapis.com',
    'identitytoolkit.googleapis.com',
    'securetoken.googleapis.com',
    'firebase.googleapis.com',
    'firebaseinstallations.googleapis.com',
    'firebasestorage.googleapis.com',
    'apis.google.com',
    'accounts.google.com',
    'hook.eu2.make.com'
]);
 
// Immutable/versioned third-party assets safe for Cache-First
const CACHE_FIRST_HOSTS = new Set([
    'cdnjs.cloudflare.com',
    'fonts.gstatic.com',
    'cdn.sheetjs.com',
    'unpkg.com'
]);
 
// Dynamic third-party stylesheets/scripts best served Stale-While-Revalidate
const SWR_EXTERNAL_HOSTS = new Set([
    'cdn.tailwindcss.com',
    'fonts.googleapis.com'
]);
 
// ----------------------------------------------------------------------------
// 1. INSTALL — Pre-warm app shell & core pinned libraries safely
// ----------------------------------------------------------------------------
self.addEventListener('install', (event) => {
    event.waitUntil((async () => {
        const shellCache = await caches.open(SHELL_CACHE);
        await Promise.allSettled(
            PRECACHE_SHELL.map(async (url) => {
                try {
                    const res = await fetch(url, { cache: 'no-cache' });
                    if (res && res.ok && !res.redirected) {
                        await shellCache.put(url, res);
                    }
                } catch (err) {
                    // Ignore individual warm-up misses so install never aborts
                }
            })
        );
 
        try {
            const center = await fetch(CENTER_PATH, { cache: 'no-cache' });
            if (center.ok && !center.redirected) await shellCache.put(CENTER_PATH, center);
        } catch (err) {
            // Saved on the next visit instead
        }
 
        const assetCache = await caches.open(ASSET_CACHE);
        await Promise.allSettled(
            PRECACHE_ASSETS.map(async (url) => {
                try {
                    const req = new Request(url, { mode: url.startsWith('http') ? 'cors' : 'same-origin' });
                    const res = await fetch(req);
                    if (res && res.ok) {
                        await assetCache.put(url, res);
                    }
                } catch (err) {
                    // Icons or CDN scripts can still populate lazily on first fetch
                }
            })
        );
    })());
});
 
// ----------------------------------------------------------------------------
// 2. ACTIVATE — Prune old cache versions & take control cleanly
// ----------------------------------------------------------------------------
self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        const keys = await caches.keys();
        await Promise.all(
            keys
                .filter((key) => key.startsWith('jlw-cf-') && !VALID_CACHES.includes(key))
                .map((key) => caches.delete(key))
        );
        await self.clients.claim();
    })());
});
 
// ----------------------------------------------------------------------------
// 3. HELPERS — Safe response caching & background update notifications
// ----------------------------------------------------------------------------
function isCacheableResponse(res, allowOpaque) {
    if (!res) return false;
    if (res.status === 200) return true;
    if (allowOpaque && res.type === 'opaque') return true;
    return false;
}
 
async function notifyClientsAppUpdated(updatedPath) {
    try {
        const windowClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const client of windowClients) {
            client.postMessage({
                type: 'JLW_APP_UPDATED',
                path: updatedPath,
                version: SW_VERSION
            });
        }
    } catch (e) {}
}
 
async function hasResponseChanged(oldRes, newRes) {
    if (!oldRes || !newRes) return false;
    try {
        const oldEtag = oldRes.headers.get('etag');
        const newEtag = newRes.headers.get('etag');
        if (oldEtag && newEtag) return oldEtag !== newEtag;
 
        const oldMod = oldRes.headers.get('last-modified');
        const newMod = newRes.headers.get('last-modified');
        if (oldMod && newMod) return oldMod !== newMod;
 
        const [oldText, newText] = await Promise.all([
            oldRes.clone().text(),
            newRes.clone().text()
        ]);
        return oldText !== newText;
    } catch (e) {
        return false;
    }
}
 
async function handleAppShellRequest(request, url, event) {
    const cacheKey = url.pathname;
    const cache = await caches.open(SHELL_CACHE);
    const cached = await cache.match(cacheKey);
 
    const networkUpdate = (async () => {
        try {
            const fresh = await fetch(request, { cache: 'no-cache' });
            if (fresh && fresh.status === 200 && !fresh.redirected) {
                const changed = cached ? await hasResponseChanged(cached, fresh) : false;
                await cache.put(cacheKey, fresh.clone());
                // Notify open tabs when a new cf.html is pushed to GitHub
                if (changed && (cacheKey === '/cf' || cacheKey === '/cf.html')) {
                    await notifyClientsAppUpdated(cacheKey);
                }
                return fresh;
            }
            return fresh;
        } catch (err) {
            return null;
        }
    })();
 
    if (cached) {
        // Instant 0ms shell from cache; refresh quietly in background
        event.waitUntil(networkUpdate);
        return cached;
    }
 
    // Cold first load: wait for network, fallback to cached /cf if offline
    const fresh = await networkUpdate;
    if (fresh) return fresh;
    return (await cache.match('/cf')) || new Response('Offline — please reconnect to load CashFlow Manager.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
}
 
async function handleCacheFirst(request, allowOpaque) {
    const cache = await caches.open(ASSET_CACHE);
    const cached = await cache.match(request);
    // A copy saved by an app that did not ask for a checkable file ('opaque') is refused by pages that do check it
    // (the icons of HR and the App Center disappeared after SLR was opened). Then load it again and keep the better copy.
    if (cached && !(cached.type === 'opaque' && request.mode === 'cors')) return cached;
 
    const fresh = await fetch(request);
    if (isCacheableResponse(fresh, allowOpaque)) {
        try {
            await cache.put(request, fresh.clone());
        } catch (e) {}
    }
    return fresh;
}
 
async function handleStaleWhileRevalidate(request, event, allowOpaque) {
    const cache = await caches.open(ASSET_CACHE);
    const cached = await cache.match(request);
 
    const networkPromise = fetch(request)
        .then(async (fresh) => {
            if (isCacheableResponse(fresh, allowOpaque)) {
                try {
                    await cache.put(request, fresh.clone());
                } catch (e) {}
            }
            return fresh;
        })
        .catch(() => null);
 
    if (cached) {
        event.waitUntil(networkPromise);
        return cached;
    }
    return (await networkPromise) || fetch(request);
}
 
// ----------------------------------------------------------------------------
// 4. FETCH ROUTER
// ----------------------------------------------------------------------------
self.addEventListener('fetch', (event) => {
    const request = event.request;
 
    // Only handle GET requests
    if (request.method !== 'GET') return;
 
    // Never intercept authenticated API requests
    if (request.headers && request.headers.has('Authorization')) return;
 
    let url;
    try {
        url = new URL(request.url);
    } catch (e) {
        return;
    }
 
    // Ignore non-HTTP(S) schemes (data:, blob:, chrome-extension:)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
 
    // Explicit bypass query flag for debugging
    if (url.searchParams.has('no-sw')) return;
 
    // Strict Network-Only bypass for Firebase Auth, Firestore, Storage & Webhooks
    if (NETWORK_ONLY_HOSTS.has(url.hostname)) return;
 
    // Never cache sw.js itself
    if (url.origin === self.location.origin && url.pathname === '/sw.js') return;
 
    // Same-origin handling
    if (url.origin === self.location.origin) {
        // Never intercept Firebase reserved paths
        if (url.pathname.startsWith('/__/')) return;
 
        // JLW App Center
        if (request.mode === 'navigate' && isCenter(url)) {
            event.respondWith(handleCenterRequest(event));
            return;
        }
 
        // App shell (/cf, /cf.html, /cf-manifest.webmanifest)
        if (APP_SHELL_PATHS.has(url.pathname) || (request.mode === 'navigate' && url.pathname.startsWith('/cf'))) {
            event.respondWith(handleAppShellRequest(request, url, event));
            return;
        }
 
        // Static PWA PNG icons -> Cache-First
        if (/^\/cf-icon-\d+\.png$/i.test(url.pathname)) {
            event.respondWith(handleCacheFirst(request, false));
            return;
        }
 
        return;
    }
 
    // Pinned Firebase v9 SDK ES modules on gstatic.com -> Cache-First
    if (url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/')) {
        event.respondWith(handleCacheFirst(request, false));
        return;
    }
 
    // Pinned CDN libraries & immutable font files -> Cache-First
    if (CACHE_FIRST_HOSTS.has(url.hostname)) {
        event.respondWith(handleCacheFirst(request, true));
        return;
    }
 
    // Dynamic Tailwind Play CDN & Google Fonts CSS -> Stale-While-Revalidate
    if (SWR_EXTERNAL_HOSTS.has(url.hostname)) {
        event.respondWith(handleStaleWhileRevalidate(request, event, true));
        return;
    }
});
 
// ----------------------------------------------------------------------------
// 5. MESSAGE CONTROLS — Supports Phases 5B, 5C & 5D (Update + Diagnostics)
// ----------------------------------------------------------------------------
self.addEventListener('message', (event) => {
    const data = event.data || {};
    const reply = (payload) => {
        if (event.ports && event.ports[0]) {
            event.ports[0].postMessage(payload);
        } else if (event.source && typeof event.source.postMessage === 'function') {
            event.source.postMessage(payload);
        }
    };
 
    if (data.type === 'SKIP_WAITING') {
        self.skipWaiting();
        return;
    }
 
    if (data.type === 'GET_SW_INFO') {
        event.waitUntil((async () => {
            try {
                const names = await caches.keys();
                const jlwNames = names.filter((n) => n.startsWith('jlw-cf-'));
                const details = [];
                let totalCached = 0;
                for (const name of jlwNames) {
                    const cache = await caches.open(name);
                    const keys = await cache.keys();
                    totalCached += keys.length;
                    details.push({ name, count: keys.length });
                }
                reply({
                    type: 'SW_INFO',
                    version: SW_VERSION,
                    caches: details,
                    totalCached
                });
            } catch (err) {
                reply({ type: 'SW_INFO', version: SW_VERSION, caches: [], totalCached: 0 });
            }
        })());
        return;
    }
 
    if (data.type === 'CLEAR_SW_CACHE') {
        event.waitUntil((async () => {
            try {
                const names = await caches.keys();
                await Promise.all(
                    names
                        .filter((n) => n.startsWith('jlw-cf-'))
                        .map((n) => caches.delete(n))
                );
                reply({ type: 'SW_CACHE_CLEARED', cleared: true });
            } catch (err) {
                reply({ type: 'SW_CACHE_CLEARED', cleared: false });
            }
        })());
    }
});
 
