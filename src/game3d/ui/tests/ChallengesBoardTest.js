// ============================================================
// CHALLENGES BOARD
// ============================================================
//
// The lobby's challenge board: open challenges with creator,
// tier, entry, slots filled and time left; a throw-a-challenge
// form; my challenges with result + rematch; and the Global
// Chat hook (onChallengePosted) firing on create/join/rematch.
//
// Run: node src/game3d/ui/tests/ChallengesBoardTest.js
//      npm test -- --filter=ChallengesBoard

import ChallengesBoard, {
    timeLeftText, challengeStatsText
} from "../ChallengesBoard.js";
import {
    makeDocument,
    allText,
    findByClass
} from "./ProgressionUiTestSupport.js";
import { UNITS_PER_USDT as U } from "../../../shared/money.js";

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

const NOW = 1_700_000_000_000;

function openChallenge(overrides = {}) {
    return {
        id: "ch-1",
        creatorId: "alice",
        category: "DUEL",
        tier: "BRONZE",
        entryFeeUnits: 2 * U,
        size: 2,
        status: "OPEN",
        bracket: null,
        championId: null,
        championStreak: 0,
        currentMatchId: null,
        tableReadyAt: null,
        // Expiry is relative to the REAL clock: the board renders
        // time left from Date.now(), so a fixed 2023 timestamp
        // would already read as expired.
        expiresAt: new Date(Date.now() + 9 * 60_000).toISOString(),
        startedAt: null,
        completedAt: null,
        winnerId: null,
        createdAt: new Date(NOW).toISOString(),
        players: [{ userId: "alice", seat: 1, status: "JOINED" }],
        slotsFilled: 1,
        ...overrides
    };
}

function stubClient({ open = [openChallenge()], mine = [],
        stats = undefined } = {}) {
    const calls = [];
    return {
        calls,
        async list() { return { ok: true, challenges: open }; },
        async mine() {
            return { ok: true, challenges: mine, stats };
        },
        async create(body) {
            calls.push(["create", body]);
            return { ok: true,
                challenge: openChallenge({ id: "ch-new" }), started: false };
        },
        async join(id) {
            calls.push(["join", id]);
            return { ok: true,
                challenge: openChallenge({ status: "IN_PROGRESS" }),
                started: true };
        },
        async cancel(id) {
            calls.push(["cancel", id]);
            return { ok: true, challenge: openChallenge({ status: "CANCELLED" }) };
        },
        async rematch(id) {
            calls.push(["rematch", id]);
            return { ok: true, challenge: openChallenge({ id: "ch-rematch" }) };
        }
    };
}

function buttons(board, label) {
    const out = [];
    const walk = (node) => {
        if (node.tagName === "BUTTON" && node.textContent === label) {
            out.push(node);
        }
        for (const child of node.children || []) walk(child);
    };
    walk(board.element);
    return out;
}

console.log("\nCHALLENGES BOARD\n");

section("A. time left");

check("A1 nine minutes reads as minutes",
    timeLeftText(new Date(NOW + 9 * 60_000).toISOString(), NOW) === "09:00 left");
check("A2 under a minute reads as seconds",
    timeLeftText(new Date(NOW + 45_000).toISOString(), NOW) === "00:45 left");
check("A3 expired reads as expiring",
    timeLeftText(new Date(NOW - 1_000).toISOString(), NOW) === "expiring…");

section("B. the board");

{
    const client = stubClient();
    const board = new ChallengesBoard({
        challengeClient: client,
        document: makeDocument()
    });

    check("B1 the board builds", Boolean(board.element));

    await board.refresh();
    const text = allText(board.element);
    check("B2 an open challenge shows its category and tier",
        text.includes("1v1 Duel") && text.includes("BRONZE"));
    check("B3 it shows entry, slots and time left",
        text.includes("2 USDT") && text.includes("1/2") &&
        text.includes("left"));
    check("B4 it offers JOIN", buttons(board, "PLAY").length >= 1);
    check("B5 no client call has been made yet beyond the lists",
        client.calls.length === 0);
}

section("C. join");

{
    const client = stubClient();
    const posted = [];
    const ready = [];
    const board = new ChallengesBoard({
        challengeClient: client,
        document: makeDocument(),
        onChallengePosted: (c) => posted.push(c),
        onMatchReady: (c) => ready.push(c)
    });

    await board.refresh();
    buttons(board, "PLAY")[0].click();
    // The click handler is async: one tick for the join, one
    // for the refresh that follows it.
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));

    check("C1 join calls the client once, with the challenge id",
        client.calls.length === 1 && client.calls[0][0] === "join" &&
        client.calls[0][1] === "ch-1",
        JSON.stringify(client.calls));
    check("C2 the CHAT-HOOK fires with the server challenge",
        posted.length === 1 && posted[0].id === "ch-1");
    check("C3 an auto-started table fires onMatchReady",
        ready.length === 1);
}

section("D. throw a challenge");

{
    const client = stubClient({ open: [], mine: [] });
    const posted = [];
    const board = new ChallengesBoard({
        challengeClient: client,
        document: makeDocument(),
        onChallengePosted: (c) => posted.push(c)
    });

    await board.refresh();
    check("D1 an empty board says so",
        allText(board.element).includes("No open challenges"));

    board.categorySelect.value = "BRACKET";
    board.venueSelect.value = "lisbon";
    board.sizeSelect.value = "8";
    board.createButton.click();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));

    check("D2 create sends the table, its entry and the bracket size",
        client.calls.length === 1 &&
        client.calls[0][0] === "create" &&
        client.calls[0][1].category === "BRACKET" &&
        client.calls[0][1].venueId === "lisbon" &&
        client.calls[0][1].entryFeeUnits === 4 * U &&
        client.calls[0][1].size === 8,
        JSON.stringify(client.calls));
    check("D3 the CHAT-HOOK fires for the thrown challenge",
        posted.length === 1 && posted[0].id === "ch-new");
}

section("E. my challenges: result and rematch");

{
    const done = openChallenge({
        id: "ch-done", status: "COMPLETED", winnerId: "alice-wins-0001",
        slotsFilled: 2
    });
    const client = stubClient({ open: [], mine: [done] });
    const board = new ChallengesBoard({
        challengeClient: client,
        document: makeDocument()
    });

    await board.refresh();
    check("E1 a finished challenge offers REMATCH, not JOIN",
        buttons(board, "REMATCH").length === 1 &&
        buttons(board, "PLAY").length === 0);
    check("E2 the result names the winner (short id, not a wallet)",
        allText(board.element).includes("alice-wi"));

    buttons(board, "REMATCH")[0].click();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    check("E3 rematch calls the client with the old challenge id",
        client.calls.some(([name, id]) =>
            name === "rematch" && id === "ch-done"),
        JSON.stringify(client.calls));
}

section("F. no client, no crash");

{
    const board = new ChallengesBoard({ document: makeDocument() });
    const result = await board.refresh();
    check("F1 refresh without a client reports NO_CLIENT",
        result.ok === false && result.reason === "NO_CLIENT");
}

section("G. arrive from a friend (2026-12-14; private Wave 6)");

{
    const client = stubClient();
    const board = new ChallengesBoard({
        challengeClient: client, document: makeDocument()
    });
    board.categorySelect.value = "KING";
    board.openForFriend("OnlineOlly", "olly-id");

    check("G1 compose is set to DUEL naming the friend",
        board.categorySelect.value === "DUEL" &&
        allText(board.element).includes("Challenging OnlineOlly"));
    check("G2 the note is honest: private, only the friend joins",
        allText(board.element).includes("private") &&
        allText(board.element).includes("only OnlineOlly can"));
    check("G3 arriving posts nothing",
        client.calls.length === 0);

    await board.refresh();
    check("G4 the note survives a refresh",
        allText(board.element).includes("Challenging OnlineOlly"));
}

section("H. loading clears (2026-12-15 live sweep)");

{
    // Deferred lists: the placeholder is up mid-refresh and
    // must be gone once the (empty) lists land - the live bug
    // was "Loading challenges…" sitting above loaded lists.
    let release;
    const gate = new Promise((r) => { release = r; });
    const client = {
        async list() { await gate; return { ok: true, challenges: [] }; },
        async mine() { await gate; return { ok: true, challenges: [] }; }
    };
    const board = new ChallengesBoard({
        challengeClient: client, document: makeDocument()
    });
    const pending = board.refresh();
    check("H1 loading shows while the lists are in flight",
        board.status.textContent === "Loading challenges…");
    release();
    await pending;
    check("H2 loading clears on empty success",
        board.status.textContent === "" &&
        allText(board.element).includes("No open challenges") &&
        !allText(board.element).includes("Loading challenges"));
}

{
    const board = new ChallengesBoard({
        challengeClient: stubClient(), document: makeDocument()
    });
    await board.refresh();
    check("H3 loading clears on non-empty success",
        board.status.textContent === "");
    // An action message is not the placeholder: a re-render
    // must not erase it.
    board.setStatus("Could not join: FULL");
    board._render();
    check("H4 an action message survives a re-render",
        board.status.textContent === "Could not join: FULL");
}

{
    const refused = new ChallengesBoard({
        challengeClient: {
            async list() { return { ok: false, reason: "NETWORK" }; },
            async mine() { return { ok: false, reason: "NETWORK" }; }
        },
        document: makeDocument()
    });
    const r1 = await refused.refresh();
    // Step345 item9 (2026-12-23): pin updated - the status
    // line now maps the reason code to a plain sentence and
    // never shows the raw code.
    check("H5 loading clears into the error on refusal",
        r1.ok === false &&
        refused.status.textContent ===
            "Could not reach the server. Check your " +
            "connection and try again.");

    const thrown = new ChallengesBoard({
        challengeClient: {
            async list() { throw new Error("boom"); },
            async mine() { throw new Error("boom"); }
        },
        document: makeDocument()
    });
    const r2 = await thrown.refresh();
    check("H6 loading clears into the error even if the client throws",
        r2.ok === false && thrown.state === "error" &&
        !thrown.status.textContent.includes("Loading"));
}

section("I. private compose + invitee card (Wave 6)");

{
    const client = stubClient({ open: [], mine: [] });
    const board = new ChallengesBoard({
        challengeClient: client, document: makeDocument()
    });
    await board.refresh();
    board.openForFriend("OnlineOlly", "olly-id");
    board.venueSelect.value = "tokyo";
    board.createButton.click();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    check("I1 throw sends the invited friend id",
        client.calls.length === 1 &&
        client.calls[0][1].invitedUserId === "olly-id" &&
        client.calls[0][1].category === "DUEL" &&
        client.calls[0][1].venueId === "tokyo" &&
        client.calls[0][1].entryFeeUnits === 8 * U,
        JSON.stringify(client.calls));
    check("I2 invite cleared after a successful throw",
        board.pendingInvite === null);
}

{
    // Invitee's MY CHALLENGES card: JOIN + DECLINE, no CANCEL.
    const invite = openChallenge({
        id: "ch-private", isPrivate: true, invitedUserId: "me",
        viewerRole: "INVITEE", canJoin: true,
        canCancel: false, canDecline: true
    });
    const calls = [];
    const client = {
        async list() { return { ok: true, challenges: [] }; },
        async mine() { return { ok: true, challenges: [invite] }; },
        async decline(id) {
            calls.push(id);
            return { ok: true, challenge: invite };
        }
    };
    const board = new ChallengesBoard({
        challengeClient: client, document: makeDocument()
    });
    await board.refresh();
    check("I3 invitee card is labelled PRIVATE + invited",
        allText(board.element).includes("PRIVATE") &&
        allText(board.element).includes("you are invited"));
    check("I4 invitee gets JOIN and DECLINE, never CANCEL",
        buttons(board, "PLAY").length >= 1 &&
        buttons(board, "DECLINE").length >= 1 &&
        buttons(board, "CANCEL").length === 0);
    buttons(board, "DECLINE")[0].click();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    check("I5 DECLINE calls the client with the challenge id",
        calls.length === 1 && calls[0] === "ch-private");
}

section("J. ENTER TABLE on a filled challenge (P0-1)");

{
    const filled = openChallenge({
        id: "ch-filled", status: "IN_PROGRESS", slotsFilled: 2,
        currentMatchId: "match-9", viewerMatchId: "match-9",
        viewerMatchStatus: "WAITING", canEnter: true,
        canJoin: false, canCancel: false,
        players: [
            { userId: "alice", seat: 1, status: "JOINED" },
            { userId: "me", seat: 2, status: "JOINED" }]
    });
    const calls = [];
    const entered = [];
    const client = {
        async list() { return { ok: true, challenges: [] }; },
        async mine() { return { ok: true, challenges: [filled] }; },
        async enter(id) {
            calls.push(id);
            return { ok: true, matchId: "match-9",
                matchStatus: "WAITING", challenge: filled };
        }
    };
    const board = new ChallengesBoard({
        challengeClient: client, document: makeDocument(),
        onEnterMatch: (challenge, matchId, matchStatus) =>
            entered.push([challenge.id, matchId, matchStatus])
    });
    await board.refresh();
    check("J1 filled challenge offers ENTER TABLE, not JOIN",
        buttons(board, "ENTER TABLE").length === 1 &&
        buttons(board, "PLAY").length === 0);
    buttons(board, "ENTER TABLE")[0].click();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    check("J2 ENTER calls the enter endpoint once",
        calls.length === 1 && calls[0] === "ch-filled");
    check("J3 onEnterMatch receives the server match id to ready",
        entered.length === 1 && entered[0][1] === "match-9" &&
        entered[0][2] === "WAITING",
        JSON.stringify(entered));
}

section("K. challenge record + WON/LOST (plan P4, Step 178)");

{
    // Server shape (ChallengeService.getChallengeStats):
    // played/wins/losses/winRate/currentStreak/bestStreak,
    // per-row result WON/LOST/null on getMine() rows.
    const won = openChallenge({
        id: "ch-won", status: "COMPLETED", slotsFilled: 2,
        winnerId: "me-00000001", result: "WON"
    });
    const lost = openChallenge({
        id: "ch-lost", status: "COMPLETED", slotsFilled: 2,
        winnerId: "them-000001", result: "LOST"
    });
    const live = openChallenge({
        id: "ch-live", status: "OPEN", result: null
    });
    const client = stubClient({
        open: [], mine: [won, lost, live],
        stats: { played: 7, wins: 5, losses: 2, winRate: 71,
            currentStreak: 3, bestStreak: 4 }
    });
    const board = new ChallengesBoard({
        challengeClient: client, document: makeDocument()
    });
    await board.refresh();
    const text = allText(board.element);
    check("K1 the record line shows every server figure",
        text.includes("Your challenge record: Played 7") &&
        text.includes("Won 5") && text.includes("Lost 2") &&
        text.includes("Win rate 71%") &&
        text.includes("Current streak 3") &&
        text.includes("Best streak 4"), text.slice(0, 400));
    check("K2 WON and LOST rows are marked, live row is not",
        findByClass(board.element, "p3d-chal__result").length === 2 &&
        text.includes("WON") && text.includes("LOST"));
    check("K3 REMATCH still offered on both finished rows",
        buttons(board, "REMATCH").length === 2);
}

{
    // New player: zero stats, no NaN%, no misleading 0%.
    const client = stubClient({
        open: [], mine: [],
        stats: { played: 0, wins: 0, losses: 0, winRate: 0,
            currentStreak: 0, bestStreak: 0 }
    });
    const board = new ChallengesBoard({
        challengeClient: client, document: makeDocument()
    });
    await board.refresh();
    const text = allText(board.element);
    check("K4 zero record reads plainly, never NaN or 0%",
        text.includes("no completed challenges yet") &&
        !text.includes("NaN") && !text.includes("Win rate"));
}

{
    // Missing stats entirely (older payload): board as before.
    const board = new ChallengesBoard({
        challengeClient: stubClient({ open: [], mine: [] }),
        document: makeDocument()
    });
    await board.refresh();
    check("K5 missing stats renders no record line, no crash",
        !allText(board.element).includes("Your challenge record") &&
        board.mineStatsEl.textContent === "");
    check("K6 formatter tolerates absent/garbage stats",
        challengeStatsText(undefined) === "" &&
        challengeStatsText(null) === "" &&
        challengeStatsText("7") === "" &&
        challengeStatsText({}) === "" &&
        challengeStatsText({ played: "7" }) === "" &&
        challengeStatsText({ played: -1 }) === "");
    check("K7 a missing winRate is omitted, not recomputed/NaN",
        challengeStatsText({ played: 2, wins: 1, losses: 1 }) ===
            "Your challenge record: Played 2 \u00b7 Won 1 \u00b7 Lost 1");
}

{
    // Adversarial payload: extra fields must never render,
    // and a non-allowlisted result literal shows nothing.
    const evil = openChallenge({
        id: "ch-evil", status: "COMPLETED", slotsFilled: 2,
        result: "hiddenPoint=4242",
        hiddenPoint: 4242, skillPoint: 4242,
        walletBalanceUnits: 987654321
    });
    const client = stubClient({
        open: [openChallenge({ id: "ch-open", result: "WON" })],
        mine: [evil],
        stats: { played: 1, wins: 1, losses: 0, winRate: 100,
            currentStreak: 1, bestStreak: 1,
            hiddenPoint: 4242, skillPoint: 4242,
            balanceUnits: 987654321,
            note: "<img src=x onerror=alert(1)>" }
    });
    const board = new ChallengesBoard({
        challengeClient: client, document: makeDocument()
    });
    await board.refresh();
    const text = allText(board.element);
    check("K8 hidden point / wallet extras never render",
        !text.includes("4242") && !text.includes("987654321") &&
        !text.includes("hiddenPoint") && !text.includes("onerror"));
    check("K9 only allowlisted WON/LOST on MY rows render",
        findByClass(board.element, "p3d-chal__result").length === 0);
    check("K10 the honest figures still show beside the extras",
        text.includes("Played 1") && text.includes("Win rate 100%"));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
