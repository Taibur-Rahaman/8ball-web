// Step450C cycle18 batch C social pin.
// Profile/friends/clubs/ranks/chat/notifications
// P420x912+L912x420 vs Claude design-139 (step450C-qa,
// harness fixtures, not Sir's phone). Money OFF intact.
// Run: node src/game3d/ui/tests/Step450CTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const friends = read("../FriendsView.js");
const ranks = read("../LeaderboardView.js");
const profile = read("../ProfileView.js");
const notifs = read("../NotificationsView.js");
const clubs = read("../ClubsView.js");
const chat = read("../ChatDrawer.js");

console.log("\nSTEP450C\n");
// 1-4 RETRY focus restored on re-fail in every scope
// error page (probe baseline: focus dropped to BODY
// P+L on friends/notifications/profile; clubs was
// fixed Step449C, ranks same code pattern).
for (const [name, src] of [["friends", friends],
    ["ranks", ranks], ["profile", profile],
    ["notifications", notifs], ["clubs", clubs]]) {
    check(`retry focus ${name}`,
        /this\._retryFocus = true/.test(src) &&
        /this\.retryButton\.focus\?\.\(\)/.test(src));
}
// 5 Font rule in touched views: no weight 900.
check("no 900 in touched views",
    !/font-weight:\s*900|font:[^;]*\b900\b/
        .test(friends + ranks + profile + notifs));
// 6 Money OFF gates untouched: friends FOR USDT and
// chat USDT ACCEPT stay honestly disabled, no
// deposit/payout enablement in touched views.
check("money-off intact",
    /USDT \\u00b7 SOON/.test(friends) &&
    /accept\.disabled = !free/.test(chat) &&
    !/depositsEnabled\s*=\s*true|payoutsEnabled\s*=\s*true/
        .test(friends + ranks + profile + notifs + clubs));
console.log(`\nStep450C: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
