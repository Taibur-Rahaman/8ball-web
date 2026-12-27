// Step441E cycle12 batch E: trust/settings/help/support/
// admin/branding/legal/install/fullscreen.
// Pins cycle12 fixes: support duplicate-"other" rows keep
// their label + single checked + draft; install minimal-ui
// counts as app, future snooze ignored, in-app webview gets
// no impossible Safari steps; fullscreen disabled-API /
// right-click / real-link taps do not arm; reality-check
// stale restored-tab start resets; SW legal pages kept for
// offline; branding filter preserves chosen file, invalid
// hex never PUT. Money OFF, legal placeholders honest.
// Run: node src/game3d/ui/tests/Step441ETest.js
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import InstallPrompt, {
    runningAsApp, isInAppBrowser
} from "../InstallPrompt.js";
import { armFirstTapFullscreen, canRequestFullscreen }
    from "../fullscreenApp.js";
import RealityCheck from "../RealityCheck.js";

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../../../..");
let passed = 0, failed = 0;
function check(label, cond, detail = "") {
    if (cond) { passed += 1; console.log("  PASS", label); }
    else {
        failed += 1;
        console.log("  FAIL", label, detail ? "-> " + detail : "");
    }
}
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

// ---- install ----
check("1 minimal-ui installed app counts as app (no INSTALL inside it)",
    runningAsApp({ matchMedia: (q) =>
        ({ matches: q.includes("minimal-ui") }) }, {}) === true &&
    runningAsApp({ matchMedia: () => ({ matches: false }) }, {}) === false);
{
    const store = { v: { "arena.install.snoozedAt":
            String(Date.now() + 365 * 864e5) },
        getItem(k) { return this.v[k] ?? null; },
        setItem(k, v) { this.v[k] = v; } };
    const p = new InstallPrompt({ window: null, document: null,
        navigator: {}, storage: store });
    p.mode = "prompt";
    check("2 future snooze timestamp does not hide the card",
        p.visible === true);
    store.v["arena.install.snoozedAt"] = String(Date.now() - 864e5);
    check("3 past snooze inside 14 days still hides",
        p.visible === false);
}
check("4 in-app webview detected (FB/IG), Safari not flagged",
    isInAppBrowser({ userAgent: "iPhone [FBAN/FBIOS;]" }) &&
    isInAppBrowser({ userAgent: "iPhone Instagram 300" }) &&
    !isInAppBrowser({ userAgent: "iPhone Safari/604.1" }) &&
    !isInAppBrowser(null));
check("5 banner + sheet handle webview honestly",
    read("src/game3d/ui/InstallPrompt.js")
        .includes("!isInAppBrowser(this.nav)") &&
    read("src/game3d/ui/TrustViews.js").includes('"webview"') &&
    read("src/game3d/ui/TrustViews.js")
        .includes("Open \" +\n                \"this page in Safari"));

// ---- fullscreen ----
check("6 fullscreenEnabled false cannot request",
    canRequestFullscreen({ fullscreenEnabled: false,
        documentElement: { requestFullscreen() {} } }) === false &&
    canRequestFullscreen({ documentElement:
        { requestFullscreen() {} } }) === true);
function fsEnv() {
    const listeners = {}, docL = {}, calls = [];
    const doc = { fullscreenElement: null,
        documentElement: { requestFullscreen: async () => {
            calls.push(1);
            doc.fullscreenElement = doc.documentElement;
            (docL.fullscreenchange || []).forEach((f) => f());
        } },
        addEventListener: (t, f) => { (docL[t] ||= []).push(f); },
        removeEventListener: () => {} };
    const win = { matchMedia: (q) =>
            ({ matches: q.includes("coarse") }),
        addEventListener: (t, f) => { (listeners[t] ||= []).push(f); },
        removeEventListener: () => {} };
    const fire = async (type, target, extra = {}) => {
        for (const f of listeners[type] || []) {
            await f({ target, type, ...extra });
        }
    };
    return { win, doc, nav: { maxTouchPoints: 5 }, calls, fire };
}
{
    const e = fsEnv(); const h = armFirstTapFullscreen(e);
    await e.fire("click", { tagName: "BUTTON" }, { button: 2 });
    check("7 right-click does not enter, stays armed",
        !e.doc.fullscreenElement && h.isArmed());
    const a = { tagName: "A",
        getAttribute: () => "/terms.html",
        closest: (s) => (s === "a[href]" ? a : null) };
    await e.fire("click", a);
    check("8 real link tap does not enter, stays armed",
        !e.doc.fullscreenElement && h.isArmed());
    await e.fire("click", { tagName: "BUTTON" }, { button: 0 });
    check("9 next plain tap still enters (first-tap intact)",
        Boolean(e.doc.fullscreenElement));
}

// ---- reality check stale start ----
{
    const now = Date.now();
    const storage = { v: JSON.stringify(
            { user: "u1", at: now - 3 * 864e5 }),
        getItem() { return this.v; },
        setItem(k, v) { this.v = v; }, removeItem() {} };
    const rc = new RealityCheck({ doc: null, client: null,
        auth: { userId: "u1" }, isLobbyOnScreen: () => false,
        storage, now: () => now });
    rc.tick();
    check("10 restored-tab 3-day start resets to now",
        rc.startedAt === now);
    const storage2 = { v: JSON.stringify(
            { user: "u1", at: now - 20 * 60_000 }),
        getItem() { return this.v; },
        setItem(k, v) { this.v = v; }, removeItem() {} };
    const rc2 = new RealityCheck({ doc: null, client: null,
        auth: { userId: "u1" }, isLobbyOnScreen: () => false,
        storage: storage2, now: () => now });
    rc2.tick();
    check("11 recent start (reload) is kept",
        rc2.startedAt === now - 20 * 60_000);
}

// ---- support duplicate other / draft (source pins; browser probe) ----
{
    const src = read("src/game3d/ui/RemainingScreens.js");
    check("12 support tracks chosen row + labels duplicate-id message",
        src.includes("this._categoryEntry") &&
        src.includes("entry.label") &&
        src.includes("chosenEntry"));
    check("13 support draft survives refresh, cleared on send",
        src.includes("this._draft") &&
        src.includes("this._message.value = this._draft"));
}

// ---- SW legal + branding admin (source pins; probe8 browser) ----
{
    const sw = read("public/sw.js");
    check("14 SW keeps legal pages network-first for offline",
        sw.includes('LEGAL_URLS = ["/terms.html", "/privacy.html"]') &&
        sw.includes("cache.match(path)") &&
        !/api|socket/.test(sw.split("LEGAL_URLS")[1].split(";")[0]));
    const admin = read("public/admin/index.html");
    check("15 branding filter hides cards, never rebuilds (file kept)",
        admin.includes("slotsBuilt") &&
        admin.includes("card.style.display") &&
        admin.includes("data-search"));
    check("16 branding invalid hex blocked client-side, #RGB normalised",
        admin.includes("normaliseHex") &&
        admin.includes("Nothing was saved"));
    check("17 legal beta no brackets + money OFF (445C)",
        !read("public/terms.html").includes("[Sir/legal fill:") &&
        /beta demo/.test(read("public/terms.html")) &&
        /deposits/i.test(read("public/terms.html")));
    check("18 no weight-900 in touched UI files",
        !/font-weight:\s*900|fontWeight:\s*900/.test(
            read("src/game3d/ui/InstallPrompt.js") +
            read("src/game3d/ui/TrustViews.js") +
            read("src/game3d/ui/RemainingScreens.js") +
            read("public/admin/index.html")));
}

console.log(`\nStep441E: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
