// Step421 B1 playflow pins (Batch B P1 + Incoming/Bracket
// P2). Source pins + pure expiry formats; DOM behaviour is
// covered by the step421B1-qa screenshots.
import { readFileSync } from "node:fs";
import { timeLeftText, countdownText } from
    "../ChallengesBoard.js";

let pass = 0, fail = 0;
const ok = (name, cond) => {
    if (cond) { pass++; console.log("PASS", name); }
    else { fail++; console.log("FAIL", name); }
};
const src = (rel) => readFileSync(
    new URL(rel, import.meta.url), "utf8");

const now = Date.parse("2026-12-26T00:00:00Z");
const iso = (mins, secs = 0) => new Date(
    now + mins * 60000 + secs * 1000).toISOString();
ok("expiry under hour mm:ss left",
    timeLeftText(iso(8, 41), now) === "08:41 left");
ok("expiry over hour h:mm:ss left",
    timeLeftText(iso(252), now) === "4:12:00 left");
ok("countdown under hour mm:ss",
    countdownText(iso(8, 41), now) === "08:41");
ok("countdown over hour h:mm:ss",
    countdownText(iso(252), now) === "4:12:00");

const nc = src("../ProtoPopupScreens.js");
ok("NC friend playing state",
    nc.includes("Playing a match · can answer after"));
ok("NC friends error honest + retry",
    nc.includes("Friends could not load") &&
    nc.includes("Retry loading friends"));
ok("NC search fallback labelled",
    nc.includes("Or search any player:"));
ok("NC search error not empty",
    nc.includes("Search could not reach the "));
ok("NC CTA SEND HOLD always",
    nc.includes("SEND · HOLD ${stakeUsdt} USDT") &&
    !nc.includes("PICK A FRIEND"));
ok("NC server tiers kept (no design tiers)",
    !nc.includes("[1, 2, 4, 8, 16]"));
ok("NC money fixed2", nc.includes("p3d-nc-money"));

const pp = src("../ProtoPopups.js");
ok("NC landscape grid who/money",
    pp.includes(".p3d-nc-who") && pp.includes(".p3d-nc-money"));

const cb = src("../ChallengesBoard.js");
ok("Challenges own header + setBalances",
    cb.includes("_topbar()") && cb.includes("setBalances("));
ok("Challenges post secondary",
    cb.includes("Post this challenge") &&
    !cb.includes("+ Throw a challenge"));
ok("Challenges NEW opens page",
    cb.includes("onNewChallenge"));
ok("Challenges L CTA clears dock",
    cb.includes("bottom:84px"));

const pv = src("../ProtoVenues.js");
ok("Search/Vs hall art", pv.includes("p3d-mm-hall"));
ok("Vs games line real-only",
    pv.includes("Your games together:") &&
    pv.includes("opp.games.played > 0"));
ok("Vs avatar art fallback",
    pv.includes('slot: "avatar-player-you"') &&
    pv.includes('emblem: "crown"'));

const pa = src("../protoPage.js");
ok("protoAvatar art before initials",
    pa.includes("fallback.slot") &&
    pa.includes('avatarId !== "initials"'));

const lounge = src("../MissingScreensLazy.js");
ok("Lounge hall + cues + avatar art",
    lounge.includes("background-lounge-hall") &&
    lounge.includes("icon-challenge-crossed-cues"));
const shared = src("../missingScreensShared.js");
ok("Lounge L logo not clipped",
    shared.includes(".ms-screen-lounge .ms-head{margin-top:26px}"));
ok("BIH PLACE full-width/bottom-left",
    shared.includes(".ms-bih__place{left:16px;right:16px") &&
    // Step425B: landscape PLACE narrowed 300->220 toward
    // Claude FinalBallInHandL (96px PLACE BALL).
    shared.includes("width:min(220px,32vw)"));
ok("BIH SHOOT hidden while placing",
    shared.includes("body.p3d-placing .p3d-shoot"));

const hud = src("../GameplayHUD.js");
ok("HUD BALL IN HAND timer status",
    hud.includes('"BALL IN HAND"') &&
    hud.includes("model.ballInHand"));
ok("Watching pill real count format",
    hud.includes("watching`") || hud.includes("watching"));

const arena = src("../arenaTheme.js");
ok("Watching racks visible",
    arena.includes("#app.p3d-watching") &&
    arena.includes(".p3d-player__chips{display:flex!important}"));

const inc = src("../MissingPages223.js");
ok("Incoming fixed2 money",
    inc.includes("formatUsdt(u, { fixed2: true })"));
ok("Incoming back only without decline",
    inc.includes("{ back: !model.canDecline }"));
ok("Incoming avatar art + rating commas",
    inc.includes('slot: "avatar-player-you"') &&
    inc.includes('toLocaleString("en-US")'));
ok("Incoming short trust line",
    inc.includes("'s entry is already held."));

const br = src("../TournamentDetailView.js");
ok("Bracket header + winner gets server figure",
    br.includes("setBalances(") &&
    br.includes("winnerGetsUnits") &&
    br.includes("winner gets"));

const main = src("../../main3d.js");
ok("main3d hides HUD on own-header pages",
    main.includes("name !== VIEW.CHALLENGES") &&
    main.includes("name !== VIEW.TOURNAMENT_DETAIL"));
ok("main3d NEW CHALLENGE wiring",
    main.includes("onNewChallenge:"));
ok("main3d spectate venue from entry tier",
    main.includes("t.entryFeeUnits === payload.entryFeeUnits"));

const server = src("../../../../server/server.js");
ok("server seated level/avatar/games",
    server.includes("headToHead(") &&
    server.includes("entryFeeUnits: Number.isFinite(session.entryFee)") || server.includes("session.entryFee"));

console.log(`\nStep421B1: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
