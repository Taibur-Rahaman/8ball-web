// Step476: main-site guideline analysis implemented in Shop.
// Arena tokens (arenaTokens.js) exact; table previews = real
// BOARD_DESIGNS + BOARD_DESIGN_TINTS; cue stage per palette.
import assert from "node:assert";
import fs from "node:fs";
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const view = fs.readFileSync(new URL("../ShopView.js", import.meta.url), "utf8");
const tokens = fs.readFileSync(new URL("../arenaTokens.js", import.meta.url), "utf8");
for (const hex of ["#070A07", "#0D120D", "#161F16", "#20291A",
    "#283528", "#A9B2A2", "#C6FF5A", "#F7D250", "#EEF1E8"]) {
    ok(tokens.includes(hex), `token ${hex} in arenaTokens`);
    ok(view.toLowerCase().includes(hex.toLowerCase()),
        `shop uses guideline ${hex}`);
}
for (const bad of ["#141b11", "#18220f", "#1c2413", "#eef3e4",
    "#cfd8c2", "#7cc4ff", "#d8a6ff", "#04231f", "#0b4a44"]) {
    ok(!view.toLowerCase().includes(bad), `no off-guideline ${bad}`);
}
for (const id of ["classic-green", "walnut", "mahogany",
    "midnight-blue", "royal-gold-board"]) {
    ok(view.includes(`"${id}"`) || view.includes(`${id}:`),
        `table theme ${id}`);
}
for (const tint of ["#8a6844", "#7a3428", "#1d4e79", "#163d61",
    "#8a6d2f", "#14532d", "s475-sight", "dataset.theme",
    "--stage-glow", "stageTints"]) {
    ok(view.includes(tint), `view has ${tint}`);
}
for (const bad of ['["black"', '["onyx"', '["red"', '["purple"']) {
    ok(!view.includes(bad), `no invented table ${bad}`);
}
console.log(`Step476Test ${n}/${n} PASS`);
