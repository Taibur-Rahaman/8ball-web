// Step433C cycle7 batch C social/profile pin.
// Profile Stats Friends Clubs ClubMembers Chat tabs+
// drawer PlayerCard Notifications Ranks Seasons Rewards,
// P420x912+L912x420 vs Claude design-139 (step433C-qa).
// Money OFF, masking (Pla###), 1v1, no fake counters.
// Seasons/Rewards no artboard; frame equip gap recorded.
// Run: node src/game3d/ui/tests/Step433CTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const chat = read("../GlobalChatView.js");
const clubs = read("../ClubsView.js");
const ranks = read("../LeaderboardView.js");
const friends = read("../FriendsView.js");
const rewards = read("../RewardsView.js");
const seasons = read("../SeasonsView.js");
const profile = read("../ProfileView.js");
const notif = read("../NotificationsView.js");

console.log("\nSTEP433C\n");
// FinalProfileP: portrait pitch compact, 3rd last-match
// row whole above the dock.
check("1 profile portrait compact pitch",
    /Step433C cycle7 \(FinalProfileP\)/.test(profile) &&
    /\.px \.p3d-profile__action\{min-height:60px;height:60px\}/.test(profile) &&
    /\.px \.p3d-history__row\{min-height:44px/.test(profile));
// FinalChatL: challenge card compact, 2 messages show;
// cycle6 paper plane kept.
check("2 chat landscape challenge compact + plane",
    /Step433C cycle7 \(FinalChatL\)/.test(chat) &&
    /p3d-chat__msg--challenge\{padding:7px 12px\}/.test(chat) &&
    /p3d-chat__send-plane/.test(chat) && !/\\u27A4/.test(chat));
// FinalClubsL: 3rd member row whole in card.
check("3 clubs landscape member pitch 42",
    /Step433C cycle7 \(FinalClubsL\)/.test(clubs) &&
    /p3d-clubs__member-row\{min-height:42px/.test(clubs));
// FinalRanksL: row pitch 44 toward design 5 rows;
// YOUR POSITION pinned footer kept.
check("4 ranks landscape row pitch 44 + youslot",
    /Step433C cycle7 \(FinalRanksL\)/.test(ranks) &&
    /p3d-board__row\{height:44px;min-height:44px/.test(ranks) &&
    /p3d-board__youslot\{display:flex/.test(ranks));
// Seasons portrait compact (no artboard).
check("5 seasons portrait compact",
    /Step433C cycle7 \(no artboard\)/.test(seasons) &&
    /\.px \.p3d-seasons \.rw\{min-height:118px\}/.test(seasons));
// Cycle6 fixes stay: notifications 2-col, friends art.
check("6 cycle6 notif 2col + friends art intact",
    /grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/.test(notif) &&
    /p3d-friends__invite-art/.test(friends));
// Font rule anchors: italic display, no 900 in scope CSS.
check("7 no font-weight 900 in scope views",
    !/font-weight:\s*900|font:[^;]*\b900\b/.test(
        chat + clubs + ranks + friends + rewards +
        seasons + profile + notif));
// Badges/frames honest; no fake frame equip claimed.
check("8 badges shelf + your-frames, no fake equip",
    /protoSec\(this\.doc, "BADGES"\)/.test(profile) &&
    /protoSec\(this\.doc, "YOUR FRAMES"\)/.test(seasons) &&
    !/EQUIP FRAME|Equip frame/.test(seasons + profile));
// Money OFF honesty in scope.
check("9 money-off SOON gates intact",
    /SOON/.test(friends) && /SOON/.test(rewards) &&
    /SOON/.test(seasons));
console.log(`\nStep433C: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
