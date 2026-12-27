// Step441A cycle12 batch A pin: knockouts peek art-height
// horizontal (was 578px vertical spine), venues first-8 art
// fetchpriority high + placeholder (L row2 black), challenges
// L meta one line (NEW CHALLENGE covered 3rd row), home spin
// subheading straight, auth titles italic display own CSS.
// Money OFF / MODEL / masking / 1v1 / no-900 kept.
// Run: node src/game3d/ui/tests/Step441ATest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const ko = read("../TournamentLobbyView.js");
const venues = read("../ProtoVenuesLazy.js");
const chal = read("../ChallengesBoard.js");
const home = read("../HomeView.js");
const acct = read("../AccountScreen.js");
check("ko peek art-height 220P, horizontal, flex-start",
    ko.includes(".b328-ko__peek{height:220px}") &&
    ko.includes("writing-mode:horizontal-tb") &&
    ko.includes("align-items:flex-start"));
check("ko peek name at foot over shade, ellipsised",
    ko.includes("align-items:flex-end") &&
    ko.includes("text-overflow:ellipsis"));
check("venues first 8 eager+fetchpriority high, rest lazy/low",
    venues.includes('i < 8 ? "eager" : "lazy"') &&
    venues.includes('i < 8 ? "high" : "low"'));
check("venues card placeholder gradient, never black",
    venues.includes("background:linear-gradient(160deg,#24351f"));
check("challenges L meta one line ellipsised",
    chal.includes(".p3d-chal__meta{white-space:nowrap;"));
check("home spin state straight subheading",
    home.includes("subheading straight, only DAILY SPIN") &&
    !home.includes(".fh-spin-state{margin-top:calc(var(--u)*.3);font-family:'Barlow Condensed',sans-serif;\n font-style:italic"));
check("auth title+step italic Condensed 800 own CSS",
    acct.includes("display title italic Condensed 800") &&
    acct.includes(".px.p3d-acct .p3d-acct__step {\n    font-family: var(--fc"));
check("verify/forgot/reset titles italic, ko L peek hidden",
    read("../VerifyEmailView.js").includes("font: italic 800 28px") &&
    read("../ForgotPasswordView.js").includes("font:italic 800 28px") &&
    read("../ResetPasswordView.js").includes("font:italic 800 28px") &&
    ko.includes(".b328-ko__peek{display:none}}"));
check("no weight 900 in batch A typography",
    !read("../arenaTypography.js").includes("font-weight:900"));
check("money OFF kept: DEPOSIT SOON + join--soon + demo",
    home.includes("DEPOSIT SOON") &&
    ko.includes("p3d-tour__join--soon") &&
    venues.includes("deposits are off"));
check("1v1 small-v + masking kept",
    home.includes("PLAY 1v1") && acct.includes("maskEmail"));
console.log(`\nSTEP441A ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
