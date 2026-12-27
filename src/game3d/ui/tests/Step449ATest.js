// Step449A batch A pin (cycle17): auth/home/playflow on
// step448 base (live 3a3b76fb). Fixes: landscape Choose
// head fits its 318px column (KO title no longer paints
// under ALL VENUES, title stays 24L italic BC800), venue
// dots tap height 36L with arrows re-centred, challenges
// deposit tap 36px with centred plus. Guards: 1v1 vs
// Knockout distinct, logo->Home, Play-inside->Home then
// options, money OFF, no weight 900 in scope files.
// Run: node src/game3d/ui/tests/Step449ATest.js
import { readFileSync } from "node:fs";
import { logoNavDecision, playNavDecision,
    PAGE_EXIT_INVENTORY, LOGO_SELECTORS } from "../PageNav.js";
import { RECONNECT_WINDOW_SECONDS }
    from "../ReconnectOverlay.js";
import { maskUsername }
    from "../../../../shared/identity/maskUsername.js";
let passed = 0, failed = 0;
const check = (n, c) => { if (c) { passed++;
    console.log(`  PASS  ${n}`); } else { failed++;
    console.log(`  FAIL  ${n}`); } };
const read = (r) => readFileSync(new URL(r, import.meta.url), "utf8");
const swipe = read("../venueSwipe.js");
const chal = read("../ChallengesBoard.js");
const scope = ["LoginView", "VerifyEmailView",
    "ForgotPasswordView", "HomeView", "venueSwipe",
    "ProtoVenuesLazy", "ChallengesBoard",
    "TournamentLobbyView", "TournamentDetailView",
    "CurrencyHud", "PageNav", "NotificationsView"]
    .map((f) => read(`../${f}.js`)).join("\n");

// ---- FIX 1: landscape choose head fits 318px column ----
const fix449 = swipe.slice(swipe.indexOf("Step449A cycle17"));
check("449A L head gap/back/all compact, title 24 kept",
    fix449.includes(".p3d-table-head{gap:8px}") &&
    fix449.includes("width:38px;height:38px") &&
    fix449.includes("padding:0 8px;font-size:11px") &&
    swipe.includes("font-size:24px}"));
check("449A titles distinct 1v1 vs KNOCKOUT, CTA distinct",
    swipe.includes('content:"1v1 · CHOOSE TABLE"') &&
    swipe.includes('content:"KNOCKOUT · TABLE"') &&
    swipe.includes('content:"PLAY 1v1"') &&
    swipe.includes('content:"JOIN KNOCKOUT"'));
check("449A dots tap 36L, arrows re-centred -54",
    fix449.includes(".vs-dot{height:36px}") &&
    fix449.includes(".vs-arrow{bottom:-54px}"));
check("449A scrollbar track design colour kept",
    swipe.includes("background:#283528"));

// ---- FIX 2: challenges deposit 36, plus centred, SOON ----
check("449A deposit 36px grid-centred",
    chal.includes(".p3d-chal__deposit{width:36px;height:36px") &&
    chal.includes("display:grid;place-items:center"));
check("449A deposit honest SOON, bell wired",
    chal.includes("Deposit, coming soon") &&
    chal.includes("p3d-chal__bell"));

// ---- nav rules ----
check("logo->Home scope, inert LOGIN/MATCH/SEARCHING",
    logoNavDecision("CHALLENGES") === "home" &&
    logoNavDecision("VENUES") === "home" &&
    logoNavDecision("TOURNAMENT") === "home" &&
    [".p3d-chal__brand", ".p3d-tdet__brand", ".pbrand"]
        .every((s) => LOGO_SELECTORS.includes(s)) &&
    ["LOGIN", "MATCH", "SEARCHING"].every(
        (v) => logoNavDecision(v) === "inert"));
check("Play inside->Home only, clean Home->options",
    playNavDecision("CHALLENGES", false) === "home" &&
    playNavDecision("VENUES", false) === "home" &&
    playNavDecision("LOBBY", true) === "home" &&
    playNavDecision("LOBBY", false) === "options");
check("back/home inventory scope pages",
    ["LOGIN", "LOBBY", "CHALLENGES", "VENUES",
     "TOURNAMENT", "TOURNAMENT_DETAIL", "SEARCHING",
     "NOTIFICATIONS"].every((v) => {
        const r = PAGE_EXIT_INVENTORY[v];
        return r && (r.back || r.dock || r.logo || r.chip);
    }));

// ---- guards ----
check("no weight 900 in scope files",
    !/font-weight:\s*900|font:\s*italic 900|800 900/.test(scope));
check("money OFF: no deposits/payouts enabled true",
    !/depositsEnabled:\s*true|payoutsEnabled:\s*true/
        .test(scope));
check("knockout JOIN SOON disabled wording kept",
    read("../TournamentLobbyView.js").includes("SOON"));
check("reconnect 120s, masking first3+###",
    RECONNECT_WINDOW_SECONDS === 120 &&
    maskUsername("RahimRocks42") === "Rah###");

console.log(`\nSTEP449A ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
