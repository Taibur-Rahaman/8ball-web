// Step354 live defects: venue wide overlap, Shop BUY SOON
// left clip, Replays Back literal escape, Home tile clip.
import { readFileSync } from "node:fs";
import { VENUE_SWIPE_CSS } from "../venueSwipe.js";
let p=0,f=0; const check=(n,c)=>{c?p++:f++;
  console.log(`  ${c?"PASS":"FAIL"}  ${n}`);};
const read=r=>readFileSync(new URL(r,import.meta.url),"utf8");
check("venue wide viewport clipped to column",
  /min-width:700px\)\{[^}]*vs-viewport\{\s*overflow:hidden/.test(VENUE_SWIPE_CSS));
check("venue portrait peek bleed kept",
  VENUE_SWIPE_CSS.includes("overflow:visible"));
const shop=read("../ShopView.js");
check("shop BUY SOON padded + centred",
  /\.b353-doom-buy \{[^}]*padding:0 16px; text-align:center/.test(shop));
for (const [n,r] of [["Replays","../ReplaysView.js"],
    ["arena back","../arenaTheme.js"]]) {
  const s=read(r);
  check(`${n} back glyph literal, no escape text`,
    s.includes('content:"\u2039"')||s.includes('content: "\u2039"'))
    && !s.includes("2039");
}
const home=read("../HomeView.js");
check("home tile title italic overhang room",
  /\.fh-tile-t\{overflow:visible;[^}]*padding-right:\.18em/.test(home));
console.log(`\nStep354: ${p} passed, ${f} failed`);
process.exit(f?1:0);
