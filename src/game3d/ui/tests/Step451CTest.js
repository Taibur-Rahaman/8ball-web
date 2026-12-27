// Step451C cycle19 batch C pin.
// Friends/Clubs/Chat/Notifications/Profile/Stats/Ranks/
// Rewards/Seasons P420x912+L912x420 vs Claude design-139
// (step451C-qa, harness fixtures, not Sir's phone).
// Money OFF intact.
// Run: node src/game3d/ui/tests/Step451CTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const seasons = read("../SeasonsView.js");
const trust = read("../TrustViews.js");
const rewards = read("../RewardsView.js");
const friends = read("../FriendsView.js");
const chat = read("../ChatDrawer.js");

console.log("\nSTEP451C\n");
// 1-2 RETRY focus restored on re-fail: seasons + stats
// (YourGame via TrustPage._retryButton). Probe baseline
// P+L: both dropped focus to BODY; siblings already fixed.
check("retry focus seasons",
    /this\._retryFocus = true/.test(seasons) &&
    /this\.retryButton\.focus\?\.\(\)/.test(seasons));
check("retry focus stats/trust",
    /this\._retryFocus = true/.test(trust) &&
    /queueMicrotask\(focus\)/.test(trust));
// 3 Rewards refresh keeps page scroll (probe 119->0).
check("rewards scroll preserved",
    /scroller\.scrollTop = scrollTop/.test(rewards) &&
    /nearest scrollable ancestor/.test(rewards));
// 4 Frame equip focus + grouping intact (450D).
check("frame equip intact",
    /_captureFrameFocus/.test(seasons) &&
    /data-frame-id/.test(seasons));
// 5 Font rule in touched views: no weight 900.
check("no 900 in touched views",
    !/font-weight:\s*900|font:[^;]*\b900\b/
        .test(seasons + trust + rewards));
// 6 Money OFF gates untouched.
check("money-off intact",
    /USDT \\u00b7 SOON/.test(friends) &&
    /accept\.disabled = !free/.test(chat) &&
    !/depositsEnabled\s*=\s*true|payoutsEnabled\s*=\s*true/
        .test(seasons + trust + rewards));
console.log(`\nStep451C: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
