// Step440C cycle11 batch C social/profile pin.
// Profile Friends Clubs ClubMembers Chat(all) PlayerCard
// Stats Ranks Notifications Seasons Rewards Challenges
// Incoming popups empty states, P420x912+L912x420 vs
// Claude (step440C-qa). Money OFF, MODEL/masking intact.
// Run: node src/game3d/ui/tests/Step440CTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const profile = read("../ProfileView.js");
const board = read("../LeaderboardView.js");
const friends = read("../FriendsView.js");
const drawer = read("../ChatDrawer.js");

console.log("\nSTEP440C\n");
// Profile tiles: design line-icon fallback, hidden only
// when brand art actually loads.
check("1 profile tile fallback icons",
    /TILE_FALLBACK_PATHS/.test(profile) &&
    /p3d-profile__action-fallback/.test(profile) &&
    /data-tile-fallback/.test(profile) &&
    /img\.complete && img\.naturalWidth > 0/.test(profile));
// Ranks week trophy at design scale, not 3.4em.
check("2 ranks trophy 1.7em",
    /protoIcon\(this\.doc, "trophy", 1\.7\)/.test(board) &&
    !/protoIcon\(this\.doc, "trophy", 3\.4\)/.test(board));
// Friends MESSAGE/REMOVE real tap targets.
check("3 friends quiet targets 36px",
    /Step440C cycle11: MESSAGE\/REMOVE/.test(friends) &&
    /p3d-friends__quiet button\{[^}]*min-height:36px/.test(friends));
// Cycle10 fixes stay.
check("4 cycle10 chat send intact",
    /\.px\.p3d-drawer \.p3d-drawer__send\{background:#C6FF5A;/.test(drawer));
// Font rule + money-off honesty in touched views.
check("5 no 900, SOON gates intact",
    !/font-weight:\s*900|font:[^;]*\b900\b/.test(
        profile + board + friends) &&
    /SOON/.test(friends));
console.log(`\nStep440C: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
