// LIVE MATCH CARD (2026-12-13 decision #4): the lobby shows the
// returning player's existing match with a live 120-second rejoin
// countdown. The server owns the deadline; this suite pins the
// card's window to the server's two timers, the countdown maths,
// the REJOIN callback, and expiry at zero.
//
// Run: node src/game3d/ui/tests/LiveMatchCardTest.js

import { readFileSync } from "node:fs";
import LiveMatchCard, {
    RECONNECT_WINDOW_MS,
    deadlineMsOf,
    remainingMs,
    formatCountdown,
    liveMatchModel
} from "../LiveMatchCard.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const root = "../../../../";
const grace = read(root + "server/net/PlayerDisconnectGrace.js");
const challengeRules = read(root + "src/challenges/ChallengeRules.js");
const abandonment = read(root + "server/services/MatchAbandonmentService.js");
const server = read(root + "server/server.js");
const card = read("../LiveMatchCard.js");

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else { failed += 1; console.log("  FAIL", label, detail ? `- ${detail}` : ""); }
}

const constantOf = (src, name) =>
    Number(new RegExp(`export const ${name} = ([\\d_]+);`)
        .exec(src)[1].replace(/_/g, ""));

console.log("A. the 120-second window, everywhere it is player-facing");
check("A1 card window is 120 seconds", RECONNECT_WINDOW_MS === 120_000);
check("A2 disconnect grace is 120 seconds",
    constantOf(grace, "PLAYING_DISCONNECT_GRACE_MS") === 120_000);
check("A3 challenge no-show is 120 seconds",
    constantOf(challengeRules, "NO_SHOW_MS") === 120_000);
check("A4 all three agree (no drift)",
    RECONNECT_WINDOW_MS ===
        constantOf(grace, "PLAYING_DISCONNECT_GRACE_MS") &&
    RECONNECT_WINDOW_MS === constantOf(challengeRules, "NO_SHOW_MS"));
check("A5 boot grace still comfortably exceeds the grace (150s = 120 + 30 slack)",
    constantOf(abandonment, "PLAYING_RECONCILIATION_BOOT_GRACE_MS") ===
        150_000 &&
    constantOf(abandonment, "PLAYING_RECONCILIATION_BOOT_GRACE_MS") >
        constantOf(grace, "PLAYING_DISCONNECT_GRACE_MS"));

console.log("B. countdown maths (pure)");
check("B1 a full window reads 2:00", formatCountdown(120_000) === "2:00");
check("B2 65 seconds reads 1:05", formatCountdown(65_000) === "1:05");
check("B3 rounds up: 59.2s still reads 1:00, never early 0:00",
    formatCountdown(59_200) === "1:00" && formatCountdown(400) === "0:01");
check("B4 zero and past read 0:00",
    formatCountdown(0) === "0:00" && formatCountdown(-5_000) === "0:00");
check("B5 remaining clamps at zero",
    remainingMs(1_000, 2_500) === 0 && remainingMs(2_500, 1_000) === 1_500);
check("B6 deadlines parse from ISO and ms, refuse junk",
    deadlineMsOf("2026-12-14T00:02:00.000Z") ===
        Date.parse("2026-12-14T00:02:00.000Z") &&
    deadlineMsOf(123_456) === 123_456 &&
    deadlineMsOf(null) === null && deadlineMsOf("soon") === null);

console.log("C. the model for a server payload");
const T0 = Date.parse("2026-12-14T00:00:00.000Z");
const payload = {
    matchId: "match-1",
    opponentUsername: "Rahim",
    reconnectDeadline: new Date(T0 + 120_000).toISOString(),
    reconnectWindowMs: 120_000,
    serverNow: T0
};
{
    const fresh = liveMatchModel(payload, T0);
    check("C1 fresh payload: 2:00, can rejoin, not expired",
        fresh.countdownText === "2:00" && fresh.canRejoin &&
        !fresh.expired && fresh.opponentUsername === "Rahim");
    const mid = liveMatchModel(payload, T0 + 53_000);
    check("C2 mid-window ticks down (1:07 left)",
        mid.countdownText === "1:07" && mid.remainingMs === 67_000);
    const late = liveMatchModel(payload, T0 + 100_000);
    check("C3 last 30s is urgent but still rejoinable",
        late.urgent && late.canRejoin && late.countdownText === "0:20");
    const gone = liveMatchModel(payload, T0 + 120_000);
    check("C4 at the deadline it is expired and cannot rejoin",
        gone.expired && !gone.canRejoin && gone.countdownText === "0:00");
    const skewed = liveMatchModel(payload, T0 - 60_000, 60_000);
    check("C5 a skewed phone clock cannot move the deadline",
        skewed.countdownText === "2:00");
    const noClock = liveMatchModel(
        { ...payload, reconnectDeadline: null }, T0 + 999_000);
    check("C6 no armed timer: live match, no countdown, never expires here",
        noClock.countdownText === null && !noClock.expired &&
        noClock.canRejoin);
    check("C7 a payload naming no match is refused",
        liveMatchModel(null, T0) === null &&
        liveMatchModel({}, T0) === null &&
        liveMatchModel({ matchId: 7 }, T0) === null);
}

console.log("D. the card itself (fake DOM, fake ticker)");
{
    const made = [];
    const el = (tag) => ({
        tag, className: "", children: [], attrs: {}, listeners: {},
        textContent: "", disabled: false,
        setAttribute(k, v) { this.attrs[k] = v; },
        append(...c) { this.children.push(...c); },
        appendChild(c) { this.children.push(c); },
        addEventListener(t, f) { this.listeners[t] = f; },
        remove() { this.removed = true; }
    });
    const doc = {
        head: el("head"), body: el("body"),
        getElementById: () => null,
        createElement: (t) => { const e = el(t); made.push(e); return e; }
    };
    const host = el("div");
    let clock = T0;
    let tickFn = null;
    const ticker = {
        every: (ms, fn) => { tickFn = fn; return () => { tickFn = null; }; }
    };
    const rejoined = [];
    const expired = [];
    const view = new LiveMatchCard({
        doc, host,
        onRejoin: (id) => rejoined.push(id),
        onExpire: (id) => expired.push(id),
        now: () => clock,
        ticker
    });

    check("D1 nothing is built until a live match arrives",
        made.length === 0 && !view.isOpen);

    view.show(payload);
    check("D2 show opens the card in the host with the opponent named",
        view.isOpen && host.children.includes(view.element) &&
        view.element.className.includes("p3d-live-match--show") &&
        view.titleEl.textContent === "Your match vs Rahim");
    check("D3 the clock starts at 2:00",
        view.clockEl.textContent === "2:00");

    clock = T0 + 61_000;
    tickFn();
    check("D4 the countdown ticks down live (0:59)",
        view.clockEl.textContent === "0:59" && view.isOpen);

    view.rejoinButton.listeners.click();
    view.rejoinButton.listeners.click();
    check("D5 REJOIN fires the callback once with the matchId",
        rejoined.length === 1 && rejoined[0] === "match-1" &&
        view.rejoinButton.disabled === true);

    clock = T0 + 120_000;
    tickFn();
    check("D6 at zero the card hides and expiry fires once",
        !view.isOpen &&
        view.element.className === "px p3d-live-match" &&
        expired.length === 1 && expired[0] === "match-1" &&
        tickFn === null);

    // A fresh payload after expiry is a new window, not a revival
    // of the old one.
    clock = T0 + 200_000;
    view.show({
        ...payload,
        reconnectDeadline: new Date(clock + 45_000).toISOString(),
        serverNow: clock
    });
    check("D7 a new live match shows again with its own clock",
        view.isOpen && view.clockEl.textContent === "0:45");

    view.hide();
    check("D8 hide stops the ticker", !view.isOpen && tickFn === null);

    const stale = view.show({
        ...payload,
        reconnectDeadline: new Date(clock - 1_000).toISOString(),
        serverNow: clock
    });
    check("D9 an already-expired payload never shows, expiry reported",
        stale.expired && !view.isOpen && expired.length === 2);

    view.destroy();
    check("D10 destroy detaches the element",
        view.element === null);
}

console.log("E. server payload + card safety");
check("E1 server emits match:liveMatch to the returning socket only",
    /socket\.emit\("match:liveMatch", \{/.test(server) &&
    !/io\.to\([^)]*\)\.emit\("match:liveMatch"/.test(server));
check("E2 the deadline comes off the grace timer itself",
    /playerGrace\.deadlineFor\(matchId, userId\)/.test(server));
check("E3 payload carries no balance or hidden point",
    (() => {
        const at = server.indexOf('socket.emit("match:liveMatch"');
        const block = server.slice(at, at + 600);
        return at >= 0 && !/balance|hidden|skill|point/i.test(block);
    })());
check("E4 card writes text, never markup, and reaches no wallet/network",
    !/innerHTML/.test(card) &&
    !/fetch\(|WalletClient|socket|localStorage/.test(
        card.replace(/\/\/[^\n]*/g, "")));


console.log("F. main3d wiring (decision #4 lobby card)");
{
    const main = read("../../main3d.js");
    check("F1 main3d listens for match:liveMatch and shows card masked",
        /socket\.on\("match:liveMatch"/.test(main) &&
        /maskUsername\(payload\.opponentUsername\)/.test(main));
    check("F2 paidGame:started held only for the live match",
        /heldLiveMatch && network\.matchId === heldLiveMatch\.matchId/.test(main));
    // Wave 9: window widened - onRejoin now also sets the
    // "Setting up the table…" loading line when the deferred
    // engine has not finished. Same intent.
    check("F3 REJOIN replays into startNetworkMatch",
        /onRejoin:[\s\S]{0,700}startNetworkMatch\(\)/.test(main));
    check("F4 card hosted in lobby banner slot",
        /host: lobbyView\.bannerSlot/.test(main));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
