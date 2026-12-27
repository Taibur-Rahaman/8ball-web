// Step435C cycle9 batch C social/profile pin.
// Profile Stats Friends Clubs ClubMembers Chat tabs+
// drawer/DM PlayerCard Notifications Ranks Seasons
// Rewards Challenges board + social popups + incoming,
// P420x912+L912x420 vs Claude (step435C-qa).
// Money OFF, MODEL/masking/120s/preset untouched.
// Run: node src/game3d/ui/tests/Step435CTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const screens = read("../ProtoPopupScreens.js");
const popups = read("../ProtoPopups.js");
const clubs = read("../ClubsView.js");
const chal = read("../ChallengesBoard.js");
const notif = read("../NotificationsView.js");
const friends = read("../FriendsView.js");
const seasons = read("../SeasonsView.js");

console.log("\nSTEP435C\n");
// Mail drawer: mark-all disabled with no unread.
check("1 mail mark-all disabled when no unread",
    /Step435C cycle9: no unread/.test(screens) &&
    /unread \? \{\} : \{ disabled: true \}/.test(screens));
// Disabled popup footer CTA looks disabled.
check("2 popup foot disabled CTA greyed",
    /Step435C cycle9: a disabled footer CTA/.test(popups) &&
    /\.df \.b\[disabled\]\{--k:/.test(popups));
// Clubs: create disabled while in a club; empty name
// keeps the popup open with the refusal note.
check("3 club create honest-disabled + validate-first",
    /createButton\.disabled = Boolean\(this\.myClub\)/.test(clubs) &&
    /Give the club a name first\./.test(clubs) &&
    /validate BEFORE closing/.test(clubs));
// Cycle8 fixes stay.
check("4 cycle8 challenges/notifications intact",
    /Step434C cycle8/.test(chal) &&
    /markAllButton\.disabled = count === 0/.test(notif));
// Font rule: no 900 in touched scope views.
check("5 no font-weight 900 in scope views",
    !/font-weight:\s*900|font:[^;]*\b900\b/.test(
        screens + popups + clubs + chal + notif +
        friends + seasons));
// Money-off honesty gates stay.
check("6 money-off SOON gates intact",
    /SOON/.test(friends) && /SOON/.test(seasons) &&
    /"mail-drawer"/.test(popups));
console.log(`\nStep435C: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
