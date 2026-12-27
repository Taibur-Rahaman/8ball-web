// ============================================================
// THE SERVICE WORKER (2026-12-07)
// ============================================================
//
// public/sw.js makes the site installable and quick to open again.
// It runs in front of every request the app makes, so these checks
// hold it to the little it is allowed to do:
//
//   A  it never touches the API, the socket, the staging gate, the
//      admin page, a non-GET or another site: no respondWith at all
//   B  pages always come from the network - never from a cache - and
//      only a failed network gets the offline page
//   C  the build's hashed files are cached on first use, served from
//      the cache after, and only whole, same-site, 200 answers are
//      kept; the cache is capped
//   D  install keeps the offline page; activate clears only its own
//      old caches and takes over open pages
//
// The worker file is run as it is, in a sandbox with a fake browser
// (caches, fetch, Request, Response), so what is tested is the file
// that ships.
//
// Run: node src/game3d/tests/ServiceWorkerTest.js

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SW = fs.readFileSync(path.join(HERE, "../../../public/sw.js"), "utf8");
const OFFLINE = path.join(HERE, "../../../public/offline.html");
const ORIGIN = "https://arena.test";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

// ---- a small fake browser ----

class FakeResponse {
    constructor(body = "", { status = 200, type = "basic", url = "" } = {}) {
        this.body = body;
        this.status = status;
        this.type = type;
        this.url = url;
        this.ok = status >= 200 && status < 300;
    }
    clone() {
        return new FakeResponse(this.body, this);
    }
    static error() {
        return new FakeResponse("", { status: 0, type: "error" });
    }
}

class FakeRequest {
    constructor(url, { method = "GET", mode = "cors" } = {}) {
        this.url = new URL(url, ORIGIN).href;
        this.method = method;
        this.mode = mode;
    }
}

function makeBrowser() {

    const stores = new Map();
    const fetches = [];
    let network = (request) => new FakeResponse(`body of ${request.url}`, { url: request.url });

    const keyOf = (req) => (typeof req === "string" ? new URL(req, ORIGIN).href : req.url);

    function cache(name) {
        if (!stores.has(name)) stores.set(name, new Map());
        const store = stores.get(name);
        return {
            async match(req) { return store.get(keyOf(req)); },
            async put(req, res) { store.delete(keyOf(req)); store.set(keyOf(req), res); },
            async add(req) {
                const res = await fakeFetch(req);
                store.set(keyOf(req), res);
            },
            async addAll(reqs) {
                for (const req of reqs) await this.add(req);
            },
            async keys() { return [...store.keys()].map((url) => new FakeRequest(url)); },
            async delete(req) { return store.delete(keyOf(req)); }
        };
    }

    async function fakeFetch(req) {
        const request = typeof req === "string" ? new FakeRequest(req) : req;
        fetches.push(request.url);
        return network(request);
    }

    const listeners = {};
    const state = { skipped: false, claimed: false, preload: false };

    const self = {
        location: { origin: ORIGIN },
        addEventListener(type, fn) { listeners[type] = fn; },
        skipWaiting() { state.skipped = true; return Promise.resolve(); },
        clients: { claim() { state.claimed = true; return Promise.resolve(); } },
        registration: { navigationPreload: { enable() { state.preload = true; return Promise.resolve(); } } }
    };

    const caches = {
        async open(name) { return cache(name); },
        async keys() { return [...stores.keys()]; },
        async delete(name) { return stores.delete(name); }
    };

    const context = vm.createContext({
        self, caches, fetch: fakeFetch, Request: FakeRequest, Response: FakeResponse,
        URL, Promise, console
    });

    vm.runInContext(SW, context, { filename: "sw.js" });

    return {
        listeners, stores, fetches, state, caches,
        setNetwork(fn) { network = fn; },
        async fire(type, extra = {}) {
            const event = {
                ...extra,
                waited: null,
                responded: null,
                waitUntil(p) { this.waited = p; },
                respondWith(p) { this.responded = p; }
            };
            listeners[type](event);
            if (event.waited) await event.waited;
            return event;
        }
    };

}

async function request(browser, url, init = {}, preloadResponse = Promise.resolve(undefined)) {
    const event = await browser.fire("fetch", { request: new FakeRequest(url, init), preloadResponse });
    return { handled: event.responded !== null, response: event.responded ? await event.responded : null };
}

console.log("\nTHE SERVICE WORKER\n");

// ============================================================
section("A. what it never touches");
// ============================================================

{
    const browser = makeBrowser();
    const untouched = [
        ["/api/wallet/me", {}],
        ["/api", {}],
        ["/socket.io/?EIO=4&transport=polling", {}],
        ["/enter/abc123", { mode: "navigate" }],
        ["/admin/", { mode: "navigate" }],
        ["/", { method: "POST", mode: "navigate" }],
        ["/assets/app-abc.js", { method: "POST" }],
        ["https://fonts.googleapis.com/css2?family=X", {}],
        ["/sw.js", {}],
        ["/favicon.svg", {}]
    ];
    const handled = [];
    for (const [url, init] of untouched) {
        if ((await request(browser, url, init)).handled) handled.push(url);
    }

    check("A1 the API, the socket, the gate, admin, POSTs, other sites and the worker itself " +
        "are left to the browser", handled.length === 0, handled.join(" "));
}

// ============================================================
section("B. pages");
// ============================================================

{
    const browser = makeBrowser();
    await browser.fire("install");
    browser.fetches.length = 0;

    const page = await request(browser, "/", { mode: "navigate" });
    const pages = [...(browser.stores.get("arena-pages-v1") || new Map()).keys()];

    check("B1 a page comes from the network", page.handled &&
        browser.fetches.includes(`${ORIGIN}/`) && /body of/.test(page.response.body));

    // Step441E: offline + the two public legal pages are
    // kept (legal network-first, last-seen copy offline);
    // the app page itself is still never cached.
    check("B2 and is never cached (only offline + legal pages are kept)",
        pages.length === 3 && pages.includes(`${ORIGIN}/offline.html`) &&
        pages.includes(`${ORIGIN}/terms.html`) &&
        pages.includes(`${ORIGIN}/privacy.html`) &&
        !pages.includes(`${ORIGIN}/`), pages.join(" "));

    browser.fetches.length = 0;
    const preloaded = await request(browser, "/", { mode: "navigate" },
        Promise.resolve(new FakeResponse("preloaded")));

    check("B3 a page the browser already started fetching is used, not fetched twice",
        preloaded.response.body === "preloaded" && browser.fetches.length === 0);

    browser.setNetwork(() => { throw new TypeError("Failed to fetch"); });
    const offline = await request(browser, "/", { mode: "navigate" });

    check("B4 with no network, the offline page", offline.response &&
        /offline\.html/.test(offline.response.url || offline.response.body));

    const legalOffline = await request(browser, "/terms.html", { mode: "navigate" });
    check("B4b with no network, the kept legal page (not the offline page)",
        legalOffline.response &&
        /terms\.html/.test(legalOffline.response.body));

    browser.setNetwork((r) => new FakeResponse("", { status: 403, url: r.url }));
    const gated = await request(browser, "/", { mode: "navigate" });

    check("B5 a refusal from the server (the staging gate) is passed on as it is",
        gated.response.status === 403);

    const offlineHtml = fs.readFileSync(OFFLINE, "utf8");

    check("B6 the offline page stands alone: no script, no outside file",
        !/<script/i.test(offlineHtml) && !/\bsrc=|<link[^>]+href=/i.test(offlineHtml) &&
        /href="\/"/.test(offlineHtml));
}

// ============================================================
section("C. the build's files");
// ============================================================

{
    const browser = makeBrowser();
    const first = await request(browser, "/assets/main-abc123.js");
    const fetchedOnce = browser.fetches.filter((u) => u.endsWith("main-abc123.js")).length;
    const second = await request(browser, "/assets/main-abc123.js");
    const fetchedAfter = browser.fetches.filter((u) => u.endsWith("main-abc123.js")).length;

    check("C1 cached on first use and served from the cache after",
        first.handled && second.handled && fetchedOnce === 1 && fetchedAfter === 1 &&
        second.response.body === first.response.body);

    browser.setNetwork((r) => new FakeResponse("missing", { status: 404, url: r.url }));
    await request(browser, "/assets/gone-1.js");
    browser.setNetwork((r) => new FakeResponse("part", { status: 206, url: r.url }));
    await request(browser, "/sounds/table-sounds-v1.mp3");
    browser.setNetwork((r) => new FakeResponse("", { status: 200, type: "opaque", url: r.url }));
    await request(browser, "/icons/icon-192.png");
    const kept = [...browser.stores.get("arena-assets-v1").keys()];

    check("C2 errors, partial answers and opaque answers are not kept",
        kept.length === 1 && kept[0].endsWith("main-abc123.js"), kept.join(" "));

    browser.setNetwork((r) => new FakeResponse("x", { url: r.url }));
    for (let i = 0; i < 90; i += 1) {
        await request(browser, `/assets/chunk-${i}.js`);
    }
    const store = browser.stores.get("arena-assets-v1");

    check("C3 the cache is capped at 80 files, the oldest going first",
        store.size === 80 && !store.has(`${ORIGIN}/assets/main-abc123.js`) &&
        store.has(`${ORIGIN}/assets/chunk-89.js`), String(store.size));
}

// ============================================================
section("D. install and activate");
// ============================================================

{
    const browser = makeBrowser();
    await browser.fire("install");

    check("D1 install keeps the offline page and takes over straight away",
        browser.stores.get("arena-pages-v1").has(`${ORIGIN}/offline.html`) &&
        browser.state.skipped);

    await (await browser.caches.open("arena-assets-v0")).put("/assets/old.js", new FakeResponse("old"));
    await (await browser.caches.open("someone-elses-cache")).put("/x", new FakeResponse("x"));
    await browser.fire("activate");
    const names = await browser.caches.keys();

    check("D2 activate removes its own old caches and nothing else",
        !names.includes("arena-assets-v0") && names.includes("someone-elses-cache") &&
        names.includes("arena-pages-v1"), names.join(" "));

    check("D3 and takes over the open pages, with navigation preload on",
        browser.state.claimed && browser.state.preload);
}

// ============================================================
section("E. nothing about money");
// ============================================================

{
    const code = SW.replace(/\/\/.*$/gm, "");

    check("E1 the worker reads no token, cookie, body or storage",
        !/localStorage|indexedDB|document\.cookie|Authorization|\.json\(\)|\.text\(\)|request\.body/i
            .test(code));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
