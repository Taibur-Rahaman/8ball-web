// Step474 cycle42 pins: ChatGPT shop mockup same-to-same.
import assert from "node:assert";
import fs from "node:fs";
import { SHOP_TABS, SHOP_FEATURED, SHOP_BALLS,
    SHOP_CUES, shopArt } from "../shopAssets.js";
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
ok(SHOP_TABS.join() ===
    "Featured,Cues,Balls,Tables,Effects", "mockup tabs");
ok(SHOP_FEATURED.length === 8, "8 featured cards");
ok(SHOP_FEATURED.map((i) => i.name).join() ===
    "Onyx,High Tide,Stardust,Imperial,Maple," +
    "Polar Lance,Nightfall,Jade Viper", "mockup order");
ok(SHOP_FEATURED[0].action === "equipped" &&
    SHOP_FEATURED[5].action === "locked" &&
    SHOP_FEATURED[6].action === "claim", "mockup actions");
ok(SHOP_BALLS.length === 6 && SHOP_CUES.length === 6,
    "balls/cues grids");
const view = fs.readFileSync(new URL("../ShopView.js",
    import.meta.url), "utf8");
for (const s of ["shop474", "_buildMockupChrome",
    "s474-grid", "Demo / money off", "Close shop",
    "nothing can be charged", "act.disabled = true"]) {
    ok(view.includes(s), `view has ${s}`);
}
ok(!/btn_buy(?!_demo)/.test(view), "no live buy art");
// Every referenced asset shipped as optimised b64 webp.
const names = new Set(["shop_panel_background",
    "shop_header_banner", "shop_title", "shop_title_8ballx",
    "mode_demo", "currency_bar", "icon_coin", "icon_gem",
    "btn_close", "amount_24800", "amount_360",
    "btn_buy_demo", "btn_claim_demo", "btn_equipped",
    "btn_locked"]);
for (const t of SHOP_TABS) {
    names.add(`tab_${t.toLowerCase()}`);
    names.add(`tab_${t.toLowerCase()}_active`);
}
for (const item of [...SHOP_FEATURED, ...SHOP_BALLS,
        ...SHOP_CUES]) {
    names.add(`item_card_${item.rarity}`);
    names.add(`name_${item.slug}`);
    names.add(`rarity_${item.rarity}`);
    names.add(item.art);
    if (item.badge) names.add(item.badge);
    if (item.coin) names.add(item.coin);
    if (item.amount) names.add(item.amount);
}
let bytes = 0;
for (const name of names) {
    const p = new URL(
        `../../../../public/assets/design-b64/` +
        `shop474-${name}.webp.b64`, import.meta.url);
    ok(fs.existsSync(p), `asset ${name}`);
    bytes += Buffer.from(fs.readFileSync(p, "utf8"),
        "base64").length;
    ok(shopArt(name).endsWith(`shop474-${name}.webp`),
        `url ${name}`);
}
ok(bytes < 600000, `optimised total ${bytes}B < 600KB`);
console.log(`Step474Test ${n}/${n} PASS (${bytes}B art)`);
