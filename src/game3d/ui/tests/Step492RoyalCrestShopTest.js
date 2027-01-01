// Step492 Royal Crest Shop pin (Sir chose design C, errors fixed).
// One tab system, no coins/gems/Tables, no fake player/level/balance,
// USDT/demo prices only, Featured Avatars + Rare Badges sections,
// named asset slots with CSS fallback, Inventory preserved, no AI host.
// Run: node src/game3d/ui/tests/Step492RoyalCrestShopTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const pages = read("../ShopPages.js");
const style = read("../royalCrestStyle.js");
const assets = read("../royalCrestAssets.js");
const shopAssets = read("../shopAssets.js");
const main = read("../../main3d.js");
const shopFiles = pages + style + assets;

console.log("\nSTEP492 ROYAL CREST SHOP\n");
check("1 single tab system Featured/Cues/Balls/Badges & Avatars/Inventory",
    shopAssets.includes('"Featured", "Cues", "Balls", "Badges & Avatars", "Inventory"'));
check("2 no duplicate Badges/Avatars switch inside collection",
    !pages.includes("_switch") && !pages.includes("shopx-switch") &&
    style.includes(".shopx-switch { display: none !important; }"));
check("3 Featured Avatars + Rare Badges sections, avatars first",
    pages.includes('_panel("avatars", "Featured Avatars"') &&
    pages.includes('_panel("badges", "Rare Badges"') &&
    pages.indexOf("this._avatarPanel(avatars), this._badgePanel(badges)") > 0);
check("4 no coins/gems currency in Royal Crest shop files",
    !/\bcoins?\b|\bgems?\b/i.test(shopFiles.replace(/no coins\/gems|NO coins\/gems|coins\/gems wrong/g, "")));
check("5 no Tables tab/section",
    !/"Tables"|>Tables</.test(shopFiles) && !shopAssets.includes('"Tables"'));
check("6 no fake player/level/balance from preview image",
    !/Player1|Lv\.?\s*58|12,?450|\b860\b/.test(shopFiles));
check("7 no C logo baked/added",
    !/["'>]C["'<]\s*logo|royal-c-logo/.test(shopFiles));
check("8 USDT/demo pricing + money OFF wording preserved",
    pages.includes("formatShopPrice(item.usdt)") && pages.includes("Buying isn't open yet") &&
    pages.includes('"BUY · SOON"'));
check("9 Royal Crest palette: purple/navy, gold, emerald buy",
    style.includes("--rc-purple") && style.includes("--rc-gold: #f7d250") &&
    style.includes("--rc-emerald: #0a9d3c") && style.includes("shopx-btn--lime"));
check("10 hero pedestal + left stage / stacked portrait structure",
    pages.includes("rc-pedestal") && pages.includes("The Royal Crest") &&
    style.includes(".px.P.shopx.royal-crest .shopx-hero"));
check("11 named asset slots with CSS variables + fallback",
    ["royal-shop-bg-portrait", "royal-shop-bg-landscape", "royal-shop-bg-pc",
     "royal-hero-stage", "royal-card-frame-common", "royal-card-frame-rare",
     "royal-card-frame-epic", "royal-card-frame-legendary", "royal-detail-frame",
     "royal-tab-featured", "royal-tab-badges-avatars", "royal-empty-state"]
        .every((slot) => assets.includes(slot)) &&
    pages.includes("ROYAL_CREST_SLOTS") && pages.includes("pictureUrl(slot)"));
check("12 real text/buttons, item slots badge/avatar/cue/ball",
    assets.includes("badge-<id>") && assets.includes("avatar-<id>") &&
    assets.includes("cue-<id>") && assets.includes("ball-<slug>") &&
    pages.includes("dataset.assetSlot"));
check("13 Inventory owned-only + equip actions preserved",
    pages.includes(".filter((item) => item.owned)") &&
    pages.includes("USE THIS AVATAR") && pages.includes("SHOW ON PROFILE") &&
    pages.includes("USE THIS CUE"));
check("14 disclosed AI HOST chatbot restored (Step501), ShopPages still entry",
    main.includes("HostChatSheet") && main.includes('import("./ui/ShopPages.js")'));

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
