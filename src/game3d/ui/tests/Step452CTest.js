// Step452C cycle20 batch C pin.
// Social/profile/ranks/friends/clubs/chat/notifications/
// stats/seasons/rewards P420x912+L912x420 vs Claude
// design-139 (step452C-qa, harness fixtures, not phone).
// Money OFF intact. Probe3 baseline -> final in qa dir.
// Run: node src/game3d/ui/tests/Step452CTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const seasons = read("../SeasonsView.js");
const clubs = read("../ClubsView.js");
const chat = read("../ChatDrawer.js");
const notif = read("../NotificationsView.js");
const ranks = read("../LeaderboardView.js");
const profile = read("../ProfileView.js");
const friends = read("../FriendsView.js");
const rewards = read("../RewardsView.js");

console.log("\nSTEP452C\n");
// 1 Seasons equip refocus must not yank scroll
// (probe3 baseline 180->514 P, 180->396 L).
check("seasons equip preventScroll",
    (seasons.match(/preventScroll: true/g) || [])
        .length >= 3 &&
    !/^\s+target\.focus\(\);/m.test(seasons));
// 2 Clubs popup Escape/Cancel returns to opener
// (baseline BODY P+L); search/chat draft + focus survive
// _render rebuilds (baseline BODY / draft lost).
check("clubs popup opener restore",
    /pop\._opener/.test(clubs) &&
    /opener\.focus/.test(clubs));
check("clubs render focus+draft",
    /_captureRenderFocus/.test(clubs) &&
    /_restoreRenderFocus\(cap\)/.test(clubs) &&
    /this\._chatDraft/.test(clubs));
// 3 Player card close returns to tapped name.
check("playercard opener restore",
    /_profileOpener/.test(chat) &&
    /opener\.focus/.test(chat));
// 4 Notifications mark-all/row focus (baseline BODY P+L).
check("notifications focus restore",
    /data-notification-id/.test(notif) &&
    /focusMarkAll/.test(notif) &&
    /restoreFocus\(\)/.test(notif));
// 5 Ranks pager Next/Previous focus (baseline BODY P+L).
check("ranks pager focus",
    /_pagerFocus = "Next"/.test(ranks) &&
    /_pagerFocus = "Previous"/.test(ranks));
// 6 Profile refresh/avatar focus+scroll (baseline BODY).
check("profile body focus+scroll",
    /_captureBodyFocus/.test(profile) &&
    /_restoreBodyFocus\(focusKey\)/.test(profile) &&
    /CHANGE AVATAR/.test(profile));
// 7 Friends accept/decline/add focus (baseline BODY).
check("friends write focus",
    /_writeFocusKey/.test(friends) &&
    /_restoreWriteFocus\(\)/.test(friends));
// 8 Frame equip + rewards scroll intact (prior cycles).
check("frame/rewards intact",
    /_captureFrameFocus/.test(seasons) &&
    /scroller\.scrollTop = scrollTop/.test(rewards));
// 8b Seasons status not overlapped by body spill.
check("seasons status in flow",
    /p3d-seasons__body \{ overflow:visible; flex:none; \}/
        .test(seasons) &&
    /p3d-seasons__status \{ position:sticky/.test(seasons));
// 9 Font rule in touched views: no weight 900.
check("no 900 in touched views",
    !/font-weight:\s*900|font:[^;]*\b900\b/.test(
        seasons + clubs + chat + notif + ranks +
        profile + friends));
// 10 Money OFF gates untouched.
check("money-off intact",
    /USDT \\u00b7 SOON/.test(friends) &&
    /accept\.disabled = !free/.test(chat) &&
    !/depositsEnabled\s*=\s*true|payoutsEnabled\s*=\s*true/
        .test(seasons + clubs + notif + ranks +
            profile + friends));
console.log(`\nStep452C: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
