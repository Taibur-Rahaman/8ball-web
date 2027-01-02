// Step424B: /privacy + /terms bare routes render the legal
// pages (not Home); splash/home copy is demo-beta honest while
// money is OFF; the compliance refusal is no longer fake
// "maintenance" and a free challenge can actually be sent, so
// the Waiting (CHALLENGE SENT) page is reachable.
// Money OFF, allowlists empty, MODEL, masking, 120s and preset
// chat are untouched - this lane changes routing + copy + the
// free-entry door only.
import { readFileSync } from "node:fs";
import {
    staticPageFor, staticPageRedirect
} from "../../staticPageRoute.js";
import { FEEDBACK } from "../Feedback.js";
import { searchFailureKey } from "../AppShell.js";
import { isAllowedChallengeFee }
    from "../../../challenges/ChallengeRules.js";

let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const vite = read("../../../../vite.config.js");
const nginx = read("../../../../deploy/nginx.conf.example");
const main = read("../../main3d.js");
const home = read("../HomeView.js");
const lobby = read("../LobbyView.js");
const missing = read("../MissingPages223.js");
const popup = read("../NewChallengePage.js");
const texts = read("../challengeTexts.js");
const board = read("../ChallengesBoard.js");

// A. Bare legal routes -> static pages (pure mapping).
check("A1 /privacy and /privacy/ name privacy.html",
    staticPageFor("/privacy") === "/privacy.html" &&
    staticPageFor("/privacy/") === "/privacy.html");
check("A2 /terms and /terms/ name terms.html",
    staticPageFor("/terms") === "/terms.html" &&
    staticPageFor("/terms/") === "/terms.html");
check("A3 SPA paths and lookalikes are not rewritten",
    staticPageFor("/") === null &&
    staticPageFor("/privacy.html") === null &&
    staticPageFor("/privacyx") === null &&
    staticPageFor("/privacy/extra") === null &&
    staticPageFor(null) === null &&
    staticPageFor(undefined) === null);
check("A4 redirect keeps query and hash, else null",
    staticPageRedirect({ pathname: "/privacy",
        search: "?a=1", hash: "#top" })
        === "/privacy.html?a=1#top" &&
    staticPageRedirect({ pathname: "/" }) === null &&
    staticPageRedirect(null) === null);

// B. All three routing layers carry the fix.
check("B1 vite dev/preview rewrites bare legal routes",
    vite.includes("(privacy|terms)") &&
    vite.includes('".html" + query'));
check("B2 nginx exact locations, =404 not the shell",
    nginx.includes("location = /privacy {") &&
    nginx.includes("location = /privacy/ {") &&
    nginx.includes("location = /terms {") &&
    nginx.includes("location = /terms/ {") &&
    nginx.includes("try_files /privacy.html =404;") &&
    nginx.includes("try_files /terms.html =404;"));
check("B3 main3d client belt runs before any view",
    main.includes("staticPageRedirect(window.location)") &&
    main.includes("window.location.replace(staticPage)") &&
    main.indexOf("staticPageRedirect(window.location)") <
        main.indexOf("new SplashOverlay"));

// C. Splash/home copy: demo beta while money is OFF.
check("C1 splash legal line is demo-beta, no real-money claim",
    missing.includes("Demo beta - no real-money play; ") &&
    !missing.includes("Real-money play. Set limits"));
check("C2 home hero default is demo-beta wording",
    home.includes('"Demo beta - demo balance, no cash value. "'));
check("C3 pot copy only behind moneyLive",
    home.includes("refs._moneyLive") &&
    home.includes('"moneyLive" in state') &&
    lobby.includes("moneyLive: this._moneyLive()") &&
    lobby.includes("railsMoneyLive(this.moneyRails)"));
check("C4 zero-balance hero names deposits off, practice free",
    home.includes('"Your demo balance is 0.00. Deposits "'));
check("C5 lobby tagline REAL USDT only when money live",
    lobby.includes('"FIXED ENTRY PER VENUE · DEMO BETA"') &&
    lobby.includes("_syncTagline()"));
check("C6 invite tile promises no earnings",
    home.includes('title: "INVITE FRIENDS"') &&
    !home.includes("INVITE & EARN"));

// D. Compliance refusal: honest, never fake maintenance.
check("D1 socket refusal maps to MONEY_NOT_OPEN",
    searchFailureKey({ error: "COMPLIANCE_NOT_AVAILABLE",
        reasons: ["COMPLIANCE_POLICY_NOT_CONFIGURED"] })
        === "MONEY_NOT_OPEN" &&
    searchFailureKey({ reason: "COMPLIANCE_NOT_AVAILABLE" })
        === "MONEY_NOT_OPEN");
check("D2 copy says not open yet + names free routes",
    /not open yet/.test(FEEDBACK.MONEY_NOT_OPEN.text) &&
    /demo beta/.test(FEEDBACK.MONEY_NOT_OPEN.text) &&
    /Practice/.test(FEEDBACK.MONEY_NOT_OPEN.text) &&
    /free challenges/.test(FEEDBACK.MONEY_NOT_OPEN.text) &&
    !/maintenance/i.test(FEEDBACK.MONEY_NOT_OPEN.text) &&
    FEEDBACK.MONEY_NOT_OPEN.persist === true);
check("D3 tournament quick-join uses the same honest key",
    main.includes('COMPLIANCE_NOT_AVAILABLE: "MONEY_NOT_OPEN"') &&
    !main.includes('COMPLIANCE_NOT_AVAILABLE: "MAINTENANCE"'));
check("D4 board refusal names free Practice, not maintenance",
    board.includes('challengeFailureText("throw", result.reason)') &&
    texts.includes('COMPLIANCE_NOT_AVAILABLE: "Paid challenges ' +
        'are not open "') &&
    texts.includes("free Practice "));

// E. Free challenge door: send -> Waiting reachable.
check("E1 Free leads, default while money off",
    popup.includes('[["free", "Free"], ["usdt", "For USDT"]]') &&
    popup.includes("free: !(rails.depositsEnabled === true && rails.payoutsEnabled === true)"));
check("E2 free sends PRACTICE at 0 (server-legal, ungated)",
    popup.includes('category: local.free ? "PRACTICE" : type.category') &&
    isAllowedChallengeFee("PRACTICE", 0) === true &&
    isAllowedChallengeFee("DUEL", 0) === false);
check("E3 free CTA + card hold nothing, no pot promised",
    popup.includes('"SEND · FREE"') &&
    popup.includes('"Free at every table. Nothing is held."') &&
    popup.includes('money.style.display = local.free ? "none" : "";'));
check("E4 paid refusal toast is honest, points at FREE",
    popup.includes('"Paid challenges are not open yet - pick FREE to send"'));
check("E5 sent still lands on Waiting (challenge-sent)",
    popup.includes('popups.navigate("challenge-sent", {') &&
    board.includes("onOpenWaiting(result.challenge"));

console.log(`\nStep424BTest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
