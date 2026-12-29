// Step479 cycle47: non-board page labels at the 11px floor.
// Step477 checked font-size only and skipped arenaTheme;
// Step478 fixed board chips and pinned the non-board labels
// below floor. This suite audits ALL of src + index.html +
// public for font-size, font shorthand and font clamp()
// minimums below 11px (spacing clamps are not type).
//
// Exemptions, with reasons:
// - arenaTheme turn dot: content "●" glyph at 7px, not a label.
// - SVG icon/art text (avatars/badges/glossyIcons/modeArt/
//   protoPage/resourceArt): viewBox units inside scaled art,
//   ball/icon identification, not page labels.
// - Canvas ball/table textures (BallTextures/TableMaterials):
//   display art scaled with the 3D scene.
// - Fluid em system (protoTheme fitProto root, .px labels in
//   em): whole-page artboard scaling; flooring every em label
//   rescales the design system and needs a design decision.
//   Smallest em labels are 1.05em (9.5px at the 844x390 root
//   9.07px, 11.9px at the 390x844 root 11.31px).
// - HomeView --u labels above 1.1u: same fluid artboard;
//   <=1.1u labels are floored with max(11px,...) below.
// - GameplayHUD banner title 62%: of a clamp() display title,
//   display art, board scope (Step478).
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const root = new URL("../../../../", import.meta.url).pathname;

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "tests") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(js|css|html)$/.test(e.name) &&
             !e.name.endsWith("Test.js")) out.push(p);
  }
  return out;
}
const files = [...walk(path.join(root, "src")),
  ...walk(path.join(root, "public")),
  path.join(root, "index.html")];
ok(files.length > 150, `audited ${files.length} files`);

const below = [];
for (const f of files) {
  const s = fs.readFileSync(f, "utf8");
  const rel = path.relative(root, f);
  for (const m of s.matchAll(/font-size\s*:\s*([0-9.]+)px/g))
    if (+m[1] < 11 && !s.slice(Math.max(0, m.index - 30), m.index)
        .includes('"● "'))
      below.push(`${rel} font-size ${m[1]}px`);
  for (const m of s.matchAll(
      /\bfont\s*:[^;{}]*?\s([0-9.]+)px\s*(?:\/|["'a-zA-Z$])/g))
    if (+m[1] < 11) below.push(`${rel} font shorthand ${m[1]}px`);
  for (const m of s.matchAll(
      /(?:font-size|font|--p3d-type-[a-z]+)\s*:[^;{}]*?clamp\(\s*([0-9.]+)px/g))
    if (+m[1] < 11) below.push(`${rel} clamp min ${m[1]}px`);
}
ok(below.length === 0,
  `no non-exempt label below 11px: ${below.slice(0, 8).join("; ")}`);

const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
// arenaTheme non-board labels raised (Step478 pin retired).
const theme = read("src/game3d/ui/arenaTheme.js");
for (const s of [".p3d-room__fee::before { content: \"ENTRY\"; " +
    "font: 700 11px/1", ".p3d-lobby__again-label",
    ".p3d-install__title", ".p3d-lobby__practice-label",
    ".p3d-lobby__swipe-hint", ".p3d-result__label",
    ".p3d-board__tab { padding: 0 4px; font-size: 11px"])
  ok(theme.includes(s), `arenaTheme ${s.slice(0, 40)}`);
ok(theme.includes('content: "● "; font-size: 7px'),
  "turn-dot glyph exemption kept");
// Fluid floors: HomeView <=1.1u labels, ChatDrawer root.
const home = read("src/game3d/ui/HomeView.js");
ok((home.match(/max\(11px,calc\(var\(--u\)/g) || []).length >= 11,
  "HomeView small --u labels floored");
ok(!/font-size:calc\(var\(--u\)\*1(\.0[0-9]?)?\)/.test(home),
  "no unfloored <=1.1u HomeView label");
const drawer = read("src/game3d/ui/ChatDrawer.js");
for (const s of ["max(11px,min(16px,1.25vw,2.33dvh))",
    "max(11px,min(16px,2.9vw))"])
  ok(drawer.includes(s), `ChatDrawer root floor ${s}`);
// Container reflows, not smaller text.
ok(read("src/game3d/ui/missingPages223Shared.js")
  .includes(".mp-first-rail-pill{padding:5px 2px;"),
  "rail pill padding trimmed for 58px rail");
ok(read("src/game3d/ui/ProtoVenuesLazy.js")
  .includes("padding:0 5px;min-height:19px;height:19px"),
  "venue play chip height for 11px");
ok(read("src/game3d/ui/designTokens.js")
  .includes("--p3d-type-label: 700 clamp(11px,0.8vw,11px)"),
  "type-label token floored");
// Money stays OFF.
ok(read("server/config/deposits.js")
  .includes("SUPPORTED_DEPOSIT_NETWORKS = Object.freeze([])"),
  "deposit allowlist empty");
console.log(`Step479Test ${n}/${n} PASS (${files.length} files)`);
