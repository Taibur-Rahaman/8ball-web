// Step477: all-pages guideline/native correction.
// Page surfaces use arenaTokens aliases only; label floor 11px;
// weight never 900. Art palettes (venue/cue/avatar) exempt.
import assert from "node:assert";
import fs from "node:fs";
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const dir = new URL("../", import.meta.url);
const skip = new Set(["venueArt.js","cuePalettes.js","avatars.js",
  "glossyIcons.js","resourceArt.js","arenaTheme.js",
  "GameplayHUD.js","FineAim.js"]);
const bad = ["#edefe8","#a3ac9c","#141b11","#18220f","#0b0e0a",
  "#070907","#ff8a7a","#ff7a75","#8ccbff","#06131c"];
let files = 0;
for (const name of fs.readdirSync(dir)) {
  if (!name.endsWith(".js") || skip.has(name)) continue;
  const s = fs.readFileSync(new URL(name, dir), "utf8");
  files++;
  for (const hex of bad)
    ok(!s.toLowerCase().includes(hex), `${name} no ${hex}`);
  ok(!/font-size:\s*(?:9(?:\.5)?|10(?:\.5)?)px/.test(s),
    `${name} label floor 11px`);
  ok(!/font-weight:\s*900/.test(s), `${name} weight <=800`);
}
ok(files > 90, `audited ${files} page files`);
const board = fs.readFileSync(new URL("LeaderboardView.js", dir), "utf8");
ok(board.includes("background:#c6ff5a"), "ranks selected pill lime");
console.log(`Step477Test ${n}/${n} PASS (${files} files)`);
