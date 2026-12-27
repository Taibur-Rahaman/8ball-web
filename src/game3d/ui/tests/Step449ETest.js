// Step449E cycle17 batch E: trust/settings/admin/legal/
// support/help/replays/coach/affiliate/install. Fresh angle:
// affiliate/history/blocked/muted/loss-care/first-game shot
// P+L (never shot in 447E). Fixes pinned: affiliate back/
// exit (only docked page without one, Sir 27 Dec missing-
// back QA) + affiliate subheads straight Barlow (font rule),
// blocked page + settings row no longer titled "Play for
// USDT" while money OFF (honest beta). Money OFF untouched.
// Run: node src/game3d/ui/tests/Step449ETest.js
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../../../..");
let passed = 0, failed = 0;
function check(label, cond, detail = "") {
    if (cond) { passed += 1; console.log("  PASS", label); }
    else { failed += 1;
        console.log("  FAIL", label, detail ? "-> " + detail : ""); }
}
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const aff = read("src/game3d/ui/AffiliateView.js");
const main = read("src/game3d/main3d.js");
const rem = read("src/game3d/ui/RemainingScreens.js");
const set = read("src/game3d/ui/SettingsView.js");

check("1 affiliate accepts onBack", /onBack = null/.test(aff) &&
    /this\.onBack = onBack/.test(aff));
check("2 affiliate renders 44px back button aria Back",
    /p3d-affiliate__back/.test(aff) &&
    /setAttribute\?\.\("aria-label", "Back"\)/.test(aff) &&
    /width:44px; height:44px/.test(aff));
check("3 back click calls onBack",
    /addEventListener\("click", \(\) => this\.onBack\(\)\)/.test(aff));
check("4 main3d wires affiliate onBack to lobby",
    /new AffiliateView\(\{[^}]*onBack: \(\) => viewState\.show\(VIEW\.LOBBY\)/s.test(main));
check("5 affiliate subheads straight Barlow 700, not condensed",
    /\.p3d-affiliate__subtitle \{\s*\n?\s*font: 700 15px\/1\.2 "Barlow"/.test(aff) &&
    !/800 22px\/1 "Barlow Condensed"/.test(aff));
check("6 affiliate honest: rewards not live, nothing earned",
    /Invite rewards are not live yet/.test(aff) &&
    /nothing is earned from invites today/.test(aff));
check("7 blocked title honest beta, no Play for USDT",
    /title: "Paid play paused"/.test(rem) &&
    !/title: "Play for USDT"/.test(rem));
check("8 settings row honest beta, no Play for USDT",
    /\["blocked", "Paid play paused"/.test(set) &&
    !/Play for USDT/.test(set));
check("9 blocked body: deposits/payouts off, practice open",
    /deposits and payouts/.test(rem) &&
    /PLAY FREE PRACTICE/.test(rem));
check("10 legal zero user brackets + honest beta",
    !/\[[A-Z][A-Za-z ]+\]/.test(read("public/terms.html")) &&
    /Deposits are OFF and payouts are OFF/.test(read("public/terms.html")));
check("11 manifest no MODEL, computer practice",
    !/MODEL/.test(read("public/manifest.webmanifest")));
const { BRANDING_SLOTS, THEME_TOKENS } = await import(
    "../../../../shared/branding/brandingSlots.js");
check("12 branding registry 77 slots + 6 tokens",
    BRANDING_SLOTS.length === 77 && THEME_TOKENS.length === 6,
    `${BRANDING_SLOTS.length}/${THEME_TOKENS.length}`);
console.log(`Step449ETest: ${passed}/${passed + failed}`);
process.exit(failed ? 1 : 0);
