// Step472 cycle40 pins: Season Pass modal tier cards +
// Home This Week / Shop promo fill.
import assert from "node:assert";
import fs from "node:fs";
import { TYPOGRAPHY_CSS } from "../arenaTypography.js";
const pop = fs.readFileSync(
    new URL("../ProtoPopupScreens.js", import.meta.url), "utf8");
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
ok(pop.includes('"trk2 sp-pop-track"'), "modal track scoped class");
ok(pop.includes('"tier sp-pop-tier"'), "modal tier scoped class");
const block = TYPOGRAPHY_CSS.slice(
    TYPOGRAPHY_CSS.indexOf("Step472 cycle40"));
ok(block.length > 500, "step472 block present");
// Compact single-line header, no 2.4em line-height wrap.
ok(/sp-pop-tier \.no\{[^}]*white-space:nowrap!important/.test(block),
    "tier header nowrap single line");
ok(/sp-pop-tier \.no\{[^}]*min-height:36px!important/.test(block),
    "tier header compact 36px");
ok(/sp-pop-tier \.no\{[^}]*line-height:1\.1!important/.test(block),
    "tier header tight line-height");
// Grid: 4 col, phone portrait 2x2.
ok(/sp-pop-track\{[^}]*repeat\(4,minmax\(0,1fr\)\)/.test(block),
    "tier track 4 columns");
ok(block.includes("@media (max-aspect-ratio:1/1)"),
    "portrait breakpoint present");
ok(/repeat\(2,minmax\(0,1fr\)\)/.test(block),
    "portrait 2x2 tier grid");
// Reward cards equal height, text reserve.
ok(/sp-pop-tier \.rw\{[^}]*flex:1!important/.test(block),
    "reward card stretches equal");
ok(/sp-pop-tier \.rw \.t\{[^}]*min-height:2\.6em/.test(block),
    "reward text 2-line reserve");
// Home bottom row fill, landscape only.
ok(block.includes("Step472b"), "home fill block present");
ok(/fh-main\{align-content:start!important\}/.test(block),
    "home grid no leftover stretch");
ok(/fh-week \.fh-goals\{flex:1!important/.test(block),
    "this week goals fill");
ok(/fh-promo-av[^{]*\{[^}]*8\.6/.test(block),
    "shop promo art scaled up");
ok(/fh-live \.fh-live-rail\{flex:1!important/.test(block),
    "live rail fills");
ok(!/font-size:(?:[0-9]|10(?:\.\d+)?)px/.test(block),
    "no sub-11px font-size introduced");
console.log(`Step472Test ${n}/${n}`);
