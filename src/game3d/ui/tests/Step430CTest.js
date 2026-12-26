// Step430C cycle4 batch C social/profile pin.
// Profile Friends Clubs Chat/drawer/DMs Stats
// Ranks/Leaderboard Notifications Seasons Rewards,
// P420x912+L912x420 vs Claude design-139
// (step430C-qa). Money OFF, MODEL/masking untouched.
// Run: node src/game3d/ui/tests/Step430CTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const seasons = read("../SeasonsView.js");
const profile = read("../ProfileView.js");
const clubs = read("../ClubsView.js");
const drawer = read("../ChatDrawer.js");
const drawerTabs = read("../ChatDrawerTabs.js");
const notif = read("../NotificationsView.js");
const globalChat = read("../GlobalChatView.js");
const trustShared = read("../trustShared.js");

console.log("\nSTEP430C\n");
// Typography tokens: never weight 900 (design max 800).
// Seasons frame discs set it inline, escaping deep-qa.
check("1 seasons no inline fontWeight 900",
    !/fontWeight = "900"/.test(seasons) &&
    (seasons.match(/fontWeight = "800"/g) || []).length >= 2);
// FinalProfileP/L: SETTINGS gear is a 24px icon in grid
// column 1 spanning both rows like tile imgs, not a
// 42px block pushing label/sub out of the 64px tile.
check("2 profile settings gear 24px + grid placement",
    /settingsGearEl\(this\.doc, 24\)/.test(profile) &&
    /p3d-profile__action-gear/.test(profile) &&
    /\.p3d-profile__action img,\.px \.p3d-profile__action-gear\{grid-row:1\/3/.test(profile));
// FinalClubsP: member CHALLENGE lime rect r12, not pill
// (later member-act rule had radius 999 over the 12).
check("3 clubs member action radius 12, no pill rule",
    !/p3d-clubs__member-act\{min-height:40px;\s*border-radius:999px/.test(clubs) &&
    /p3d-clubs__member-act\{min-height:40px;\s*border-radius:12px/.test(clubs));
// Chat drawer tabs: real tablist like Friends/Clubs/
// Notifications (role, aria-selected, roving, arrows,
// tabpanels), not plain buttons.
check("4 chat drawer tablist semantics wired",
    /setAttribute\?\.\("role", "tablist"\)/.test(drawer) &&
    /setAttribute\?\.\("role", "tab"\)/.test(drawer) &&
    /wireTabKeys\(CHAT_TABS/.test(drawer) &&
    /wireTabPanel\(this\.panes\[tab\.id\]/.test(drawer) &&
    /paintTab\(this\.tabButtons\[tab\.id\], on\)/.test(drawer));
// Drawer is body-level, outside #app: the typography
// sheet's #app title rule cannot reach it, so the
// drawer title uses the :root token (28P/24L) itself.
check("5 chat drawer title uses type token 28P/24L",
    /p3d-drawer__title\{font:italic 800 var\(--type-title-size,28px\)/.test(drawer) &&
    !/p3d-drawer__title\{font:italic 800 26px/.test(drawer));
// style["--x"] is an expando, not a custom property:
// club/DM avatar discs fell back to --s 4em (~56px),
// two-col layouts lost --cols. setProperty only.
check("6 no style bracket custom-property writes in scope",
    !/\.style\["--/.test(drawerTabs + clubs + notif + globalChat) &&
    /setProperty\?\.\("--s", "32px"\)/.test(drawerTabs) &&
    /setProperty\?\.\("--cols", "1fr 1\.1fr"\)/.test(notif));
// FinalChatP: DM/club avatar discs round, not cut-square
// (.cut clip-path beat the 50% radius).
check("7 chat drawer avatar discs round, clip-path none",
    /p3d-drawer__row \.avw\{[^}]*clip-path:none/.test(drawer) &&
    /\.msg \.avw\{clip-path:none;border-radius:50%;overflow:hidden\}/.test(drawer));
// FinalStatsP/L + FinalNotificationsP: section rows are
// straight 11px labels, not italic display headings.
check("8 stats/notifications section labels straight",
    /p3d-trust-page \.sec > \.h \{[^}]*font-style: normal/.test(trustShared) &&
    /p3d-notifications \.sec \.h\{font-family:var\(--fb\) !important;\s*font-style:normal/.test(notif));
// FinalNotificationsP: Mark all read is lime.
check("9 notifications mark-all-read lime",
    /p3d-notifications__markall\{[^}]*color:var\(--li\)/.test(notif));
// Seasons head: no duplicate ENDS label over the
// "Ends 1 Jan …" value.
check("10 seasons no duplicate Ends label",
    !/el\("span", "lb", "Ends"\)/.test(seasons));
// FinalStatsL: MATCH HISTORY sits in column 2 under
// WORTH PRACTISING, not full-width over the stat cards
// (earlier 1/-1 rule out-specified the placement).
check("11 stats landscape match-history column 2 placement",
    /p3d-trust-your-game>\.pbd>\.p3d-trust__all-matches\{grid-column:2;grid-row:4\}/.test(trustShared) &&
    /#app \.px\.p3d-trust-page \.sec > \.h/.test(trustShared));
console.log(`\nStep430C: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
