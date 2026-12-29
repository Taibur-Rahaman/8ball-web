// Step475: guideline theme, USDT direct, table/cue stage,
// PUBG-style native Inventory (owned only).
import assert from "node:assert";
import fs from "node:fs";
import { SHOP_TABS, SHOP_FEATURED, SHOP_BALLS, SHOP_CUES }
    from "../shopAssets.js";
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
ok(SHOP_TABS.at(-1) === "Inventory" && SHOP_TABS.length === 6, "inventory tab");
for (const i of [...SHOP_FEATURED, ...SHOP_BALLS, ...SHOP_CUES]) {
    ok(!("coin" in i) && !("amount" in i), `${i.name} no coin/gem`);
    if (i.action === "buy" || i.action === "claim") {
        ok(/^\d+(\.\d+)?$/.test(i.usdt), `${i.name} USDT price`);
    }
}
const view = fs.readFileSync(new URL("../ShopView.js", import.meta.url), "utf8");
for (const s of ["#0d120d", "#c6ff5a", "s475-stage", "s475-table",
    "s475-pocket", "_renderInventory", "s475-rail", "s475-slots",
    "s475-detail", "EQUIPPED", "Only items you own",
    "filter((b) => b.owned)", "`${item.usdt} USDT`", "_usdtPill"]) {
    ok(view.includes(s), `view has ${s}`);
}
for (const bad of ["#04231f", "#0b4a44", "icon_coin", "icon_gem",
    "amount_24800", "shop_panel_background", "tab_featured"]) {
    ok(!view.includes(bad), `no ${bad}`);
}
console.log(`Step475Test ${n}/${n} PASS`);
