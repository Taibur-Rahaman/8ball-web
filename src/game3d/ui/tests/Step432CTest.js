// Step432C cycle6 batch C social/profile pin.
// Profile Stats Friends Clubs ClubMembers Chat tabs+
// drawer PlayerCard Notifications Ranks Seasons Rewards,
// P420x912+L912x420 vs Claude design-139 (step432C-qa).
// Money OFF, masking (Pla###), 1v1, no fake counters.
// Seasons/Rewards no artboard; frame equip gap recorded.
// Run: node src/game3d/ui/tests/Step432CTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const chat = read("../GlobalChatView.js");
const notif = read("../NotificationsView.js");
const clubs = read("../ClubsView.js");
const ranks = read("../LeaderboardView.js");
const friends = read("../FriendsView.js");
const rewards = read("../RewardsView.js");
const seasons = read("../SeasonsView.js");
const profile = read("../ProfileView.js");

console.log("\nSTEP432C\n");
// FinalChatP/L: send is a paper plane, not U+27A4 triangle.
check("1 chat send paper-plane SVG",
    /p3d-chat__send-plane/.test(chat) &&
    /M21 3L10 14/.test(chat) && !/\\u27A4/.test(chat));
// FinalChatL: strip+gate compact so 2+ messages show.
check("2 chat landscape strip/gate compact",
    /Step432C cycle6 \(FinalChatL\)/.test(chat) &&
    /\.p3d-chat__strip\{padding:8px 12px\}/.test(chat));
// FinalNotificationsL: two columns as design, not three.
check("3 notifications landscape two columns",
    /grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/.test(notif) &&
    !/repeat\(3,minmax\(0,1fr\)\)/.test(notif));
// FinalClubsL: MEMBERS not clipped, member pitch compact.
check("4 clubs landscape home cards compact",
    /Step432C cycle6 \(FinalClubsL\)/.test(clubs) &&
    /p3d-clubs__home-card \.b\{min-height:40px!important\}/.test(clubs) &&
    /p3d-clubs__member-row\{min-height:46px/.test(clubs));
// FinalRanksL: YOUR POSITION label inline, footer compact.
check("5 ranks landscape youslot inline label",
    /Step432C cycle6 \(FinalRanksL\)/.test(ranks) &&
    /\.p3d-board__youslot\{display:flex;align-items:center;gap:12px/.test(ranks));
// FinalFriendsP/L: crossed-cues 8-ball invite art present,
// SHARE still inside the 300px landscape column (431C).
check("6 friends invite art + SHARE fit kept",
    /p3d-friends__invite-art/.test(friends) &&
    /p3d-friends__invite-link\{flex:1 1 0;min-width:0\}/.test(friends));
// Cycle5 fixes stay: rewards CLAIM italic, tabs sentence
// case, friends heading italic.
check("7 cycle5 font/case fixes intact",
    /font:italic 800 19px\/1 "Barlow Condensed"/.test(rewards) &&
    /text-transform:none;letter-spacing:\.01em/.test(ranks) &&
    /font:italic 800 17px\/1\.1 var\(--fc\)!important/.test(friends));
// Badges/frames honest; no fake frame equip claimed.
check("8 badges shelf + your-frames, no fake equip",
    /protoSec\(this\.doc, "BADGES"\)/.test(profile) &&
    /protoSec\(this\.doc, "YOUR FRAMES"\)/.test(seasons) &&
    !/EQUIP FRAME|Equip frame/.test(seasons + profile));
// Money OFF honesty in scope.
check("9 money-off SOON gates intact",
    /SOON/.test(friends) && /SOON/.test(rewards));
console.log(`\nStep432C: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
