// Step490: Tables removed, Effects renamed, vibrant inventory.
import assert from "node:assert";
import fs from "node:fs";
import { SHOP_TABS } from "../shopAssets.js";
let n=0; const ok=(c,m)=>{assert.ok(c,m);n++;};
ok(SHOP_TABS.join()==="Featured,Cues,Balls,Badges & Avatars,Inventory","tabs");
for(const f of ["../ShopView.js","../RewardsView.js","../ProtoPopupScreens.js"]){
 const s=fs.readFileSync(new URL(f,import.meta.url),"utf8");
 ok(!s.includes('"Tables"')&&!s.includes("BOARD DESIGNS")&&!s.includes("No board"),f+" no tables");
 ok(!s.includes("USE IN EFFECTS"),f+" no effects label");
}
const shop=fs.readFileSync(new URL("../ShopView.js",import.meta.url),"utf8");
ok(shop.includes("USE IN BADGES & AVATARS"),"clear label");
ok(shop.includes("panes[4]")&&shop.includes("setTab(3)"),"indices");
ok(shop.includes("rgba(198,255,90,.22)"),"vibrant inventory");
console.log(`Step490Test PASS ${n}`);
