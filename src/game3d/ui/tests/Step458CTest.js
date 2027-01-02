// ============================================================
// STEP458C cycle26 batch C: one fixed dock metric set on
// every page/orientation (Sir: footer icon+text changed
// page to page, Ranks smaller) + native card depth on
// Profile/Shop/Badges/Avatar/Clubs/Ranks.
// Run: node src/game3d/ui/tests/Step458CTest.js
// ============================================================
import fs from "node:fs";
import { DOCK_METRICS, DOCK_CSS_VARS } from "../PageNav.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}
const read = (rel) =>
    fs.readFileSync(new URL(rel, import.meta.url), "utf8");
const pageNav = read("../PageNav.js");
const home = read("../HomeView.js");
const practice = read("../MissingPages223Lazy.js");
const profile = read("../ProfileView.js");
const shop = read("../ShopView.js");
const clubs = read("../ClubsView.js");
const ranks = read("../LeaderboardView.js");

console.log("\nSTEP458C DOCK + NATIVE PAGES\n");

// A. One token set, fixed px.
check("A1 dock metrics icon30 label12 play25/20",
    DOCK_METRICS.iconPx === 30 && DOCK_METRICS.labelPx === 12 &&
    DOCK_METRICS.playIconPx === 25 &&
    DOCK_METRICS.playFontPx === 20);
check("A2 CSS vars carry the same fixed px",
    DOCK_CSS_VARS.includes("--dock-icon:30px") &&
    DOCK_CSS_VARS.includes("--dock-label:12px") &&
    DOCK_CSS_VARS.includes("--dock-play-icon:25px") &&
    DOCK_CSS_VARS.includes("--dock-play-font:20px"));

// B. All three dock copies consume the tokens.
check("B1 PageNav icon/label/PLAY use tokens",
    pageNav.includes("width: var(--dock-icon)") &&
    pageNav.includes("700 var(--dock-label)/1") &&
    pageNav.includes("font-size: var(--dock-play-font)") &&
    pageNav.includes("width: var(--dock-play-icon)"));
check("B2 PageNav landscape no longer shrinks dock",
    !pageNav.includes(".p3d-pagenav__icon { width: 26px") &&
    !/pagenav__item--play \{[^}]*font-size: 22px/.test(pageNav));
check("B3 Home fh-tabs fixed tokens, no --u dock sizing",
    home.includes("DOCK_CSS_VARS") &&
    home.includes("font-size:var(--dock-label)") &&
    home.includes(".fh .fh-tab .fh-tabimg{width:var(--dock-icon)") &&
    !home.includes(".fh .fh-tabimg{width:calc(var(--u)") &&
    !home.includes("height:calc(var(--u)*7);padding:0 calc(var(--u)*.6)"));
check("B4 Home landscape dock is the 56px floating pill",
    home.includes("width:min(860px,calc(100% - 24px))") &&
    home.includes("height:56px;padding:0 10px 4px"));
check("B5 Practice navbar icons + tokens (was text-only)",
    practice.includes("mp-practice-nav__icon") &&
    practice.includes("PAGE_NAV_ICON_SLOTS[item.id]") &&
    practice.includes("width:var(--dock-icon)") &&
    practice.includes("800 var(--dock-play-font)/1"));
// (2 Jan 2027: the whole page ends above the bar and its raised PLAY.)
check("B6 Practice START clears raised PLAY",
    practice.includes("padding-bottom:calc(var(--p3d-pagenav-clear,90px) + env(safe-area-inset-bottom,0px))") &&
    practice.includes(".pr-go{position:sticky;z-index:2;bottom:6px"));

// C. Native depth / press / frames on scope pages.
check("C2 Profile GOLD pill not gold-on-gold",
    !profile.includes("this.badgeEl.style.color = rank.tone"));
check("C4 Shop/Badges/Avatar depth, ring, press",
    shop.includes(".px.b328-shop .pn>.gd2>.cut,") &&
    shop.includes(".px.b328-shop .pn>.gd2 .avw{") &&
    shop.includes(".px.b328-shop .pn button.cut:active{"));

// D. Font rule: no 900 in scope sheets, dock label
// straight, PLAY italic 800 title only.
const scope = [pageNav, home, practice, profile, shop,
    clubs, ranks].join("\n");
check("D1 no font-weight 900 in scope files",
    !/font-weight:\s*900|font:\s*italic 900|font:\s*900/.test(scope));
check("D2 dock label straight, PLAY italic 800",
    pageNav.includes("font: 700 var(--dock-label)/1") &&
    pageNav.includes("font-style: italic") &&
    home.includes("font-weight:800;font-size:var(--dock-play-font)"));

console.log(`\nStep458C: ${passed} pass / ${failed} fail`);
process.exit(failed ? 1 : 0);
