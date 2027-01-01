// Step478 cycle46: HUD/FineAim board chips at the 11px label
// floor + arenaTheme legacy shades normalized to arenaTokens.
// Exempt (pinned below): ball/table/cue/avatar/coin art palette,
// banner display shadows, ambient glow, power-grip texture,
// potted-chip dim ink, turn-dot glyph (not a label), and the
// non-board page labels arenaTheme still sets below 11px
// (room/lobby/result/install/board-tab: out of chip scope).
import assert from "node:assert";
import fs from "node:fs";
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const dir = new URL("../", import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, dir), "utf8");

// 1. Board files: no font-size / font shorthand / clamp floor
//    below 11px anywhere (Step477 checked font-size only, so
//    shorthand chips slipped through).
for (const f of ["GameplayHUD.js", "FineAim.js",
    "PocketCallUI.js", "CueBallEnglishUI.js"]) {
  const s = read(f);
  ok(!/font-size:\s*(?:[0-9](?:\.\d)?|10(?:\.5)?)px/.test(s),
    `${f} font-size floor 11px`);
  ok(!/font:\s*[^;{}]*?\s(?:[0-9](?:\.\d)?|10(?:\.5)?)px\//.test(s),
    `${f} font shorthand floor 11px`);
  ok(!/font(?:-size)?:[^;{}]*clamp\((?:[0-9](?:\.\d)?|10(?:\.5)?)px/
    .test(s), `${f} clamp floor 11px`);
}

// 2. arenaTheme board selectors at floor; only the pinned
//    non-board labels + turn-dot glyph may sit below 11px.
const theme = read("arenaTheme.js");
const below = theme.split("\n").filter((l) =>
  /font(?:-size)?:[^;}]*\b(?:[0-9](?:\.\d)?|10(?:\.5)?)px/.test(l) &&
  !/1[123]\.5px/.test(l));
const allowed = ["p3d-room__", "p3d-lobby__again-label",
  "p3d-install__title", "p3d-lobby__practice-label",
  "p3d-lobby__swipe-hint", "p3d-result__", "p3d-board__tab",
  "p3d-player--active .p3d-player__turn::before"];
for (const l of below)
  ok(allowed.some((a) => l.includes(a)) ||
     /font: 700 10px\/1 \$\{BODY\}/.test(l),
     `arena below-floor only pinned: ${l.trim().slice(0, 60)}`);
ok(below.length <= 14, `arena below-floor count ${below.length}`);

// 3. Container reflows, not smaller text.
for (const s of ["Step478 cycle46", "width:48px!important",
    "white-space:normal!important", "top:-26px!important",
    "SMALL BALLS (2027-01-01)", "font-size:11px;line-height:1;letter-spacing:0;color:#fff",
    ".p3d-player__count{font-size:11px",
    ".p3d-fineaim__btn--zoom{font-size:11px"])
  ok(theme.includes(s), `theme reflow ${s}`);
const pocket = read("PocketCallUI.js");
for (const s of ["width:84px;height:24px", "font:800 11px/24px",
    "W - 88", "- 6 - 84"])
  ok(pocket.includes(s), `called chip ${s}`);
ok(read("GameplayHUD.js").includes("clamp(96px, 15vw, 124px)"),
  "mobile balls panel widened");

// 4. arenaTheme surface shades normalized to arenaTokens.
const bad = ["#edefe8", "#a3aa9e", "#8a9285", "#7e8779",
  "#c9cec4", "#070907", "#0f150f", "#101a0c", "#151b13",
  "#0b0e0a", "#0f130e", "#050605", "#0b0f05", "#ff7a75",
  "#ff8a72", "#ff8a85", "#ff9a9a", "#ff9a95", "#ff9b8c",
  "#ffb4a8", "#ff5a4e", "#8ccbff", "#e2ffa6", "#d8ff8a",
  "#141b12", "#121a10", "#11150f", "#0f140d", "#1a1608",
  "#1a0f0d", "#2a362a", "#121a12", "#1f8a6a",
  "rgba(237,239,232", "rgba(237, 239, 232", "rgba(255,122,117"];
for (const hex of bad)
  ok(!theme.toLowerCase().includes(hex), `theme no ${hex}`);
for (const s of ['var(--arena-bg, #070A07)',
    'var(--arena-card-1, #0D120D)', 'var(--arena-card-2, #161F16)',
    'var(--arena-text, #EEF1E8)'])
  ok(theme.includes(s), `token fallback ${s}`);

// 5. Art palette exemptions stay (ball identification intact).
for (const hex of ["#F6B81C", "#1648C9", "#DF1B2D", "#7B2AE0",
    "#F26A0A", "#12B45E", "#862233", "#FBF8EF", "#F1ECDF",
    "#3a2616", "#1d8a4e", "#4c5747", "#6b5a2e", "#FFE68A",
    "#B81C1C", "#3a4335"])
  ok(theme.includes(hex), `art exempt kept ${hex}`);
console.log(`Step478Test ${n}/${n} PASS`);
