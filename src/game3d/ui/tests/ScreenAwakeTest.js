// ============================================================
// SMALL FIXES FROM THE 2026-12-08 AUDIT
// ============================================================
//
// The screen stays on in a match; the cue shop paints each picture
// once; the console helpers stay off the live site; small labels
// and small buttons were brought up to size.
//
// Run: node src/game3d/ui/tests/ScreenAwakeTest.js

import fs from "node:fs";

import ScreenAwake from "../screenAwake.js";
import ViewState, { VIEW } from "../ViewState.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");
const tick = () => new Promise((r) => setTimeout(r, 0));

function fakeBrowser({ refuse = false } = {}) {
    const state = { requests: 0, released: 0, listeners: {}, visibility: "visible" };
    const navigator = { wakeLock: { async request(kind) {
        state.requests += 1; state.kind = kind;
        if (refuse) { throw new Error("NotAllowedError"); }
        const lock = { handlers: [], addEventListener(n, f) { lock.handlers.push(f); },
            async release() { state.released += 1; lock.handlers.forEach((f) => f()); } };
        state.lock = lock;
        return lock;
    } } };
    const document = {
        get visibilityState() { return state.visibility; },
        addEventListener(n, f) { state.listeners[n] = f; },
        removeEventListener(n) { delete state.listeners[n]; }
    };
    return { state, navigator, document };
}

console.log("\nSMALL FIXES FROM THE AUDIT\n");

section("A. the screen stays on in a match");

{
    const b = fakeBrowser();
    const awake = new ScreenAwake(b);

    awake.set(true);
    await tick();
    check("A1 on the table it asks the browser to keep the screen on",
        b.state.requests === 1 && b.state.kind === "screen" && awake.lock);

    awake.set(true);
    await tick();
    check("A2 asking again while it is held asks nothing", b.state.requests === 1);

    // the browser drops the lock when the page is hidden
    b.state.visibility = "hidden";
    b.state.lock.handlers.forEach((f) => f());
    check("A3 when the browser drops it (page hidden) that is noticed", awake.lock === null);

    b.state.visibility = "visible";
    b.state.listeners.visibilitychange();
    await tick();
    check("A4 and it is asked for again when the page comes back mid-match", b.state.requests === 2 && awake.lock);

    awake.set(false);
    await tick();
    check("A5 leaving the table lets the phone sleep", b.state.released >= 1 && awake.lock === null);

    b.state.listeners.visibilitychange();
    await tick();
    check("A6 and coming back to a menu asks for nothing", b.state.requests === 2);

    const refused = fakeBrowser({ refuse: true });
    const r = new ScreenAwake(refused);
    let threw = false;
    try { r.set(true); await tick(); r.set(false); } catch { threw = true; }
    check("A7 a refusal (power saving) is not an error", !threw && r.lock === null);

    const none = new ScreenAwake({ navigator: {}, document: null });
    threw = false;
    try { none.set(true); none.set(false); none.dispose(); } catch { threw = true; }
    check("A8 a browser without the feature is not an error", !threw && none.supported === false);

    // asked, then left before the browser answered
    const slow = fakeBrowser();
    const s = new ScreenAwake(slow);
    s.set(true);
    s.set(false);
    await tick();
    await tick();
    check("A9 a lock that arrives after the match was left is given straight back",
        s.lock === null && slow.state.released === 1);

    const seen = [];
    const views = new ViewState();
    const el = () => ({ style: {} });
    views.register(VIEW.LOBBY, el());
    views.register(VIEW.MATCH, el());
    views.onChange = (name) => seen.push(name);
    views.show(VIEW.MATCH);
    views.show(VIEW.LOBBY);
    views.onChange = () => { throw new Error("boom"); };
    const still = views.show(VIEW.MATCH);
    check("A10 the screens say when they change, and a listener that throws cannot stop them",
        seen.join() === "MATCH,LOBBY" && still === true && views.getCurrentView() === VIEW.MATCH);

    const main = read("../../main3d.js");
    check("A11 it is held on the table and while searching, nowhere else",
        /screenAwake\.set\(name === VIEW\.MATCH \|\| name === VIEW\.SEARCHING\)/.test(main));
}

section("B. the cue shop paints each picture once");

{
    const shop = read("../CueShop.js");
    check("B1 pictures are kept per skin and reused on every redraw",
        /let pictures = this\._pictures\.get\(skin\.id\);/.test(shop) &&
        /this\._pictures\.set\(skin\.id, pictures\);/.test(shop) &&
        (shop.match(/paintCuePreview\(/g) || []).length === 2);
}

section("C. console helpers stay off the live site");

{
    const main = read("../../main3d.js");
    const block = main.slice(main.indexOf("if (DEBUG_HELPERS) {"), main.indexOf("window.poolNetwork = network;"));
    check("C1 every window.debug helper is inside the guarded block",
        (main.match(/window\.debug\w+\s*=/g) || []).length > 5 &&
        (main.match(/window\.debug\w+\s*=/g) || []).length === (block.match(/window\.debug\w+\s*=/g) || []).length);

    const rule = /\/\^\(localhost\|127\\\.0\\\.0\\\.1\|staging\\\.\)\//.test(main);
    const host = (h) => /^(localhost|127\.0\.0\.1|staging\.)/.test(h);
    check("C2 on for this computer and staging, off for the public site",
        rule && host("localhost") && host("127.0.0.1") && host("staging.8ballx.site") &&
        !host("8ballx.site") && !host("www.8ballx.site") && !host("notstaging.example"));
}

section("D. sizes");

{
    const theme = read("../arenaTheme.js");
    const block = theme.slice(theme.indexOf("LEGIBILITY AND THUMBS"));
    // Step 291 (2026-12-22): board soon, profile sub and
    // wallet cell-label in this list proved selector-only
    // (no production DOM creator), so their rules were
    // removed in the dead-class sweep. D1 now pins the
    // live small labels at 11px plus the dead labels'
    // absence from this block.
    check("D1 the small labels the audit found are 11px or more",
        [".p3d-login__soon", ".p3d-profile__meta",
            ".p3d-lobby__practice-label", ".p3d-bar__label"]
            .every((c) => block.includes(c)) && /\{ font-size: 11px; \}/.test(block) &&
        /\.p3d-tour__empty \{ font-size: 14px; \}/.test(block) &&
        [".p3d-board__soon", ".p3d-profile__sub", ".p3d-wallet__cell-label"]
            .every((c) => !block.includes(c)));
    check("D2 EXIT and sound take a tap on a 46px box without growing on screen",
        /\.p3d-hud__exit::after, \.p3d-hud \.p3d-sound::after \{\s*content: ""; position: absolute; inset: -6px;/.test(block) &&
        /height: 34px; min-height: 34px;/.test(theme));
    // Step 291 (2026-12-22): D3 used to pin the wallet
    // badge's nowrap rule. That badge class has no
    // production DOM creator, so the dead rule was
    // removed; D3 now pins its absence.
    check("D3 the dead wallet network tag rule stays gone",
        !block.includes(".p3d-wallet__badge"));
    let ok = true;
    let css = "";
    try { css = (await import("../arenaTheme.js")).ARENA_THEME_CSS; } catch { ok = false; }
    check("D4 the theme still loads as a module (no bad escape)", ok);

    const bare = css.replace(/\/\*[\s\S]*?\*\//g, "");
    let depth = 0;
    let dipped = false;
    for (const ch of bare) {
        if (ch === "{") { depth += 1; }
        if (ch === "}") { depth -= 1; if (depth < 0) { dipped = true; } }
    }
    check("D5 its braces balance and no rule is followed by a stray fragment",
        depth === 0 && !dipped && !/\}\s*;/.test(bare), `depth ${depth}`);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
