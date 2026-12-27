// Step441C cycle12 batch C social/profile pin.
// Profile Friends Clubs ClubMembers Chat(all) PlayerCard
// Stats Ranks Notifications Seasons Rewards Challenges
// Incoming popups empty states, P420x912+L912x420 vs
// Claude (step441C-qa). Money OFF, MODEL/masking intact.
// Run: node src/game3d/ui/tests/Step441CTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const trust = read("../trustShared.js");
const chal = read("../ChallengesBoard.js");
const clubs = read("../ClubsView.js");
const chat = read("../GlobalChatView.js");
const drawer = read("../ChatDrawer.js");

console.log("\nSTEP441C\n");
// Stats AVERAGE SHOT TIME one line like design.
check("1 stats label nowrap",
    /Step441C cycle12 \(FinalStatsP\/L\)/.test(trust) &&
    /\.p3d-trust__stat \.lb\{white-space:nowrap;/.test(trust));
// Challenges L CTA clear of 3rd board row, CANCEL whole.
check("2 challenges L pitch",
    /Step441C cycle12: L fixed NEW CHALLENGE/.test(chal) &&
    /\.p3d-chal__new\{bottom:62px;min-height:38px\}/.test(chal) &&
    /\.p3d-chal__card\{min-height:44px;/.test(chal));
// ClubMembers L 3 full members incl admin rows.
check("3 clubmembers L pitch",
    /Step441C cycle12 \(FinalClubMembersL\)/.test(clubs) &&
    /\.p3d-clubs__member-card\{padding:4px 9px;/.test(clubs) &&
    /\.p3d-clubs__member-manage \.b,/.test(clubs));
// Chat name/Wallet tap targets, L density.
check("4 chat targets 28/32px",
    /button\.p3d-chat__name\{min-height:28px;/.test(chat) &&
    /\.p3d-drawer \.dh \.wm\{min-height:32px;/.test(drawer) &&
    /button\.p3d-drawer__name\{min-height:28px;/.test(drawer));
// Font rule + money-off honesty in touched views.
check("5 no 900, SOON gates intact",
    !/font-weight:\s*900|font:[^;]*\b900\b/.test(
        trust + chal + clubs + chat + drawer) &&
    /SOON/.test(drawer));
console.log(`\nStep441C: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
