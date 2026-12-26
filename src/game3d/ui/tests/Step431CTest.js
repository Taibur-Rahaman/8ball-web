// Step431C cycle5 batch C social/profile pin.
// Profile Stats Friends Clubs Chat/Global/Drawer/DMs
// Notifications Ranks/Leaderboard Seasons Rewards
// Achievements/badges/frames, P420x912+L912x420 vs
// Claude design-139 (step431C-qa). Money OFF,
// masking/no-fake-counters untouched. Rewards/Seasons
// have no artboard (token judged); frame equip UI gap
// recorded, not invented here.
// Run: node src/game3d/ui/tests/Step431CTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const rewards = read("../RewardsView.js");
const ranks = read("../LeaderboardView.js");
const notif = read("../NotificationsView.js");
const friends = read("../FriendsView.js");
const trustShared = read("../trustShared.js");
const drawer = read("../ChatDrawer.js");
const seasons = read("../SeasonsView.js");
const profile = read("../ProfileView.js");

console.log("\nSTEP431C\n");
// Primary-CTA token is italic condensed 800; Rewards
// CLAIM (lime, no artboard) was straight.
check("1 rewards CLAIM italic primary CTA",
    /font:italic 800 19px\/1 "Barlow Condensed"/.test(rewards));
// FinalRanksP/L: week card carries the trophy, not the
// club crest/shield.
check("2 ranks week card trophy icon",
    /protoIcon\(this\.doc, "trophy", 3\.4\)/.test(ranks) &&
    !/protoIcon\(this\.doc, "crest", 3\.4\)/.test(ranks));
// FinalRanksP/L + FinalNotificationsP/L: tab labels are
// sentence case in design and in data; the shared sg
// uppercase rule was the only thing shouting them.
check("3 ranks/notifications tabs sentence case",
    /#app \.px\.p3d-board \.tb button,#app \.px\.p3d-board \.sg button\{text-transform:none;/.test(ranks) &&
    /#app \.px\.p3d-notifications \.tb button,#app \.px\.p3d-notifications \.sg button\{text-transform:none;/.test(notif) &&
    /label: "This week"/.test(ranks) && /label: "All"/.test(notif));
// FinalRanksP: rows ~50px, not 56px min-height.
check("4 ranks portrait row min-height 50",
    /p3d-board__row\{min-height:50px\}/.test(ranks) &&
    !/p3d-board__row\{min-height:56px\}/.test(ranks));
// FinalFriendsP/L: INVITE A FRIEND is an italic display
// heading; arena .lb straight !important beat the
// view's own italic rule.
check("5 friends invite heading italic wins",
    /#app \.px\.p3d-friends \.p3d-friends__invite-words \.lb\{[^}]*font:italic 800 17px\/1\.1 var\(--fc\)!important/.test(friends));
// FinalFriendsL: link+copy+SHARE must fit the 300px
// invite column; a 150px flex basis clipped SHARE.
check("6 friends invite link shrinks, SHARE not clipped",
    /p3d-friends__invite-link\{flex:1 1 0;min-width:0\}/.test(friends) &&
    !/p3d-friends__invite-link\{flex:1 1 (150px|auto)/.test(friends));
// FinalStatsP/L: Match history is sentence case,
// straight, ink — not an uppercase lime CTA.
check("7 stats match-history sentence case ink",
    /#app \.px \.p3d-trust__all-matches\{text-transform:none!important;font-style:normal!important;color:#eef1e8!important/.test(trustShared));
// FinalPlayerCardP/L: player name straight mixed case
// (names token), Challenge action label lime.
check("8 playercard name straight, challenge lime",
    /\.px \.p3d-profilecard__name\.h \{ font-style:normal; text-transform:none;/.test(drawer) &&
    /p3d-profilecard__action:first-child \.p3d-profilecard__action-label\{color:#C6FF5A\}/.test(drawer));
// Achievements/badges/frames surfaces stay honest:
// Profile BADGES shelf + Seasons YOUR FRAMES exist;
// no frame equip UI is claimed (gap noted in summary).
check("9 badges shelf + your-frames present, no fake equip",
    /protoSec\(this\.doc, "BADGES"\)/.test(profile) &&
    /protoSec\(this\.doc, "YOUR FRAMES"\)/.test(seasons) &&
    !/EQUIP FRAME|Equip frame/.test(seasons + profile));
// Money OFF honesty in scope: SOON gates remain.
check("10 money-off SOON gates intact",
    /SOON/.test(friends) && /SOON/.test(rewards));
console.log(`\nStep431C: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
