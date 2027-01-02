// Step449C cycle17 batch C social pin.
// Friends/clubs/chat/ranks/stats/profile/notifications/
// seasons/rewards P420x912+L912x420 vs Claude design-139
// (step449C-qa, harness fixtures, not Sir's phone).
// Money OFF intact. Run:
//   node src/game3d/ui/tests/Step449CTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const clubs = read("../ClubsView.js");
const rewards = read("../RewardsView.js");
const seasons = read("../SeasonsView.js");

console.log("\nSTEP449C\n");
// 1 Clubs error: RETRY in place (was "try again from the
// lobby" dead end), focus restored to RETRY on re-fail.
check("1 clubs error retry",
    /"Clubs could not be loaded\. Check your connection "/.test(clubs) &&
    /this\.retryButton\.focus/.test(clubs) &&
    /this\._retryFocus = true/.test(clubs) &&
    !/Try again " \+\s*"from the lobby/.test(clubs));
// 2 Rewards error: RETRY in place (was "try again from
// your profile" dead end).
check("2 rewards error retry",
    /Step449C cycle17: retry in place/.test(rewards) &&
    /p3d-rewards__retry/.test(rewards) &&
    !/Try again from your profile/.test(rewards));
// 3 Frame equip focus restore still present (447C/D).
check("3 equip focus restore",
    /_captureFrameFocus/.test(seasons) &&
    /_restoreFrameFocus/.test(seasons) &&
    (seasons.match(/data-frame-id/g) || []).length >= 4);
// 4 Font rule in touched views: no weight 900.
check("4 no 900 in touched views",
    !/font-weight:\s*900|font:[^;]*\b900\b/.test(clubs + rewards));
// 5 Money OFF gates untouched: rewards BUY stays SOON,
// no deposit/payout enablement in touched views.
check("5 money-off intact",
    /BUY/.test(rewards) &&
    !/depositsEnabled\s*=\s*true|payoutsEnabled\s*=\s*true/
        .test(clubs + rewards));
console.log(`\nStep449C: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
