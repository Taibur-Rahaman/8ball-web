// Step436C cycle10 batch C social/profile pin.
// Profile Stats Friends Clubs ClubMembers Chat(all)
// PlayerCard Notifications Ranks Seasons Rewards
// Challenges Incoming popups empty states,
// P420x912+L912x420 vs Claude (step436C-qa).
// Money OFF, MODEL/masking/120s/preset untouched.
// Run: node src/game3d/ui/tests/Step436CTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const drawer = read("../ChatDrawer.js");
const chat = read("../GlobalChatView.js");
const friends = read("../FriendsView.js");
const popups = read("../ProtoPopups.js");
const clubs = read("../ClubsView.js");
const seasons = read("../SeasonsView.js");

console.log("\nSTEP436C\n");
// Club/DM send visible: drawer-scoped lime beats
// .px button{background:none} specificity.
check("1 drawer send lime + no clip",
    /\.px\.p3d-drawer \.p3d-drawer__send\{background:#C6FF5A;/.test(drawer) &&
    /Step436C cycle10: club\/DM send was invisible/.test(drawer));
// Drawer BACK chip, not black cut box; DM act/avatar
// lose the proto cut-corner clip.
check("2 drawer back chip + dm clip none",
    /\.px\.p3d-drawer \.dh \.bk\{clip-path:none/.test(drawer) &&
    /\.p3d-drawer__dm-act\{clip-path:none;/.test(drawer) &&
    /\.p3d-drawer__row \.avw\{clip-path:none\}/.test(drawer));
// World send rounded square, no sliced corner.
check("3 world send clip none radius14",
    /\.px\.p3d-chat \.p3d-chat__send\{clip-path:none;border-radius:14px;/.test(chat) &&
    /\.p3d-chat__send::before\{display:none\}/.test(chat));
// Friends landscape meta wraps instead of ellipsis.
check("4 friends L sub wraps",
    /Step436C cycle10: landscape columns ellipsised/.test(friends) &&
    /\.p3d-friends__sub\{white-space:normal;/.test(friends));
// Cycle9 fixes stay.
check("5 cycle9 fixes intact",
    /\.df \.b\[disabled\]\{--k:/.test(popups) &&
    /createButton\.disabled = Boolean\(this\.myClub\)/.test(clubs));
// Font rule + money-off honesty in touched views.
check("6 no 900, SOON gates intact",
    !/font-weight:\s*900|font:[^;]*\b900\b/.test(
        drawer + chat + friends) &&
    /SOON/.test(friends) && /SOON/.test(seasons));
console.log(`\nStep436C: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
