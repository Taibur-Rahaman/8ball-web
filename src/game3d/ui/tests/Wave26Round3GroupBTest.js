// ============================================================
// WAVE 26 ROUND 3 GROUP B: season tile + full-page views
// Run: node src/game3d/ui/tests/Wave26Round3GroupBTest.js
//
// Pins the 2026-12-17 live-QA fixes:
//   #1 season pass tile label clipped beside the tier badge
//      ("SEASOI / PASS" at 1920x1008)
//   #5 Friends full page: fixed CurrencyHud (z 45) covered
//      the header/tab bar, arenaTheme's 640px card width
//      won the specificity tie, translucent scrim bg
//   Clubs: identical header/z/bg defect (card already full)
// Geometry/clicks are verified by headless screenshots
// (hidden_files/wave26-round3-qa-b); these checks pin the
// CSS contract those screenshots rely on. Admin (#6) is
// pinned in server/tests/AdminBootTest.js.
// ============================================================

import { readFileSync } from "node:fs";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

const read = (rel) => readFileSync(
    new URL(rel, import.meta.url), "utf8");
const protoTheme = read("../protoTheme.js");
const homeView = read("../HomeView.js");
const friendsView = read("../FriendsView.js");
const clubsView = read("../ClubsView.js");
const currencyHud = read("../CurrencyHud.js");
const pageNav = read("../PageNav.js");

console.log("\nWAVE 26 ROUND 3 GROUP B\n");

// ---- #1 season tile fits label + badge, no clip ----
// Step 295 (2026-12-22): the proto .side/.tile.pass markup
// is gone (Final fh-season replaced it; markup-class
// inventory proves side/tile/pass are never assigned as
// classes), so those rules were removed as dead. Pin the
// live Final season tile instead, dead rules stay removed.
check("A1 Final fh-season present; dead proto pass rules removed",
    homeView.includes('"fh-season"') &&
    homeView.includes(".fh .fh-season{") &&
    !protoTheme.includes(".tile.pass"));
check("A2 dead proto side/tile rules stay removed",
    !protoTheme.includes(".px .side") &&
    !protoTheme.includes(".px .tile"));
check("A3 season label text is the Final fh-season-t",
    homeView.includes('"fh-season-t"'));
check("A4 no ellipsis reintroduced on the season tile",
    !/\.tile\.pass[^{]*\{[^}]*text-overflow:ellipsis/.test(protoTheme));

// ---- #5 Friends / Clubs true full page ----
for (const [name, src, cls] of [
        ["Friends", friendsView, "p3d-friends"],
        ["Clubs", clubsView, "p3d-clubs"]]) {
    check(`B-${name} root is an opaque page above HUD/nav`,
        src.includes(`.px.${cls}.p3d-scrim {`) &&
        src.includes("z-index: 50;") &&
        src.includes("var(--bg, #050605);"));
    check(`B-${name} card pinned full width/height (3-class)`,
        src.includes(`.px.${cls} .${cls}__card {`) &&
        src.includes("width: 100%;") &&
        src.includes("max-width: none;") &&
        src.includes("height: 100%;"));
    check(`B-${name} header/tabs stacked inside the page`,
        src.includes(`.px.${cls} .pt,`) &&
        src.includes(`.px.${cls} .pst { position: relative; z-index: 1; flex: none; }`));
}
// The z-index only means anything against the overlays it
// must beat: CurrencyHud 45, PageNav 40, NavDrawer 90.
check("B-overlays HUD 45 / nav 40 stay below the page 50",
    currencyHud.includes("z-index: 45") &&
    pageNav.includes("z-index: 40;"));

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exitCode = failed === 0 ? 0 : 1;
