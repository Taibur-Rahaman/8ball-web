// Step494: Royal Crest on all remaining Shop pages/elements.
import { readFileSync, existsSync } from "node:fs";
let p=0,f=0; const ok=(n,c)=>{c?p++:f++;console.log((c?" PASS ":" FAIL ")+n)};
const style=readFileSync(new URL("../shopPagesStyle.js",import.meta.url),"utf8");
const pages=readFileSync(new URL("../ShopPages.js",import.meta.url),"utf8");
ok("inventory cats fit + royal tiles/now",style.includes(".shopx-cats .shopx-cat")&&style.includes(".shopx-tile .shopx-pic")&&style.includes(".shopx-now h2"));
ok("cues/balls wear the same cards as Featured",pages.includes("old.replaceWith(this._grid(SHOP_CUES))")&&pages.includes("page.append(this._grid(items), this._smallPrint())")&&style.includes(".shopx-card.r-legendary")&&style.includes(".shopx-card__buy")&&!style.includes("s475"));
ok("detail sheet + empty royal",style.includes(".shopx-sheet__head .shopx-pic")&&style.includes(".shopx-now.is-empty")&&style.includes(".shopx-hole"));
ok("catchy element assets present",["royal-empty-state","empty-cue","empty-effect","effect-shot-trail","effect-pocket-glow","effect-break-burst","effect-win-shower","royal-tab-cues","royal-tab-inventory"].every(s=>existsSync(new URL(`../shop-pictures-b64/${s}.webp.b64`,import.meta.url))));
ok("no Tables/coins/AI HOST in shop style+pages",!/"Tables"|AI HOST/.test(style+pages)&&!/\\bcoins?\\b/i.test((style+pages).replace(/no coins[^\\n]*/gi,"")));
ok("money OFF wording kept",pages.includes("Buying isn't open yet"));
console.log(`\n${p} passed, ${f} failed`); process.exit(f?1:0);
