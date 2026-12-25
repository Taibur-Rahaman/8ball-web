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
const OFFLINE_URL = "/offline.html";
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

    const path = url.pathname;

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

    try {
        // Started by the browser while this worker woke up
        // (navigation preload), so a page is never slower for
        // passing through here.
        const preloaded = await event.preloadResponse;
        return preloaded || await fetch(request);
    } catch {
        const cache = await caches.open(PAGE_CACHE);
        const offline = await cache.match(OFFLINE_URL);
        return offline || Response.error();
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
            await cache.put(request, response.clone());
            await trim(cache);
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
        await cache.put(request, response.clone());
        await trim(cache);
    }

    return response;

}

self.addEventListener("install", (event) => {

    event.waitUntil(
        caches.open(PAGE_CACHE)
            .then((cache) => cache.add(new Request(OFFLINE_URL, { cache: "reload" })))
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
