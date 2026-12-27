// Step439 fullscreen native-app feel (Sir, 27 Dec 2026).
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
    armFirstTapFullscreen, canRequestFullscreen, isStandaloneApp,
    requestAppFullscreen
} from "../fullscreenApp.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
let passed = 0, failed = 0;
function check(label, cond) {
    if (cond) { passed += 1; console.log("  PASS", label); }
    else { failed += 1; console.log("  FAIL", label); }
}

function fakeEnv({ coarse = true, api = true, standalone = false,
    refuse = false } = {}) {
    const listeners = {};
    const docListeners = {};
    const calls = [];
    const doc = {
        fullscreenElement: null,
        documentElement: api ? {
            requestFullscreen: async (opts) => {
                calls.push(opts || null);
                if (refuse && opts) { throw new Error("no options"); }
                doc.fullscreenElement = doc.documentElement;
                (docListeners.fullscreenchange || []).forEach((f) => f());
            }
        } : {},
        addEventListener: (t, f) => { (docListeners[t] ||= []).push(f); },
        removeEventListener: () => {}
    };
    const win = {
        matchMedia: (q) => ({
            matches: (q.includes("coarse") && coarse) ||
                (q.includes("standalone") && standalone) ||
                (q.includes("fullscreen") && standalone)
        }),
        addEventListener: (t, f) => { (listeners[t] ||= []).push(f); },
        removeEventListener: () => {}
    };
    const nav = { maxTouchPoints: coarse ? 5 : 0, standalone: false,
        screen: { orientation: { lock: async (o) => { calls.push("lock:" + o); } } } };
    const tap = (target = { tagName: "BUTTON" }) =>
        Promise.all((listeners.click || []).map((f) => f({ target })));
    return { win, doc, nav, calls, tap, docListeners };
}

// 1 manifest + metas + css
const manifest = JSON.parse(readFileSync(
    path.join(root, "public/manifest.webmanifest"), "utf8"));
check("1 manifest display fullscreen, standalone fallback",
    manifest.display === "fullscreen" &&
    manifest.display_override[0] === "fullscreen" &&
    manifest.display_override.includes("standalone"));
check("2 manifest theme/background dark native",
    manifest.theme_color === "#0a0d10" && manifest.background_color === "#0a0d10");
const html = readFileSync(path.join(root, "index.html"), "utf8");
check("3 viewport-fit cover + apple capable + black-translucent",
    html.includes("viewport-fit=cover") &&
    html.includes('name="apple-mobile-web-app-capable" content="yes"') &&
    html.includes("black-translucent") &&
    html.includes('name="mobile-web-app-capable" content="yes"'));
const css = readFileSync(path.join(root, "src/style.css"), "utf8");
check("4 css fullscreen display-mode + :fullscreen full height",
    css.includes("@media all and (display-mode: fullscreen)") &&
    css.includes("html:fullscreen #app"));
const main = readFileSync(path.join(root, "src/game3d/main3d.js"), "utf8");
check("5 main arms first tap + rearm on match/practice",
    main.includes("armFirstTapFullscreen") &&
    (main.match(/fullscreenHandle\.rearm\(\)/g) || []).length >= 2);

// 6 first tap enters, navigationUI hide, orientation lock
{
    const env = fakeEnv();
    let entered = 0;
    const h = armFirstTapFullscreen({ ...env,
        lockOrientation: () => "landscape",
        onEnter: () => { entered += 1; } });
    check("6 armed on touch device with API", h.isArmed());
    await env.tap();
    check("7 first tap requested fullscreen navUI hide",
        env.calls[0] && env.calls[0].navigationUI === "hide" &&
        Boolean(env.doc.fullscreenElement));
    check("8 orientation lock attempted + onEnter", 
        env.calls.includes("lock:landscape") && entered === 1);
    // exit: respect, no rearm until rearm()
    env.doc.fullscreenElement = null;
    env.docListeners.fullscreenchange.forEach((f) => f());
    check("9 deliberate exit respected (not armed)", !h.isArmed());
    await env.tap();
    check("10 tap after exit does not re-enter",
        !env.doc.fullscreenElement);
    h.rearm();
    await env.tap();
    check("11 rearm (match entry) tap re-enters",
        Boolean(env.doc.fullscreenElement));
}
// 12 form field tap does not arm off
{
    const env = fakeEnv();
    const h = armFirstTapFullscreen(env);
    await env.tap({ tagName: "INPUT" });
    check("12 login field tap skipped, still armed",
        h.isArmed() && !env.doc.fullscreenElement);
    await env.tap();
    check("13 next non-field tap enters", Boolean(env.doc.fullscreenElement));
}
// 14 desktop never hijacked
{
    const env = fakeEnv({ coarse: false });
    const h = armFirstTapFullscreen(env);
    await env.tap();
    check("14 desktop not armed, no request",
        !h.isArmed() && env.calls.length === 0);
}
// 15 iPhone Safari: no API -> inert, no throw
{
    const env = fakeEnv({ api: false });
    const h = armFirstTapFullscreen(env);
    await env.tap();
    check("15 no-API (iPhone Safari) inert honest fallback",
        !h.isArmed() && !canRequestFullscreen(env.doc));
}
// 16 installed standalone: already chromeless
{
    const env = fakeEnv({ standalone: true });
    const h = armFirstTapFullscreen(env);
    check("16 standalone detected, not armed",
        isStandaloneApp(env.win, env.nav) && !h.isArmed());
    check("17 request in standalone resolves true no-op",
        await requestAppFullscreen(env.win, env.doc, env.nav) === true &&
        env.calls.length === 0);
}
// 18 options-bag refusal retries bare
{
    const env = fakeEnv({ refuse: true });
    armFirstTapFullscreen(env);
    await env.tap();
    check("18 navigationUI refusal retries bare request",
        env.calls.length >= 2 && Boolean(env.doc.fullscreenElement));
}

console.log(`\nStep439FullscreenTest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
