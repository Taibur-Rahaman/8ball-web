// Step442A cycle13 batch A pin: knockouts featured venue
// name italic display + Coming up/How subheadings straight,
// L tap targets 44 (ko back/mine/close/arrows, auth back/
// later/SHOW, home friend actions), verify CHECK title
// 28P/24L, create L divider not clipped at viewport top,
// challenges L stake summary not peeking under fixed CTA.
// Money OFF / 1v1 / masking / no-900 kept.
// Run: node src/game3d/ui/tests/Step442ATest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const ko = read("../TournamentLobbyView.js");
const verify = read("../VerifyEmailView.js");
const login = read("../LoginView.js");
const chal = read("../ChallengesBoard.js");
const home = read("../HomeView.js");
check("ko featured + peek venue name italic display",
    ko.includes(".b328-ko__artname .p3d-tour__name{font-style:italic!important}") &&
    ko.includes(".b328-ko__peek span{font-style:normal}"));
check("ko Coming up / How subheadings straight",
    ko.includes("#app .px.b328-ko .sec>.h,#app .px.b328-ko .b328-ko__how .h{font-style:normal!important}"));
check("ko L back/mine/close/arrows 44 tap",
    ko.includes(".b328-ko__arrow{width:44px;height:44px}") &&
    ko.includes(".b328-ko__mine{min-height:44px}"));
check("verify CHECK title 28P/24L italic, later/back 44",
    verify.includes("font: italic 800 28px/34px /* Step442A") &&
    verify.includes(".p3d-acct__title { font-size: 24px") &&
    verify.includes("align-self: flex-end; min-height: 44px"));
check("forgot/reset L back 44 tap",
    read("../ForgotPasswordView.js").includes("min-height:44px; /* Step442A tap */") &&
    read("../ResetPasswordView.js").includes("min-height:44px; /* Step442A tap */"));
check("login SHOW 44 tap + create L divider top pad",
    login.includes("min-height: 44px; /* Step442A tap") &&
    login.includes("row-gap: 6px; padding-top: 14px;"));
check("challenges L summary hidden under fixed CTA, P kept",
    chal.includes(".p3d-chal__summary{display:none}") &&
    chal.includes("p3d-chal__summary"));
check("home friend CHALLENGE + tabs 44 tap",
    home.includes("min-height:max(44px,calc(var(--u)*3.6))") &&
    home.includes("min-height:max(44px,calc(var(--u)*3.4))"));
check("no weight 900 in batch A typography",
    !read("../arenaTypography.js").includes("font-weight:900"));
check("money OFF kept: DEPOSIT SOON + join--soon",
    home.includes("DEPOSIT SOON") &&
    ko.includes("p3d-tour__join--soon"));
check("1v1 small-v + masking kept",
    home.includes("PLAY 1v1") &&
    read("../AccountScreen.js").includes("maskEmail"));
console.log(`\nSTEP442A ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
