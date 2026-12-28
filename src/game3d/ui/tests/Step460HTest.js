// Step460H cycle28 batch H: Shop cue occasionally shifts
// with a red electric/fire spark. Shop-scoped, transform+
// opacity only, staggered, reduced-motion = still.
// Run: node src/game3d/ui/tests/Step460HTest.js
import fs from "node:fs";
let passed = 0, failed = 0;
const check = (n, c) => { c ? passed++ : failed++;
    console.log(`  ${c ? "PASS" : "FAIL"}  ${n}`); };
const read = (r) => fs.readFileSync(new URL(r, import.meta.url), "utf8");
const cue = read("../CueShop.js"), shop = read("../ShopView.js");
const h = cue.slice(cue.indexOf("Step460H"));
console.log("\nSTEP460H SHOP CUE SPARK\n");
check("H1 scoped to Shop (.b328-shop), profile cues still",
    h.includes(".px.b328-shop .p3d-cues .p3d-cue__picture") &&
    !/^\.px \.p3d-cues .*p3d-cue-spark/m.test(h));
check("H2 occasional: 11s cycle, awake 72-83% only",
    h.includes("animation:p3d-cue-shift 11s") &&
    h.includes("0%,72%,82%,100%") &&
    h.includes("0%,72%,83%,100%{opacity:0}"));
check("H3 slight shift, transform only (no layout props)",
    h.includes("translate3d(3px,0,0) rotate(.5deg)") &&
    !/@keyframes p3d-cue-(shift|spark)\{[^}]*\b(width|height|top|left|margin|padding)\s*:/.test(h));
check("H4 red electric bolt + fire glow/embers",
    h.includes("#ff3b1f") && h.includes("clip-path:polygon") &&
    h.includes("rgba(255,52,16,.34)") &&
    h.includes("drop-shadow(0 0 5px rgba(255,64,24,.95))"));
check("H5 staggered cards, hero/edition offset",
    h.includes("nth-child(4n+2)") && h.includes("--spark-delay:-5.8s") &&
    h.includes("--spark-delay:-1.6s") && h.includes("--spark-delay:-6.7s"));
check("H6 spark clipped, never blocks taps",
    h.includes("pointer-events:none") &&
    h.includes("overflow:hidden;border-radius:9px"));
check("H7 reduced-motion: no animation, spark hidden, cue visible",
    /prefers-reduced-motion:reduce\)\{[\s\S]*animation:none!important/.test(h) &&
    h.includes("transform:none;opacity:1"));
check("H8 proportioned spark (clamp/%) for P + L/PC",
    h.includes("width:clamp(14px,18%,30px)") && h.includes("height:88%"));
check("H9 money OFF honest copy untouched",
    shop.includes("DEPOSIT SOON") &&
    shop.includes("prices are preview only") &&
    cue.includes("BUY \\u00b7 SOON") || cue.includes("SOON"));
check("H10 skins demo preview honest, no charge claim",
    shop.includes("DEMO PREVIEW") &&
    shop.includes("nothing can be charged") &&
    shop.includes("BUY \\u00b7 SOON \\u2014 DEMO ONLY"));
check("H11 skins owned USE / in-use state obvious",
    shop.includes("USE THIS SKIN") &&
    shop.includes("IN USE ON YOUR TABLE") &&
    shop.includes("p3d-shop__tile--inuse") &&
    shop.includes("NOT OWNED"));
check("H12 badges featured count + featured/locked design",
    shop.includes("Featured ") && shop.includes("/3 - tap an") &&
    shop.includes("p3d-shop__tile--featured") &&
    shop.includes("\\u2605 Featured"));
check("H13 avatars yours owned usable, locked clear",
    shop.includes("Owned and usable - tap one to use it") &&
    shop.includes("\"TAP TO USE\"") &&
    shop.includes("Not owned yet - earn these to unlock"));
check("H14 game feel: table pockets/cushion, check badge",
    shop.includes("radial-gradient(circle at 50% 4%") &&
    shop.includes("p3d-shop__tile--featured::after"));
check("H15 no payment call added in preview action",
    !shop.includes("previewAction.addEventListener(\"click\",\n                    () => this._buyBoard"));
console.log(`\nStep460H: ${passed} pass / ${failed} fail`);
process.exit(failed ? 1 : 0);
