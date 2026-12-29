// Step473 cycle41 pins: Shop featured ball/cue size +
// all-pages typography one scale.
import assert from "node:assert";
import { TYPOGRAPHY_CSS, TYPE_TOKENS } from "../arenaTypography.js";
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const block = TYPOGRAPHY_CSS.slice(
    TYPOGRAPHY_CSS.indexOf("Step473 cycle41"));
ok(block.length > 500, "step473 block present");
// Featured ball capped on phone, smaller landscape.
ok(/b353-doom-art\{width:64px!important/.test(block),
    "doomsday ball 64px phone (was 88)");
ok(/max-height:560px\)\{[^}]*b353-doom-art\{width:52px/.test(block),
    "doomsday ball 52px landscape");
// Featured names on the page-title token 28P/24L.
ok(/b353-doom-name,[\s\S]*?b353-cue-hero-name\{[^}]*--type-title-size/.test(block),
    "featured names = title token");
// Cue hero art compact, promo ball capped.
ok(/b353-cue-art\{height:40px!important\}/.test(block),
    "cue hero art 40px (was 48)");
ok(/fh-promo-av[^{]*\{[^}]*max-width:96px/.test(block),
    "home promo ball cap 96px");
// Label floor 11px across pages.
for (const sel of [".p3d-settings__new", ".sp-icon-name",
    ".p3d-clubs__tab", ".b353-cue-preview",
    ".p3d-cue__inuse", ".fh-elab", ".fh-tile-s"]) {
    ok(block.includes(sel), `label floor covers ${sel}`);
}
ok(/font-size:11px!important\}/.test(block), "11px floor rule");
// Body secondary token, no 400-weight body in shop.
ok(/b353-doom-copy,[\s\S]*?--type-secondary-size/.test(block),
    "shop copy = secondary token");
ok(/font-weight:500!important/.test(block), "body weight 500");
// Row names one size.
ok(/p3d-settings__label,[\s\S]*?font-size:15px/.test(block),
    "row names 15/700");
// Tokens themselves unchanged scale.
ok(TYPE_TOKENS.bodyText.includes("14px"), "body token 14");
ok(TYPE_TOKENS.label.includes("11px"), "label token 11");
console.log(`Step473Test ${n}/${n} PASS`);
