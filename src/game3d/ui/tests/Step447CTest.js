// Step447C cycle16 batch C social/profile pin.
// Profile/friends/clubs/ranks/stats/chat/notifications/
// player cards/seasons frame equip P420x912+L912x420 vs
// Claude design-139 (step447C-qa, harness fixtures).
// Money OFF, masking first3+### intact.
// Run: node src/game3d/ui/tests/Step447CTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const notif = read("../NotificationsView.js");
const seasons = read("../SeasonsView.js");
const profile = read("../ProfileView.js");

console.log("\nSTEP447C\n");
// 1 Notifications error: RETRY in place (was status-only),
// Mark-all-read disabled over the empty error list.
check("1 notifications error retry",
    /Step447C cycle16: loading \+ error states/.test(notif) &&
    /_renderLoadError\(\)/.test(notif) &&
    /p3d-notifications__retry/.test(notif) &&
    /this\.markAllButton\.disabled = true/.test(notif));
// 2 Notifications loading state + thrown list() caught
// (was blank list, unhandled rejection on throw).
check("2 notifications loading + throw caught",
    /Loading notifications/.test(notif) &&
    /try \{\s*result = await this\.client\.list\(\);/.test(notif));
// 3 Seasons error: RETRY in place, not "from the lobby".
check("3 seasons error retry",
    /Step447C cycle16: retry in place/.test(seasons) &&
    /p3d-seasons__retry/.test(seasons) &&
    !/Try again from the lobby/.test(seasons));
// 4 Frame equip/remove/failure: focus lands back on the
// same frame's control after the re-render (was BODY).
check("4 equip focus restore",
    /Step447C cycle16: _render\(\) rebuilt the row/.test(seasons) &&
    (seasons.match(/data-frame-id/g) || []).length >= 4 &&
    /prevEquipped/.test(seasons));
// 5 Frame equip display in profile still server-joined
// only (equippedFrame painted, never invented locally).
check("5 profile frame display",
    /isFrame\(p\.equippedFrame\)/.test(profile) &&
    /paintFrame\(this\.avatarFrameEl, p\.equippedFrame\)/.test(profile));
// 6 Font rule in touched views: no weight 900.
check("6 no 900 in touched views",
    !/font-weight:\s*900|font:[^;]*\b900\b/.test(notif + seasons));
// 7 Money OFF gates untouched: season pass SOON stays,
// no deposit/payout enablement in touched views.
check("7 money-off intact",
    /Season Pass · SOON/.test(seasons) &&
    !/depositsEnabled\s*=\s*true|payoutsEnabled\s*=\s*true/
        .test(notif + seasons));
console.log(`\nStep447C: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
