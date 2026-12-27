// Step434C cycle8 batch C social/profile pin.
// Profile Stats Friends Clubs ClubMembers Chat tabs+
// drawer/DM PlayerCard Notifications Ranks Seasons
// Rewards Challenges board + social popups (player /
// challenge-join / challenge-create / season / mail)
// + incoming, P420x912+L912x420 vs Claude (step434C-qa).
// Money OFF, MODEL/masking/120s/preset untouched.
// Run: node src/game3d/ui/tests/Step434CTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const chal = read("../ChallengesBoard.js");
const notif = read("../NotificationsView.js");
const chat = read("../GlobalChatView.js");
const clubs = read("../ClubsView.js");
const ranks = read("../LeaderboardView.js");
const friends = read("../FriendsView.js");
const seasons = read("../SeasonsView.js");
const profile = read("../ProfileView.js");
const popups = read("../ProtoPopups.js");

console.log("\nSTEP434C\n");
// Challenges L: 3rd open row whole above fixed CTA.
check("1 challenges L compact pitch + CTA 40/66",
    /Step434C cycle8/.test(chal) &&
    /\.p3d-chal__card\{min-height:48px;padding:4px 10px\}/.test(chal) &&
    /\.p3d-chal__new\{bottom:66px;min-height:40px\}/.test(chal));
// Money OFF inline form defaults free Practice, untouched
// only; live rails restore DUEL/2.
check("2 money-off form default PRACTICE/0",
    /_formTouched/.test(chal) &&
    /live \? "DUEL" : "PRACTICE"/.test(chal) &&
    /live \? "2" : "0"/.test(chal));
// Notifications: mark-all disabled at zero unread.
check("3 mark-all disabled when all read",
    /Step434C cycle8/.test(notif) &&
    /markAllButton\.disabled = count === 0/.test(notif) &&
    /markall:disabled/.test(notif));
// Cycle7 fixes stay.
check("4 cycle7 profile/clubs/ranks/seasons intact",
    /Step433C cycle7 \(FinalProfileP\)/.test(profile) &&
    /p3d-clubs__member-row\{min-height:42px/.test(clubs) &&
    /p3d-board__youslot\{display:flex/.test(ranks) &&
    /Step433C cycle7 \(no artboard\)/.test(seasons));
// Font rule: no 900 in scope views incl. board/popups.
check("5 no font-weight 900 in scope views",
    !/font-weight:\s*900|font:[^;]*\b900\b/.test(
        chat + clubs + ranks + friends + seasons +
        profile + notif + chal + popups));
// Social popup registry doors stay registered.
check("6 social popups registered",
    /"player", "challenge-join", "challenge-create"/.test(popups) &&
    /"season-pop"/.test(popups) && /"mail-drawer"/.test(popups));
// Badges/frames honest; no fake equip.
check("7 badges + your-frames, no fake equip",
    /protoSec\(this\.doc, "BADGES"\)/.test(profile) &&
    /protoSec\(this\.doc, "YOUR FRAMES"\)/.test(seasons) &&
    !/EQUIP FRAME|Equip frame/.test(seasons + profile));
// Money-off honesty gates stay.
check("8 money-off SOON gates intact",
    /SOON/.test(friends) && /SOON/.test(seasons));
console.log(`\nStep434C: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
