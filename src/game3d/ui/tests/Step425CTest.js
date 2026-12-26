// Step425C cycle2 batch C social pin.
// Side-by-side vs Claude Final* P+L (step425C-qa):
// Friends/Search/Vs/Chat/Challenges/Incoming/Lounge/
// Bracket/Clubs/Notifications/Profile/Stats.
// Fixes: Stats PRACTICE right-side (FinalStatsP/L),
// Friends invite link+copy+SHARE one row (FinalFriendsL).
// Deliberate kept: masking, money OFF, no rating-range
// claim, preset chat, tab-bar chrome.json mapping.
// Run: node src/game3d/ui/tests/Step425CTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const trust = read("../trustShared.js");
const friends = read("../FriendsView.js");
const main3d = read("../../main3d.js");
const lounge = read("../MissingScreensLazy.js");
const bracket = read("../TournamentDetailView.js");

console.log("\nSTEP425C\n");
// Step426C superseded 1-2: deeper geometry pass put
// PRACTICE right of the words (grid col 2), dark quiet.
check("1 stats PRACTICE right of words, not under them",
    /p3d-trust__worth\{display:grid/.test(trust) &&
    /p3d-trust__practice\{\s*grid-column:2/.test(trust));
check("2 stats PRACTICE min-width 96 (design 90 scaled)",
    /min-width:96px;min-height:44px/.test(trust));
check("3 friends invite linkrow nowrap one row",
    /invite-linkrow\{display:flex;gap:8px;flex-wrap:nowrap\}/
        .test(friends));
check("4 friends invite buttons flex:none (SHARE not squeezed)",
    /invite-linkrow \.p3d-btn\{flex:none\}/.test(friends));
check("5 chrome: notifications/stats/bracket/lounge no tab bar",
    /\[VIEW\.NOTIFICATIONS\]: null/.test(main3d) &&
    /\[VIEW\.YOUR_GAME\]: null/.test(main3d) &&
    /\[VIEW\.TOURNAMENT_DETAIL\]: null/.test(main3d) &&
    /\[VIEW\.PRIVATE_LOUNGE\]: null/.test(main3d));
check("6 chrome: friends/challenges/clubs/profile tab bar",
    /\[VIEW\.FRIENDS\]: "none"/.test(main3d) &&
    /\[VIEW\.CHALLENGES\]: "none"/.test(main3d) &&
    /\[VIEW\.CLUBS\]: "clubs"/.test(main3d) &&
    /\[VIEW\.PROFILE\]: "profile"/.test(main3d));
check("7 lounge masking kept (deliberate)",
    /maskUsername\(who\)/.test(lounge));
check("8 bracket winner-gets from server units only",
    /winnerGetsUnits/.test(bracket) &&
    /winner gets/.test(bracket));
console.log(`\nStep425C: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
