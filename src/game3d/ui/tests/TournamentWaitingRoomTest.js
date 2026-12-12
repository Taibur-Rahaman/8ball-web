// TournamentWaitingRoomTest - the knockout waiting room.
//
// TournamentDetailView while an entered player waits for the field
// to fill: seats from the server's counts, who is in (server order),
// a countdown to the server's registration deadline, and a two-tap
// LEAVE that hands the server's row to onLeave and never calls the
// API itself. Plus the client call, the lobby copy and main3d's
// wiring.
import { readFile } from "fs/promises";
import TournamentDetailView, { LEAVE_ERROR_TEXT } from "../TournamentDetailView.js";
import { leftKnockoutText, FEEDBACK } from "../Feedback.js";
import { makeDocument, allText, findByClass } from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
}
function section(t) { console.log(`\n  -- ${t} --`); }

const U = 1_000_000;
const T0 = Date.parse("2026-12-06T03:00:00.000Z");
const ID = "11111111-2222-4333-8444-555555555555";

const row = (over = {}) => ({
    id: ID, name: "8-Player Knockout · 5 USDT", status: "REGISTRATION",
    entryFeeUnits: 5 * U, maxPlayers: 8, registeredPlayers: 3, prizePoolUnits: 15 * U,
    registrationClosesAt: new Date(T0 + (12 * 60 + 41) * 1000).toISOString(),
    ...over
});
const PLAYERS = [
    { userId: "u1", username: "Ana", seed: 1 },
    { userId: "u2", username: "Bo", seed: 2 },
    { userId: "me", username: "Javed", seed: 3 }
];

function fakeTimers() {
    const t = { intervals: new Map(), timeouts: new Map(), next: 1, cleared: [] };
    t.api = {
        every: (ms, fn) => { const id = t.next++; t.intervals.set(id, { fn, ms }); return () => { t.cleared.push(id); t.intervals.delete(id); }; },
        after: (ms, fn) => { const id = t.next++; t.timeouts.set(id, { fn, ms }); return () => { t.timeouts.delete(id); }; }
    };
    t.tickIntervals = () => { for (const { fn } of [...t.intervals.values()]) fn(); };
    t.fireTimeouts = () => { const all = [...t.timeouts.entries()]; t.timeouts.clear(); for (const [, { fn }] of all) fn(); };
    return t;
}

async function openView({ tournament = row(), you = { registered: true, seed: 3, status: "REGISTERED" }, players = PLAYERS } = {}) {
    const timers = fakeTimers();
    let now = T0;
    const left = [];
    const client = {
        calls: [],
        async get(id) { this.calls.push(["get", id]); return { ok: true, tournament, players, bracket: null, you }; },
        async myMatch() { return { ok: true, match: null }; }
    };
    const view = new TournamentDetailView({
        tournamentClient: client,
        authClient: { user: { id: "me" } },
        document: makeDocument(),
        now: () => now,
        ticker: timers.api,
        onLeave: (t) => left.push(t)
    });
    await view.open(ID);
    return { view, timers, left, client, setNow: (v) => { now = v; } };
}

section("A. the room, from the server's figures");
{
    const { view, timers } = await openView();
    const text = allText(view.element);
    check("A1 it is a waiting room: entered, REGISTERED, event still filling", view.isWaitingRoom() === true);
    // findByClass matches substrings, so count exact seat tokens.
    const seatNodes = findByClass(view.element, "p3d-tdet__seat")
        .filter((n) => String(n.className).split(/\s+/).includes("p3d-tdet__seat"));
    check("A2 one seat per place in the bracket", seatNodes.length === 8, String(seatNodes.length));
    check("A3 filled seats are the server's registered count",
        findByClass(view.element, "p3d-tdet__seat--in").length === 3);
    check("A4 the count in words", text.includes("3 of 8 in"));
    check("A5 who is in, in the server's order", text.includes("Ana · Bo · Javed"));
    check("A6 the countdown to the server's deadline", text.includes("Closes in") && text.includes("12:41"), text);
    check("A7 what happens if it does not fill", text.includes("cancelled and every entry comes back"));
    check("A8 the leave button names the entry it returns", text.includes("LEAVE · GET 5 USDT BACK"));
    check("A9 one 1-second clock is running", timers.intervals.size === 1 && [...timers.intervals.values()][0].ms === 1000);
}

{
    const { view } = await openView();
    check("A10 the usual YOU'RE IN block is still there, the room sits under it",
        allText(view.element).includes("YOU'RE IN"), allText(view.element).slice(0, 200));
}

section("B. not a waiting room");
for (const [label, over, you] of [
    ["B1 FULL: the field is complete, nobody can leave", { status: "FULL" }, undefined],
    ["B2 IN_PROGRESS", { status: "IN_PROGRESS" }, { registered: true, seed: 3, status: "PLAYING" }],
    ["B3 not entered", {}, { registered: false }],
    ["B4 a seat that is not REGISTERED", {}, { registered: true, seed: 3, status: "WITHDRAWN" }]
]) {
    const { view } = await openView({ tournament: row(over), you: you || { registered: true, seed: 3, status: "REGISTERED" } });
    check(label, view.isWaitingRoom() === false &&
        findByClass(view.element, "p3d-tdet__leave").length === 0);
}

section("C. the clock");
{
    const { view, timers, setNow } = await openView();
    setNow(T0 + 61_000);
    timers.tickIntervals();
    check("C1 a tick repaints it from now() and the server's deadline",
        allText(view.element).includes("11:40"), allText(view.element));
    setNow(T0 + 20 * 60_000);
    timers.tickIntervals();
    check("C2 past the deadline it says the refund is coming, without a number",
        allText(view.element).includes("Time's up") && !/-\d+:\d\d/.test(allText(view.element)), allText(view.element));
    const { view: v2 } = await openView({ tournament: row({ registrationClosesAt: null }) });
    check("C3 no deadline: open until it fills", allText(v2.element).includes("Open until the last seat fills."));
    view.leave();
    check("C4 closing the screen stops the clock", timers.intervals.size === 0 && timers.cleared.length >= 1);
}

section("D. two taps to leave");
{
    const { view, timers, left } = await openView();
    const button = () => findByClass(view.element, "p3d-tdet__leave")[0];
    button().click();
    check("D1 the first tap only arms it", left.length === 0 && button().textContent === "TAP AGAIN TO LEAVE");
    timers.fireTimeouts();
    check("D2 four seconds later it disarms by itself", button().textContent === "LEAVE · GET 5 USDT BACK" && left.length === 0);
    button().click();
    button().click();
    check("D3 the second tap hands over the SERVER's row, once", left.length === 1 && left[0].id === ID && left[0].entryFeeUnits === 5 * U);
    check("D4 and the button waits", button().disabled === true && button().textContent === "LEAVING…");
    button().click();
    check("D5 a third tap does nothing", left.length === 1);
    view.setLeaveError("TOURNAMENT_STARTED");
    check("D6 a refusal says why, from the server's reason",
        allText(view.element).includes(LEAVE_ERROR_TEXT.TOURNAMENT_STARTED));
    check("D7 and gives the button back", button().disabled === false && button().textContent === "LEAVE · GET 5 USDT BACK");
    view.setLeaveError("SOMETHING_NEW");
    check("D8 an unknown reason gets plain words, never the code",
        allText(view.element).includes("Couldn't leave right now. Try again.") && !allText(view.element).includes("SOMETHING_NEW"));
}

section("E. the client, the copy and the wiring");
{
    const api = await readFile(new URL("../../../network/TournamentClient.js", import.meta.url), "utf8");
    check("E1 leave() is a POST to /tournaments/:id/leave with no body",
        /leave\(tournamentId\) \{\s*return request\(\s*`\/tournaments\/\$\{tournamentId\}\/leave`,\s*\{ method: "POST" \}\s*\);/.test(api));
    check("E2 the lobby line names the amount the server returned",
        leftKnockoutText(5 * U) === "You left the knockout. 5 USDT is back in your balance.");
    check("E3 and makes no figure up when it has none",
        leftKnockoutText(null) === FEEDBACK.LEFT_KNOCKOUT.text && leftKnockoutText(-1) === FEEDBACK.LEFT_KNOCKOUT.text);
    const main = await readFile(new URL("../../main3d.js", import.meta.url), "utf8");
    const at = main.indexOf("onLeave: async (tournament) => {");
    const block = at === -1 ? "" : main.slice(at, main.indexOf("});", at));
    check("E4 main3d asks the server, and only the server",
        /TournamentClient\.leave\(id\)/.test(block));
    check("E5 a refusal goes back to the screen",
        /if \(!result\.ok\) \{\s*tournamentDetailView\.setLeaveError\(result\.reason\);/.test(block));
    check("E6 success: stop listening, back to the lobby, fresh balance, the amount said",
        /tournamentDetailView\.leave\(\)/.test(block) && /tournamentSession\.unfollow\(\)/.test(block) &&
        /viewState\.show\(VIEW\.LOBBY\)/.test(block) && /lobbyView\.refreshBalance\(\)/.test(block) &&
        /showFeedback\("LEFT_KNOCKOUT", \{\s*refundedUnits: result\.refundedUnits/.test(block));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exitCode = failed === 0 ? 0 : 1;
