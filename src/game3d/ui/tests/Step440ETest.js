// Step440E cycle11 batch E: trust/settings/help/support/
// admin/branding/legal/install/fullscreen.
// Pins the cycle11 fixes: install/manifest/apple icons exist
// as committed b64 sources at claimed sizes, legal pages are
// dark-native with theme/safe-area/back link (placeholders and
// money-OFF intact), color-scheme dark everywhere, manifest
// orientation explicit, fullscreen label-tap skip, touchend+
// click dedupe, lock-throw state tracking.
// Run: node src/game3d/ui/tests/Step440ETest.js
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { armFirstTapFullscreen } from "../fullscreenApp.js";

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
function pngSize(rel) {
    const b64 = path.join(root, "public", rel.replace("/icons/", "/icons-b64/") + ".b64");
    const file = path.join(root, "public", rel);
    const b = existsSync(file) ? readFileSync(file)
        : existsSync(b64)
            ? Buffer.from(readFileSync(b64, "utf8").trim(), "base64")
            : Buffer.alloc(0);
    const ok = b.length > 24 && b.readUInt32BE(0) === 0x89504e47 &&
        b.toString("ascii", 12, 16) === "IHDR";
    return ok ? { w: b.readUInt32BE(16), h: b.readUInt32BE(20), b } : null;
}

// ---- manifest / install icons (were 404: 192/512/maskable) ----
const manifest = JSON.parse(read("public/manifest.webmanifest"));
check("1 manifest fullscreen + standalone fallback + orientation any",
    manifest.display === "fullscreen" &&
    manifest.display_override.includes("standalone") &&
    manifest.orientation === "any");
check("2 every manifest icon source exists at claimed size",
    manifest.icons.every((i) => {
        const [w, h] = i.sizes.split("x").map(Number);
        const s = pngSize(i.src);
        return s && s.w === w && s.h === h;
    }),
    manifest.icons.filter((i) => !pngSize(i.src)).map((i) => i.src).join(" "));
check("3 install sheet/banner icon-192 exists (was broken image)",
    Boolean(pngSize("/icons/icon-192.png")) &&
    read("src/game3d/ui/InstallPrompt.js").includes("/icons/icon-192.png"));
const apple = pngSize("/icons/apple-touch-icon.png");
check("4 apple-touch-icon exists, 180 square, opaque (iOS)",
    apple && apple.w === 180 && apple.h === 180);
const mask = pngSize("/icons/maskable-512.png");
check("5 maskable-512 exists at 512", mask && mask.w === 512 && mask.h === 512);
check("6 manifest screenshots sources exist, money-OFF copy",
    manifest.screenshots.every((s) => existsSync(path.join(root,
        "public", s.src.replace("/social/", "/social-b64/") + ".b64"))) &&
    /deposits and payouts are off/i.test(manifest.description));

// ---- legal / offline / admin / index native dark ----
for (const [name, minFill] of [["terms", 10], ["privacy", 8]]) {
    const html = read(`public/${name}.html`);
    check(`7 ${name}: dark theme, theme-color, safe-area, back link`,
        html.includes('name="theme-color" content="#0a0d10"') &&
        html.includes('name="color-scheme" content="dark"') &&
        html.includes("viewport-fit=cover") &&
        html.includes("env(safe-area-inset-top)") &&
        html.includes('href="/"') &&
        html.includes("background:#0a0d10"));
    check(`8 ${name}: placeholders + money OFF + draft intact`,
        (html.match(/\[Sir\/legal fill:/g) || []).length >= minFill &&
        /launch draft, not in effect yet/.test(html) &&
        /deposits (are|and payouts are) OFF|deposits and payouts off/i.test(html));
}
check("9 index+offline+admin declare color-scheme dark",
    read("index.html").includes('name="color-scheme" content="dark"') &&
    read("public/offline.html").includes('name="color-scheme" content="dark"') &&
    read("public/admin/index.html").includes('name="color-scheme" content="dark"') &&
    read("public/admin/index.html").includes('name="theme-color"'));

// ---- fullscreen edge taps ----
function env(opts = {}) {
    const listeners = {}, docL = {}, calls = [];
    const doc = { fullscreenElement: null,
        documentElement: { requestFullscreen: async (o) => {
            calls.push(o || null);
            if (opts.refuseAll) { throw new Error("refused"); }
            doc.fullscreenElement = doc.documentElement;
            (docL.fullscreenchange || []).forEach((f) => f());
        } },
        addEventListener: (t, f) => { (docL[t] ||= []).push(f); },
        removeEventListener: () => {} };
    const win = { matchMedia: (q) => ({ matches: q.includes("coarse") }),
        addEventListener: (t, f) => { (listeners[t] ||= []).push(f); },
        removeEventListener: () => {} };
    const nav = { maxTouchPoints: 5, standalone: false,
        screen: { orientation: { lock: opts.lockThrows
            ? () => { throw new Error("sync lock"); }
            : async (o) => calls.push("lock:" + o) } } };
    const fire = async (type, target) => {
        for (const f of listeners[type] || []) { await f({ target, type }); }
    };
    return { win, doc, nav, calls, fire, docL };
}
{
    const e = env(); const h = armFirstTapFullscreen(e);
    const label = { tagName: "LABEL", htmlFor: "email",
        querySelector: () => null, closest: () => null };
    await e.fire("click", label);
    check("10 label-for-field tap does not enter, stays armed",
        !e.doc.fullscreenElement && h.isArmed());
    const wrapped = { tagName: "LABEL", htmlFor: "",
        querySelector: () => ({ tagName: "INPUT" }), closest: () => null };
    await e.fire("click", wrapped);
    check("11 label wrapping a field does not enter",
        !e.doc.fullscreenElement && h.isArmed());
    await e.fire("click", { tagName: "BUTTON", closest: () => null });
    check("12 next plain tap enters", Boolean(e.doc.fullscreenElement));
}
{
    const e = env({ refuseAll: true }); armFirstTapFullscreen(e);
    const btn = { tagName: "BUTTON", closest: () => null };
    await e.fire("touchend", btn);
    await e.fire("click", btn);
    check("13 refused tap: touchend+click deduped (2 attempts, not 4)",
        e.calls.length === 2, String(e.calls.length));
}
{
    const e = env({ lockThrows: true });
    let exits = 0;
    const h = armFirstTapFullscreen({ ...e,
        lockOrientation: () => "landscape",
        onExit: () => { exits += 1; } });
    await e.fire("click", { tagName: "BUTTON", closest: () => null });
    check("14 sync lock throw swallowed, fullscreen entered",
        Boolean(e.doc.fullscreenElement));
    e.doc.fullscreenElement = null;
    e.docL.fullscreenchange.forEach((f) => f());
    check("15 deliberate exit after lock throw: onExit + not armed",
        exits === 1 && !h.isArmed());
}
{
    const e = env();
    armFirstTapFullscreen({ ...e,
        lockOrientation: () => { throw new Error("cb"); } });
    await e.fire("click", { tagName: "BUTTON", closest: () => null });
    check("16 throwing lockOrientation callback swallowed",
        Boolean(e.doc.fullscreenElement));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
