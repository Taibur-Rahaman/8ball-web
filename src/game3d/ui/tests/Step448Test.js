// Step448 (Sir 27 Dec 23:12): Claude FinalMatch exact board.
// No invented heading, design cards/row2, slim 52px portrait rail
// + 56px landscape columns hugging the table, dark rails, board
// maximum in band, panel never overlaps. Harness step448-qa
// measures same rects P420/390/360 L912/844/740.
// Run: node src/game3d/ui/tests/Step448Test.js
import { readFileSync } from "node:fs";
import { hudSafeArea, PORTRAIT_INSETS, LANDSCAPE_COLUMN,
    LANDSCAPE_TOP, LANDSCAPE_BOTTOM }
    from "../../camera/hudSafeArea.js";
let passed = 0, failed = 0;
const check = (n, c, d = "") => { c ? passed++ : failed++;
    console.log(`  ${c ? "PASS" : "FAIL"}  ${n} ${c ? "" : d}`); };
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const hud = read("../GameplayHUD.js"), power = read("../AimPowerUI.js"),
    spin = read("../CueBallEnglishUI.js"), fine = read("../FineAim.js"),
    shoot = read("../ShootButton.js"), emote = read("../EmoteBar.js"),
    arena = read("../arenaTheme.js"), pool = read("../../core/Pool3D.js");

check("portrait insets design", PORTRAIT_INSETS.top === 138 &&
    PORTRAIT_INSETS.right === 56 && PORTRAIT_INSETS.bottom === 52 &&
    PORTRAIT_INSETS.left === 6);
check("landscape slim columns", LANDSCAPE_COLUMN === 56 &&
    LANDSCAPE_TOP === 52 && LANDSCAPE_BOTTOM === 4);
check("short portrait compresses",
    hudSafeArea(360, 700).top === 124 &&
    hudSafeArea(360, 700).bottom === 48);
check("heading whose-move top P+L (Step449B)",
    hud.includes("Step449B cycle17") && hud.includes("top:98px;left:84px") && hud.includes("top:5px;left:262px"));
check("design cards P94 L44 radius14/24",
    hud.includes("height:94px!important") &&
    hud.includes("height:44px!important") &&
    hud.includes("border-radius:14px!important") &&
    hud.includes("border-radius:24px!important"));
check("card grid display forced", hud.includes("display:grid!important"));
check("slim rail/col vars", hud.includes("--s448-rail:52px") &&
    hud.includes("--s448-col:56px") && hud.includes("--s448-colx"));
check("row2 exit/rotate/chat", hud.includes("top:108px!important") &&
    hud.includes("width:70px!important"));
check("power vertical both", power.includes("right:18px;width:28px") &&
    power.includes("height:calc(100dvh - 186px)"));
check("spin/fine/shoot in columns",
    spin.includes("top:214px") && fine.includes("bottom:64px") &&
    shoot.includes("width:56px;min-width:56px;height:42px"));
check("bubble design slot", emote.includes("left:86px;right:146px") &&
    emote.includes("width:150px;height:30px"));
check("dark rails", pool.includes("RAIL_DARKEN = 0.55") &&
    pool.includes("multiplyScalar(RAIL_DARKEN)"));
check("sound/called clear", arena.includes("Step448: sound in row2"));

function board(w, h) {
    const s = hudSafeArea(w, h, {});
    const fw = w - s.left - s.right, fh = h - s.top - s.bottom;
    let bw, bh;
    if (h > w) { bw = Math.min(fw, fh / 1.8); bh = bw * 1.8; }
    else { bh = Math.min(fh, fw / 1.8); bw = bh * 1.8; }
    const ax = s.alignX ?? 0.5;
    return { x: s.left + ax * (fw - bw), y: s.top + 0.5 * (fh - bh),
        w: bw, h: bh, right: s.left + ax * (fw - bw) + bw,
        bottom: s.top + 0.5 * (fh - bh) + bh, fw, fh };
}
const rect = (x, y, w, h) => ({ x, y, w, h, right: x + w, bottom: y + h });
const overlap = (a, b) => Math.max(0,
    Math.min(a.right, b.right) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y));

for (const [w, h] of [[420, 912], [390, 844], [360, 740], [320, 568]]) {
    const b = board(w, h), short = h <= 700;
    const items = {
        cards: rect(6, 6, w - 12, short ? 76 : 84),
        row2: rect(6, short ? 86 : 96, w - 12, short ? 34 : 38),
        prize: rect(w - 53, short ? 124 : 138, 50, short ? 42 : 46),
        spin: rect(w - 51, short ? 172 : 190, 46, 46),
        power: rect(w - 42, short ? 246 : 272, 28,
            Math.max(56, h - (short ? 402 : 434))),
        fine: rect(w - 50, h - (short ? 52 : 58) - (short ? 80 : 88),
            44, short ? 80 : 88),
        strip: rect(6, b.bottom + 6, w - 68, short ? 40 : 44),
        shoot: rect(w - 56, b.bottom + 6, 50, short ? 40 : 44)
    };
    const bad = Object.entries(items)
        .filter(([, r]) => overlap(r, b) > 0).map(([k]) => k);
    check(`P${w}x${h} board ${Math.round(b.w)}x${Math.round(b.h)} ` +
        `no overlap, rail50`, bad.length === 0, bad.join(","));
    check(`P${w} board fills band limiting axis`,
        Math.abs(b.w - b.fw) < 1 || Math.abs(b.h - b.fh) < 1);
}
for (const [w, h] of [[912, 420], [844, 390], [740, 360], [568, 320]]) {
    const b = board(w, h);
    const colx = Math.max(0, (w - Math.min(w - 112, (h - 56) * 1.8)) / 2 - 56);
    const items = {
        cards: rect(6, 5, w - 12, 42),
        exit: rect(colx + 3, 52, 50, 36), rotate: rect(colx + 6, 94, 44, 36),
        spin: rect(colx + 5, 136, 46, 46),
        fine: rect(colx + 6, h - 132, 44, 80),
        chat: rect(colx + 6, h - 40, 44, 36),
        prize: rect(w - colx - 53, 52, 50, 46),
        power: rect(w - colx - 42, 120, 28, h - 172),
        shoot: rect(w - colx - 53, h - 44, 50, 40)
    };
    const bad = Object.entries(items)
        .filter(([, r]) => overlap(r, b) > 0).map(([k]) => k);
    check(`L${w}x${h} board ${Math.round(b.w)}x${Math.round(b.h)} ` +
        `gutter${Math.round(b.x)} no overlap`, bad.length === 0,
        bad.join(","));
    check(`L${w} board bigger than step447 bottom-panel`,
        b.w > (h - 114) * 1.8);
}
console.log(`\nSTEP448 ${passed}/${passed + failed}`);
process.exit(failed ? 1 : 0);
