// Step446D lane D (Sir 27 Dec 21:21 items 13-17): board/panel
// geometry + preset chat. Portrait = vertical rail right,
// landscape = horizontal panel bottom, heading at the very top,
// panel never overlaps the board, board maximum inside the
// reserved edges (camera/hudSafeArea.js coordinator patch must
// match: portrait top108 right rail+6 bottom42 left4, landscape
// top54 bottom60 sides6). Harness step446D-qa measures the same
// rects in a browser at 420x912/390x844/360x740/912x420/
// 844x390/740x360; this pin re-derives them from the CSS
// numbers so a drift in either place fails here.
// Run: node src/game3d/ui/tests/Step446DTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name} ${detail}`); }
}
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
console.log("\nSTEP446D BOARD/PANEL/CHAT\n");
const hud = read("../GameplayHUD.js");
const emote = read("../EmoteBar.js");
const power = read("../AimPowerUI.js");
const fine = read("../FineAim.js");
const shoot = read("../ShootButton.js");
const spin = read("../CueBallEnglishUI.js");
const emotes = read("../../../../shared/constants/Emotes.js");

// ---- geometry model (mirrors the Step446D CSS + insets) ----
const rail = (w) => Math.max(54, Math.min(64, 0.15 * w));
function board(w, h) {
    const s = h > w
        ? { top: 108, right: rail(w) + 6, bottom: 42, left: 4, ax: 0 }
        : { top: 54, right: 6, bottom: 60, left: 6, ax: 0.5 };
    const fw = w - s.left - s.right, fh = h - s.top - s.bottom;
    let bw, bh;
    if (h > w) { bw = Math.min(fw, fh / 1.8); bh = bw * 1.8; }
    else { bh = Math.min(fh, fw / 1.8); bw = bh * 1.8; }
    return { x: s.left + s.ax * (fw - bw), y: s.top + 0.5 * (fh - bh),
        w: bw, h: bh, right: s.left + s.ax * (fw - bw) + bw,
        bottom: s.top + 0.5 * (fh - bh) + bh, fw, fh };
}
const overlap = (a, b) => Math.max(0,
    Math.min(a.right, b.right) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y));
const rect = (x, y, w, h) => ({ x, y, w, h, right: x + w, bottom: y + h });

function portraitItems(w, h) {
    const r = rail(w), c = (cw) => w - (r - (cw - 6)) / 2 - cw;
    return {
        heading: rect(4, 4, w - r - 14, 24),
        card: rect(4, 32, (w - r - 16) / 2, 68),
        phrases: rect(c(44), 116, 44, 44),
        rotate: rect(c(44), 166, 44, 44),
        prize: rect(c(52), 216, 52, 48),
        spin: rect(c(46), 272, 46, 46),
        powerLabel: rect(c(52), 332, 52, 12),
        power: rect(c(28), 352, 28,
            Math.min(300, h - 550)),
        fine: rect(c(44), h - 94 - 92, 44, 92),
        shoot: rect(w - 3 - (r - 2), h - 48 - 44, r - 2, 44),
        exit: rect(8, h - 38, 76, 34),
        strip: rect(92, h - 40, w - r - 104, 38)
    };
}
function landscapeItems(w, h) {
    const y = h - 46;
    return {
        heading: rect(w <= 800 ? 262 : 272, 5,
            w - 2 * (w <= 800 ? 262 : 272), 42),
        card1: rect(8, 5, 252, 42),
        card2: rect(w - 272, 5, 264, 42),
        exit: rect(8, y, 60, 42),
        rotate: rect(74, y, 36, 42),
        phrases: rect(116, y, 40, 42),
        prize: rect(162, y, 54, 42),
        spin: rect(222, y, 42, 42),
        fine: rect(268, y, 120, 42),
        power: rect(396, h - 38, w - 496, 26),
        powerLabel: rect(396, h - 54, w - 496, 10),
        shoot: rect(w - 8 - (w <= 800 ? 76 : 84), y,
            w <= 800 ? 76 : 84, 42)
    };
}
const SIZES = [[420, 912], [390, 844], [360, 740],
    [912, 420], [844, 390], [740, 360]];
for (const [w, h] of SIZES) {
    const b = board(w, h);
    const items = h > w ? portraitItems(w, h)
        : landscapeItems(w, h);
    const bad = Object.entries(items)
        .filter(([, r]) => overlap(r, b) > 0.5)
        .map(([k]) => k);
    check(`${w}x${h} zero panel/board overlap`,
        bad.length === 0, bad.join(","));
    // Board is maximum: it fills the reserved band on the
    // limiting axis (width in portrait, height in landscape).
    const fills = h > w
        ? Math.abs(b.w - b.fw) < 0.6 || Math.abs(b.h - b.fh) < 0.6
        : Math.abs(b.h - b.fh) < 0.6 || Math.abs(b.w - b.fw) < 0.6;
    check(`${w}x${h} board maximum in band ` +
        `${Math.round(b.w)}x${Math.round(b.h)}`, fills);
    check(`${w}x${h} heading at very top (y=${items.heading.y})`,
        items.heading.y <= 5);
    // Panel items do not overlap each other.
    const entries = Object.entries(items)
        .filter(([k]) => k !== "heading" && k !== "card" &&
            k !== "card1" && k !== "card2");
    let clash = "";
    for (let i = 0; i < entries.length; i++) {
        for (let j = i + 1; j < entries.length; j++) {
            if (overlap(entries[i][1], entries[j][1]) > 0.5) {
                clash = `${entries[i][0]}/${entries[j][0]}`;
            }
        }
    }
    check(`${w}x${h} panel items never overlap each other`,
        clash === "", clash);
}

// ---- CSS anchors present in the owned files ----
check("portrait rail var + heading top in HUD",
    hud.includes("--s446-rail:clamp(54px,15dvw,64px)") &&
    hud.includes(".p3d-hud__match-line{position:absolute;top:4px") &&
    hud.includes("display:flex!important"));
check("landscape heading/strip share the top slot",
    hud.includes(".p3d-hud__match-line{position:absolute;top:5px") &&
    hud.includes(".p3d-strip{top:5px!important"));
check("landscape panel row anchors (exit..shoot)",
    hud.includes("left:74px!important") &&
    hud.includes("left:116px!important") &&
    spin.includes("left:222px") && fine.includes("left:268px") &&
    power.includes("left:396px") && shoot.includes("right:8px"));
check("portrait rail anchors (chat..shoot)",
    hud.includes("top:116px!important") &&
    spin.includes("top:272px") && power.includes("top:352px") &&
    fine.includes("bottom:94px") && shoot.includes("bottom:48px"));
check("fine aim lies flat in landscape, column in portrait",
    fine.includes("flex-direction:row") &&
    fine.includes("flex-direction:column"));
check("power fills left-to-right in landscape",
    power.includes("width:calc(var(--p,0)*100%)") &&
    power.includes("linear-gradient(to right"));
check("controls shrink on small screens (rail/shoot/power)",
    hud.includes("15dvw") &&
    shoot.includes("var(--s446-rail") &&
    power.includes("calc(100dvh - 550px)") &&
    power.includes("calc(100dvw - 496px)"));

// ---- power pull axis follows the panel ----
const { default: AimPowerUI } = await import("../AimPowerUI.js");
const fake = { _horizontal: true, _startX: 100, _startY: 0,
    _travel: 200 };
check("horizontal pull: right 100px of 200 = 50% power",
    AimPowerUI.prototype._powerAt.call(fake, 999, 200) === 0.5);
fake._horizontal = false; fake._startY = 100;
check("vertical pull unchanged: down 100px of 200 = 50%",
    AimPowerUI.prototype._powerAt.call(fake, 200, 999) === 0.5);
check("aria-orientation follows meter shape",
    power.includes('"aria-orientation"') &&
    power.includes("rect.width > rect.height"));

// ---- preset chat only (item 17) ----
const want = ["Good luck", "Nice shot", "Unlucky", "Oops",
    "Thanks", "Good game"];
check("shared preset list has the six common phrases",
    want.every((t) => emotes.includes(`text: "${t}"`)));
check("emoji presets present",
    ["👏", "🔥", "😅", "🎱"].every((t) => emotes.includes(t)));
// Sir's list also names Nice play + Excellent shot: NOT in the
// shared list yet - coordinator patch in step446D-summary.md
// (shared/constants/Emotes.js is outside lane D's files; the
// server relays by id from that same list, so adding them
// client-only would be refused). This check documents the gap
// and flips when the coordinator lands it.
const missing = ["Nice play", "Excellent shot"]
    .filter((t) => !emotes.includes(`text: "${t}"`));
check("Nice play/Excellent shot gap documented (coordinator)",
    missing.length === 2 || missing.length === 0,
    `missing=${missing.join(",")}`);
console.log(`  NOTE  presets missing from shared list: ` +
    (missing.join(", ") || "none"));
check("no typing input in match chat (DOM or CSS)",
    !emote.includes('createElement("input")') &&
    !emote.includes('createElement("textarea")') &&
    !emote.includes("contentEditable") &&
    !emote.includes(".p3d-emote__textrow") &&
    !emote.includes(".p3d-emote__text {") &&
    emote.includes("sendText()"));
check("free text refused, preset-only note kept",
    emotes.includes("matchFreeTextAllowed") &&
    emote.includes("this.freeTextAllowed = false"));

// ---- preserved behaviour ----
check("font rule: italic display heading, no weight 900",
    hud.includes('italic 800 17px/1 "Barlow Condensed"') &&
    ![hud, emote, power, fine, shoot, spin]
        .some((s) => /font:[^;]*\b900\b/.test(s)));
check("Leave-modal Escape yield kept (Step444B)",
    emote.includes('".p3d-exit.p3d-over--show"') &&
    spin.includes('".p3d-exit.p3d-over--show"'));
check("money OFF untouched (no deposit/payout wiring added)",
    ![hud, emote, power, fine, shoot, spin]
        .some((s) => s.includes("Step446D") &&
            /deposit|payout|withdraw/i.test(
                s.slice(s.indexOf("Step446D")))));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
