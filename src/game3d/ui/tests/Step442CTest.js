// Step442C cycle13 batch C social/profile pin.
// Profile Friends Clubs ClubMembers Chat(all) PlayerCard
// Stats Ranks Notifications Seasons Rewards Challenges
// Incoming popups empty states, P420x912+L912x420 vs
// Claude (step442C-qa). Money OFF, MODEL/masking intact.
// Run: node src/game3d/ui/tests/Step442CTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const profile = read("../ProfileView.js");
const chal = read("../ChallengesBoard.js");
const friends = read("../FriendsView.js");
const ranks = read("../LeaderboardView.js");
const trust = read("../trustShared.js");
const seasons = read("../SeasonsView.js");

console.log("\nSTEP442C\n");
// UID copy hit area 32px, L text whole (no ellipsis).
check("1 profile uid target",
    /Step442C cycle13 \(FinalProfileP\/L\)/.test(profile) &&
    /\.p3d-profile__uid\{min-height:32px;/.test(profile) &&
    /#app \.px \.p3d-profile__uid-text\{flex:none;/.test(profile));
// Challenges L meta whole, summary wraps, King clear of CTA.
check("2 challenges L meta/summary/king",
    /Step442C cycle13: L board meta/.test(chal) &&
    /grid-template-columns:32px minmax\(0,1fr\) auto auto;/.test(chal) &&
    /\.p3d-chal__summary\{white-space:normal;/.test(chal) &&
    /p3d-chal__king/.test(chal) &&
    /\.p3d-chal__new\{bottom:58px;min-height:34px\}/.test(chal));
// Friends L split row whole above tab bar.
check("3 friends L split pitch",
    /Step442C cycle13 \(FinalFriendsL\)/.test(friends) &&
    /\.p3d-friends__split-btn\{min-height:40px\}/.test(friends) &&
    /\.p3d-friends__row\{min-height:46px;/.test(friends));
// Ranks L 5 rows whole above YOUR POSITION.
check("4 ranks L 5 rows",
    /Step442C cycle13 \(FinalRanksL\)/.test(ranks) &&
    /height:36px;min-height:36px\}/.test(ranks));
// Stats L footnote + Seasons P earn row whole.
check("5 stats/seasons density",
    /Step442C cycle13 \(FinalStatsL\)/.test(trust) &&
    /\.p3d-trust__all-matches\{min-height:44px\}/.test(trust) &&
    /Step442C cycle13 \(no artboard\)/.test(seasons) &&
    /\.p3d-seasons \.rw\{min-height:104px\}/.test(seasons));
// Font rule + money-off honesty in touched views.
check("6 no 900 in touched views",
    !/font-weight:\s*900|font:[^;]*\b900\b/.test(
        profile + chal + friends + ranks + trust + seasons));
console.log(`\nStep442C: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
