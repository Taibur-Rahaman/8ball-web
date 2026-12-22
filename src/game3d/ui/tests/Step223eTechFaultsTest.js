// ============================================================
// STEP 223E - TECHNICAL FAULTS SWEEP REGRESSIONS
// ============================================================
//
// Pins the faults found by the sweep so they cannot return:
//   A  debug keys / reset helper gated behind DEBUG_HELPERS
//      (R reset + B break were live in production)
//   B  branded images fall back to the shipped default, then
//      hide; a failed logo restores the text wordmark
//   C  no src="" design images; design art is lazy/async
//   D  40px tap floors in the proto supplement + home CSS
//   E  viewport does not lock pinch-zoom; noscript present
//   F  proto layers carry dialog semantics
//   G  service worker revalidates stable-name design art
//   H  view switch rescues stranded keyboard focus

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
    guardBrandImage, applyBranding, resetBranding, slotUrl
} from "../branding.js";
import { createProtoLayer } from "../overlayPrimitive.js";
import ViewState, { VIEW } from "../ViewState.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "../../../..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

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

// ---- A. debug gate ----
{
    const main = read("src/game3d/main3d.js");
    const gate = main.indexOf("if (DEBUG_HELPERS) {",
        main.indexOf("window.poolNetwork = network;"));
    const keys = main.indexOf("installDebugKeys(gameplay);");
    const reset = main.indexOf("window.resetPoolGame");
    check("A1 debug keys + reset sit inside DEBUG_HELPERS",
        gate > 0 && keys > gate && reset > gate &&
        main.indexOf("installDebugKeys(gameplay);", keys + 1) === -1);
    check("A2 debug keys ignore modified shortcuts + fields",
        /event\.ctrlKey \|\| event\.metaKey/.test(main) &&
        /INPUT\|TEXTAREA\|SELECT/.test(main) &&
        /isContentEditable/.test(main));
    check("A3 slotUrl + money-off copy untouched by the sweep",
        slotUrl("hero-london-table") ===
            "/assets/design/hero-london-table.webp" &&
        /DEPOSIT SOON/.test(read("src/game3d/ui/HomeView.js")));
}

// ---- B. branding fallback ----
function fakeImg(src) {
    const listeners = {};
    return {
        attrs: { src },
        style: {},
        dataset: {},
        getAttribute(k) { return this.attrs[k] ?? null; },
        setAttribute(k, v) { this.attrs[k] = v; },
        addEventListener(ev, fn) { listeners[ev] = fn; },
        fire(ev) { if (listeners[ev]) listeners[ev](); }
    };
}
{
    resetBranding();
    applyBranding({
        version: 9,
        slots: { "hero-london-table":
            { url: "/api/branding/assets/hero-london-table?v=9" },
            logo: { url: "/api/branding/assets/logo?v=9" } },
        colours: {}
    }, null);
    const img = fakeImg("/api/branding/assets/hero-london-table?v=9");
    guardBrandImage(img, "hero-london-table", null);
    img.fire("error");
    check("B1 failed override reverts to shipped default",
        img.attrs.src === "/assets/design/hero-london-table.webp" &&
        img.style.display === "");
    img.fire("error");
    check("B2 failed default hides instead of broken box",
        img.style.display === "none");

    const text = { style: { display: "none" } };
    const doc = { querySelectorAll: (sel) =>
        sel === "[data-brand-logo-text]" ? [text] : [] };
    const logo = fakeImg("/api/branding/assets/logo?v=9");
    guardBrandImage(logo, "logo", doc);
    logo.fire("error");
    check("B3 failed logo hides + restores wordmark text",
        logo.style.display === "none" &&
        text.style.display === "");
    resetBranding();
}

// ---- C. image loading ----
{
    // Step 275: img() body moved to ProtoPopupScreens.js.
    const popups = read("src/game3d/ui/ProtoPopupScreens.js");
    check("C1 no empty-src design image anywhere in popups",
        !/src:\s*slotUrl\(slot\)\s*\|\|\s*""/.test(popups));
    for (const rel of [
        "src/game3d/ui/ProtoPopupScreens.js",
        "src/game3d/ui/HomeView.js",
        "src/game3d/ui/PageNav.js",
        "src/game3d/ui/ProfileView.js",
        "src/game3d/ui/ProtoVenues.js",
        // Step 265: the venues card art moved with the page.
        "src/game3d/ui/ProtoVenuesLazy.js"
    ]) {
        const src = read(rel);
        check(`C2 ${path.basename(rel)} lazy+async+guarded art`,
            /loading/.test(src) && /decoding/.test(src) &&
            /guardBrandImage/.test(src));
    }
    check("C3 popup layer stacks above fixed nav/HUD",
        // Step 275: layer chrome stays in the eager shell.
        /zIndex = "80"/.test(
            read("src/game3d/ui/ProtoPopups.js")));
}

// ---- D. tap floors ----
{
    const proto = read("src/game3d/ui/protoPage.js");
    check("D1 proto back/tabs/close/switch floors",
        /\.px \.bk \{ min-height: 41px/.test(proto) &&
        /\.px \.tb button \{ min-height: 41px/.test(proto) &&
        /\.px \.x \{ min-width: 41px; min-height: 41px/.test(proto) &&
        /\.px \.sw \{ min-width: 48px; min-height: 41px/.test(proto));
    check("D2 wallet pill has a base box",
        /\.px \.pt \.wm \{ min-height: 41px/.test(proto));
    const home = read("src/game3d/ui/HomeView.js");
    check("D3 home brand/pill/tab floors",
        /\.fh \.fh-brand\{min-height:41px\}/.test(home) &&
        /fh-ftab.*max\(41px/.test(home));
    const emote = read("src/game3d/ui/EmoteBar.js");
    check("D4 emote controls reach 40px",
        !/width:34px; height:34px/.test(emote) &&
        !/min-height:3[0268]px/.test(emote));
    const admin = read("src/game3d/ui/AdminReportsView.js");
    check("D5 admin reports controls styled >= 40px",
        /\.p3d-admin-reports button,/.test(admin) &&
        /min-height: 40px/.test(admin));
}

// ---- E. viewport / noscript ----
{
    const index = read("index.html");
    check("E1 pinch-zoom not locked",
        !/maximum-scale/.test(index.replace(/<!--[\s\S]*?-->/g, "")) &&
        !/user-scalable\s*=\s*no/.test(index));
    check("E2 noscript message present",
        /<noscript>/.test(index) && /needs JavaScript/.test(index));
}

// ---- F. dialog semantics ----
{
    const attrs = {};
    const doc = { createElement: () => ({
        className: "", style: {},
        setAttribute(k, v) { attrs[k] = v; }
    }) };
    createProtoLayer(doc, { kind: "ov", label: "Settings" });
    // Step 230 M3: layer is scrim only; the panel inside
    // carries the single dialog trio (no nested duplicate).
    check("F1 proto layer carries no duplicate dialog",
        attrs.role === undefined &&
        attrs["aria-modal"] === undefined &&
        attrs["aria-label"] === undefined);
    const popups = read("src/game3d/ui/ProtoPopups.js");
    check("F2 panel is the one modal, trap+restore wired",
        /role: "dialog", "aria-modal": "true"/.test(popups) &&
        popups.includes("_trapTab(event)") &&
        popups.includes("entry.opener"));
    check("F3 wallet aria-label only on the button branch",
        /if \(onWallet\) \{\s*walletButton\.setAttribute\("aria-label", "Wallet"\);/.test(
            read("src/game3d/ui/protoPage.js")));
}

// ---- G. service worker ----
{
    const sw = read("public/sw.js");
    check("G1 stable-name art revalidates, hashed stays cached",
        /asset-revalidate/.test(sw) &&
        /\/assets\/design\//.test(sw) &&
        /stale-while-revalidate/.test(sw));
}

// ---- H. focus rescue ----
{
    const mk = () => {
        const el = {
            style: {}, attrs: {}, focused: false,
            children: new Set(),
            contains(node) { return this.children.has(node); },
            getAttribute(k) { return this.attrs[k] ?? null; },
            setAttribute(k, v) { this.attrs[k] = v; },
            focus() { this.focused = true; }
        };
        return el;
    };
    const login = mk();
    const lobby = mk();
    const button = {};
    login.children.add(button);
    const prevDoc = globalThis.document;
    globalThis.document = { activeElement: button, body: {} };
    try {
        const vs = new ViewState();
        vs.register(VIEW.LOGIN, login);
        vs.register(VIEW.LOBBY, lobby);
        vs.show(VIEW.LOGIN);
        check("H1 focus inside shown view is left alone",
            lobby.focused === false && login.focused === false);
        vs.show(VIEW.LOBBY);
        check("H2 stranded focus moves to the shown view",
            lobby.focused === true &&
            lobby.attrs.tabindex === "-1");
    } finally {
        if (prevDoc === undefined) delete globalThis.document;
        else globalThis.document = prevDoc;
    }
}

// ---- I. long-press copy-text (Sir, 21 Dec 2026) ----
{
    const css = read("src/style.css");
    const body = css.slice(css.indexOf("\nbody {"), css.indexOf("}", css.indexOf("\nbody {")));
    check("I1 body kills selection + iOS callout",
        /-webkit-user-select:\s*none/.test(body) &&
        /(?<!-webkit-)user-select:\s*none/.test(body) &&
        /-webkit-touch-callout:\s*none/.test(body) &&
        /-webkit-tap-highlight-color:\s*transparent/.test(body));
    const optIn = css.slice(css.indexOf("input, textarea,"));
    check("I2 inputs/textarea/contenteditable/UID stay selectable",
        optIn.startsWith('input, textarea,\n[contenteditable]:not([contenteditable="false"]),\n.p3d-profile__uid') &&
        /user-select:\s*text/.test(optIn.slice(0, 300)) &&
        /-webkit-touch-callout:\s*default/.test(optIn.slice(0, 300)));
    check("I3 images cannot long-press-save/drag",
        /img \{\s*-webkit-touch-callout:\s*none;\s*-webkit-user-drag:\s*none;/.test(css));
    const main = read("src/game3d/main3d.js");
    const guard = main.slice(main.indexOf('addEventListener("contextmenu"'));
    check("I4 contextmenu prevented except text fields/UID",
        guard.length > 0 && guard.slice(0, 600).includes("event.preventDefault()") &&
        guard.slice(0, 600).includes("input, textarea, select") &&
        guard.slice(0, 600).includes(".p3d-profile__uid"));
}

console.log(`\nStep223eTechFaultsTest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
