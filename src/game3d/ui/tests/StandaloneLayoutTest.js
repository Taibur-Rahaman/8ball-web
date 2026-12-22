// ============================================================
// INSTALLED ON THE HOME SCREEN (2026-12-08)
// ============================================================
//
// On the owner's iPhone Air, with the app installed from Safari,
// the lobby's header sat under the status bar and a dark band
// showed below the bottom menu. This pins the two fixes:
//
//   A. the phone lobby card leaves room for the status bar
//   B. an installed app is sized with 100vh, not 100dvh (which
//      iOS reports short in an installed app), on the page itself
//      and on every card that was sized to the screen
//
// It reads the real stylesheets. It cannot prove how an iPhone
// lays them out; that check is the owner's, on the device.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { ARENA_THEME_CSS as ARENA_CSS } from "../arenaTheme.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../..");
const styleCss = readFileSync(path.join(root, "src/style.css"), "utf8");
const indexHtml = readFileSync(path.join(root, "index.html"), "utf8");

let passed = 0;
let failed = 0;

function check(label, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log("  PASS", label);
    } else {
        failed += 1;
        console.log("  FAIL", label, detail ? `- ${detail}` : "");
    }
}

/** The body of the first block that starts with `head`, braces matched. */
function blockAfter(source, head, from = 0) {
    const at = source.indexOf(head, from);
    if (at < 0) {
        return "";
    }
    const open = source.indexOf("{", at);
    let depth = 0;
    for (let i = open; i < source.length; i += 1) {
        if (source[i] === "{") { depth += 1; }
        if (source[i] === "}") {
            depth -= 1;
            if (depth === 0) {
                return source.slice(open + 1, i);
            }
        }
    }
    return "";
}

console.log("A. room for the status bar");

check("A1 the page still draws under the status bar (the reason room is needed)",
    /viewport-fit=cover/.test(indexHtml) &&
    /apple-mobile-web-app-status-bar-style" content="black-translucent"/.test(indexHtml));

check("A2 the phone lobby card pads its top by the safe area",
    /\.p3d-lobby \.p3d-lobby__card \{ padding-top: max\(10px, env\(safe-area-inset-top, 0px\)\); \}/
        .test(ARENA_CSS));

check("A3 and never less than the 10px it had",
    ARENA_CSS.includes("padding-top: max(10px, env(safe-area-inset-top, 0px))"));

check("A4 that rule comes after the card's own padding, so it wins",
    ARENA_CSS.lastIndexOf("padding-top: max(10px, env(safe-area-inset-top, 0px))") >
    ARENA_CSS.indexOf(".p3d-lobby__card { padding: 10px 12px 0;"));

check("A5 the empty message line holds no room under the phone menu",
    /\.p3d-lobby \.p3d-lobby__status:empty \{ min-height: 0; height: 0; margin: 0; padding: 0; \}/
        .test(ARENA_CSS));

check("A6 and is not hidden, so a screen reader still hears it",
    !/__status:empty \{[^}]*display:\s*none/.test(ARENA_CSS));

console.log("B. an installed app is the whole screen");

const STANDALONE = "@media all and (display-mode: standalone)";
const page = blockAfter(styleCss, STANDALONE);

check("B1 style.css sizes html, body and #app with 100vh when installed",
    /html,\s*body,\s*#app\s*\{\s*height: 100vh;/.test(page));

check("B2 after the dvh rule, so it wins when installed",
    styleCss.indexOf(STANDALONE) > styleCss.indexOf("height: 100dvh"));

check("B3 a browser tab keeps dvh",
    /@supports \(height: 100dvh\)/.test(styleCss));

const caps = blockAfter(ARENA_CSS, STANDALONE + " {");
const fills = blockAfter(ARENA_CSS, STANDALONE + " and (max-width: 900px)");

for (const card of [
    ".p3d-lobby__card", ".p3d-board__card", ".p3d-friends__card",
    ".p3d-profile .p3d-over__card", ".p3d-tour .p3d-over__card",
    ".p3d-tdet .p3d-over__card", ".p3d-tover__card",
    ".p3d-tjoin__card", ".p3d-tres__card"
]) {
    check(`B4 ${card} is capped at 100vh when installed`,
        caps.includes(`html ${card}`) && /max-height: 100vh;/.test(caps));
}

check("B5 the result and dialog card keeps its 24px margin",
    /html \.p3d-over__card \{ max-height: calc\(100vh - 24px\); \}/.test(caps));

// Step 283 (2026-12-22): ".p3d-wallet-over .p3d-over__card"
// left this list with the dead-class sweep - the wrapper
// class has no production DOM creator (WalletPanel's root
// is protoPage chrome), so its arena rules were removed.
// The six live cards stay pinned.
for (const card of [
    ".p3d-lobby__card", ".p3d-board .p3d-board__card",
    ".p3d-friends .p3d-friends__card", ".p3d-profile .p3d-over__card",
    ".p3d-tour .p3d-over__card",
    ".p3d-tdet .p3d-over__card"
]) {
    check(`B6 ${card} fills 100vh on an installed phone`,
        fills.includes(`html ${card}`) && /min-height: 100vh;/.test(fills));
}

check("B7 nothing installed is sized with dvh",
    !/dvh/.test(caps) && !/dvh/.test(fills) && !/dvh/.test(page));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
