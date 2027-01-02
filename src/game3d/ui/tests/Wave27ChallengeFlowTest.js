// ============================================================
// WAVE 27 B: CHALLENGE FLOW + MATCH/VICTORY ANIMATION STATES
// ============================================================
//
// Challenge states (new / sent-waiting / incoming / accepted)
// wired to the real challenge APIs, matchmaking stages driven
// by setStake/setFound, and the victory sequence driven by
// the settled result payload. Honest-data pins: no creator
// name the payload does not carry, no "Seen" step, no league
// or balance total the payload does not carry, escrow copy
// that matches the server (held at join/throw, refunded on
// cancel/expiry).
//
// Run: node src/game3d/ui/tests/Wave27ChallengeFlowTest.js

import ChallengesBoard, {
    challengeFlowState, countdownText
} from "../ChallengesBoard.js";
import { ProtoMatchmaking, MATCHMAKING_STAGES }
    from "../ProtoVenues.js";
import MatchResultView from "../MatchResultView.js";
import {
    makeDocument, allText, findByClass, walk
} from "./ProgressionUiTestSupport.js";
import { UNITS_PER_USDT as U } from "../../../shared/money.js";
import { readFile } from "node:fs/promises";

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
function section(t) {
    console.log(`\n  -- ${t} --`);
}
const tick = () => new Promise((r) => setTimeout(r, 0));

function buttonsIn(root, label) {
    const out = [];
    walk(root, (node) => {
        if (node.tagName === "BUTTON" &&
                String(node.textContent).includes(label)) {
            out.push(node);
        }
    });
    return out;
}

/** Manual interval registry: fire() runs every live callback. */
function fakeTimers() {
    const live = new Map();
    let next = 1;
    return {
        setInterval(fn) {
            const id = next++;
            live.set(id, fn);
            return id;
        },
        clearInterval(id) { live.delete(id); },
        fire() { for (const fn of [...live.values()]) fn(); },
        get size() { return live.size; }
    };
}

/** Manual timeout queue: runAll() drains in schedule order. */
function fakeDelays() {
    const queue = [];
    return {
        setTimeout(fn, ms) {
            queue.push({ fn, ms });
            return queue.length;
        },
        clearTimeout() {},
        queue,
        runNext() {
            const item = queue.shift();
            if (item) item.fn();
            return Boolean(item);
        }
    };
}

const NOW = Date.now();
function challenge(overrides = {}) {
    return {
        id: "ch-1",
        creatorId: "alice-id",
        category: "DUEL",
        tier: "BRONZE",
        entryFeeUnits: 2 * U,
        size: 2,
        status: "OPEN",
        championStreak: 0,
        currentMatchId: null,
        expiresAt: new Date(NOW + 118_000).toISOString(),
        winnerId: null,
        isPrivate: true,
        invitedUserId: "me",
        viewerRole: "INVITEE",
        canJoin: true,
        canCancel: false,
        canDecline: true,
        canEnter: false,
        players: [{ userId: "alice-id", seat: 1, status: "JOINED" }],
        slotsFilled: 1,
        ...overrides
    };
}

function boardWith(client, extra = {}) {
    const timers = fakeTimers();
    const board = new ChallengesBoard({
        challengeClient: client,
        document: makeDocument(),
        timers,
        pollMs: 3000,
        ...extra
    });
    return { board, timers };
}

console.log("\nWAVE 27 B CHALLENGE FLOW\n");

// ============================================================
section("A. flow state derivation + countdown");
// ============================================================
{
    check("A1 invitee OPEN is incoming",
        challengeFlowState(challenge()) === "incoming");
    check("A2 creator OPEN is waiting",
        challengeFlowState(challenge({ viewerRole: "CREATOR" })) ===
            "waiting");
    check("A3 filled seated is accepted",
        challengeFlowState(challenge({
            status: "IN_PROGRESS", viewerRole: "PLAYER",
            canEnter: true
        })) === "accepted");
    check("A4 open board challenge for a stranger is no flow",
        challengeFlowState(challenge({ viewerRole: null })) === null);
    check("A5 completed is no flow",
        challengeFlowState(challenge({ status: "COMPLETED" })) ===
            null);
    check("A6 countdown reads m:ss from the real expiry",
        countdownText(new Date(NOW + 118_000).toISOString(), NOW) ===
            "01:58");
    check("A7 countdown never goes negative",
        countdownText(new Date(NOW - 5_000).toISOString(), NOW) ===
            "00:00");
}

// ============================================================
section("B. incoming challenge: accept / decline, honest name");
// ============================================================
{
    const calls = [];
    const invite = challenge();
    const client = {
        async list() { return { ok: true, challenges: [] }; },
        async mine() { return { ok: true, challenges: [invite] }; },
        async join(id) {
            calls.push(["join", id]);
            return { ok: true, started: true,
                challenge: challenge({ status: "IN_PROGRESS",
                    viewerRole: "INVITEE", canJoin: false,
                    canDecline: false, canEnter: true,
                    slotsFilled: 2 }) };
        },
        async decline(id) {
            calls.push(["decline", id]);
            return { ok: true, challenge: invite };
        }
    };
    const { board } = boardWith(client);
    await board.refresh();
    const flow = board.flowEl;
    const text = allText(flow);
    check("B1 incoming card above the panes",
        text.includes("Incoming challenge") &&
        text.includes("A friend challenges you"));
    check("B2 no invented creator name or rating",
        !text.includes("alice-id") && !/rating \d/.test(text));
    check("B3 stake/pot/fee/winner from the server challenge",
        text.includes("Entry, held when you accept") && text.includes("2.00 USDT") &&
        text.includes("4.00 USDT") && text.includes("3.60 USDT"));
    check("B4 answer countdown from expiresAt",
        findByClass(flow, "p3d-chal__countdown").length === 1 &&
        /^\d+:\d\d$/.test(
            findByClass(flow, "p3d-chal__countdown")[0]
                .textContent));
    const accept = buttonsIn(flow, "ACCEPT");
    const decline = buttonsIn(flow, "DECLINE");
    check("B5 accept and decline both offered",
        accept.length === 1 && decline.length === 1);
    accept[0].click();
    await tick(); await tick(); await tick();
    check("B6 accept calls the real join API once",
        calls.length === 1 && calls[0][0] === "join" &&
        calls[0][1] === "ch-1");
    board.destroy();
}

{
    const calls = [];
    const invite = challenge();
    const client = {
        async list() { return { ok: true, challenges: [] }; },
        async mine() { return { ok: true, challenges: [invite] }; },
        async decline(id) {
            calls.push(id);
            return { ok: true, challenge: invite };
        }
    };
    const { board } = boardWith(client);
    await board.refresh();
    buttonsIn(board.flowEl, "DECLINE")[0].click();
    await tick(); await tick(); await tick();
    check("B7 decline calls the real decline API once",
        calls.length === 1 && calls[0] === "ch-1");
    board.destroy();
}

// ============================================================
section("C. sent/waiting: countdown, cancel, poll to accepted");
// ============================================================
{
    const calls = [];
    let mineRows = [challenge({
        viewerRole: "CREATOR", canJoin: false,
        canCancel: true, canDecline: false
    })];
    const client = {
        async list() { return { ok: true, challenges: [] }; },
        async mine() { return { ok: true, challenges: mineRows }; },
        async cancel(id) {
            calls.push(["cancel", id]);
            return { ok: true, challenge: mineRows[0] };
        }
    };
    const { board, timers } = boardWith(client);
    await board.refresh();
    const text = allText(board.flowEl);
    check("C1 waiting card with sent/waiting/accepted steps",
        text.includes("Challenge sent") &&
        text.includes("Waiting for your friend") &&
        text.includes("Sent") && text.includes("Accepted"));
    check("C2 no faked Seen step (payload has no seen flag)",
        !text.includes("Seen"));
    check("C3 held-stake copy matches the server escrow",
        text.includes("Your stake is held while you wait") &&
        text.includes("comes back in full"));
    check("C4 flow clock runs while waiting", timers.size === 1);

    // The friend accepts server-side; the quiet poll (3 ticks
    // at pollMs 3000) must surface the accepted card with no
    // manual refresh and no Loading flash.
    mineRows = [challenge({
        status: "IN_PROGRESS", viewerRole: "CREATOR",
        canJoin: false, canCancel: false, canDecline: false,
        canEnter: true, slotsFilled: 2,
        viewerMatchId: "match-1", viewerMatchStatus: "WAITING"
    })];
    timers.fire(); timers.fire(); timers.fire();
    await tick(); await tick();
    const after = allText(board.flowEl);
    check("C5 poll lands accepted -> table ready",
        after.includes("Challenge accepted") &&
        after.includes("Your table is ready") &&
        buttonsIn(board.flowEl, "Enter your table").length === 1);
    check("C6 quiet poll never flashed Loading",
        !board.status.textContent.includes("Loading"));
    board.destroy();
    check("C7 destroy stops the flow clock", timers.size === 0);
}

{
    const calls = [];
    const waiting = challenge({
        viewerRole: "CREATOR", canJoin: false,
        canCancel: true, canDecline: false
    });
    const client = {
        async list() { return { ok: true, challenges: [] }; },
        async mine() { return { ok: true, challenges: [waiting] }; },
        async cancel(id) {
            calls.push(id);
            return { ok: true, challenge: waiting };
        }
    };
    const { board } = boardWith(client);
    await board.refresh();
    // RE-BASELINED Step357b: flow button label is "Cancel".
    const cancelBtns = buttonsIn(board.flowEl, "Cancel")
        .filter((b) => b.textContent === "Cancel");
    check("C8a exactly one Cancel button on the waiting card",
        cancelBtns.length === 1);
    cancelBtns[0].click();
    await tick(); await tick(); await tick();
    check("C8 cancel calls the real cancel API once",
        calls.length === 1 && calls[0] === "ch-1");
    board.destroy();
}

// ============================================================
section("D. accepted: enter uses the P0-1 enter path");
// ============================================================
{
    const entered = [];
    const filled = challenge({
        status: "IN_PROGRESS", viewerRole: "PLAYER",
        canJoin: false, canDecline: false, canEnter: true,
        slotsFilled: 2, viewerMatchId: "match-9",
        viewerMatchStatus: "WAITING"
    });
    const client = {
        async list() { return { ok: true, challenges: [] }; },
        async mine() { return { ok: true, challenges: [filled] }; },
        async enter(id) {
            return { ok: true, matchId: "match-9",
                matchStatus: "WAITING", challenge: filled };
        }
    };
    const { board } = boardWith(client, {
        onEnterMatch: (c, matchId, status) =>
            entered.push([c.id, matchId, status])
    });
    await board.refresh();
    buttonsIn(board.flowEl, "Enter your table")[0].click();
    await tick(); await tick(); await tick();
    check("D1 enter hands the server match id to the app",
        entered.length === 1 && entered[0][1] === "match-9" &&
        entered[0][2] === "WAITING");
    board.destroy();
}

// ============================================================
section("E. new challenge summary");
// ============================================================
{
    const client = {
        async list() { return { ok: true, challenges: [] }; },
        async mine() { return { ok: true, challenges: [] }; }
    };
    const { board } = boardWith(client);
    await board.refresh();
    board.venueSelect.value = "sydney";
    board._renderCreateSummary();
    const text = board.createSummary.textContent;
    check("E1 summary: stake, winner gets, held, 10-min expiry",
        text.includes("Stake 2 USDT") &&
        text.includes("winner gets 3.6 USDT") &&
        text.includes("held when you throw it") &&
        text.includes("10 minutes"));
    board.categorySelect.value = "PRACTICE";
    board._renderCreateSummary();
    check("E2 practice summary is free, no prize",
        board.createSummary.textContent.includes("Free practice"));
    board.destroy();
}

// ============================================================
section("F. matchmaking stages");
// ============================================================
{
    const delays = fakeDelays();
    let cancels = 0;
    const mm = new ProtoMatchmaking({
        document: makeDocument(),
        onCancel: () => { cancels += 1; },
        setInterval: () => 1,
        clearInterval: () => {},
        setTimeout: delays.setTimeout,
        clearTimeout: delays.clearTimeout
    });
    mm.setMe({ username: "Me", level: 9, rating: 1400 });
    mm.setStake({
        id: "london", name: "DOWNTOWN LONDON",
        entryFeeUnits: 1 * U, environment: "london"
    }, 2);
    let text = allText(mm.element);
    check("F1 searching stage, honest held-entry copy",
        mm.stage === 0 && mm.titleEl.textContent === "FINDING A PLAYER" &&
        text.includes("is held while you wait") &&
        !text.includes("Nothing is charged"));
    check("F2 cancel live while searching",
        mm.cancelButton.disabled === false);

    mm.setOpponent("Opp***1", 1420, 1400);
    mm.setFound(true);
    text = allText(mm.element);
    check("F3 opponent found stage, entry held tag, cancel off",
        mm.stage === 1 &&
        mm.titleEl.textContent.includes("1v1") &&
        text.includes("Entry held") &&
        mm.cancelButton.disabled === true);
    mm.setFound(true);
    check("F4 duplicate found does not restart the sequence",
        delays.queue.length === 2);

    delays.runNext();
    text = allText(mm.element);
    check("F5 into the pot: real pot, winner gets, coins fly",
        mm.stage === 2 && text.includes("POT") &&
        findByClass(mm.element, "p3d-mm-fly").length === 2);
    delays.runNext();
    text = allText(mm.element);
    check("F6 into the table stage with the full pot shown",
        mm.stage === 3 &&
        text.includes("Into the table") &&
        mm.potEl.textContent.includes("2 USDT"));

    // FOUND_STALL: main3d re-enables cancel + sets status.
    mm.cancelButton.disabled = false;
    mm.setStatus("Your opponent has not connected. " +
        "Cancel to get your entry back.");
    mm._render();
    check("F7 stall status survives stage re-render, cancel back",
        allText(mm.element).includes("has not connected") &&
        mm.cancelButton.disabled === false);
    mm.cancelButton.click();
    check("F8 stall cancel still reaches onCancel", cancels === 1);
    mm.destroy();
}

{
    const delays = fakeDelays();
    const mm = new ProtoMatchmaking({
        document: makeDocument(),
        setInterval: () => 1,
        clearInterval: () => {},
        setTimeout: delays.setTimeout,
        clearTimeout: delays.clearTimeout,
        reducedMotion: true
    });
    mm.setStake({
        id: "london", name: "DOWNTOWN LONDON",
        entryFeeUnits: 1 * U, environment: "london"
    }, 2);
    mm.setOpponent("Opp***1", 1420, 1400);
    mm.setFound(true);
    delays.runNext();
    check("F9 reduced motion: no flying coins, pot lands at once",
        findByClass(mm.element, "p3d-mm-fly").length === 0 &&
        mm.potEl.textContent.includes("2 USDT"));
    check("F10 stage names are the prototype four",
        MATCHMAKING_STAGES.join("|") ===
            "Finding a player|Opponent found|Into the pot|Into the table");
    mm.destroy();
}

// ============================================================
section("G. victory / defeat sequence");
// ============================================================
const ME = "me-1";
const THEM = "op-2";
function side(id, username, before, rating) {
    return {
        id, username, rating, ratingBefore: before,
        ratingDelta: rating - before, xpAwarded: 132, level: 4,
        progression: { xp: 482, level: 4, intoLevel: 82,
            levelSpan: 200, progress: 0.41 }
    };
}
function settled(winnerId, over = {}) {
    return {
        matchId: "m-1", winnerId, settled: true,
        totalPot: 20 * U, winnerStake: 10 * U, loserStake: 10 * U,
        winnerPayout: 18 * U, platformFee: 2 * U,
        progression: {
            winner: side(winnerId, "Winner", 1356, 1372),
            loser: side(winnerId === ME ? THEM : ME, "Loser",
                1374, 1356)
        },
        ...over
    };
}

{
    const delays = fakeDelays();
    const view = new MatchResultView({
        authClient: { userId: ME },
        document: makeDocument(),
        setTimeout: delays.setTimeout,
        clearTimeout: delays.clearTimeout
    });
    view.show(settled(ME));
    const text = allText(view.element);
    check("G1 stage 0: verdict + real prize figures present",
        view.sequenceStage === 0 && text.includes("YOU WON") &&
        text.includes("18 USDT"));
    // RE-BASELINED Step357b: YOU GET 18.00, up +8.00 on
    // the match, prize credited - no invented balance total.
    check("G2 balance pill credits the payout, no invented total",
        text.includes("Prize credited to your balance") &&
        text.includes("YOU GET") &&
        text.includes("18.00 USDT") &&
        text.includes("+8.00 USDT") &&
        !text.includes("Balance now"));
    check("G3 next step from real progression, no fake league",
        text.includes("NEXT STEP") && text.includes("+16") &&
        text.includes("+132") && !text.includes("WEEKLY LEAGUE") &&
        !text.includes("Gold II"));
    delays.runNext();
    check("G4 stage 1 coins-to-balance", view.sequenceStage === 1);
    delays.runNext();
    check("G5 stage 2 next step settled, skip hidden",
        view.sequenceStage === 2 &&
        view.skipButton.style.display === "none");
}

{
    const delays = fakeDelays();
    const view = new MatchResultView({
        authClient: { userId: ME },
        document: makeDocument(),
        setTimeout: delays.setTimeout,
        clearTimeout: delays.clearTimeout
    });
    view.show(settled(ME));
    view.skipButton.click();
    check("G6 skip jumps to the final stage",
        view.sequenceStage === 2);
}

{
    const view = new MatchResultView({
        authClient: { userId: ME },
        document: makeDocument(),
        reducedMotion: true
    });
    view.show(settled(ME));
    check("G7 reduced motion lands on the final stage at once",
        view.sequenceStage === 2 && !view.skipButton);
}

{
    const delays = fakeDelays();
    const view = new MatchResultView({
        authClient: { userId: ME },
        document: makeDocument(),
        setTimeout: delays.setTimeout,
        clearTimeout: delays.clearTimeout
    });
    view.show(settled(THEM));
    const text = allText(view.element);
    // Step421E1 loss verdict names the masked winner
    // ("WIN### WON THIS ONE"), never the raw username.
    check("G8 defeat is calm: final stage, honest loss, no coins",
        view.sequenceStage === 2 &&
        text.includes("WIN### WON THIS ONE") &&
        !text.includes("Winner") &&
        text.includes("Your entry went to the winner") &&
        text.includes("-10.00 USDT") &&
        !text.includes("Prize credited") &&
        delays.queue.length === 0);
}

{
    const view = new MatchResultView({
        authClient: { userId: ME },
        document: makeDocument()
    });
    view.show({ matchId: "m-1", winnerId: ME, settled: false,
        settlementPending: true });
    const text = allText(view.element);
    check("G9 pending card never sequences or shows money",
        view.sequenceStage === null &&
        text.includes("SETTLEMENT PENDING") &&
        !text.includes("18 USDT") && !text.includes("NEXT STEP"));
}

// ============================================================
section("H. source pins");
// ============================================================
{
    const popups = await readFile(
        new URL("../ProtoPopupScreens.js", import.meta.url), "utf8"); // Step 275: bodies moved
    const venues = await readFile(
        new URL("../ProtoVenues.js", import.meta.url), "utf8");
    const newChallenge = await readFile(
        new URL("../NewChallengePage.js", import.meta.url), "utf8");
    check("H1 create page expiry is the real fixed 10 min",
        (newChallenge.match(/Not accepted in 10 minutes\?/g) || []).length === 2 &&
        !/1[1-9] min/.test(newChallenge));
    check("H2 no nothing-charged copy in matchmaking",
        !venues.includes("Nothing is charged until"));
    check("H3 incoming accept/decline wired in the popup",
        popups.includes("Accept for") &&
        popups.includes("Decline challenge"));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exitCode = failed === 0 ? 0 : 1;
