// Step454E cycle22 batch E: trust/settings/admin
// recheck P+L. Fixes pinned: FairPlay + Help copy no
// longer describes live deposits/withdrawals/bonus
// (beta money OFF, demo balance only); install banner
// dismiss hands focus on instead of dropping to BODY;
// Terms legal card is its own scroller in landscape
// too, so rotating mid-read keeps the reader's place;
// AdminReports refresh/filter announces its result;
// Affiliate stat rows name demo/off; Support payment
// category names SOON. Money OFF, no push/deploy.
// Harness fixtures only, not Sir's phone, not live.
// Run: node src/game3d/ui/tests/Step454ETest.js
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fairPlaySections } from "../FairPlayView.js";
import { HELP_QUESTIONS, HELP_LINKS } from "../TrustViews.js";
import { SUPPORT_CATEGORIES } from "../RemainingScreens.js";

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../../../..");
let passed = 0, failed = 0;
function check(label, cond, detail = "") {
    if (cond) { passed += 1; console.log("  PASS", label); }
    else { failed += 1;
        console.log("  FAIL", label, detail ? "-> " + detail : ""); }
}
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const fair = read("src/game3d/ui/FairPlayView.js");
const trust = read("src/game3d/ui/TrustViews.js");
const install = read("src/game3d/ui/InstallPrompt.js");
const remaining = read("src/game3d/ui/RemainingScreens.js");
const reports = read("src/game3d/ui/AdminReportsView.js");
const affiliate = read("src/game3d/ui/AffiliateView.js");
const settings = read("src/game3d/ui/SettingsView.js");

const sections = fairPlaySections();
const fairText = sections
    .map((s) => s.title + " " + s.text + " " +
        (s.sum || []).map((r) => r.label).join(" "))
    .join(" | ");
check("1 fair play: no live-money claims",
    !/deposited or won|No bonus money|paid table|server pays/.test(fairText) &&
    !/JUDGED AND PAID/.test(fair));
check("2 fair play: demo/off stated on money cards",
    /Demo entries are locked/.test(fairText) &&
    /Demo balance in this beta/.test(fairText) &&
    /Deposits and payouts are off/.test(fairText) &&
    /no cash value/.test(fairText) &&
    /Winner gets \(demo\)/.test(fairText) &&
    /no paid matches in this beta/.test(fairText));

const byId = Object.fromEntries(
    HELP_QUESTIONS.map((q) => [q.id, q.a]));
check("3 help cost/withdrawal/play-less honest beta",
    /only demo balance/.test(byId.cost) &&
    /winner gets 1\.80 demo/.test(byId.cost) &&
    byId.withdrawal.startsWith(
        "Withdrawals are off in this beta") &&
    !/cap deposits|pause paid/.test(byId["play-less"]) &&
    /self-exclusion/.test(byId["play-less"]));
check("4 help/settings support doors drop deposit hint",
    !HELP_LINKS.some((l) => /deposit/i.test(l.hint)) &&
    !/Deposits, account, shop/.test(settings) &&
    /Account, shop or other/.test(settings));
check("5 support payment category names SOON",
    SUPPORT_CATEGORIES[0].id === "payment" &&
    /SOON/.test(SUPPORT_CATEGORIES[0].label));

check("6 install banner dismiss releases focus",
    /Step454E: dismissing/.test(install) &&
    /if \(!show\) this\._releaseFocus\(\);/.test(install) &&
    /compareDocumentPosition/.test(install) &&
    /target\.focus\(\)/.test(install));
check("7 terms legal card scroller both orientations",
    /Step454E: landscape legal text/.test(remaining) &&
    /\.px\.p3d345-terms \.p3d421-main>\*\{flex:1;min-height:0;\s+overflow-y:auto\}/.test(remaining) &&
    /\.px\.ly\.pg\.p3d345-terms>\.pbd\{overflow:hidden\}/.test(remaining));
check("8 admin reports result announced (persistent live)",
    /Step454E: Refresh\/filter/.test(reports) &&
    /p3d-admin-reports__status/.test(reports) &&
    /aria-live",\s+"polite"/.test(reports) &&
    /reported message/.test(reports) &&
    /appendChild\(this\.statusEl\)/.test(reports));
check("9 affiliate stat rows name demo/off",
    /\["deposit", "Deposits \(off\)"\]/.test(affiliate) &&
    /\["wager", "Demo wagered"\]/.test(affiliate) &&
    /"Demo matches played"/.test(affiliate) &&
    !/"Matches wagered"/.test(affiliate));
check("10 help fee rework keeps demo wording",
    /only demo balance: ` \+\s+`deposits and payouts are off/.test(trust) ||
    /only demo balance/.test(trust));

console.log(
    `\nStep454ETest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
