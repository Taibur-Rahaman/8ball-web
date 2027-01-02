// Step454C cycle22 batch C pin: social/UID.
// Baseline probe454 (step454C-qa/before, P+L): challenge-
// create typed UID stayed lowercase, layer rebuild on data
// landing dropped focus to BODY; player card showed no UID
// and Add friend double-sent the masked name "Pla###";
// club member fallback showed lowercase "b7c8d9e0";
// leagueEntry dropped the server publicUid; notifications
// list had no scroll restore on rebuild.
// Run: node src/game3d/ui/tests/Step454CTest.js
import { readFileSync } from "node:fs";
import { leagueEntry } from "../LeaderboardView.js";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const popups = read("../ProtoPopups.js");
const newChallenge = read("../NewChallengePage.js");
const screens = read("../ProtoPopupScreens.js");
const friends = read("../FriendsView.js");
const clubs = read("../ClubsView.js");
const notif = read("../NotificationsView.js");
const clubSvc = read("../../../../server/services/ClubService.js");

console.log("\nSTEP454C\n");
// Popup rebuild keeps typed input / focus / scroll.
check("popup layer state capture/restore/swap",
    /_captureLayerState\(layer\)/.test(popups) &&
    /_restoreLayerState\(entry, state\)/.test(popups) &&
    /_swapLayer\(entry\)/.test(popups) &&
    /setSelectionRange/.test(popups));
check("refresh/rerender/load use swap",
    (popups.match(/this\._swapLayer\(entry\)/g) || []).length >= 2 &&
    /this\._swapLayer\(entry\)/.test(screens));
// Challenge-create search: UID form, uppercase, Enter.
check("challenge search UID/uppercase/enter",
    /Name or UID/.test(newChallenge) &&
    /Search players by name or UID/.test(newChallenge) &&
    /uppercaseUidTyping\(target\?\.value/.test(newChallenge) &&
    /event\?\.key === "Enter"/.test(newChallenge) &&
    /autocapitalize: "characters"/.test(newChallenge));
// Player card UID in place + Add by UID + Sent.
check("player card UID copy",
    /Copy UID \$\{uid\}/.test(screens) &&
    /displayUid\(prof\.publicUid,/.test(screens) &&
    /minHeight: "44px"/.test(screens));
check("player add by UID, sent disabled",
    /\.request\(uid \|\| name\)/.test(screens) &&
    /addBtn\.textContent =\s*\n?\s*"Sent"/.test(screens) &&
    /if \(addBtn\.disabled\)/.test(screens));
// Add-by-UID exact everywhere a row is tapped.
check("friends/popup add by UID",
    /displayUid\(player\.publicUid, player\.id\) \|\|\s*\n?\s*player\.username/.test(friends) &&
    /displayUid\(player\.publicUid, player\.id\) \|\| player\.username/.test(screens));
// Ranks league rows keep the UID (masked-name card adds).
check("leagueEntry publicUid",
    leagueEntry({ id: "b7c8d9e0-1111-4111-8111-111111111111",
        position: 1, username: "Pla###",
        publicUid: "B7C8D9E0", played: 10, wins: 6 })
        .publicUid === "B7C8-D9E0" &&
    leagueEntry({ id: "a3f90c1b-1111-4111-8111-111111111111",
        position: 2, username: "Rah###", played: 4, wins: 1 })
        .publicUid === "A3F9-0C1B");
// Clubs: UID capital in member rows, no lowercase slice.
check("clubs member UID capital",
    /UID \$\{uid\}/.test(clubs) &&
    !/member\.userId \|\| "Player"\)\.slice\(0, 8\)/.test(clubs) &&
    /displayUid\(member\.publicUid,/.test(clubs));
check("club service publicUid",
    /u\.public_uid/.test(clubSvc) &&
    /publicUid: displayUid\(m\.public_uid, m\.user_id\)/
        .test(clubSvc) &&
    /publicUid: displayUid\(m\.publicUid, userId\)/
        .test(clubSvc));
// Notifications rebuild keeps scroll.
check("notifications scroll restore",
    /Step454C: rebuilding the list/.test(notif) &&
    /restoreScroll\(\);\s*\n\s*restoreFocus\(\);\s*\n\s*restoreScroll\(\);/
        .test(notif));
// Money OFF intact in touched popup screens.
check("money-off untouched",
    !/depositsEnabled\s*=\s*true|payoutsEnabled\s*=\s*true/
        .test(popups + screens));
console.log(`\nSTEP454C ${passed}/${passed + failed}\n`);
process.exit(failed ? 1 : 0);
