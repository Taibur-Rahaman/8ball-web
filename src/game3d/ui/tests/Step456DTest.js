// Step456D cycle24 batch D pin: all-pages deep QA
// (P420x912 + L912x420, harness fixtures, NOT Sir phone).
// Baseline defects found in step455: deposit/withdraw
// section heads slanted at page-title 28P/24L, home
// PRACTICE tile captioned "Free vs CPU", wallet cash stat
// read "withdrawable" while payouts OFF/demo, ranks rows
// hid UID (only in tap-opened card), profile UID used
// "UID:" colon form, notifications ACCEPT/DECLINE + tabs
// and Choose venue dots had <44px hit areas landscape.
// Money OFF. Run: node src/game3d/ui/tests/Step456DTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1;
        console.log(`  FAIL  ${name}${detail ? " -> " + detail : ""}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const typo = read("../arenaTypography.js");
const home = read("../HomeView.js");
const wallet = read("../WalletPanel.js");
const board = read("../LeaderboardView.js");
const profile = read("../ProfileView.js");
const notif = read("../NotificationsView.js");
const swipe = read("../venueSwipe.js");

console.log("\nSTEP456D\n");
// 1. Section heads straight sub-size, page titles stay
// italic condensed 800 at 28P/24L token, no weight 900.
check("1 deposit/withdraw section heads straight, not page-title token",
    !/#app \.p3d-deposit__title,#app \.p3d-withdraw__title,\n#app \.p3d-limits__title/.test(typo) &&
    /p3d-deposit__title,#app \.p3d-withdraw__title\{\n font-family:var\(--type-display\)!important;\n font-style:normal!important/.test(typo) &&
    /--type-title-size:28px/.test(typo) &&
    /--type-title-size:24px/.test(typo) &&
    !/font-weight:900/.test(typo));
// 2. Practice caption, no CPU jargon.
check("2 practice tile caption vs the computer, aria whole caption",
    !/Free vs CPU/.test(home) &&
    /"vs the computer", open\("practice"\)/.test(home) &&
    /aria-label",\n\s+"Practice vs the computer"/.test(home));
// 3. Wallet cash label honest while money OFF; bonus separate.
check("3 cash withdrawable only when payouts open, bonus cannot withdraw",
    /_railOpen\("payoutsEnabled"\)\n\s+\? "Cash \\u00b7 withdrawable"\n\s+: "Cash \\u00b7 withdrawals soon"/.test(wallet) &&
    /Bonus \\u00b7 cannot withdraw/.test(wallet) &&
    /CASH BALANCE/.test(wallet));
// 4. UID 8hex capital in place on ranks rows; profile form.
check("4 ranks row UID in place via displayUid, profile UID no colon",
    /"p3d-board__uid"/.test(board) && /UID \$\{uid\}/.test(board) &&
    /displayUid\(entry\.publicUid, entry\.id\)/.test(board) &&
    /`UID \$\{uid\}`/.test(profile) &&
    !/`UID: \$\{uid\}`/.test(profile));
// 5. Hit areas >=44 without layout change.
check("5 notifications action/tab + venue dot 44px hit areas",
    /p3d-notifications__action::after/.test(notif) &&
    /inset:-5px 0/.test(notif) &&
    /\.px \.vs-dot::after\{content:"";position:absolute;inset:-10px 0\}/.test(swipe));
// 6. Money OFF copy still present (no leak introduced).
check("6 wallet SOON honesty retained",
    /Real deposits are not open yet/.test(wallet) &&
    /Withdrawals are not open yet/.test(wallet) &&
    /can never be/.test(wallet));

console.log(`\nSTEP456D: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
