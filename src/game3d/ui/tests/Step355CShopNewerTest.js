// Step355C shop/newer pixel round 2: BUY·SOON clip root
// cause, CueBuy/KnockoutJoin sheets, FreeResult,
// AvatarBuy, Terms, Blocked, Void, Replay. Deliberate
// deltas pinned: SOON no invented price, money OFF,
// MODEL, 120s, Terms DONE, honest gaps.
import { readFileSync } from "node:fs";
let p = 0, f = 0;
const check = (n, c) => { c ? p++ : f++;
    console.log(`  ${c ? "PASS" : "FAIL"}  ${n}`); };
const read = (r) => readFileSync(new URL(r, import.meta.url), "utf8");

const cue = read("../CueShop.js");
check("BUY SOON confirm pill out-specifies 62.5px price pill",
    /\.p3d-cue__action\.p3d-btn\.p3d-cue__action--confirm\s*\{[^}]*width:auto;[^}]*min-width:92px;[^}]*padding:0 12px;[^}]*white-space:nowrap/.test(cue));
check("CueBuy sheet title/rows/notes/BUY/CANCEL",
    cue.includes("BUY THIS CUE?") &&
    cue.includes("b355c-cuebuy") &&
    cue.includes("Looks only. Every cue hits") &&
    cue.includes("server confirms ") &&
    // Step421D1: money-OFF preview note, nothing charged.
    cue.includes("Cue buying is not open yet"));
check("CueBuy balance rows only when balance supplied",
    cue.includes("Number.isSafeInteger(this.balanceUnits)") &&
    cue.includes("Your balance now") &&
    cue.includes("After buying"));
check("CueBuy sheet BUY is same press() second tap",
    cue.includes("this.press(confirmingSkin.id)"));

const join = read("../TournamentJoinDialog.js");
check("KnockoutJoin design title/sub/rows/notes",
    join.includes("JOIN THIS KNOCKOUT?") &&
    join.includes("Entry, held now") &&
    join.includes("Winner of the knockout gets") &&
    join.includes("of ${t.maxPlayers} taken") &&
    join.includes("When the last seat fills") &&
    join.includes("whole \" +\n                \"entry comes back") ||
    join.includes("entry comes back"));
check("KnockoutJoin JOIN HOLD primary, NOT NOW secondary",
    join.includes("JOIN · HOLD ${formatUsdt(this.feeUnits)}") &&
    join.includes('"NOT NOW"'));
check("KnockoutJoin rounds only power-of-two bracket",
    join.includes("(maxPlayers & (maxPlayers - 1)) === 0"));

const hud = read("../GameplayHUD.js");
const practice = read("../../practice/PracticeMatch.js");
check("FreeResult YOU WON + beat computer subline",
    hud.includes('"YOU WON"') &&
    hud.includes("You beat the computer on"));
check("FreeResult TRY NEXT only wired win, no weekly goal",
    hud.includes("TRY THE ${practice.nextLevelLabel} LEVEL") &&
    hud.includes("typeof practice.onTryNext") &&
    !hud.includes("Weekly goal") &&
    !hud.includes("Bank shots"));
check("PracticeMatch next Practice tier wiring",
    practice.includes("PRACTICE_LEVELS") &&
    practice.includes("nextLevelLabel") &&
    practice.includes("onTryNext"));
check("FreeResult MODEL label kept, HOME not LOBBY",
    hud.includes('on ? "HOME" : "RESET"'));

const lazy = read("../MissingScreensLazy.js");
const shared = read("../missingScreensShared.js");
check("AvatarBuy sheet hero row + gold SOON, no price invented",
    lazy.includes("ms-avatarbuy-hero") &&
    lazy.includes("Avatar · looks only") &&
    lazy.includes('"ms-btn--gold"') &&
    lazy.includes('buyLabel: "BUY · SOON"') &&
    lazy.includes("canBuy: false"));
check("AvatarBuy sheet CSS scoped to avatarbuy screen",
    shared.includes(".ms-screen-avatarbuy .ms-wrap") &&
    shared.includes(".ms-btn--gold"));

const rem = read("../RemainingScreens.js");
check("Terms tabs centred, DONE filled, no ACCEPT",
    /\.p3d345-tab \{[^}]*place-items:center; text-align:center/.test(rem) &&
    rem.includes('"l p3d345-send"') &&
    !rem.includes("ACCEPT AND CONTINUE"));
check("Blocked honest paused, compact, filled primary, stacked",
    rem.includes("PAID PLAY IS PAUSED") &&
    rem.includes("p3d345-blocked-card") &&
    rem.includes('"l p3d345-practice"') &&
    rem.includes("p3d345-actions--stack") &&
    rem.includes("p3d345-disc"));

const result = read("../MatchResultView.js");
check("Void scoped design, 120s, fixed2, class cleared",
    result.includes("p3d-result__body--void") &&
    result.includes('classList.remove(\n                "p3d-result__body--void")') &&
    result.includes("fixed2: true") &&
    /120/.test(result));

const replay = read("../ReplaysView.js");
check("Replay row paint override, back left, list hidden in player",
    /\.p3d-replays__row\{background:none;/.test(replay) &&
    replay.includes("head.append(this.backButton, titles)") &&
    replay.includes("!this.sharedMode && !this.replay") &&
    replay.includes("p3d-replays__match") &&
    replay.includes("p3d-replays__transport") &&
    replay.includes("p3d-replays__shotline"));
check("Replay CALLED only from record",
    replay.includes("cur.calledBall") &&
    replay.includes("cur.calledPocket"));

console.log(`\nStep355C: ${p} passed, ${f} failed`);
process.exit(f ? 1 : 0);
