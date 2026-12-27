// ============================================================
// PLAY IT AS AN APP (2026-12-07)
// ============================================================
//
// Everything that makes the site installable, apart from the
// service worker itself (src/game3d/tests/ServiceWorkerTest.js):
//
//   A  Android and desktop Chrome: the card waits for the browser's
//      own offer, and INSTALL plays exactly that
//   B  iPhone and iPad: the card says where Add to Home Screen is
//   C  already running as an app: no card at all
//   D  "Not now" and the close button: away for 14 days, then back
//   E  storage that throws, a browser with nothing (the server):
//      nothing breaks
//   F  the card sends nothing anywhere and talks no money
//   G  the slot at the top of the lobby
//   H  registering the worker: production only, after load
//   I  the manifest, the icons and the page head agree
//   J  main3d wires it once
//
// Run: node src/game3d/ui/tests/InstallAppTest.js

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import InstallPrompt, {
    INSTALL_COPY, INSTALL_SNOOZE_DAYS, runningAsApp, isAppleMobile
} from "../InstallPrompt.js";
import LobbyView from "../LobbyView.js";
import { registerServiceWorker } from "../../pwa/registerServiceWorker.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "../../../..");

let passed = 0;
let failed = 0;

const real = { log: console.log, warn: console.warn };

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        real.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        real.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

function section(t) {
    real.log(`\n  -- ${t} --`);
}

// ---- a small stand-in for the browser ----

function makeNode(tag) {
    return {
        tagName: String(tag).toUpperCase(),
        className: "",
        textContent: "",
        children: [],
        attrs: {},
        listeners: {},
        style: {},
        value: "",
        disabled: false,
        type: "",
        setAttribute(k, v) { this.attrs[k] = String(v); },
        appendChild(c) { this.children.push(c); return c; },
        append(...c) { this.children.push(...c); },
        addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
        removeEventListener(ev, fn) {
            this.listeners[ev] = (this.listeners[ev] || []).filter((f) => f !== fn);
        },
        click() {
            return (this.listeners.click || []).map((fn) => fn({}));
        }
    };
}

function makeDocument() {
    return {
        head: makeNode("head"),
        byId: new Map(),
        createElement: (tag) => makeNode(tag),
        getElementById(id) { return this.byId.get(id) || null; }
    };
}

function walk(node, fn) {
    fn(node);
    for (const child of node.children || []) walk(child, fn);
}

function find(root, className) {
    let hit = null;
    walk(root, (n) => {
        if (!hit && String(n.className || "").split(/\s+/).includes(className)) hit = n;
    });
    return hit;
}

function makeWindow({ standalone = false, fullscreen = false } = {}) {
    const listeners = {};
    return {
        listeners,
        addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
        fire(type, event = {}) { for (const fn of listeners[type] || []) fn(event); },
        count(type) { return (listeners[type] || []).length; },
        matchMedia(q) {
            return {
                matches: (q.includes("standalone") && standalone) ||
                    (q.includes("fullscreen") && fullscreen)
            };
        }
    };
}

function makeStorage() {
    const m = new Map();
    return {
        m,
        getItem: (k) => (m.has(k) ? m.get(k) : null),
        setItem: (k, v) => { m.set(k, String(v)); }
    };
}

const BROKEN_STORAGE = {
    getItem() { throw new Error("SecurityError"); },
    setItem() { throw new Error("QuotaExceededError"); }
};

/** The browser's beforeinstallprompt, as Chrome hands it over. */
function makeOffer(outcome = "accepted", { fail = false } = {}) {
    return {
        prevented: false,
        prompted: 0,
        preventDefault() { this.prevented = true; },
        async prompt() {
            this.prompted += 1;
            if (fail) throw new Error("NotAllowedError");
        },
        userChoice: Promise.resolve({ outcome, platform: "web" })
    };
}

const UA = {
    android: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 " +
        "(KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
    iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) " +
        "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
    mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 " +
        "(KHTML, like Gecko) Version/18.1 Safari/605.1.15"
};

const NAV = {
    android: { userAgent: UA.android, platform: "Linux armv81", maxTouchPoints: 5 },
    iphone: { userAgent: UA.iphone, platform: "iPhone", maxTouchPoints: 5 },
    ipadAsMac: { userAgent: UA.mac, platform: "MacIntel", maxTouchPoints: 5 },
    mac: { userAgent: UA.mac, platform: "MacIntel", maxTouchPoints: 0 }
};

const DAY = 24 * 60 * 60 * 1000;

function makePrompt({ nav = NAV.android, win = makeWindow(), storage = makeStorage(),
    clock = { t: Date.UTC(2026, 11, 7) } } = {}) {
    const prompt = new InstallPrompt({
        window: win, document: makeDocument(), navigator: nav, storage,
        now: () => clock.t
    }).start();
    return { prompt, win, storage, clock };
}

const shown = (p) => Boolean(p.element) && p.element.style.display !== "none";

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

real.log("\nPLAY IT AS AN APP\n");

// ============================================================
section("A. Android and desktop Chrome");
// ============================================================

{
    const { prompt, win, storage } = makePrompt();

    check("A1 before the browser offers, nothing shows", Boolean(prompt.element) &&
        !shown(prompt) && prompt.mode === null);

    const offer = makeOffer("accepted");
    win.fire("beforeinstallprompt", offer);

    check("A2 the offer is kept for our button (the browser's own bar is held back)",
        offer.prevented && prompt.deferred === offer);

    check("A3 the card shows with INSTALL and the one-line reason", shown(prompt) &&
        prompt.goButton.textContent === "INSTALL" &&
        prompt.subEl.textContent === INSTALL_COPY.prompt);

    const outcome = await prompt._go();

    check("A4 INSTALL plays the browser's own install sheet, once",
        offer.prompted === 1 && outcome === "accepted");

    check("A5 installed: the card goes and is remembered on this device",
        !shown(prompt) && storage.getItem("arena.install.installed") === "1");

    const again = makePrompt({ storage });
    again.win.fire("beforeinstallprompt", makeOffer());

    check("A6 a later visit with a fresh offer still shows nothing", !shown(again.prompt));

    check("A7 a second tap with no offer left does nothing", (await prompt._go()) === null &&
        offer.prompted === 1);
}

{
    const { prompt, win, storage, clock } = makePrompt();
    const offer = makeOffer("dismissed");
    win.fire("beforeinstallprompt", offer);
    prompt.goButton.click();
    await settle();

    check("A8 dismissed in the browser's sheet: hidden, and not marked installed",
        offer.prompted === 1 && !shown(prompt) &&
        storage.getItem("arena.install.installed") === null &&
        storage.getItem("arena.install.snoozedAt") === String(clock.t));
}

{
    const { prompt, win } = makePrompt();
    win.fire("beforeinstallprompt", makeOffer("accepted", { fail: true }));
    let threw = false;
    try {
        await prompt._go();
    } catch {
        threw = true;
    }

    check("A9 a browser that refuses to show its sheet: no error, the card steps aside",
        !threw && !shown(prompt));
}

{
    const { prompt, win, storage } = makePrompt();
    win.fire("beforeinstallprompt", makeOffer());
    win.fire("appinstalled");

    check("A10 installed from the browser's own menu: the card goes for good",
        !shown(prompt) && storage.getItem("arena.install.installed") === "1");
}

// ============================================================
section("B. iPhone and iPad");
// ============================================================

{
    const { prompt, storage } = makePrompt({ nav: NAV.iphone });

    check("B1 an iPhone gets the card straight away, with HOW and where to look",
        shown(prompt) && prompt.mode === "ios" && prompt.goButton.textContent === "HOW" &&
        prompt.subEl.textContent === INSTALL_COPY.ios);

    check("B2 the three steps are there, closed",
        prompt.stepsEl.children.length === 3 && prompt.stepsEl.style.display === "none" &&
        prompt.stepsEl.children.every((li, i) => li.textContent === INSTALL_COPY.iosSteps[i]));

    prompt.goButton.click();

    check("B3 HOW opens the steps and becomes OK", prompt.stepsEl.style.display === "" &&
        prompt.goButton.textContent === "OK" && shown(prompt));

    prompt.goButton.click();

    check("B4 OK closes them and puts the card away for now",
        !shown(prompt) && storage.getItem("arena.install.snoozedAt") !== null);

    check("B5 an iPad that reports itself as a Mac is an iPad; a Mac is not",
        isAppleMobile(NAV.ipadAsMac) && !isAppleMobile(NAV.mac) &&
        !isAppleMobile(NAV.android) && !isAppleMobile(null));

    check("B6 a Mac, with no offer from its browser, gets no card",
        !shown(makePrompt({ nav: NAV.mac }).prompt));
}

// ============================================================
section("C. already an app");
// ============================================================

{
    const standalone = makePrompt({ win: makeWindow({ standalone: true }) });
    standalone.win.fire("beforeinstallprompt", makeOffer());

    check("C1 opened from the home screen (Android): no card, and no listening",
        !shown(standalone.prompt) && standalone.win.count("beforeinstallprompt") === 0);

    const homeScreen = makePrompt({ nav: { ...NAV.iphone, standalone: true } });

    check("C2 opened from the home screen (iPhone): no card",
        !shown(homeScreen.prompt) && homeScreen.prompt.mode === null);

    check("C3 full screen counts as an app too",
        runningAsApp(makeWindow({ fullscreen: true }), NAV.android) &&
        !runningAsApp(makeWindow(), NAV.android) && !runningAsApp(null, null));

    const twice = makePrompt();
    twice.prompt.start();

    check("C4 starting twice listens once", twice.win.count("beforeinstallprompt") === 1 &&
        twice.win.count("appinstalled") === 1);
}

// ============================================================
section("D. not now");
// ============================================================

{
    const { prompt, win, storage, clock } = makePrompt();
    win.fire("beforeinstallprompt", makeOffer());
    prompt.closeButton.click();

    check("D1 the close button hides it", !shown(prompt) &&
        prompt.closeButton.attrs["aria-label"] === "Not now");

    clock.t += (INSTALL_SNOOZE_DAYS - 1) * DAY;
    const early = makePrompt({ storage, clock });
    early.win.fire("beforeinstallprompt", makeOffer());

    check("D2 a day short of 14 days later, still hidden", INSTALL_SNOOZE_DAYS === 14 &&
        !shown(early.prompt));

    clock.t += 2 * DAY;
    const later = makePrompt({ storage, clock });
    later.win.fire("beforeinstallprompt", makeOffer());

    check("D3 after 14 days it may ask once more", shown(later.prompt));
}

// ============================================================
section("E. nothing breaks");
// ============================================================

{
    const { prompt, win } = makePrompt({ storage: BROKEN_STORAGE });
    let threw = false;
    try {
        win.fire("beforeinstallprompt", makeOffer());
        prompt.closeButton.click();
        win.fire("appinstalled");
    } catch {
        threw = true;
    }

    check("E1 storage that throws (private mode): no error", !threw);

    const bare = new InstallPrompt({ window: null, document: null, navigator: null }).start();

    check("E2 no browser at all: no card, no error - main3d checks .element",
        bare.element === null && bare.started === false);

    const noMatchMedia = { addEventListener() {} };

    check("E3 a browser without matchMedia is not taken for an app",
        runningAsApp(noMatchMedia, NAV.android) === false);
}

// ============================================================
section("F. sends nothing, sells nothing");
// ============================================================

{
    const source = fs.readFileSync(path.join(HERE, "../InstallPrompt.js"), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

    check("F1 the card makes no request of any kind",
        !/\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|\bio\(|import\(/.test(source));

    const copy = [INSTALL_COPY.title, INSTALL_COPY.prompt, INSTALL_COPY.ios,
        ...INSTALL_COPY.iosSteps].join(" ");

    check("F2 the words are about the app, not money",
        !/usdt|profit|earn|bonus|cash|money|\bwin\b|reward|\$/i.test(copy), copy);
}

// ============================================================
section("G. the slot at the top of the lobby");
// ============================================================

{
    const wallet = {
        async getMyWallet() {
            return { ok: true, wallet: { availableBalance: 0, lockedBalance: 0, currency: "USDT" } };
        }
    };
    const lobby = new LobbyView({
        authClient: { userId: "playerA", accessToken: "t", refreshToken: "r", logout() {} },
        walletClient: wallet,
        document: makeDocument()
    });
    const main = find(lobby.element, "p3d-lobby__main");
    const slot = main && main.children[0];

    check("G1 the first thing in the lobby is an empty slot (hidden while empty)",
        Boolean(slot) && slot === lobby.bannerSlot &&
        slot.className.includes("p3d-lobby__banner") && slot.children.length === 0);

    const { prompt } = makePrompt({ nav: NAV.iphone });

    check("G2 the card goes into it", lobby.mountBanner(prompt.element) === true &&
        slot.children[0] === prompt.element);

    check("G3 nothing to mount: nothing happens", lobby.mountBanner(null) === false &&
        slot.children.length === 1);

    const sheet = fs.readFileSync(path.join(HERE, "../LobbyView.js"), "utf8");
    const theme = fs.readFileSync(path.join(HERE, "../arenaTheme.js"), "utf8");

    // 2026-12-08: LIVE NOW and FRIENDS follow practice now, and the
    // spacer goes last; the install card is still the very top.
    check("G4 on a phone the slot is ordered ahead of everything, the spacer last; " +
        "empty, it takes no room",
        /\.p3d-lobby__banner \{ order: -2; \}/.test(sheet) &&
        /\.p3d-lobby__social \{ order: 0; \}/.test(sheet) &&
        /\.p3d-lobby__main::before \{ content: ""; flex: 1 0 0; order: 3; \}/.test(theme) &&
        /\.p3d-lobby__banner:empty \{ display: none; \}/.test(theme));

    check("G5 the card's buttons are thumb-sized (44px)",
        /\.p3d-install__go \{[^}]*min-height: 44px/.test(theme) &&
        /\.p3d-install__close \{[^}]*44px/.test(theme));
}

// ============================================================
section("H. registering the service worker");
// ============================================================

{
    function makeSw({ fail = false } = {}) {
        return {
            calls: [],
            async register(url, options) {
                this.calls.push({ url, options });
                if (fail) throw new Error("SecurityError: bad MIME type");
                return {};
            }
        };
    }

    const sw = makeSw();
    const loaded = { document: { readyState: "complete" }, addEventListener() {} };

    check("H1 not in development (the Vite dev server)",
        (await registerServiceWorker({
            navigator: { serviceWorker: sw }, window: loaded, production: false
        })) === false && sw.calls.length === 0);

    check("H2 not where there are no service workers",
        (await registerServiceWorker({ navigator: {}, window: loaded, production: true })) === false);

    check("H3 under node, with no arguments, nothing", (await registerServiceWorker()) === false);

    const ok = await registerServiceWorker({
        navigator: { serviceWorker: sw }, window: loaded, production: true
    });

    check("H4 in a build: /sw.js for the whole site, checked fresh on every visit",
        ok === true && sw.calls.length === 1 && sw.calls[0].url === "/sw.js" &&
        sw.calls[0].options.scope === "/" && sw.calls[0].options.updateViaCache === "none");

    const later = makeSw();
    const loading = {
        document: { readyState: "loading" },
        listeners: {},
        addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    };
    const pending = registerServiceWorker({
        navigator: { serviceWorker: later }, window: loading, production: true
    });
    await settle();
    const before = later.calls.length;
    loading.listeners.load.forEach((fn) => fn());

    check("H5 a page still loading registers only after load",
        before === 0 && (await pending) === true && later.calls.length === 1);

    const warned = [];
    console.warn = (...args) => warned.push(args.join(" "));
    const refused = await registerServiceWorker({
        navigator: { serviceWorker: makeSw({ fail: true }) }, window: loaded, production: true
    });
    console.warn = real.warn;

    check("H6 a refusal is a warning, not an error: the site still works",
        refused === false && warned.length === 1);
}

// ============================================================
section("I. the manifest, the icons and the page head");
// ============================================================

/** Width and height from a PNG's header. Step437
 * (2026-12-27): launch icons ship as base64 text
 * (public/icons-b64/*.png.b64, Step417) decoded into
 * public/icons/ before build/dev; in a bare tree the
 * decoded PNG is absent (gitignored), so fall back to
 * decoding the committed source in memory - the exact
 * bytes the build ships. Guard unchanged: real PNG,
 * exact claimed size. */
function pngSize(file) {
    const b64 = file.replace("/icons/", "/icons-b64/") + ".b64";
    const b = fs.existsSync(file) ? fs.readFileSync(file)
        : fs.existsSync(b64)
            ? Buffer.from(fs.readFileSync(b64, "utf8").trim(),
                "base64")
            : Buffer.alloc(0);
    const isPng = b.length > 24 && b.readUInt32BE(0) === 0x89504e47 && b.toString("ascii", 12, 16) === "IHDR";
    return isPng ? { w: b.readUInt32BE(16), h: b.readUInt32BE(20) } : null;
}

{
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "public/manifest.webmanifest"), "utf8"));
    const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");

    check("I1 a name, a home-screen name short enough not to be cut, fullscreen (Step439 Sir native-app, standalone fallback)",
        manifest.name === "8BALLX" && manifest.short_name.length <= 12 &&
        manifest.display === "fullscreen" &&
        manifest.display_override.includes("standalone") && manifest.id === "/");

    const start = new URL(manifest.start_url, "https://arena.test");

    check("I2 it starts inside its own scope, on this site",
        start.origin === "https://arena.test" && start.pathname.startsWith(manifest.scope) &&
        manifest.scope === "/");

    const icons = manifest.icons.map((icon) => {
        const [w, h] = icon.sizes.split("x").map(Number);
        const file = path.join(ROOT, "public", icon.src);
        const size = pngSize(file);
        return { ...icon, w, h, ok: Boolean(size) && size.w === w && size.h === h };
    });

    check("I3 every icon is there, a PNG of the size it claims",
        icons.length >= 3 && icons.every((i) => i.ok && i.type === "image/png"),
        icons.filter((i) => !i.ok).map((i) => i.src).join(" "));

    check("I4 192 and 512 for any use, and a 512 that may be cropped (maskable)",
        icons.some((i) => i.w === 192 && i.purpose === "any") &&
        icons.some((i) => i.w === 512 && i.purpose === "any") &&
        icons.some((i) => i.w === 512 && i.purpose === "maskable"));

    const theme = (html.match(/<meta name="theme-color" content="([^"]+)"/) || [])[1];

    check("I5 the colours agree with the page's",
        manifest.theme_color === theme && /^#[0-9a-f]{6}$/i.test(manifest.background_color));

    check("I6 the page links the manifest, sending the site's cookies (the staging gate)",
        /<link rel="manifest" href="\/manifest\.webmanifest" crossorigin="use-credentials" \/>/
            .test(html));

    const touch = (html.match(/<link rel="apple-touch-icon" href="([^"]+)"/) || [])[1];
    const touchSize = touch ? pngSize(path.join(ROOT, "public", touch)) : null;

    check("I7 the iPhone icon is there and square, at least 180px, and the title matches",
        Boolean(touchSize) && touchSize.w === touchSize.h && touchSize.w >= 180 &&
        html.includes(`<meta name="apple-mobile-web-app-title" content="${manifest.short_name}" />`));

    check("I8 the worker and the offline page sit at the site's root (the worker's scope is /)",
        fs.existsSync(path.join(ROOT, "public/sw.js")) &&
        fs.existsSync(path.join(ROOT, "public/offline.html")));

    // Step412 re-baseline (2026-12-25): the old pin required
    // "USDT" in the description, i.e. advertising a paid entry
    // while deposits/payouts are OFF (both allowlists empty).
    // Launch copy must say beta + money launching soon instead;
    // restore a USDT mention only when money actually opens.
    check("I9 the description says what the site is, with no promise of money",
        /public beta/i.test(manifest.description) &&
        /launching soon/i.test(manifest.description) &&
        !/USDT|profit|earn|guarantee|bonus|free money|win money|rich/i.test(manifest.description));
}

// ============================================================
section("J. main3d wires it once");
// ============================================================

{
    const main3d = fs.readFileSync(path.join(HERE, "../../main3d.js"), "utf8");
    const count = (re) => (main3d.match(re) || []).length;
    const at = (s) => main3d.indexOf(s);

    check("J1 imports both", /import InstallPrompt from "\.\/ui\/InstallPrompt\.js";/.test(main3d) &&
        /import \{ registerServiceWorker \} from "\.\/pwa\/registerServiceWorker\.js";/.test(main3d));

    check("J2 one card, one registration, after the lobby has started",
        count(/new InstallPrompt\(\)\.start\(\)/g) === 1 && count(/registerServiceWorker\(\);/g) === 1 &&
        at("lobbyView.startActivity();") < at("new InstallPrompt().start()") &&
        at("new InstallPrompt().start()") < at("lobbyView.mountBanner(installPrompt.element)"));
}

real.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
