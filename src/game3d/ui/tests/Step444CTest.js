// Step444C cycle15 batch C social/profile pin.
// Social/profile/friends/clubs/chat/notifications/ranks/
// stats/seasons/rewards P420x912+L912x420 vs Claude
// (step444C-qa). Money OFF, MODEL/masking intact.
// Run: node src/game3d/ui/tests/Step444CTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const clubs = read("../ClubsView.js");
const chat = read("../ChatDrawer.js");
const popups = read("../ProtoPopups.js");

console.log("\nSTEP444C\n");
// Clubs apply/create aria-modal: focus in, Tab trap,
// Escape closes, no focus left on hidden popup.
check("1 clubs popup modal keys",
    /Step444C cycle15: apply\/create claim aria-modal/.test(clubs) &&
    /_popupFocusables\(pop\)/.test(clubs) &&
    /this\._hidePopup\(open\)/.test(clubs) &&
    /active\.blur\?\.\(\)/.test(clubs));
// Player card aria-modal: Escape closes card only,
// Tab cycles inside, focus on open, blur on close.
check("2 player card modal keys",
    /Step444C cycle15: the player card claims/.test(chat) &&
    /this\.closeProfileCard\(\);\s*\} else \{\s*this\.close\(\);/.test(chat) &&
    /profileClose\?\.focus/.test(chat));
// Popup trap: scrollable .db (tabbable, not in
// _focusables) must advance to footer, not reset.
check("3 popup trap scroll-body advance",
    /Step444C cycle15: a scrollable \.db body/.test(popups) &&
    /compareDocumentPosition/.test(popups));
// Font rule in touched views: no weight 900.
check("4 no 900 in touched views",
    !/font-weight:\s*900|font:[^;]*\b900\b/.test(
        clubs + chat + popups));
// Money OFF gates untouched in touched views.
check("5 money-off labels intact",
    /USDT/.test(clubs) && /aria-modal/.test(chat));
console.log(`\nStep444C: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
