// Step470 cycle38 pins: Step462 noted typography leftovers.
// Tournament empty-card secondary -> body token 14px/500;
// Friends friendly/USDT micro-labels + Wallet CASH BALANCE
// label -> readable floor >=11px at every size.
import assert from "node:assert";
import fs from "node:fs";
import { TYPOGRAPHY_CSS, TYPE_TOKENS } from "../arenaTypography.js";

const src = fs.readFileSync(
    new URL("../arenaTypography.js", import.meta.url), "utf8");
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };

ok(src.includes("Step470 cycle38"), "step470 block present");
ok(TYPE_TOKENS.bodyText.includes("500 14px"), "body token 14/500");
ok(TYPOGRAPHY_CSS.includes("--type-body-size:14px"),
    "body size token 14px");
// Tournament empty-card <p> (was fixed 13.5px/400, missed by
// Step462 .p3d-tour selectors) now on the body token.
ok(/#app \.px\.b328-ko \.b328-ko__emptycard p\{[^}]*font-size:var\(--type-body-size\)!important/.test(TYPOGRAPHY_CSS),
    "tournament empty-card p body size");
ok(/#app \.px\.b328-ko \.b328-ko__emptycard p\{[^}]*font-weight:500!important/.test(TYPOGRAPHY_CSS),
    "tournament empty-card p weight 500");
ok(/#app \.px\.b328-ko \.b328-ko__emptycard p\{[^}]*font-style:normal!important/.test(TYPOGRAPHY_CSS),
    "tournament empty-card p straight");
// Friends split-btn <small> (was 10.5px, 9.5px compact L).
ok(/#app \.px\.p3d-friends \.p3d-friends__split-btn small\{[^}]*font-size:11px!important/.test(TYPOGRAPHY_CSS),
    "friends split micro-label 11px floor");
// Wallet CASH BALANCE .lb (was proto 1.15em -> 8.3px in L).
ok(/#app \.px \.p3d-wallet__balance-card \.lb\{[^}]*font-size:max\(11px,1\.15em\)!important/.test(TYPOGRAPHY_CSS),
    "wallet cash balance label max(11px,1.15em)");
// Floors are in the typography sheet, which is kept last in
// <head>, so they win over the per-view fixed/em sizes; no
// sub-11px size is (re)introduced by the Step470 block.
const block = TYPOGRAPHY_CSS.slice(
    TYPOGRAPHY_CSS.indexOf("Step470 cycle38"));
ok(!/font-size:(?:[0-9]|10(?:\.\d+)?)px/.test(block),
    "step470 block introduces no sub-11px font-size");
ok(!/font-size:13\.5px/.test(block),
    "no 13.5px font-size declaration in step470 block");
console.log(`Step470Test ${n}/${n}`);
