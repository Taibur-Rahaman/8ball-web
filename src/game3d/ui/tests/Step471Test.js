// Step471 cycle39 pins: Auth/Account PC width fluid cap,
// Forgot two-column fill, Venues PC chip, Challenges floors.
import assert from "node:assert";
import fs from "node:fs";
import { TYPOGRAPHY_CSS } from "../arenaTypography.js";
const src = fs.readFileSync(
    new URL("../arenaTypography.js", import.meta.url), "utf8");
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
ok(src.includes("Step471 cycle39"), "step471 block present");
const block = TYPOGRAPHY_CSS.slice(
    TYPOGRAPHY_CSS.indexOf("Step471 cycle39"));
// Fluid cap, not fixed 1440 centring from 1100px.
ok(block.includes("--authw:min(1440px,calc(100vw - 28px))"),
    "auth cap fluid min(1440px,100vw-28px)");
ok(block.includes("left:calc((100vw - var(--authw))/2)!important"),
    "hero left from fluid cap");
ok(block.includes("width:calc(var(--authw)*.4444)!important"),
    "hero width proportional");
ok(block.includes("var(--authw)*.4597"),
    "form card offset proportional");
ok(!block.includes("(100vw - 1440px)"),
    "no fixed-1440 centring in step471 block");
// Scoped to PC landscape only: phone P/L unchanged.
ok(block.includes(
    "@media (min-width:1100px) and (min-aspect-ratio:1/1)"),
    "auth/account/venues fixes PC-landscape scoped");
// Forgot fills both columns of the 1440 card.
ok(/p3d-acct--forgot \.p3d-acct__label\{[^}]*grid-column:2!important/.test(block),
    "forgot email label column 2");
ok(/p3d-acct--forgot \.p3d-acct__primary\{[^}]*grid-column:2!important/.test(block),
    "forgot primary column 2");
ok(/p3d-acct--forgot \.p3d-acct__lead\{[^}]*grid-column:1!important/.test(block),
    "forgot lead stays column 1");
// Venues chip no longer fixed 64px on PC.
ok(/p3d-venues-left \.sg button\{[^}]*width:auto!important;min-width:156px!important/.test(block),
    "venues flow chip auto/min-156");
// Challenges tiny labels at the 11px floor; nothing sub-11.
ok(/p3d-chal__money span,[^}]*font-size:11px!important/.test(block),
    "challenges win figure + tier label 11px floor");
ok(!/font-size:(?:[0-9]|10(?:\.\d+)?)px/.test(block),
    "step471 block introduces no sub-11px font-size");
console.log(`Step471Test ${n}/${n}`);
