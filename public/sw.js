// ============================================================
// 8BALL ARENA - SERVICE WORKER (2026-12-07)
// ============================================================
//
// What lets the site install as an app, and what makes it open
// fast the second time. Deliberately small, and careful about what
// it will not do:
//
//   pages        always from the network. A page is never served
//                from a cache, so a player can never be shown an old
//                build (or an old balance) after a deploy. Only when
//                the network fails is the offline page shown.
//   /assets/     the build's own hashed files: a cached copy is
//                always the right one, served cache-first.
//   design art,  /assets/design/, /sounds/ and /icons/ carry
//   sounds,      STABLE names (Step 223E): cache-first forever
//   icons        meant a replaced image never arrived. These
//                are stale-while-revalidate - instant from cache,
//                refreshed in the background for next time.
//                The cache is capped either way.
//   everything   left alone - no respondWith at all, so the browser
//   else         does exactly what it did before this file existed.
//                That includes every /api and /socket.io request,
//                /enter (the staging gate), /admin, anything that is
//                not a GET, and anything on another site.
//
// Nothing here reads or stores a token, a balance or a request
// body. Money is never cached.

const ASSET_CACHE = "arena-assets-v1";
const PAGE_CACHE = "arena-pages-v1";
// Step508: base = registration scope ("/" staging, "/play/" apex).
const BASE = (() => { try { return new URL(self.registration.scope).pathname; } catch { return "/"; } })();
const OFFLINE_URL = BASE + "offline.html";
// Step441E: the public legal pages are the one page a player
// may need with no network (and the install sheet links
// them). Network-first like every page, but the last copy
// actually seen is kept, so offline they open instead of
// the offline page. Nothing else is cached.
const LEGAL_URLS = [BASE + "terms.html", BASE + "privacy.html"];
const MAX_ASSETS = 80;

const KEEP = [ASSET_CACHE, PAGE_CACHE];

/**
 * What to do with a request: "page" (network, offline page if it
 * fails), "asset" (cache first) or "pass" (leave it to the browser).
 */
function routeFor(request, origin) {

    if (!request || request.method !== "GET") {
        return "pass";
    }

    let url;

    try {
        url = new URL(request.url);
    } catch {
        return "pass";
    }

    if (url.origin !== origin) {
        return "pass";
    }

    const rawPath = url.pathname;
    const path = BASE !== "/" && rawPath.startsWith(BASE)
        ? "/" + rawPath.slice(BASE.length) : rawPath;

    if (path === "/api" || path.startsWith("/api/") ||
        path === "/socket.io" || path.startsWith("/socket.io/") ||
        path.startsWith("/enter/") ||
        path === "/admin" || path.startsWith("/admin/") ||
        path === "/sw.js") {
        return "pass";
    }

    if (request.mode === "navigate") {
        return "page";
    }

    if (path.startsWith("/assets/design/") ||
        path.startsWith("/sounds/") ||
        path.startsWith("/social/") ||
        path.startsWith("/icons/")) {
        return "asset-revalidate";
    }

    if (path.startsWith("/assets/")) {
        return "asset";
    }

    return "pass";

}

async function pageFromNetwork(event) {

    const request = event.request;
    let path = "";
    try { path = new URL(request.url).pathname; } catch { /* */ }
    const legal = LEGAL_URLS.includes(path);

    try {
        // Started by the browser while this worker woke up
        // (navigation preload), so a page is never slower for
        // passing through here.
        const preloaded = await event.preloadResponse;
        const response = preloaded || await fetch(request);
        if (legal && response && response.status === 200 &&
                response.type === "basic") {
            const cache = await caches.open(PAGE_CACHE);
            event.waitUntil(
                cache.put(path, response.clone()).catch(() => {}));
        }
        return response;
    } catch {
        try {
            const cache = await caches.open(PAGE_CACHE);
            if (legal) {
                const kept = await cache.match(path);
                if (kept) return kept;
            }
            const offline = await cache.match(OFFLINE_URL);
            return offline || Response.error();
        } catch {
            return Response.error();
        }
    }

}

async function trim(cache) {

    const keys = await cache.keys();

    // Oldest first: cache.keys() returns them in insertion order.
    for (let i = 0; i < keys.length - MAX_ASSETS; i += 1) {
        await cache.delete(keys[i]);
    }

}

async function assetRevalidate(event) {

    const request = event.request;
    const cache = await caches.open(ASSET_CACHE);
    const hit = await cache.match(request);

    const refresh = fetch(request).then(async (response) => {
        if (response && response.status === 200 &&
                response.type === "basic") {
            // Step443E: a quota-full cache.put rejected the
            // whole refresh - with no cached copy the asset
            // failed even though the network had answered.
            try {
                await cache.put(request, response.clone());
                await trim(cache);
            } catch { /* serve the network copy anyway */ }
        }
        return response;
    });

    if (hit) {
        // Serve now, refresh for next time; a failed refresh
        // keeps the cached copy and stays silent.
        event.waitUntil(refresh.catch(() => {}));
        return hit;
    }

    return refresh;

}

async function assetFromCache(request) {

    const cache = await caches.open(ASSET_CACHE);
    const hit = await cache.match(request);

    if (hit) {
        return hit;
    }

    const response = await fetch(request);

    // Only whole, same-site, successful answers: never a partial
    // (206) range, an error page or an opaque cross-site reply.
    if (response && response.status === 200 && response.type === "basic") {
        try {
            await cache.put(request, response.clone());
            await trim(cache);
        } catch { /* quota: serve uncached, never fail */ }
    }

    return response;

}

self.addEventListener("install", (event) => {

    event.waitUntil(
        caches.open(PAGE_CACHE)
            .then(async (cache) => {
                // Step442E: addAll is all-or-nothing - one
                // legal page failing (partial deploy) killed
                // the whole worker install, offline page and
                // installability included. Offline is the
                // must-have; legal copies are best-effort
                // (refreshed on each online view anyway).
                await cache.add(new Request(OFFLINE_URL,
                    { cache: "reload" }));
                await Promise.allSettled(LEGAL_URLS.map(
                    (url) => cache.add(new Request(url,
                        { cache: "reload" }))));
            })
            .then(() => self.skipWaiting())
    );

});

self.addEventListener("activate", (event) => {

    // Only this worker's own caches, by their prefix: anything else
    // the origin keeps is not ours to touch.
    event.waitUntil(
        Promise.resolve(self.registration && self.registration.navigationPreload
            ? self.registration.navigationPreload.enable().catch(() => {})
            : null)
            .then(() => caches.keys())
            .then((keys) => Promise.all(keys
                .filter((key) => key.startsWith("arena-") && !KEEP.includes(key))
                .map((key) => caches.delete(key))))
            .then(() => self.clients.claim())
    );

});

self.addEventListener("fetch", (event) => {

    const route = routeFor(event.request, self.location.origin);

    if (route === "page") {
        event.respondWith(pageFromNetwork(event));
    } else if (route === "asset") {
        event.respondWith(assetFromCache(event.request));
    } else if (route === "asset-revalidate") {
        event.respondWith(assetRevalidate(event));
    }

});
