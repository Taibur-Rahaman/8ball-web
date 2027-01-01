// ============================================================
// MATCHMAKING UI FLOW
// ============================================================
//
// The lobby half of a paid match: Play, SEARCHING, Cancel, ready,
// and the way back. Exercises the REAL AppShell, the REAL
// ViewState and the REAL LobbyView against a DOM stand-in and a
// recording NetworkManager.
//
// ---- WHAT MATTERS MOST HERE ----
// Between matchmaking:join and paidGame:started the player's
// stake is LOCKED. Two properties therefore carry more weight
// than the rest:
//
//   1. one click must produce at most ONE join
//   2. there must be NO combination of events that leaves the
//      player in SEARCHING with no way out
//
// Every exit is asserted individually, and Play must be handed
// back on each of them.
//
// No new protocol is introduced: every event name below already
// existed and was already emitted by the server.
//
// Run: node src/game3d/ui/tests/MatchmakingFlowTest.js

import { readFile } from "node:fs/promises";

import AppShell, {
    searchFailureKey,
    SEARCH_FAILURE_KEYS_ARE_REAL,
    CANCELLED_MESSAGES
} from "../AppShell.js";
import ViewState, { VIEW, isView } from "../ViewState.js";
import LobbyView, { STAKE_UNITS } from "../LobbyView.js";
import { FEEDBACK } from "../Feedback.js";

let passed = 0;
let failed = 0;

const real = { log: console.log, warn: console.warn };

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        real.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        real.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    real.log(`\n  -- ${t} --`);
}

function hush(fn) {
    console.warn = () => {};
    try {
        return fn();
    } finally {
        console.warn = real.warn;
    }
}

// ------------------------------------------------------------
// DOM stand-ins - same style as the existing LobbyViewTest
// ------------------------------------------------------------

function makeNode(tag) {
    return {
        tagName: String(tag).toUpperCase(),
        className: "",
        textContent: "",
        children: [],
        listeners: {},
        style: {},
        value: "",
        disabled: false,
        type: "",
        appendChild(c) { this.children.push(c); return c; },
        append(...c) { this.children.push(...c); },
        addEventListener(ev, fn) {
            (this.listeners[ev] ||= []).push(fn);
        },
        removeEventListener(ev, fn) {
            this.listeners[ev] =
                (this.listeners[ev] || []).filter((f) => f !== fn);
        },
        click() {
            for (const fn of this.listeners.click || []) {
                fn();
            }
        }
    };
}

function makeDocument() {
    return {
        head: makeNode("head"),
        byId: new Map(),
        createElement: (tag) => makeNode(tag),
        getElementById(id) { return this.byId.get(id) || null; }
    };
}

function fakeElement() {
    return { style: { display: "" } };
}

/**
 * Records every emit. Deliberately NOT a socket - what is under
 * test is which methods the shell calls, in what order, how many
 * times.
 */
function fakeNetwork() {
    return {
        joins: [],
        cancels: [],
        readies: [],
        resumes: [],
        matchId: null,
        matchPlayers: [],
        socket: { connected: true, on() {} },
        onMatchmakingJoined: null,
        onMatchmakingUpdate: null,
        onMatchmakingError: null,
        onMatchmakingCancelled: null,
        onMatchmakingResumed: null,
        onPaidMatchError: null,
        connect() {},
        joinMatchmaking(fee) { this.joins.push(fee); },
        cancelMatchmaking(id) { this.cancels.push(id); return true; },
        resumeMatchmaking(id) { this.resumes.push(id); return true; },
        readyPaidMatch(id) { this.readies.push(id); }
    };
}

function fakeSearchingView() {
    return {
        onCancel: null,
        status: [],
        opponents: [],
        setOpponent(n) { this.opponents.push(n); },
        setStatus(t) { this.status.push(t); }
    };
}

const MATCH = "aaaaaaaa-0000-4000-8000-000000000001";
const OTHER = "bbbbbbbb-0000-4000-8000-000000000002";

const JOINED_WAITING = {
    success: true, action: "CREATED",
    match: { id: MATCH }, player: {}
};

const JOINED_FULL = {
    success: true, action: "JOINED",
    match: { id: MATCH }, player: {}
};

function build({ playEnabled = true } = {}) {

    const viewState = new ViewState();

    const elements = {};

    for (const name of Object.keys(VIEW)) {
        elements[name] = fakeElement();
        viewState.register(name, elements[name]);
    }

    const lobbyView = new LobbyView({
        authClient: { userId: "u1", accessToken: "t", logout() {} },
        walletClient: { async getMyWallet() { return { ok: false }; } },
        document: makeDocument()
    });

    const networkManager = fakeNetwork();
    const searchingView = fakeSearchingView();

    const shell = new AppShell({
        viewState, authClient: { accessToken: "t", logout() {} },
        networkManager, loginView: null, lobbyView, searchingView
    });

    // The shell binds matchmaking when the socket binds; here the
    // socket is a stub, so bind directly.
    shell._bindMatchmaking();

    if (playEnabled) {
        lobbyView.setPlayEnabled(true);
        lobbyView.onPlay = (fee) => shell.startMatchmaking(fee);
    }

    return {
        shell, viewState, elements, lobbyView,
        networkManager, searchingView
    };
}

real.log("\nMATCHMAKING UI FLOW\n");

// ============================================================
section("A. Play double-click => ONE matchmaking:join");
// ============================================================

{
    const t = build();

    check("A0 Play starts enabled and clickable in this fixture",
        t.lobbyView.playButton.disabled === false);

    // Two clicks in the SAME tick - a double tap.
    t.lobbyView.playButton.click();
    t.lobbyView.playButton.click();
    t.lobbyView.playButton.click();

    check("A1 three clicks produced exactly ONE join",
        t.networkManager.joins.length === 1,
        JSON.stringify(t.networkManager.joins));

    // 1 USDT: the default venue (DOWNTOWN LONDON) since the
    // sixteen city venues, 2026-12-07. It was 2 USDT before.
    check("A2 the stake is the shared constant, not typed",
        t.networkManager.joins[0] === STAKE_UNITS &&
        STAKE_UNITS === 1_000_000);

    check("A3 the button was disabled SYNCHRONOUSLY",
        t.lobbyView.playButton.disabled === true,
        "before onPlay ran, not after the server replied");

    check("A4 playEnabled is still true - only the DOM is off",
        t.lobbyView.playEnabled === true,
        "so the shell can hand it back without enabling Play " +
        "in a build where it is meant to be off");

    check("A5 no ready and no cancel were sent",
        t.networkManager.readies.length === 0 &&
        t.networkManager.cancels.length === 0);
}

// ============================================================
section("B. a successful join enters SEARCHING");
// ============================================================

{
    const t = build();

    t.lobbyView.playButton.click();

    check("B1 SEARCHING is entered immediately, before the reply",
        t.viewState.getCurrentView() === VIEW.SEARCHING,
        "the stake is at risk from the emit onwards");

    t.networkManager.onMatchmakingJoined(JOINED_WAITING);

    check("B2 still SEARCHING once the server names the match",
        t.viewState.getCurrentView() === VIEW.SEARCHING);

    check("B3 the matchId came from the SERVER payload",
        t.shell.searchingMatchId === MATCH,
        t.shell.searchingMatchId);

    check("B4 the player is told what is happening",
        t.searchingView.status.some((s) => /opponent/i.test(s)),
        JSON.stringify(t.searchingView.status));

    check("B5 SEARCHING is a real registered view",
        isView("SEARCHING") && VIEW.SEARCHING === "SEARCHING");

    check("B6 no ready yet - nobody has joined",
        t.networkManager.readies.length === 0);
}

// ============================================================
section("C. cancel => matchmaking:cancel, then LOBBY");
// ============================================================

{
    const t = build();

    t.lobbyView.playButton.click();
    t.networkManager.onMatchmakingJoined(JOINED_WAITING);

    t.searchingView.onCancel();

    check("C1 the existing matchmaking:cancel was sent",
        t.networkManager.cancels.length === 1 &&
        t.networkManager.cancels[0] === MATCH,
        JSON.stringify(t.networkManager.cancels));

    check("C2 still SEARCHING until the SERVER confirms",
        t.viewState.getCurrentView() === VIEW.SEARCHING,
        "the refund has not committed yet");

    t.networkManager.onMatchmakingCancelled({ matchId: MATCH });

    check("C3 the server's confirmation returns to LOBBY",
        t.viewState.getCurrentView() === VIEW.LOBBY);

    check("C4 the queued match was cleared",
        t.shell.searchingMatchId === null);

    check("C5 Play is available again",
        t.lobbyView.playButton.disabled === false &&
        t.lobbyView.playEnabled === true);

    check("C6 and a second search is possible",
        t.shell.startMatchmaking(STAKE_UNITS) === true &&
        t.networkManager.joins.length === 2);
}

{
    // Cancel with nothing queued must not strand anyone.
    const t = build();

    t.lobbyView.playButton.click();

    hush(() => t.searchingView.onCancel());

    check("C7 cancelling before the server replied still exits",
        t.viewState.getCurrentView() === VIEW.LOBBY &&
        t.shell.searchingMatchId === null);
}

// ============================================================
section("D. every failure returns to LOBBY");
// ============================================================

for (const [label, fire, payload] of [
    ["matchmaking:error", "onMatchmakingError",
        { message: "Insufficient USDT balance." }],
    ["matchmaking:error (no message)", "onMatchmakingError", {}],
    ["matchmaking:error (null)", "onMatchmakingError", null],
    ["paidMatch:error", "onPaidMatchError",
        { message: "Player not found or already ready." }]
]) {

    const t = build();

    t.lobbyView.playButton.click();
    t.networkManager.onMatchmakingJoined(JOINED_WAITING);

    t.networkManager[fire](payload);

    check(`D ${label} -> LOBBY`,
        t.viewState.getCurrentView() === VIEW.LOBBY,
        t.viewState.getCurrentView());

    check(`D ${label} -> Play handed back`,
        t.lobbyView.playButton.disabled === false);

    check(`D ${label} -> no queued match left`,
        t.shell.searchingMatchId === null);

}

// ---- D5 REVERSED BY CP164, DELIBERATELY ----
//
// This asserted "the SERVER's own words reach the player,
// unaltered" - and it was an accurate description of what the
// code did. It was the wrong contract.
//
// server.js:1984-1990 and :3111-3116 both emit
// `{ message: error.message }` from a catch block wrapped around
// MatchmakingService. Two of the errors that can reach it are
// MatchmakingService.js:558-560 and :575-579, which interpolate
// ANOTHER player's user id and their locked balance into the
// message. Rendering the server's words verbatim published those
// on an unrelated player's lobby.
//
// So the claim inverts: the message field is not read at all, and
// only a stable code decides what is shown.
{
    const t = build();

    t.lobbyView.playButton.click();
    t.networkManager.onMatchmakingError({
        message: "Insufficient USDT balance."
    });

    check("D5 a message-only failure shows the generic state, "
        + "not the server's words",
        t.lobbyView.statusEl.textContent ===
            FEEDBACK.SERVER_ERROR.text,
        t.lobbyView.statusEl.textContent);

    check("D5b and the message string is nowhere on screen",
        !t.lobbyView.statusEl.textContent
            .includes("Insufficient USDT balance."));
}

// ---- D11 THE CODE IS WHAT DECIDES ----
for (const [code, expected] of [
    ["NOT_FOUND", "ROOM_UNAVAILABLE"],
    ["NOT_WAITING", "ROOM_UNAVAILABLE"],
    ["NOT_A_PLAYER", "SERVER_ERROR"],
    ["CANCEL_FAILED", "SERVER_ERROR"]
]) {

    const t = build();

    t.lobbyView.playButton.click();
    t.networkManager.onMatchmakingError({ reason: code });

    check(`D11 reason ${code} -> ${expected}`,
        t.lobbyView.statusEl.textContent === FEEDBACK[expected].text,
        t.lobbyView.statusEl.textContent);

}

{
    // paidMatch:error carries its code in `error`, not `reason`.
    const t = build();

    t.lobbyView.playButton.click();
    t.networkManager.onPaidMatchError({ error: "NOT_FOUND" });

    check("D11b paidMatch:error reads its code from `error`",
        t.lobbyView.statusEl.textContent ===
            FEEDBACK.ROOM_UNAVAILABLE.text,
        t.lobbyView.statusEl.textContent);
}

{
    // A code AND a message: the code wins and the message is
    // still not rendered.
    const t = build();

    t.lobbyView.playButton.click();
    t.networkManager.onMatchmakingError({
        reason: "NOT_FOUND",
        message: "relation \"matches\" does not exist"
    });

    check("D11c a code beside a message ignores the message",
        t.lobbyView.statusEl.textContent ===
            FEEDBACK.ROOM_UNAVAILABLE.text &&
        !t.lobbyView.statusEl.textContent.includes("relation"),
        t.lobbyView.statusEl.textContent);
}

// ---- D12 NOTHING INTERNAL CAN REACH THE LOBBY ----
//
// The poison strings are not invented. The first two are the
// literal shapes MatchmakingService.js:558-560 and :575-579
// produce; the rest are what a pg failure in the same
// transaction looks like.
{
    const LEAKS = [
        "No wallet for user "
            + "3f2504e0-4f89-11d3-9a0c-0305e82c3301",
        "Locked balance 4000000 is less than escrow amount "
            + "5000000 for user 3f2504e0-4f89-11d3-9a0c-0305e82c3301",
        "duplicate key value violates unique constraint "
            + "\"idx_withdrawals_idempotency\"",
        "connect ECONNREFUSED 10.0.0.5:5432",
        "at MatchmakingService.join (/srv/app/server/services/"
            + "MatchmakingService.js:558:23)",
        "database \"pool_platform\" does not exist"
    ];

    for (const leak of LEAKS) {

        for (const [label, fire, payload] of [
            ["matchmaking:error", "onMatchmakingError",
                { message: leak }],
            ["paidMatch:error", "onPaidMatchError",
                { message: leak }],
            ["matchmaking:error+error", "onMatchmakingError",
                { error: leak }]
        ]) {

            const t = build();

            t.lobbyView.playButton.click();
            t.networkManager[fire](payload);

            const shown = t.lobbyView.statusEl.textContent;

            check(`D12 ${label} never renders "`
                + `${leak.slice(0, 26)}…"`,
                shown === FEEDBACK.SERVER_ERROR.text,
                shown);

        }

    }
}

// ---- D13 THE MAPPER, DIRECTLY ----
{
    check("D13 an absent payload is SERVER_ERROR",
        searchFailureKey(null) === "SERVER_ERROR" &&
        searchFailureKey(undefined) === "SERVER_ERROR" &&
        searchFailureKey("NOT_FOUND") === "SERVER_ERROR");

    check("D13b a non-string code is SERVER_ERROR",
        searchFailureKey({ reason: 7 }) === "SERVER_ERROR" &&
        searchFailureKey({ reason: {} }) === "SERVER_ERROR" &&
        searchFailureKey({ error: ["NOT_FOUND"] })
            === "SERVER_ERROR");

    check("D13c an unrecognised code is SERVER_ERROR, not the "
        + "code itself",
        searchFailureKey({ reason: "WAT" }) === "SERVER_ERROR");

    check("D13d inherited properties do not count as codes",
        searchFailureKey({ reason: "toString" })
            === "SERVER_ERROR" &&
        searchFailureKey({ reason: "constructor" })
            === "SERVER_ERROR");

    check("D13e every mapped key names a real catalogue state",
        SEARCH_FAILURE_KEYS_ARE_REAL === true,
        "a typo in the map would degrade silently to SERVER_ERROR");

    // ---- CP274 ----
    //
    // The exact payload captured from the live server, byte for
    // byte, in the browser console:
    //
    //   {"error":"COMPLIANCE_NOT_AVAILABLE",
    //    "reasons":["COMPLIANCE_POLICY_NOT_CONFIGURED"]}
    //
    // server.js:2031 emits it under `error`, not `reason`, so the
    // mapper's second branch is the one that must read it.
    const LIVE_COMPLIANCE_PAYLOAD = Object.freeze({
        error: "COMPLIANCE_NOT_AVAILABLE",
        reasons: Object.freeze(["COMPLIANCE_POLICY_NOT_CONFIGURED"])
    });

    check("D13f the live compliance refusal is MONEY_NOT_OPEN, "
        + "not MAINTENANCE or SERVER_ERROR (Step424B)",
        searchFailureKey(LIVE_COMPLIANCE_PAYLOAD)
            === "MONEY_NOT_OPEN",
        searchFailureKey(LIVE_COMPLIANCE_PAYLOAD));

    check("D13g it maps from `reason` too, so a future server that "
        + "moves to the canonical field still reads",
        searchFailureKey({ reason: "COMPLIANCE_NOT_AVAILABLE" })
            === "MONEY_NOT_OPEN");

    check("D13h MAINTENANCE and SERVER_ERROR really are different "
        + "text - the mapping would be pointless otherwise",
        FEEDBACK.MAINTENANCE.text !== FEEDBACK.SERVER_ERROR.text &&
        FEEDBACK.MAINTENANCE.text.length > 0);

    check("D13i the reasons array is NOT read as the code - only "
        + "the stable top-level code decides",
        searchFailureKey({
            reasons: ["COMPLIANCE_POLICY_NOT_CONFIGURED"]
        }) === "SERVER_ERROR");

    check("D13j a neighbouring compliance-shaped code is still "
        + "SERVER_ERROR - no prefix matching",
        searchFailureKey({ error: "COMPLIANCE_NOT_AVAILABLE_X" })
            === "SERVER_ERROR" &&
        searchFailureKey({ error: "COMPLIANCE" })
            === "SERVER_ERROR");

    // ---- audit fix batch 2: join refusals keep their reason ----
    check("D13l AUTO_MATCH_OFF surfaces as itself, not SERVER_ERROR",
        searchFailureKey({ code: "AUTO_MATCH_OFF",
            reason: "AUTO_MATCH_OFF" }) === "AUTO_MATCH_OFF" &&
        FEEDBACK.AUTO_MATCH_OFF.text.includes("Auto-matching is off"));
    check("D13m INSUFFICIENT_BALANCE surfaces as itself",
        searchFailureKey({ code: "INSUFFICIENT_BALANCE",
            reason: "INSUFFICIENT_BALANCE" }) ===
            "INSUFFICIENT_BALANCE");
    check("D13n BOT_FILL_ONLY surfaces as itself",
        searchFailureKey({ code: "BOT_FILL_ONLY",
            reason: "BOT_FILL_ONLY" }) === "BOT_FILL_ONLY" &&
        FEEDBACK.BOT_FILL_ONLY.text.length > 0);
    check("D13o the three refusal texts are distinct from "
        + "SERVER_ERROR and each other",
        new Set([FEEDBACK.AUTO_MATCH_OFF.text,
            FEEDBACK.INSUFFICIENT_BALANCE.text,
            FEEDBACK.BOT_FILL_ONLY.text,
            FEEDBACK.SERVER_ERROR.text]).size === 4);
}

// ---- D13k THE REFUSAL AS THE PLAYER ACTUALLY SEES IT ----
//
// Through the real shell, not the mapper alone: a compliance
// refusal arriving on the socket must put the honest
// money-not-open text (Step424B, never fake maintenance) on
// the lobby's one status surface.
{
    const t = build();

    t.lobbyView.playButton.click();

    t.networkManager.onMatchmakingError({
        error: "COMPLIANCE_NOT_AVAILABLE",
        reasons: ["COMPLIANCE_POLICY_NOT_CONFIGURED"]
    });

    const shown = t.lobbyView.statusEl.textContent;

    check("D13k the player is told paid play is not open yet, "
        + "with the free routes named - not maintenance",
        shown === FEEDBACK.MONEY_NOT_OPEN.text &&
        !/maintenance/i.test(shown),
        shown);
}

// ---- D14 THE TONE IS CARRIED, AND THERE IS STILL ONE SURFACE ----
{
    const t = build();

    t.lobbyView.playButton.click();
    t.networkManager.onMatchmakingError({ reason: "NOT_FOUND" });

    check("D14 ROOM_UNAVAILABLE renders as warn, not error",
        t.lobbyView.feedbackTone() === "warn",
        t.lobbyView.feedbackTone());

    check("D14b the base status class is intact",
        String(t.lobbyView.statusEl.className)
            .split(/\s+/).includes("p3d-lobby__status"),
        t.lobbyView.statusEl.className);

    t.networkManager.onMatchmakingError({ message: "boom" });

    check("D14c a later generic failure replaces the tone",
        t.lobbyView.feedbackTone() === "error" &&
        !String(t.lobbyView.statusEl.className).includes("--warn"),
        t.lobbyView.statusEl.className);
}

// ---- D15 THE NORMAL FLOW WAS NOT TURNED INTO AN ERROR ----
{
    const t = build();

    t.lobbyView.playButton.click();
    t.networkManager.onMatchmakingJoined(JOINED_WAITING);

    check("D15 entering the search shows no failure state",
        t.lobbyView.feedbackTone() === "" &&
        t.lobbyView.statusEl.textContent === "",
        t.lobbyView.statusEl.textContent);

    t.networkManager.onMatchmakingCancelled({ matchId: MATCH });

    check("D15b a plain cancel is silent - it is not a fault",
        t.lobbyView.statusEl.textContent === "" &&
        t.lobbyView.feedbackTone() === "",
        t.lobbyView.statusEl.textContent);

    check("D15c and it still returns to the lobby with Play back",
        t.viewState.getCurrentView() === VIEW.LOBBY &&
        t.lobbyView.playButton.disabled === false);
}

{
    // A join that returns no match must not leave a spinner.
    const t = build();

    t.lobbyView.playButton.click();

    t.networkManager.onMatchmakingJoined({ success: true });

    check("D6 a malformed joined payload exits SEARCHING",
        t.viewState.getCurrentView() === VIEW.LOBBY &&
        t.lobbyView.playButton.disabled === false);
}

// ============================================================
section("E/F. paidMatch:ready is sent EXACTLY once");
// ============================================================

{
    const t = build();

    t.lobbyView.playButton.click();
    t.networkManager.onMatchmakingJoined(JOINED_WAITING);

    t.networkManager.onMatchmakingUpdate({
        matchId: MATCH, action: "JOINED"
    });

    check("E1 a full match triggers ready",
        t.networkManager.readies.length === 1 &&
        t.networkManager.readies[0] === MATCH,
        JSON.stringify(t.networkManager.readies));

    // The server broadcasts to the whole room, so both players
    // see the same update - and duplicates are normal.
    t.networkManager.onMatchmakingUpdate({
        matchId: MATCH, action: "JOINED"
    });
    t.networkManager.onMatchmakingUpdate({
        matchId: MATCH, action: "JOINED"
    });

    check("F1 duplicate updates do NOT send a second ready",
        t.networkManager.readies.length === 1,
        `sent ${t.networkManager.readies.length} - a second ` +
        "ready is refused server-side and would surface as an " +
        "error the player did not cause");

    t.networkManager.onMatchmakingUpdate({
        matchId: OTHER, action: "JOINED"
    });

    check("F2 an update for ANOTHER match is ignored",
        t.networkManager.readies.length === 1);

    t.networkManager.onMatchmakingUpdate({
        matchId: MATCH, action: "CREATED"
    });

    check("F3 a CREATED update does not mean full",
        t.networkManager.readies.length === 1);
}

{
    // The joining player completes the match, so their own
    // matchmaking:joined already means full.
    const t = build();

    t.lobbyView.playButton.click();
    t.networkManager.onMatchmakingJoined(JOINED_FULL);

    check("E2 action JOINED readies immediately",
        t.networkManager.readies.length === 1 &&
        t.networkManager.readies[0] === MATCH);

    t.networkManager.onMatchmakingUpdate({
        matchId: MATCH, action: "JOINED"
    });

    check("E3 and the echo does not send a second",
        t.networkManager.readies.length === 1);
}

// ============================================================
section("G. paidGame:started => MATCH");
// ============================================================

{
    const t = build();

    t.lobbyView.playButton.click();
    t.networkManager.onMatchmakingJoined(JOINED_FULL);

    const shown = t.shell.onMatchStarted();

    check("G1 the live table is shown",
        shown === true &&
        t.viewState.getCurrentView() === VIEW.MATCH,
        t.viewState.getCurrentView());

    check("G2 SEARCHING state is cleared",
        t.shell.searchingMatchId === null);

    check("G3 the searching status was blanked",
        t.searchingView.status[
            t.searchingView.status.length - 1] === "");

    check("G4 Play stays OFF during the match",
        t.lobbyView.playButton.disabled === true,
        "no second match may be started from a live one");
}

// ============================================================
section("H. a terminal result returns to LOBBY");
// ============================================================

{
    const t = build();

    t.lobbyView.playButton.click();
    t.networkManager.onMatchmakingJoined(JOINED_FULL);
    t.shell.onMatchStarted();

    t.shell.onMatchEnded();

    check("H1 back to the lobby",
        t.viewState.getCurrentView() === VIEW.LOBBY);

    check("H2 Play is available again",
        t.lobbyView.playButton.disabled === false &&
        t.lobbyView.playEnabled === true);

    check("H3 no queued match and no stale ready guard",
        t.shell.searchingMatchId === null &&
        t.shell._readySentFor === null);

    check("H4 a fresh match can be started",
        t.shell.startMatchmaking(STAKE_UNITS) === true);

    // Idempotent: gameOver arrives twice by design.
    const before = t.networkManager.joins.length;

    t.shell.onMatchEnded();
    t.shell.onMatchEnded();

    check("H5 repeated terminals are harmless",
        t.viewState.getCurrentView() === VIEW.LOBBY &&
        t.networkManager.joins.length === before);
}

// ============================================================
section("no stuck SEARCHING - every exit, from every entry");
// ============================================================

{
    const exits = [
        ["cancelled", (t) =>
            t.networkManager.onMatchmakingCancelled({
                matchId: MATCH })],
        ["matchmaking error", (t) =>
            t.networkManager.onMatchmakingError({ message: "x" })],
        ["paidMatch error", (t) =>
            t.networkManager.onPaidMatchError({ message: "x" })],
        ["match started", (t) => t.shell.onMatchStarted()],
        ["match ended", (t) => t.shell.onMatchEnded()]
    ];

    for (const [label, fire] of exits) {

        const t = build();

        t.lobbyView.playButton.click();
        t.networkManager.onMatchmakingJoined(JOINED_WAITING);

        check(`X SEARCHING was entered (${label})`,
            t.viewState.getCurrentView() === VIEW.SEARCHING);

        hush(() => fire(t));

        check(`X "${label}" leaves SEARCHING`,
            t.viewState.getCurrentView() !== VIEW.SEARCHING,
            t.viewState.getCurrentView());

    }
}

// ============================================================
section("I. Play is STILL disabled in production");
// ============================================================

{
    const main3d = await readFile(
        new URL("../../main3d.js", import.meta.url), "utf8");

    const code = main3d.split("\n")
        .filter((l) => !l.trim().startsWith("//"))
        .join("\n");

    // ---- INVERTED IN THE ACTIVATION COMMIT ----
    //
    // This asserted that Play was still switched OFF. That was a
    // product state, not a safety property, and it has
    // deliberately changed: main3d.js now calls
    // setPlayEnabled(true).
    //
    // The property worth keeping is the one that was always the
    // point - Play can be switched on from EXACTLY ONE place, the
    // entry point, and nothing else may do it. That is what is
    // asserted now, so the test still fails if activation leaks
    // into a service, a view or a test.
    check("I1 main3d enables Play exactly once",
        (code.match(/setPlayEnabled\(\s*true\s*\)/g) || [])
            .length === 1,
        "the activation step HAS been taken, in one place");

    check("I2 but onPlay IS now wired, ready for it",
        /lobbyView\.onPlay\s*=/.test(code));

    check("I3 the SEARCHING view is registered",
        /VIEW\.SEARCHING/.test(code));

    check("I4 the shell owns matchmaking, not main3d",
        /shell\.startMatchmaking/.test(code) &&
        !/joinMatchmaking\(/.test(code));

    const fresh = build({ playEnabled: false });

    check("I5 a lobby that was never enabled stays disabled",
        fresh.lobbyView.playButton.disabled === true &&
        fresh.lobbyView.playEnabled === false);

    fresh.lobbyView.playButton.click();

    check("I6 clicking it does nothing at all",
        fresh.networkManager.joins.length === 0);

    // And the shell must not switch it on behind the release.
    fresh.shell._releasePlay();

    check("I7 the shell refuses to enable a disabled Play button",
        fresh.lobbyView.playEnabled === false &&
        fresh.lobbyView.playButton.disabled === true,
        "_releasePlay only hands back a button that was already " +
        "enabled");
}

// ============================================================
section("J. a reconnect mid-search, and searches the server ends");
// ============================================================
//
// 2026-12-07. A reconnecting phone gets a NEW socket, in no rooms,
// so it asks the server where its search stands (matchmaking:
// resume). And a search can now end without this player pressing
// anything: the opponent's app went (PLAYER_LEFT), nobody came
// (EXPIRED), or it was released while this phone was away
// (RELEASED). Each lands in the lobby with a sentence that says so.

{
    const t = build();

    t.shell._onConnected();

    check("J0 the first connect enters the lobby and asks nothing",
        t.viewState.getCurrentView() === VIEW.LOBBY &&
        t.networkManager.resumes.length === 0);

    t.shell._onConnected();

    check("J1 a reconnect while NOT searching asks nothing",
        t.networkManager.resumes.length === 0);

    t.lobbyView.playButton.click();
    t.networkManager.onMatchmakingJoined(JOINED_WAITING);
    t.shell._onConnected();

    check("J2 a reconnect while searching asks about THAT match",
        JSON.stringify(t.networkManager.resumes) ===
        JSON.stringify([MATCH]),
        JSON.stringify(t.networkManager.resumes));

    check("J3 and stays on the searching screen meanwhile",
        t.viewState.getCurrentView() === VIEW.SEARCHING);

    t.networkManager.onMatchmakingResumed({ matchId: MATCH, full: false });

    check("J4 still waiting, nobody there: no ready is sent",
        t.networkManager.readies.length === 0 &&
        t.viewState.getCurrentView() === VIEW.SEARCHING);

    t.networkManager.onMatchmakingResumed({ matchId: OTHER, full: true });

    check("J5 an answer about some other match changes nothing",
        t.networkManager.readies.length === 0);

    t.networkManager.onMatchmakingResumed({ matchId: MATCH, full: true });
    t.networkManager.onMatchmakingResumed({ matchId: MATCH, full: true });

    check("J6 the seat filled while away: ready is sent, ONCE",
        JSON.stringify(t.networkManager.readies) ===
        JSON.stringify([MATCH]),
        JSON.stringify(t.networkManager.readies));
}

for (const [reason, payload] of [
    ["RELEASED", { matchId: MATCH, reason: "RELEASED" }],
    ["PLAYER_LEFT", { matchId: MATCH, reason: "PLAYER_LEFT" }],
    ["EXPIRED", { matchId: MATCH, reason: "EXPIRED" }],
    ["OPPONENT_CANCELLED", { matchId: MATCH, cancelledBy: "u2" }]
]) {
    const t = build();

    t.lobbyView.playButton.click();
    t.networkManager.onMatchmakingJoined(JOINED_WAITING);
    t.networkManager.onMatchmakingCancelled(payload);

    check(`J7 ${reason}: back in the lobby with Play available`,
        t.viewState.getCurrentView() === VIEW.LOBBY &&
        t.shell.searchingMatchId === null &&
        t.lobbyView.playButton.disabled === false);

    check(`J8 ${reason}: and told why, and that the entry is back`,
        t.lobbyView.statusEl.textContent === CANCELLED_MESSAGES[reason] &&
        /back in your balance/.test(t.lobbyView.statusEl.textContent),
        t.lobbyView.statusEl.textContent);
}

{
    const t = build();

    t.lobbyView.playButton.click();
    t.networkManager.onMatchmakingJoined(JOINED_WAITING);
    t.shell.onMatchStarted();

    const view = t.viewState.getCurrentView();

    t.networkManager.onMatchmakingCancelled({
        matchId: MATCH, reason: "EXPIRED" });

    check("J9 a cancellation arriving after the table opened is " +
        "ignored, not obeyed",
        t.viewState.getCurrentView() === view && view !== VIEW.LOBBY,
        `${view} -> ${t.viewState.getCurrentView()}`);
}

{
    // K. The full-room update names the seats (2026-12-07).
    const ME = "11111111-1111-4111-8111-111111111111";
    const THEM = "22222222-2222-4222-8222-222222222222";
    const seats = [
        { userId: ME, username: "me_myself" },
        { userId: THEM, username: "cue_master" }
    ];

    const t = build();
    t.shell.authClient = { userId: ME, accessToken: "t", logout() {} };
    t.lobbyView.playButton.click();
    t.networkManager.onMatchmakingJoined(JOINED_WAITING);
    t.networkManager.onMatchmakingUpdate({
        matchId: MATCH, action: "JOINED", players: seats });

    // Decision 12 re-baseline: the found opponent reaches the
    // searching screen masked, as they will appear at the table.
    check("K1 the other seat's name reaches the searching screen masked",
        JSON.stringify(t.searchingView.opponents) ===
        JSON.stringify(["cue###"]),
        JSON.stringify(t.searchingView.opponents));

    check("K2 and ready is still sent exactly once",
        JSON.stringify(t.networkManager.readies) === JSON.stringify([MATCH]));

    const t2 = build();
    t2.shell.authClient = { userId: ME, accessToken: "t", logout() {} };
    t2.lobbyView.playButton.click();
    t2.networkManager.onMatchmakingJoined(JOINED_WAITING);
    t2.networkManager.onMatchmakingUpdate({ matchId: MATCH, action: "JOINED" });

    check("K3 no list from the server: nothing is named, the match " +
        "still goes ahead",
        t2.searchingView.opponents.length === 0 &&
        t2.networkManager.readies.length === 1);

    const t3 = build();
    t3.lobbyView.playButton.click();
    t3.networkManager.onMatchmakingJoined(JOINED_WAITING);
    t3.networkManager.onMatchmakingUpdate({
        matchId: MATCH, action: "JOINED", players: seats });

    check("K4 with no signed-in id to tell the seats apart, nothing " +
        "is guessed",
        t3.searchingView.opponents.length === 0);

    const t4 = build();
    t4.shell.authClient = { userId: ME, accessToken: "t", logout() {} };
    t4.lobbyView.playButton.click();
    t4.networkManager.onMatchmakingJoined(JOINED_WAITING);
    t4.networkManager.onMatchmakingUpdate({
        matchId: MATCH, action: "JOINED", players: [seats[0]] });

    check("K5 a list holding only this player names nobody",
        t4.searchingView.opponents.length === 0);
}

check("J10 no message promises winnings or profit",
    Object.values(CANCELLED_MESSAGES).every(
        (m) => !/profit|won|winnings|bonus/i.test(m)));

check("J11 GONE, the one with no refund behind it, claims none",
    !/balance/i.test(CANCELLED_MESSAGES.GONE));

// ============================================================
section("no new protocol, no client-supplied identity");
// ============================================================

{
    const net = await readFile(
        new URL("../../../network/NetworkManager.js",
            import.meta.url), "utf8");

    const code = net.split("\n")
        .filter((l) => !l.trim().startsWith("//") &&
            !l.trim().startsWith("*")).join("\n");

    const emitted = [...code.matchAll(/emit\(\s*"([^"]+)"/g)]
        .map((m) => m[1]);

    check("P1 cancelMatchmaking emits the EXISTING event",
        emitted.includes("matchmaking:cancel"));

    // Tightened in 19.5. The allowlist used to carry the legacy
    // room vocabulary - create/join/player/shoot/ballUpdate/
    // registerPlayer/sendInvitation/acceptInvitation/findMatch -
    // which made it permissive enough to accept an entire second
    // protocol. That subsystem is gone, so the list now describes
    // what NetworkManager may actually emit and nothing else.
    // Widened in 6G to admit `tournament:` - the subscription
    // pair, which asks the server to admit this socket to a
    // tournament's broadcast room. They are NOT a second
    // matchmaking protocol: neither can create a match, name a
    // stake or move money, and the server decides membership from
    // tournament_players before joining the socket to anything.
    // Widened 2026-12-13 (bot matchmaking) to admit `botMatch:` —
    // botMatch:result, by which the client reports the winner of
    // a free practice match it just played locally, and (Step
    // 175, 2026-12-18) botMatch:activity, the once-a-minute live
    // heartbeat that keeps the server's stale cleanup from
    // cancelling a game still being played. It is NOT a second
    // matchmaking protocol: neither event can create a match,
    // name a stake or move money (the match is entry_fee 0, the
    // server refuses any other fill, any escrowed finish, and
    // any activity touch that is not the verified human seat of
    // an escrow-free bot match), and the server believes both
    // only from the human seat — the reporter's identity is the
    // verified handshake, never the payload. The exact-set
    // assertion below is what actually holds the line; this only
    // says which families exist.
    // Widened for the disclosed House Computer paid fallback: the
    // client only accepts/declines an offer the server made; the
    // server seats, prices and runs the match. No client identity
    // or money value travels with either event (matchId only).
    check("P2 no invented event name was added",
        emitted.every(
            (e) => /^(matchmaking|paidMatch|tournament|botMatch|houseBot)/.test(e)),
        JSON.stringify(emitted));

    // The negative half, stated explicitly: the legacy events must
    // never come back through this file. P2 above would catch a
    // reintroduction, but only as "unexpected prefix" - this names
    // them, so a failure says what actually happened.
    const LEGACY_EVENTS = [
        "createRoom", "joinRoom", "playerReady", "shoot",
        "ballUpdate", "findMatch", "registerPlayer",
        "sendInvitation", "acceptInvitation"
    ];

    check("P2a no legacy room event is emitted any more",
        LEGACY_EVENTS.every((e) => !emitted.includes(e)),
        JSON.stringify(emitted.filter(
            (e) => LEGACY_EVENTS.includes(e))));

    // The exact set, not a prefix rule - so a fourth money event
    // cannot appear without this failing and somebody deciding
    // it should exist. The two tournament entries were added
    // deliberately in 6G and are asserted to be harmless below.
    // Re-baselined 2026-12-13 (bot matchmaking): botMatch:result
    // joined the set deliberately — the client reports the winner
    // of a free bot match it played locally; see the P2 comment.
    // Re-baselined 2026-12-18 (Step 175): botMatch:activity
    // joined deliberately — the live heartbeat; see P2k-P2m.
    check("P2b exactly the known emits remain",
        JSON.stringify([...new Set(emitted)].sort()) ===
        JSON.stringify([
            "botMatch:activity", "botMatch:result",
            "houseBot:accept", "houseBot:decline",
            "matchmaking:cancel", "matchmaking:join",
            "matchmaking:resume",
            "paidMatch:ready",
            "tournament:subscribe", "tournament:unsubscribe"
        ]),
        JSON.stringify([...new Set(emitted)].sort()));

    // 2026-12-13 (bot matchmaking): botMatch:result joined the
    // set. It reports the winner of a free bot match the client
    // just played locally. The body is the server's own match id
    // plus the winner's seat id — nothing else — and the reporter
    // is never named in it: the server reads the reporter from
    // the verified handshake and refuses a report from anyone but
    // the human seat, or about anyone but the two seats.
    const botResultEmits = [...code.matchAll(
        /emit\(\s*"botMatch:result",\s*\{([^}]*)\}/g)]
        .map((m) => m[1]);

    check("P2h botMatch:result sends the match id and the winner, and nothing else",
        botResultEmits.length === 1 &&
        /^\s*matchId,\s*winnerUserId\s*$/.test(botResultEmits[0]),
        JSON.stringify(botResultEmits));

    check("P2i no money field travels with the result",
        botResultEmits.every(
            (body) => !/stake|prize|amount|fee|escrow|wallet|payout/i.test(body)),
        JSON.stringify(botResultEmits));

    check("P2j the reporter is never named in the result",
        botResultEmits.every(
            (body) => !/reporterUserId|username|playerId/.test(body)),
        JSON.stringify(botResultEmits));

    // 2026-12-18 (Step 175): botMatch:activity joined the set.
    // It heartbeats a live local bot game once a minute so the
    // server's stale cleanup ages idleness, not match age. The
    // body is the server's own matchId and nothing else - no
    // reporter (the server reads the verified handshake), no
    // money field, nothing that could name a stake or a winner.
    const botActivityEmits = [...code.matchAll(
        /emit\(\s*"botMatch:activity",\s*\{([^}]*)\}/g)]
        .map((m) => m[1]);

    check("P2k botMatch:activity sends the match id and nothing else",
        botActivityEmits.length === 1 &&
        /^\s*matchId\s*$/.test(botActivityEmits[0]),
        JSON.stringify(botActivityEmits));

    check("P2l no money field travels with the heartbeat",
        botActivityEmits.every(
            (body) => !/stake|prize|amount|fee|escrow|wallet|payout/i.test(body)),
        JSON.stringify(botActivityEmits));

    check("P2m the reporter is never named in the heartbeat",
        botActivityEmits.every(
            (body) => !/reporterUserId|username|playerId|winner/i.test(body)),
        JSON.stringify(botActivityEmits));

    // 2026-12-07: matchmaking:resume joined the set. It asks where
    // a search this player is ALREADY in stands after a reconnect.
    // It sends the server's own matchId and nothing else, and the
    // server answers from a read scoped to the caller's seat:
    // nothing is created, joined for money, or moved.
    const resumeEmits = [...code.matchAll(
        /emit\(\s*"matchmaking:resume",\s*\{([^}]*)\}/g)]
        .map((m) => m[1]);

    check("P2g matchmaking:resume sends the matchId and nothing else",
        resumeEmits.length === 1 &&
        /^\s*matchId\s*$/.test(resumeEmits[0]),
        JSON.stringify(resumeEmits));

    // The tournament pair carries a tournament id and nothing
    // else. No user id - identity is the verified handshake, so
    // naming somebody would achieve nothing - and no stake,
    // prize, seed or winner.
    const tournamentEmits = [...code.matchAll(
        /emit\(\s*\n?\s*"tournament:[a-zA-Z]+",\s*\{([^}]*)\}/g)]
        .map((m) => m[1]);

    check("P2c both tournament emits were found",
        tournamentEmits.length === 2,
        JSON.stringify(tournamentEmits));

    check("P2d they send a tournament id and nothing else",
        tournamentEmits.every(
            (body) => /^\s*tournamentId\s*$/.test(body)),
        JSON.stringify(tournamentEmits));

    check("P2e no identity is sent with them",
        tournamentEmits.every(
            (body) => !/userId|username|playerId/.test(body)));

    check("P2f no money field is sent with them",
        tournamentEmits.every(
            (body) =>
                !/fee|stake|prize|pool|amount|payout/i.test(body)));

    // ---- EXTRACT THE METHOD BY BRACE MATCHING ----
    //
    // This used to slice from "cancelMatchmaking(matchId)" to
    // "registerPlayer(" - i.e. it depended on a LEGACY method
    // still existing directly below the one under test. That is
    // a trap rather than a bug: remove registerPlayer and
    // indexOf returns -1, so slice(start, -1) silently returns
    // the wrong span and P3/P4 keep "passing" while measuring
    // text they were never meant to see.
    //
    // Brace matching depends on nothing outside the method, so
    // it survives any reordering or deletion around it. The
    // guard below turns a failed extraction into a visible
    // failure instead of a false pass.
    function methodBody(source, signature) {

        const start = source.indexOf(signature);

        if (start === -1) {
            return null;
        }

        const open = source.indexOf("{", start);

        if (open === -1) {
            return null;
        }

        let depth = 0;

        for (let i = open; i < source.length; i += 1) {
            if (source[i] === "{") { depth += 1; }
            if (source[i] === "}") {
                depth -= 1;
                if (depth === 0) {
                    return source.slice(start, i + 1);
                }
            }
        }

        return null;
    }

    const cancelBody = methodBody(code, "cancelMatchmaking(matchId)");

    check("P3a the cancelMatchmaking body was extracted",
        cancelBody !== null && cancelBody.includes("matchmaking:cancel"),
        "if this fails the two assertions below are meaningless");

    check("P3 cancel sends ONLY a matchId",
        Boolean(cancelBody) &&
        /\{\s*matchId:\s*id\s*\}/.test(cancelBody),
        (cancelBody || "").slice(0, 200));

    check("P4 no userId is ever sent with it",
        Boolean(cancelBody) && !/userId/.test(cancelBody),
        "identity comes from the verified handshake");

    const shellSrc = await readFile(
        new URL("../AppShell.js", import.meta.url), "utf8");

    const shellCode = shellSrc.split("\n")
        .filter((l) => !l.trim().startsWith("//") &&
            !l.trim().startsWith("*")).join("\n");

    check("P5 the shell never invents a matchId",
        /payload\.match\s*\n?\s*\?\s*payload\.match\.id/
            .test(shellCode) ||
        /payload\.match[\s\S]{0,40}\.id/.test(shellCode));

    // refreshBalance() is a READ from the server and is exactly
    // what the shell is allowed to do. What must be absent is
    // arithmetic, mutation, and any settlement or escrow call.
    check("P6 the shell does no money arithmetic",
        !/escrow|settleMatch|refund\(|MATCH_WIN|MATCH_LOSS|MATCH_REFUND/i
            .test(shellCode) &&
        !/balance\s*[-+*/]?=/.test(shellCode) &&
        !/\bpot\b|totalPot|winnerStake|loserStake/.test(shellCode),
        "reading the balance is fine; computing one is not");

    check("P7 the only money touch is a server READ",
        /refreshBalance\(\)/.test(shellCode));
}

real.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
