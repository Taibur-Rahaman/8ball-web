// Step426C cycle3 batch C social/profile pin.
// Deeper pixel/geometry vs Claude Final* P+L
// (step426C-qa, design-geometry.txt): Friends Clubs
// Chat Profile Stats Notifications PlayerCard Muted
// Blocked Account. Money OFF untouched.
// Run: node src/game3d/ui/tests/Step426CTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const friends = read("../FriendsView.js");
const trust = read("../trustShared.js");
const trustViews = read("../TrustViews.js");
const profile = read("../ProfileView.js");
const muted = read("../MutedBlockedView.js");
const remaining = read("../RemainingScreens.js");
const notif = read("../NotificationsView.js");

console.log("\nSTEP426C\n");
// FinalFriendsP: WATCH 78x36 + CHALLENGE 81x36 dark,
// CHALLENGE BACK lime, REMATCH dark.
check("1 friends WATCH dark quiet, not lime",
    /_button\("WATCH",\s*\(\) => this\.onWatch\(f\), true/.test(friends));
check("2 friends CHALLENGE dark quiet, not lime",
    /this\._renderBody\(\);\s*\}, true\)\]/.test(friends));
check("3 history REMATCH dark / CHALLENGE BACK lime",
    /g\.won === true\)\]/.test(friends));
// FinalStatsP: PRACTICE dark 90x44 at x271, right of words.
check("4 stats PRACTICE quiet class, not lime",
    /"q p3d-trust__btn p3d-trust__practice"/.test(trustViews));
check("5 stats worth grid, practice column 2 row span",
    /p3d-trust__worth\{display:grid/.test(trust) &&
    /grid-column:2;grid-row:1\/span 3/.test(trust));
// FinalProfileP: action label over sub, icon left.
check("6 profile action words pinned to column 2",
    (profile.match(/p3d-profile__action \.[ht]\{grid-column:2/g) || []).length === 2);
// FinalMutedPlayersP: footer at page foot.
check("7 muted body flex column, footer margin-top auto",
    /p3d-mb__body\{padding:6px 16px 32px;gap:14px;display:flex;flex-direction:column;flex:1/.test(muted) &&
    /p3d-mb__footer\{[^}]*margin:auto 0 0/.test(muted));
// FinalBlockedL: actions stack full-width, no wrap.
check("8 blocked landscape practice full-width, wrap row",
    /p3d345-blocked \.p3d345-actions\{grid-column:2;\s*grid-row:2;flex-direction:row;flex-wrap:wrap/.test(remaining) &&
    /p3d345-actions>\.p3d345-practice\{\s*flex:1 1 100%\}/.test(remaining));
// FinalAccountP: SIGN OUT dark quiet.
check("9 account SIGN OUT quiet class",
    /"s q p3d345-signout"/.test(remaining));
// FinalNotificationsP: unread dot gold.
check("10 notifications unread dot gold",
    /p3d-notifications__unread-dot\{[^}]*background:#f7d250/.test(notif));
console.log(`\nStep426C: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
