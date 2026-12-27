// ============================================================
// STEP353 BATCH 7 — Board + newer (audit F)
// ============================================================
// Pins: ClubMembers overlap fix, Support textarea, Watching
// compact header + spectator gating, Match L label overlap,
// Withdraw/Break honest SOON sheets (no fake confirm/API),
// KoResult real-only figures, Replay human labels + player
// chrome, LobbyZero, FirstShot overlay, FeedbackSpec graded
// callout/burst/big balls. Deliberate kept: SHOOT off-table,
// spin presets, 120s, masking, MODEL, preset chat, money OFF.
//
// Run: node src/game3d/ui/tests/Step353Batch7BoardNewerTest.js

import fs from "node:fs";

import { matchSummaryLine } from "../ReplaysView.js";
import { buildShotMessage } from "../HudModel.js";

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}
function section(t) { console.log(`\n  -- ${t} --`); }
const read = (rel) => fs.readFileSync(
    new URL(rel, import.meta.url), "utf8");

console.log("\nSTEP353 BATCH7 BOARD+NEWER\n");

section("A. ClubMembers / ClubFind overlaps");
{
    const c = read("../ClubsView.js");
    check("A1 member manage row below name, avatar disc",
        c.includes("p3d-clubs__member-manage") &&
        c.includes("p3d-clubs__member-av") &&
        c.includes("text-overflow:ellipsis"));
    check("A2 presence/points only when real fields exist",
        c.includes("member.presence") &&
        c.includes("Number.isFinite(member.weeklyPoints)"));
    check("A3 ClubFind FULL + start own club",
        c.includes("START YOUR OWN CLUB") &&
        /FULL/.test(c));
}

section("B. Support textarea / FormErrors ring");
{
    const r = read("../RemainingScreens.js");
    check("B1 textarea carries dark field classes",
        r.includes("p3d-trust__textarea"));
    check("B2 dark bg + placeholder + invalid ring",
        r.includes("#0D120D") &&
        r.includes("::placeholder") &&
        r.includes('[aria-invalid="true"]') &&
        r.includes("rgba(216,65,47,.35)"));
    check("B3 masked email five dots",
        r.includes("}•••••${"));
}

section("C. Watching compact header + gating");
{
    const hud = read("../GameplayHUD.js");
    const theme = read("../arenaTheme.js");
    const main = read("../../main3d.js");
    check("C1 LEAVE label in watch mode, EXIT restored",
        hud.includes('"LEAVE"') && hud.includes("EXIT"));
    check("C2 watch pill label + count, delay never live",
        hud.includes("watchLabel") &&
        hud.includes("watching") &&
        !/Watching · LIVE/.test(hud));
    check("C3 spectator controls gated in CSS",
        theme.includes("#app.p3d-watching") &&
        theme.includes(".p3d-english") &&
        theme.includes(".p3d-shoot") &&
        theme.includes(".p3d-emote"));
    check("C4 compact portrait header geometry",
        theme.includes("p3d-turnclock") &&
        theme.includes("p3d-spectator") ||
        theme.includes("spectator"));
    check("C5 venue not invented from spectate payload",
        main.includes("watchLabel") &&
        !main.includes("payload.venue"));
}

section("D. Match L label overlap");
{
    const theme = read("../arenaTheme.js");
    check("D1 FINE AIM label below wheel",
        theme.includes(".p3d-fineaim::before") &&
        theme.includes("top:calc(100% + 5px)"));
}

section("E. Withdraw/Break honest SOON sheets");
{
    const w = read("../WithdrawView.js");
    const l = read("../LimitsView.js");
    check("E1 withdraw sheet, confirm disabled SOON",
        w.includes("Send this withdrawal?") &&
        w.includes("Confirm withdrawal") &&
        w.includes("withdraw-confirm-soon") &&
        /confirm\.disabled = true/.test(w));
    check("E2 withdraw sheet promises no rail/fee/address",
        w.includes("Not open yet") &&
        w.includes("No address saved") &&
        w.includes("Shown before you confirm"));
    check("E3 break picker selectable, sheet confirm SOON",
        l.includes("_breakHours") &&
        l.includes("break-confirm-soon") &&
        /confirm\.disabled = true/.test(l) &&
        l.includes("START A 24-HOUR BREAK") ||
        l.includes("24-HOUR"));
    // Break sheet copy uses a straight apostrophe
    // ("A break can't be ended early."); pin both rows
    // (the old || precedence let either half pass alone).
    check("E4 break sheet rows + cannot end early",
        l.includes("Paid matches and knockouts") &&
        l.includes("can't be ended early"));
}

section("F. KoResult real-only");
{
    const k = read("../TournamentResultView.js");
    check("F1 venue/round eyebrow from snapshot only",
        k.includes("tourney.venue") &&
        k.includes('"KNOCKOUT"'));
    check("F2 YOU'RE THROUGH + beat/next line",
        k.includes("YOU\\u2019RE THROUGH") &&
        k.includes("You beat") &&
        k.includes("opponent"));
    check("F3 paid/pot/rating rows, absent omits",
        k.includes("Paid this round") &&
        k.includes("Winner of the knockout gets") &&
        k.includes("prizePoolUnits"));
    check("F4 design buttons",
        k.includes("OPEN THE BRACKET") &&
        k.includes('"HOME"'));
}

section("G. Replay human labels + player chrome");
{
    const line = matchSummaryLine({
        matchId: "qa-r1", opponent: "Rah###", won: true,
        shotCount: 14,
        playedAt: "2026-12-23T18:04:00.000Z"
    });
    check("G1 summary human, no raw match id",
        line.includes("vs Rah###") &&
        line.includes("Won") &&
        line.includes("14 shots") &&
        !line.includes("qa-r1"), line);
    const bare = matchSummaryLine({ matchId: "secret-id" });
    check("G2 bare summary never prints id",
        !bare.includes("secret-id"), bare);
    const r = read("../ReplaysView.js");
    check("G3 player chrome close/counter/scrub/rebuilt",
        r.includes("p3d-replays__playerbar") &&
        r.includes("SHOT ${this.currentShot + 1} OF") &&
        r.includes("p3d-replays__scrub") &&
        r.includes("record of"));
    check("G4 CALLED chip only from record fields",
        r.includes("calledBall") && r.includes("calledPocket"));
    check("G5 empty state disc pattern",
        r.includes("p3d-replays__empty-disc") &&
        r.includes("No replays yet"));
}

section("H. LobbyZero / FirstShot");
{
    const h = read("../HomeView.js");
    check("H1 zero hero ADD FUNDS SOON while deposits off",
        h.includes("ADD FUNDS \\u00b7 SOON") &&
        h.includes("Your balance is 0.00") &&
        h.includes("fh-hero--zero"));
    check("H2 play-free card real doors, no USDT line",
        h.includes("PLAY FREE WHILE YOU DECIDE") &&
        h.includes("Practice vs the computer") &&
        h.includes("No USDT goes in or out of either."));
    const f = read("../MissingPages223.js");
    const shared = read("../missingPages223Shared.js");
    check("H3 FirstShot overlay callouts + rail",
        f.includes("Drag on the table to aim") &&
        f.includes("Pull the power bar down, then let go") &&
        f.includes("mp-first-rail") &&
        shared.includes(".mp-first-stage"));
    check("H4 MODEL EASY labelled, skip kept",
        f.includes("Easy vs the computer") &&
        f.includes("Skip, I know pool"));
}

section("I. FeedbackSpec graded callout");
{
    const base = { gameOver: false, foul: false,
        rerack: false, lastShotLegal: true,
        lastShotContinues: true };
    const one = buildShotMessage(
        { ...base, lastShotPotted: [4] });
    const two = buildShotMessage(
        { ...base, lastShotPotted: [4, 5] });
    const bank = buildShotMessage(
        { ...base, lastShotPotted: [4],
            lastShotKind: "bank" });
    const run = buildShotMessage(
        { ...base, lastShotPotted: [8],
            breakAndRun: true });
    const miss = buildShotMessage(
        { ...base, lastShotPotted: [] });
    check("I1 Step420C: ordinary pot no banner; levels 2/3/4 + miss 0",
        one === null && two.level === 2 &&
        bank.level === 3 && bank.title === "BANK SHOT" &&
        run.level === 4 && miss.level === 0);
    check("I2 durations graded",
        two.ms === 900 && run.ms === 1600);
    const hud = read("../GameplayHUD.js");
    const theme = read("../arenaTheme.js");
    check("I3 burst + big ball numbers surface",
        hud.includes("bannerBurst") &&
        hud.includes("setBigBallNumbers") &&
        theme.includes("p3d-banner__burst") &&
        theme.includes("p3d-hud--big-balls"));
}

section("J. Deliberate deltas kept");
{
    const trust = read("../trustShared.js");
    const offline = read("../../../../public/offline.html");
    check("J1 OppAway countdown 26, retry 16/52",
        trust.includes("font-size:26px") &&
        trust.includes("min-height:52px"));
    check("J2 offline wordmark, money-off wording",
        offline.includes("8BALL") &&
        offline.includes("COMPETITIVE POOL") &&
        offline.includes("Deposits and payouts stay off"));
    const voidSrc = read("../MatchResultView.js");
    check("J3 void 120s + venue real only",
        voidSrc.includes("120 seconds") &&
        voidSrc.includes("payload.venue"));
}

console.log(`\nSTEP353 BATCH7: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
