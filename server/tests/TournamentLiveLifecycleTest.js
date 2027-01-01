// ============================================================
// TOURNAMENT LIVE LIFECYCLE
// ============================================================
//
// Step 6D wired three things that previously existed but were
// never invoked: settlement -> advancement, the final ->
// finalisation, and a reaper that refunds tournaments which
// never fill. This suite covers that wiring.
//
// The bracket engine is pure, so sections A-C simulate whole
// tournaments with no database. The wiring itself is asserted
// structurally, because the alternative - claiming a socket
// funnel works without ever running it - would be worse than
// saying plainly that it is unverified.
//
// Everything that needs PostgreSQL is skipped and reported as
// SKIPPED. None of it is described as passing.
//
// Run: node server/tests/TournamentLiveLifecycleTest.js

// CP534T: FIRST. TournamentService and EscrowService reach
// config/database.js, which builds the application Pool on import.
// Severing it here means that Pool can never reach .env's server;
// the live section below uses a scratch database instead.
import "./support/severApplicationDatabase.js";
import { openLiveScratch } from "./support/liveScratch.js";

// P1F-66 (I20): imports nothing from the application - the service
// and the scratch db are passed in - so it cannot undo the sever.
import {
    seedTournament,
    makeUser,
    readWallet,
    countLedger,
    FIXTURE_ENTRY_FEE,
    FIXTURE_START_BALANCE
} from "./support/tournamentFixtures.js";

import { readFile } from "node:fs/promises";

import TournamentService, {
    EXPIRABLE_STATUSES,
    EXPIRY_GRACE_MS,
    STARTABLE_STATUSES
} from "../services/TournamentService.js";

import {
    createBracket, advance, playableMatches, isComplete, standings
} from "../../src/tournament/TournamentBracket.js";

import { distribute, isConserved }
    from "../../src/tournament/TournamentPrizes.js";

import { UNITS_PER_USDT } from "../../src/shared/money.js";

let passed = 0;
let failed = 0;
let skipped = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function skip(name, reason) {
    skipped += 1;
    console.log(`  SKIP  ${name}  ${reason}`);
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const read = (rel) =>
    readFile(new URL(rel, import.meta.url), "utf8")
        .catch(() => "");

const executable = (src) => src
    .split("\n")
    .filter((l) => {
        const t = l.trim();
        return !(t.startsWith("//") || t.startsWith("*") ||
            t.startsWith("/*") || t.startsWith("--"));
    })
    .join("\n");

const usdt = (n) => n * UNITS_PER_USDT;

const players = (n) =>
    Array.from({ length: n }, (_, i) => `p${i + 1}`);

console.log("\nTOURNAMENT LIVE LIFECYCLE\n");

// ============================================================
section("A. 4, 8 and 16 player tournaments run to a champion");
// ============================================================

for (const size of [4, 8, 16]) {

    let b = createBracket(players(size));

    let matchesPlayed = 0;

    // Play strictly round by round, so a round can only start
    // once its predecessor is fully resolved.
    while (!isComplete(b)) {

        const ready = playableMatches(b);

        check(`A1 size ${size}: a round is ready`, ready.length > 0);

        for (const node of ready) {
            b = advance(b, node.id, node.playerA);
            matchesPlayed += 1;
        }

    }

    check(`A2 size ${size}: exactly ${size - 1} matches`,
        matchesPlayed === size - 1, String(matchesPlayed));

    check(`A3 size ${size}: a champion exists`,
        typeof b.championId === "string");

    check(`A4 size ${size}: champion persisted in the bracket`,
        b.championId === "p1");

    // The pool the tournament would pay out.
    const pool = usdt(2) * size;

    const result = distribute({
        poolUnits: pool,
        bracketSize: size,
        standings: standings(b)
    });

    check(`A5 size ${size}: prize conservation exact`,
        isConserved(result), `${result.distributedUnits}/${pool}`);

    check(`A6 size ${size}: no payout exceeds the pool`,
        result.payouts.every((p) => p.amount <= pool));

    check(`A7 size ${size}: every payee reached the podium`,
        result.payouts.every((p) => p.placement <= 3));

}

// ============================================================
section("B. rounds advance only when both feeders resolve");
// ============================================================

{
    let b = createBracket(players(8));

    b = advance(b, "r1m0", "p1");

    check("B1 one quarter-final does not open the semi",
        !playableMatches(b).some((m) => m.round === 2));

    b = advance(b, "r1m1", "p4");

    check("B2 both feeders open exactly one semi",
        playableMatches(b).filter((m) => m.round === 2)
            .length === 1);

    b = advance(b, "r1m2", "p2");
    b = advance(b, "r1m3", "p3");

    check("B3 the other semi opens too",
        playableMatches(b).filter((m) => m.round === 2)
            .length === 2);

    b = advance(b, "r2m0", "p1");

    check("B4 one semi does not open the final",
        !playableMatches(b).some((m) => m.round === 3));

    check("B5 and no champion exists yet",
        isComplete(b) === false);

    b = advance(b, "r2m1", "p2");

    check("B6 both semis open the final",
        playableMatches(b).some((m) => m.round === 3));

    b = advance(b, "r3m0", "p1");

    check("B7 only the final produces the champion",
        isComplete(b) && b.championId === "p1");
}

// ============================================================
section("C. duplicate resolution is impossible");
// ============================================================

{
    let b = createBracket(players(4));

    b = advance(b, "r1m0", "p1");

    let threw = false;

    try {
        advance(b, "r1m0", "p1");
    } catch {
        threw = true;
    }

    check("C1 the same node cannot resolve twice", threw);

    check("C2 the bracket is unchanged by the refusal",
        b.matches.filter((m) => m.resolved).length === 1);

    // The winner of a resolved node cannot be changed.
    let swapped = false;

    try {
        advance(b, "r1m0", "p4");
    } catch {
        swapped = true;
    }

    check("C3 nor can its winner be swapped", swapped);
}

// ============================================================
section("D. settlement is wired to advancement");
// ============================================================

{
    const server = executable(await read("../server.js"));

    check("D1 the tournament branch is handled",
        /outcome\.status === "TOURNAMENT_ADVANCE"/.test(server));

    check("D2 it calls the tournament layer",
        /advanceTournament\(matchId, outcome\)/.test(server));

    check("D3 advancement takes ONLY the match id",
        /recordMatchResult\(matchId\)/.test(server));

    // The whole point: no winner crosses this boundary.
    check("D4 no winner is passed to advancement",
        !/recordMatchResult\([^)]*winner/i.test(server));

    check("D5 no prize is passed to finalisation",
        !/finalize\([^)]*(prize|amount|payout)/i.test(server));

    check("D6 no standings are passed to finalisation",
        !/finalize\([^)]*standings/i.test(server));

    check("D7 finalisation takes only the tournament id",
        /\.finalize\(advanced\.tournamentId\)/.test(server));

    check("D8 finalisation runs only when the bracket completes",
        /if \(!advanced\.tournamentComplete\)[\s\S]{0,80}return null/
            .test(server));

    check("D9 an already-advanced match does nothing more",
        /advanced\.alreadyAdvanced[\s\S]{0,200}return null/
            .test(server));

    check("D10 a bracket match reports no pot",
        /status: "TOURNAMENT_ADVANCE"[\s\S]{0,200}totalPot: 0/
            .test(server));

    // The single funnel.
    check("D11 there is exactly one advancement trigger",
        (server.match(/advanceTournament\(/g) || []).length === 3,
        "one definition, two settlement call sites");

    check("D12 advancement failure does not break settlement",
        /catch[\s\S]{0,300}advancement failed for match/
            .test(server));

    check("D13 no socket event can advance a bracket directly",
        !/socket\.on\([^)]*tournament[\s\S]{0,200}recordMatchResult/i
            .test(server));
}

// ============================================================
section("E. finalisation accepts no standings");
// ============================================================

{
    const service = executable(
        await read("../services/TournamentService.js"));

    // The Step 6C trust boundary, removed.
    check("E1 finalize takes no standings parameter",
        /static async finalize\(tournamentId, \{\s*db = pool\s*\} = \{\}\)/
            .test(service));

    check("E2 standings are derived from the persisted bracket",
        /const standingsTable = standings\(bracket\)/
            .test(service));

    check("E3 the bracket is read under the tournament lock",
        /FROM tournaments[\s\S]{0,120}FOR UPDATE[\s\S]{0,2000}tournament\.bracket/
            .test(service));

    check("E4 an unresolved final cannot be paid out",
        /!isComplete\(bracket\)[\s\S]{0,200}FINAL_NOT_RESOLVED/
            .test(service));

    check("E5 a tournament with no bracket cannot be paid out",
        /!tournament\.bracket[\s\S]{0,200}NO_BRACKET/.test(service));

    check("E6 conservation is verified before any wallet moves",
        service.indexOf("isConserved(distribution)") <
        service.indexOf("EscrowService.releaseAmount"));

    check("E7 the champion comes from the derived standings",
        /standingsTable\.find\([\s\S]{0,60}placement === 1/
            .test(service));

    check("E8 a second finalisation pays nobody",
        /alreadyFinalized: true/.test(service));
}

// ============================================================
section("F. expiration refunds unfilled tournaments");
// ============================================================

{
    const service = executable(
        await read("../services/TournamentService.js"));

    const server = executable(await read("../server.js"));

    check("F1 the reaper exists",
        /static async reapExpiredTournaments/.test(service));

    check("F2 only unstarted tournaments are candidates",
        /AND bracket IS NULL/.test(service));

    check("F3 only open statuses expire",
        EXPIRABLE_STATUSES.includes("REGISTRATION") &&
        !EXPIRABLE_STATUSES.includes("FULL") &&
        !EXPIRABLE_STATUSES.includes("IN_PROGRESS") &&
        !EXPIRABLE_STATUSES.includes("FINISHED"));

    check("F4 a full tournament is never refunded",
        !EXPIRABLE_STATUSES.includes("FULL") &&
        STARTABLE_STATUSES.includes("FULL"));

    check("F5 a grace period applies",
        EXPIRY_GRACE_MS > 0 &&
        /registration_closes_at < NOW\(\)/.test(service));

    // The race safety: the sweep does no work itself.
    check("F6 the sweep delegates to cancel()",
        /reapExpiredTournaments[\s\S]{0,1400}TournamentService\.cancel\(/
            .test(service));

    check("F7 cancel re-checks under FOR UPDATE",
        /static async cancel[\s\S]{0,600}FROM tournaments[\s\S]{0,120}FOR UPDATE/
            .test(service));

    check("F8 one bad tournament does not stop the sweep",
        /reapExpiredTournaments[\s\S]{0,1600}catch[\s\S]{0,200}expiry failed/
            .test(service));

    check("F9 the sweep is bounded",
        /LIMIT 20/.test(service));

    // No second scheduler.
    check("F10 it runs on the existing reaper timer",
        /reapExpiredTournaments\(\)/.test(server));

    // Three intervals already existed before this step - the
    // matchmaking reaper, the bot-fill sweeper (deliberate,
    // 13 Dec 2026, WORKER.BOT_FILL) and the abandonment sweep.
    // The property is that tournament expiry added NEITHER a
    // fourth timer nor a scheduler of its own; it rides the
    // matchmaking one.
    // ---- RE-BASELINED 2026-12-13 (bot-fill sweeper): the
    // count was two; the bot-fill sweeper made it three. ----
    // ---- RE-BASELINED 2026-12-31 (disclosed House Computer paid
    // fallback): houseFallbackTimer (10s offer + knockout fill) and
    // houseBotPlayTimer (authoritative bot turns) made it five.
    // Tournament expiry still creates NO interval of its own. ----
    check("F11 no new interval was created",
        (server.match(/setInterval\(/g) || []).length === 5 &&
        !/tournamentTimer|tournamentInterval/i.test(server),
        String((server.match(/setInterval\(/g) || []).length));

    check("F11b the two timers are the pre-existing ones",
        /reaperTimer = setInterval/.test(server) &&
        /abandonmentTimer = setInterval/.test(server));

    check("F11c no tournament timer exists",
        !/tournamentTimer|tournamentInterval/i.test(server));

    check("F12 a tournament failure does not stop the match sweep",
        /tournament\] reaper[\s\S]{0,80}crashed/.test(server));
}

// ============================================================
section("G. the socket payload carries identity only");
// ============================================================

{
    const server = executable(await read("../server.js"));

    check("G1 next matches are announced",
        /tournament:matchReady/.test(server));

    check("G2 completion is announced",
        /tournament:finished/.test(server));

    // Identity, not money.
    const readyBlock = server.slice(
        server.indexOf("tournament:matchReady"),
        server.indexOf("tournament:matchReady") + 400);

    check("G3 the ready event carries no money",
        !/pool|prize|amount|balance|escrow|fee/i.test(readyBlock),
        readyBlock.slice(0, 120));

    check("G4 the ready event carries no wallet state",
        !/available_balance|locked_balance/.test(readyBlock));

    check("G5 both players are named",
        /players: \[next\.playerA, next\.playerB\]/.test(server));

    const finishBlock = server.slice(
        server.indexOf("tournament:finished"),
        server.indexOf("tournament:finished") + 300);

    check("G6 the finish event reports server-computed payouts",
        /payouts: result\.payouts/.test(finishBlock));

    check("G7 and no escrow internals",
        !/escrow|released_amount/i.test(finishBlock));
}

// ============================================================
section("H. no parallel systems were introduced");
// ============================================================

{
    const all = [
        await read("../server.js"),
        await read("../services/TournamentService.js"),
        await read("../routes/tournament.routes.js")
    ].join("\n");

    for (const forbidden of [
        "TournamentWallet", "TournamentBalance",
        "TournamentMoneyService", "TournamentPoolState",
        "TournamentMatchService", "TournamentPhysics",
        "TournamentScheduler", "TournamentReaper"
    ]) {

        check(`H1 no ${forbidden}`,
            !new RegExp(forbidden, "i").test(all));

    }

    const service = executable(
        await read("../services/TournamentService.js"));

    check("H2 matches come from the existing MatchService",
        /MatchService\.createMatch/.test(service));

    check("H3 joinPaidMatch is never called for a bracket match",
        !/joinPaidMatch/.test(service));

    check("H4 no escrow is created for a bracket match",
        !/start\([\s\S]{0,4000}INSERT INTO escrows/.test(service));

    check("H5 settlement is not reimplemented",
        !/releaseToWinner/.test(service));
}

// ============================================================
section("I. live database behaviour");
// ============================================================

// CP534T: only ever a scratch database on the verified disposable
// server (support/liveScratch.js) - never the application pool,
// which this suite severed at import. Without the opt-in and
// TEST_DB_* this is null and every case below is SKIPPED.
const live = await openLiveScratch();
const db = live ? live.db : null;

const DB_CASES = [
    "I1  4-player tournament runs end to end",
    "I2  8-player tournament runs end to end",
    "I3  16-player tournament runs end to end",
    "I4  first-round settlement advances the bracket",
    "I5  a semi-final waits for its partner",
    "I6  the final triggers finalisation once",
    "I7  the champion is persisted",
    "I8  prize conservation against the real pool",
    "I9  a duplicate game-over advances nothing",
    "I10 concurrent game-overs advance once",
    "I11 a duplicate finalisation pays nobody",
    "I12 concurrent finalisations pay once",
    "I13 an abandoned tournament match advances the bracket",
    "I14 abandonment moves no tournament escrow",
    "I15 an abandonment/game-over race resolves once",
    "I16 cancellation refunds every player once",
    "I17 expiration refunds every player once",
    "I18 expiration cannot race registration",
    "I19 expiration cannot race start",
    "I20 a failed payout rolls back every payout",
    "I21 an eliminated player is refused a match",
    "I22 a foreign tournament match is refused",
    "I23 a tournament match has entry_fee = 0",
    "I24 a tournament match has zero escrow rows",
    "I25 existing 1v1 settlement is unchanged"
];

try {

    if (!db) {

        for (const name of DB_CASES) {
            skip(name, "requires PostgreSQL");
        }

    } else {

        // Argument guards need no fixtures.
        const missing = await TournamentService.recordMatchResult(
            "00000000-0000-4000-8000-000000000000", { db });

        check("I0 an unknown match advances nothing",
            missing.success === false, JSON.stringify(missing));

        const noFinal = await TournamentService.finalize(
            "00000000-0000-4000-8000-000000000000", { db });

        check("I0b an unknown tournament pays nobody",
            noFinal.success === false);

        // ---- I20 (P1F-66): a failed payout rolls back every payout ----
        //
        // finalize() pays each placing, in placement order, on ONE
        // client: releaseAmount() segments (wallet credit, payer debit,
        // escrow release) with the ledger deferred, then ONE
        // TOURNAMENT_PRIZE insert per placing, then the FINISHED and
        // CHAMPION updates, then COMMIT. In a 4-player 2,000,000 cup
        // the champion's 7,200,000 (the whole net pool, winner takes
        // all, decided 2026-12-06) spans three escrows and part of a
        // fourth; the 800,000 platform fee is swept after the prizes.
        //
        // The failure is injected through the service's existing
        // { db } seam - a Proxy over a REAL pooled client - at the
        // (only) prize-ledger insert: the champion is fully credited
        // through the escrow releases but not yet recorded, three
        // escrows SETTLED and the fourth part-released, no prize row
        // exists yet. The uncommitted state is read on that same
        // client, then a sentinel with no SQLSTATE is thrown, so
        // finalize() forwards ROLLBACK and rethrows it. Every
        // post-condition is a FRESH read through the plain scratch
        // pool. Money is compared as BIGINT strings / BigInt.
        //
        // Re-baselined 2026-12-13 (winner takes all, decided
        // 2026-12-06): the old case injected at the SECOND prize
        // insert - the runner-up's - which no longer exists.
        //
        // The bracket is completed the C1/C2 way: the scratch match row
        // is written FINISHED with its winner_id and the real
        // recordMatchResult runs. No settlement function is called.

        const I20_FEE = String(FIXTURE_ENTRY_FEE);
        const I20_POOL = "8000000";
        const I20_PLATFORM_FEE = "800000";
        const I20_NET_POOL = "7200000";
        const I20_CHAMPION_PRIZE = "7200000";
        const I20_RUNNER_UP_PRIZE = "0";

        const i20BracketOf = async (tournamentId) => {
            const r = (await db.query(
                `SELECT status, bracket FROM tournaments WHERE id = $1`,
                [tournamentId])).rows[0];
            const bracket = r && typeof r.bracket === "string"
                ? JSON.parse(r.bracket) : (r ? r.bracket : null);
            return { status: r ? r.status : null, bracket };
        };

        const i20Finish = async (tournamentId, matchId, winnerId) => {
            const written = await db.query(
                `UPDATE matches
                 SET status = 'FINISHED', winner_id = $2
                 WHERE id = $1 AND tournament_id = $3`,
                [matchId, winnerId, tournamentId]);
            if (written.rowCount !== 1) {
                throw new Error(`i20Finish: no tournament match ${matchId}`);
            }
            const advanced = await TournamentService.recordMatchResult(
                matchId, { db });
            if (!advanced || advanced.success !== true ||
                advanced.alreadyAdvanced !== false) {
                throw new Error("i20Finish: advancement failed: " +
                    JSON.stringify(advanced));
            }
            return advanced;
        };

        // Plays the persisted bracket to completion, playerA winning
        // every node, and reports the champion and runner-up.
        const i20PlayToCompletion = async (tournamentId) => {

            for (let round = 0; round < 4; round += 1) {

                const { bracket } = await i20BracketOf(tournamentId);

                if (bracket && bracket.championId) {
                    break;
                }

                const open = (await db.query(
                    `SELECT id, tournament_match_id FROM matches
                     WHERE tournament_id = $1 AND status <> 'FINISHED'
                     ORDER BY tournament_match_id`,
                    [tournamentId])).rows;

                if (open.length === 0) {
                    throw new Error("i20PlayToCompletion: no open match " +
                        "but no champion");
                }

                for (const row of open) {
                    const node = bracket.matches.find(
                        (m) => m.id === row.tournament_match_id);
                    if (!node || !node.playerA || !node.playerB) {
                        throw new Error("i20PlayToCompletion: node not " +
                            `playable: ${row.tournament_match_id}`);
                    }
                    await i20Finish(tournamentId, row.id, node.playerA);
                }

            }

            const { bracket } = await i20BracketOf(tournamentId);

            if (!bracket || !bracket.championId) {
                throw new Error("i20PlayToCompletion: no champion");
            }

            const finalNode = bracket.matches.find(
                (m) => m.nextMatchId === null);

            return {
                championId: String(bracket.championId),
                runnerUpId: String(finalNode.winner === finalNode.playerA
                    ? finalNode.playerB : finalNode.playerA)
            };

        };

        // The complete normalised state, read through any queryable
        // (the plain pool, or the in-transaction client).
        const i20Snapshot = async (q, tournamentId, players) => {

            const t = (await q.query(
                `SELECT status, bracket FROM tournaments WHERE id = $1`,
                [tournamentId])).rows[0];

            const bracket = t && typeof t.bracket === "string"
                ? JSON.parse(t.bracket) : (t ? t.bracket : null);

            const wallets = [];
            for (const p of players) {
                const w = (await q.query(
                    `SELECT available_balance, locked_balance
                     FROM wallets WHERE user_id = $1`,
                    [p.id])).rows[0];
                wallets.push({
                    userId: String(p.id),
                    available: String(w.available_balance),
                    locked: String(w.locked_balance)
                });
            }

            const escrows = (await q.query(
                `SELECT id, user_id, amount, released_amount, status,
                        match_id
                 FROM escrows WHERE tournament_id = $1 ORDER BY id`,
                [tournamentId])).rows.map((e) => ({
                id: String(e.id),
                userId: String(e.user_id),
                amount: String(e.amount),
                released: String(e.released_amount),
                status: e.status,
                matchId: e.match_id === null ? null : String(e.match_id)
            }));

            const ledger = (await q.query(
                `SELECT id, user_id, type, amount, reference_id,
                        balance_before, balance_after
                 FROM wallet_transactions WHERE reference_id = $1
                 ORDER BY type, user_id::text, amount, id::text`,
                [tournamentId])).rows.map((r) => ({
                id: String(r.id),
                userId: String(r.user_id),
                type: String(r.type),
                amount: String(r.amount),
                referenceId: r.reference_id === null
                    ? null : String(r.reference_id),
                balanceBefore: r.balance_before === null
                    ? null : String(r.balance_before),
                balanceAfter: r.balance_after === null
                    ? null : String(r.balance_after)
            }));

            const playerStatuses = (await q.query(
                `SELECT user_id, status FROM tournament_players
                 WHERE tournament_id = $1 ORDER BY user_id::text`,
                [tournamentId])).rows.map((r) => ({
                userId: String(r.user_id),
                status: r.status
            }));

            return {
                status: t ? t.status : null,
                championId: bracket && bracket.championId != null
                    ? String(bracket.championId) : null,
                wallets,
                escrows,
                ledger,
                playerStatuses
            };

        };

        const i20SameRows = (a, b, keys) =>
            a.length === b.length &&
            a.every((row, i) => keys.every((k) => row[k] === b[i][k]));

        const I20_LEDGER_KEYS = ["id", "userId", "type", "amount",
            "referenceId", "balanceBefore", "balanceAfter"];

        const i20SameSnapshot = (a, b) =>
            a.status === b.status &&
            a.championId === b.championId &&
            i20SameRows(a.wallets, b.wallets,
                ["userId", "available", "locked"]) &&
            i20SameRows(a.escrows, b.escrows,
                ["id", "userId", "amount", "released", "status",
                    "matchId"]) &&
            i20SameRows(a.ledger, b.ledger, I20_LEDGER_KEYS) &&
            i20SameRows(a.playerStatuses, b.playerStatuses,
                ["userId", "status"]);

        const i20OfType = (snapshot, type) =>
            snapshot.ledger.filter((r) => r.type === type);

        const i20Total = (wallets) => wallets.reduce(
            (sum, w) => sum + BigInt(w.available) + BigInt(w.locked), 0n);

        const i20WalletOf = (snapshot, userId) =>
            snapshot.wallets.find((w) => w.userId === String(userId));

        try {

            const { tournament, players } = await seedTournament({
                db, service: TournamentService, registerCount: 4
            });

            const started = await TournamentService.start(
                tournament.id, { db });

            if (!started || started.success !== true) {
                throw new Error("start() did not succeed: " +
                    JSON.stringify(started));
            }

            const places = await i20PlayToCompletion(tournament.id);

            const before = await i20Snapshot(db, tournament.id, players);

            const championStatusBefore = before.playerStatuses.find(
                (p) => p.userId === places.championId);

            check("I20.0 baseline: a complete but unpaid bracket - " +
                "IN_PROGRESS, four LOCKED escrows with nothing released, " +
                "one fee locked per player, four entry rows only, the " +
                "champion PLAYING and the others ELIMINATED",
                before.status === "IN_PROGRESS" &&
                before.championId === places.championId &&
                before.escrows.length === 4 &&
                before.escrows.every((e) =>
                    e.status === "LOCKED" && e.released === "0" &&
                    e.amount === I20_FEE && e.matchId === null) &&
                before.wallets.length === 4 &&
                before.wallets.every((w) => w.locked === I20_FEE) &&
                before.ledger.length === 4 &&
                i20OfType(before, "TOURNAMENT_ENTRY").length === 4 &&
                Boolean(championStatusBefore) &&
                championStatusBefore.status === "PLAYING" &&
                before.playerStatuses
                    .filter((p) => p.userId !== places.championId)
                    .every((p) => p.status === "ELIMINATED"),
                JSON.stringify(before));

            // ---- the seam ----
            const PRIZE_INSERT = /^\s*INSERT\s+INTO\s+wallet_transactions\b/i;

            const SENTINEL = new Error(
                "P1F-66 I20 injected failure at the " +
                "TOURNAMENT_PRIZE ledger insert");

            let prizeInserts = 0;
            let prizeForwarded = 0;
            let hits = 0;
            let commits = 0;
            let rollbacks = 0;
            let releases = 0;
            let inTxn = null;

            const wrap = (target) => new Proxy(target, {
                get(obj, prop) {

                    if (prop === "release") {
                        return (...args) => {
                            releases += 1;
                            return obj.release(...args);
                        };
                    }

                    if (prop !== "query") {
                        const value = obj[prop];
                        return typeof value === "function"
                            ? value.bind(obj) : value;
                    }

                    return async (sql, params) => {

                        const text = typeof sql === "string"
                            ? sql : String(sql && sql.text);
                        const values = Array.isArray(params)
                            ? params
                            : (sql && Array.isArray(sql.values)
                                ? sql.values : []);

                        if (/^\s*COMMIT\b/i.test(text)) commits += 1;
                        if (/^\s*ROLLBACK\b/i.test(text)) rollbacks += 1;

                        if (PRIZE_INSERT.test(text) &&
                            values[1] === "TOURNAMENT_PRIZE") {

                            prizeInserts += 1;

                            // Re-baselined 2026-12-13 (winner takes
                            // all, decided 2026-12-06): there is
                            // only ONE prize insert now - the
                            // champion's - so the failure is
                            // injected there, not at a second insert
                            // that no longer exists.
                            if (prizeInserts === 1) {

                                hits += 1;

                                // The SAME transaction client: what
                                // the uncommitted payout has written.
                                inTxn = await i20Snapshot(
                                    obj, tournament.id, players);

                                // The insert itself never reaches
                                // PostgreSQL.
                                throw SENTINEL;

                            }

                            prizeForwarded += 1;

                        }

                        return params === undefined
                            ? obj.query(sql)
                            : obj.query(sql, params);

                    };

                }
            });

            const failingDb = {
                query: (...args) => db.query(...args),
                connect: async () => wrap(await db.connect())
            };

            let thrown = null;
            let resolved;

            try {
                resolved = await TournamentService.finalize(
                    tournament.id, { db: failingDb });
            } catch (error) {
                thrown = error;
            }

            // Re-baselined 2026-12-13 (winner takes all, decided
            // 2026-12-06): the only prize insert was intercepted,
            // and none was forwarded.
            check("I20.1 the only prize insert was intercepted exactly " +
                "once, and no prize insert was forwarded",
                hits === 1 && prizeInserts === 1 && prizeForwarded === 0,
                `hits=${hits} inserts=${prizeInserts} ` +
                `forwarded=${prizeForwarded}`);

            const cb = i20WalletOf(before, places.championId);
            const rb = i20WalletOf(before, places.runnerUpId);
            const ct = inTxn ? i20WalletOf(inTxn, places.championId) : null;
            const rt = inTxn ? i20WalletOf(inTxn, places.runnerUpId) : null;

            // Re-baselined 2026-12-13 (winner takes all, decided
            // 2026-12-06): inside the transaction the champion had
            // been credited the whole net pool through the escrow
            // releases (the ledger insert is what was intercepted,
            // so no prize ROW exists yet), and the runner-up -
            // paid nothing by design - had not moved.
            check("I20.2 inside the transaction the champion had been " +
                "credited +7200000 and the runner-up had not moved",
                Boolean(ct) && Boolean(rt) &&
                (BigInt(cb.available) +
                    BigInt(I20_CHAMPION_PRIZE)).toString() ===
                    ct.available &&
                (BigInt(rb.available) +
                    BigInt(I20_RUNNER_UP_PRIZE)).toString() ===
                    rt.available,
                JSON.stringify({ before: before.wallets,
                    inTxn: inTxn && inTxn.wallets }));

            const released = inTxn
                ? inTxn.escrows.reduce(
                    (s, e) => s + BigInt(e.released), 0n).toString()
                : null;

            // Re-baselined 2026-12-13 (winner takes all, decided
            // 2026-12-06): inside the transaction there is NO
            // prize row yet (the insert was intercepted), three
            // escrows are SETTLED and the fourth is part-released
            // (1,200,000 of 2,000,000), 7,200,000 released in
            // total - the 800,000 fee is swept only after the
            // prizes - and the tournament is still IN_PROGRESS.
            check("I20.3 inside the transaction: no prize row yet, " +
                "three escrows SETTLED and one part-released with " +
                "7200000 released, the tournament still IN_PROGRESS",
                inTxn !== null &&
                i20OfType(inTxn, "TOURNAMENT_PRIZE").length === 0 &&
                inTxn.escrows.length === 4 &&
                inTxn.escrows.filter((e) => e.status === "SETTLED")
                    .length === 3 &&
                inTxn.escrows.filter((e) => e.status === "LOCKED")
                    .length === 1 &&
                released === I20_NET_POOL &&
                inTxn.status === "IN_PROGRESS",
                JSON.stringify({ released, inTxn }));

            check("I20.4 finalize() rejected with exactly the sentinel",
                thrown === SENTINEL,
                thrown
                    ? `threw: ${thrown && thrown.message}`
                    : `resolved: ${JSON.stringify(resolved)}`);

            check("I20.5 exactly one ROLLBACK was forwarded and no COMMIT " +
                "was issued",
                rollbacks === 1 && commits === 0,
                `rollbacks=${rollbacks} commits=${commits}`);

            check("I20.6 the wrapped client was released exactly once",
                releases === 1, `releases=${releases}`);

            // ---- fresh reads through the plain scratch pool ----
            const after = await i20Snapshot(db, tournament.id, players);

            check("I20.7 every wallet's available and locked balance " +
                "equals the pre-failure snapshot",
                i20SameRows(before.wallets, after.wallets,
                    ["userId", "available", "locked"]),
                JSON.stringify({ before: before.wallets,
                    after: after.wallets }));

            check("I20.8 every escrow record equals the pre-failure " +
                "snapshot: LOCKED, nothing released",
                i20SameRows(before.escrows, after.escrows,
                    ["id", "userId", "amount", "released", "status",
                        "matchId"]) &&
                after.escrows.every((e) =>
                    e.status === "LOCKED" && e.released === "0"),
                JSON.stringify({ before: before.escrows,
                    after: after.escrows }));

            check("I20.9 no prize and no refund row survived, and the " +
                "four entry records are identical in every field",
                i20OfType(after, "TOURNAMENT_PRIZE").length === 0 &&
                i20OfType(after, "TOURNAMENT_REFUND").length === 0 &&
                i20SameRows(i20OfType(before, "TOURNAMENT_ENTRY"),
                    i20OfType(after, "TOURNAMENT_ENTRY"),
                    I20_LEDGER_KEYS),
                JSON.stringify(after.ledger));

            check("I20.10 the tournament is still IN_PROGRESS, the " +
                "bracket champion unchanged, nobody CHAMPION, every " +
                "player status as before",
                after.status === "IN_PROGRESS" &&
                after.championId === before.championId &&
                after.playerStatuses.every((p) =>
                    p.status !== "CHAMPION") &&
                i20SameRows(before.playerStatuses, after.playerStatuses,
                    ["userId", "status"]),
                JSON.stringify({ status: after.status,
                    championId: after.championId,
                    playerStatuses: after.playerStatuses }));

            check("I20.11 available + locked across all four wallets is " +
                "conserved",
                i20Total(before.wallets) === i20Total(after.wallets),
                `${i20Total(before.wallets)} -> ` +
                `${i20Total(after.wallets)}`);

            check("I20.12 the full snapshot equals the pre-failure " +
                "snapshot, record for record",
                i20SameSnapshot(before, after),
                JSON.stringify({ before, after }));

            check("I20.13 no pool waiter remains and every client is idle",
                db.waitingCount === 0 && db.totalCount === db.idleCount,
                `waiting=${db.waitingCount} total=${db.totalCount} ` +
                `idle=${db.idleCount}`);

            // ---- positive control: the ordinary path still pays ----
            const normal = await TournamentService.finalize(
                tournament.id, { db });

            const paid = await i20Snapshot(db, tournament.id, players);
            const prizes = i20OfType(paid, "TOURNAMENT_PRIZE");
            const prizeOf = (id) =>
                prizes.filter((r) => r.userId === String(id));

            // Re-baselined 2026-12-13 (winner takes all + 10%
            // fee, decided 2026-12-06): one prize row - the
            // champion's 7,200,000 - the runner-up paid nothing,
            // and the wallets hold the starting balances less the
            // 800,000 fee, which sits in platform_fees.
            check("I20.14 a normal finalize() then succeeds over the " +
                "8000000 pool with exactly the one correct prize row",
                Boolean(normal) &&
                normal.success === true &&
                normal.alreadyFinalized === false &&
                String(normal.poolUnits) === I20_POOL &&
                String(normal.platformFee) === I20_PLATFORM_FEE &&
                String(normal.netPoolUnits) === I20_NET_POOL &&
                prizes.length === 1 &&
                prizeOf(places.championId).length === 1 &&
                prizeOf(places.championId)[0].amount ===
                    I20_CHAMPION_PRIZE &&
                prizeOf(places.runnerUpId).length === 0 &&
                paid.status === "FINISHED" &&
                i20Total(paid.wallets) +
                    BigInt(normal.platformFee) ===
                    i20Total(before.wallets) &&
                (BigInt(FIXTURE_START_BALANCE) * 4n).toString() ===
                    (i20Total(paid.wallets) +
                        BigInt(normal.platformFee)).toString(),
                JSON.stringify({ normal, prizes, status: paid.status }));

        } catch (error) {

            check("I20.ERR the I20 case ran to completion", false,
                error && error.message);

        }

        // ---- I18 / I19 (P1F-68): expiry cannot race registration or start ----
        //
        // reapExpiredTournaments() is an UNLOCKED candidate scan
        // (REGISTRATION/UPCOMING, no bracket, registration_closes_at
        // older than NOW() - grace on the DATABASE clock) followed by
        // cancel() per candidate - and cancel() takes the tournament
        // row FOR UPDATE first. register() and start() take the same
        // row first. So each race is forced, in both orders, on that
        // lock:
        //
        //   - each operation gets its own handle and pooled client
        //     (backend pid recorded via pg_backend_pid());
        //   - only the tournament row lock is matched - the multi-line
        //     register/cancel form and the single-line start form -
        //     AND only when params[0] is this test's tournament id; the
        //     sweep's unlocked scan never matches;
        //   - the designated SECOND operation does not send its lock
        //     until the FIRST's lock has returned (bounded: 5 s, else it
        //     throws a barrier error - for the sweep, cancel() rejects
        //     and the sweep logs and skips it, so the sweep and
        //     contention assertions FAIL);
        //   - the FIRST holds its transaction and lock and polls, from a
        //     third connection, every 25 ms up to 5 s, until
        //     pg_blocking_pids(second) contains first (ungranted
        //     pg_locks rows as supporting evidence).
        //
        // The deadline is moved one hour into the past by a TEST-SIDE
        // write (players cannot be seeded after it: register refuses a
        // passed deadline on the APPLICATION clock). One hour is far
        // beyond EXPIRY_GRACE_MS and any clock difference between the
        // two. Both race outcomes are fixed by the existing deadline
        // and status gates; these tests pin that, and I19b pins that a
        // FULL tournament past its deadline is never swept. No recovery
        // policy for a FULL tournament that never starts is implied.

        const EXPIRY_LOCK =
            /^\s*SELECT\s+\*\s+FROM\s+tournaments\s+WHERE\s+id\s*=\s*\$1\s+FOR\s+UPDATE\s*$/i;

        const EXPIRY_POLL_MS = 25;
        const EXPIRY_DEADLINE_MS = 5000;

        const expiryPause = (ms) =>
            new Promise((resolve) => setTimeout(resolve, ms));

        // Test-only fixture adjustment: the deadline passes.
        const expireTournament = async (tournamentId) => {
            const written = await db.query(
                `UPDATE tournaments
                 SET registration_closes_at = NOW() - INTERVAL '1 hour'
                 WHERE id = $1`,
                [tournamentId]);
            if (written.rowCount !== 1) {
                throw new Error(
                    `expireTournament: no tournament ${tournamentId}`);
            }
        };

        const isPastGrace = async (tournamentId) => (await db.query(
            `SELECT registration_closes_at IS NOT NULL
                    AND registration_closes_at <
                        NOW() - ($2::bigint * INTERVAL '1 millisecond')
                    AS expired
             FROM tournaments WHERE id = $1`,
            [tournamentId, EXPIRY_GRACE_MS])).rows[0]?.expired === true;

        const matchCountOf = async (tournamentId) => Number((await db.query(
            `SELECT COUNT(*)::int AS n FROM matches
             WHERE tournament_id = $1`,
            [tournamentId])).rows[0].n);

        const sweepOnce = (handle) =>
            TournamentService.reapExpiredTournaments({
                graceMs: EXPIRY_GRACE_MS,
                db: handle
            });

        // Runs `sweep` and `other` concurrently with the tournament lock
        // forced to `firstRole` ("sweep" | "other") first.
        const expiryRace = async ({ tournamentId, firstRole, other }) => {

            const roles = {
                sweep: { role: "sweep", pid: null, lockRequested: false,
                    releases: 0, connects: 0 },
                other: { role: "other", pid: null, lockRequested: false,
                    releases: 0, connects: 0 }
            };

            const first = roles[firstRole];
            const second = roles[firstRole === "sweep" ? "other" : "sweep"];

            const barrier = {
                firstPid: null,
                secondPid: null,
                firstLocked: false,
                secondGateOpened: false,
                blockedByFirst: false,
                ungrantedLocks: 0,
                polls: 0,
                proven: false,
                errors: []
            };

            let signalFirstLocked;
            const firstLockedSignal = new Promise((resolve) => {
                signalFirstLocked = resolve;
            });

            const waitForFirst = () => new Promise((resolve) => {
                const timer = setTimeout(
                    () => resolve(false), EXPIRY_DEADLINE_MS);
                firstLockedSignal.then(() => {
                    clearTimeout(timer);
                    resolve(true);
                });
            });

            const proveContention = async () => {

                const deadline = Date.now() + EXPIRY_DEADLINE_MS;

                try {

                    while (Date.now() < deadline) {

                        barrier.polls += 1;

                        if (second.pid !== null && second.lockRequested) {

                            const blocked = (await db.query(
                                `SELECT $2::int = ANY(
                                     pg_blocking_pids($1::int)) AS blocked`,
                                [second.pid, first.pid])).rows[0].blocked;

                            const ungranted = Number((await db.query(
                                `SELECT COUNT(*)::int AS n FROM pg_locks
                                 WHERE pid = $1 AND NOT granted`,
                                [second.pid])).rows[0].n);

                            barrier.secondPid = second.pid;
                            barrier.blockedByFirst = blocked === true;
                            barrier.ungrantedLocks = ungranted;

                            if (blocked === true) {
                                barrier.proven = true;
                                return;
                            }

                        }

                        await expiryPause(EXPIRY_POLL_MS);

                    }

                    barrier.errors.push("contention not observed within " +
                        `${EXPIRY_DEADLINE_MS} ms`);

                } catch (error) {
                    barrier.errors.push(
                        `observer: ${error && error.message}`);
                }

            };

            const handleFor = (me) => {

                const wrap = (target) => new Proxy(target, {
                    get(obj, prop) {

                        if (prop === "release") {
                            return (...args) => {
                                me.releases += 1;
                                return obj.release(...args);
                            };
                        }

                        if (prop !== "query") {
                            const value = obj[prop];
                            return typeof value === "function"
                                ? value.bind(obj) : value;
                        }

                        return async (sql, params) => {

                            const text = typeof sql === "string"
                                ? sql : String(sql && sql.text);
                            const values = Array.isArray(params)
                                ? params
                                : (sql && Array.isArray(sql.values)
                                    ? sql.values : []);

                            if (!EXPIRY_LOCK.test(text) ||
                                String(values[0]) !== String(tournamentId)) {
                                return params === undefined
                                    ? obj.query(sql)
                                    : obj.query(sql, params);
                            }

                            if (me === first) {

                                me.lockRequested = true;

                                const result = await obj.query(sql, params);

                                barrier.firstPid = me.pid;
                                barrier.firstLocked = true;
                                signalFirstLocked(true);

                                // Hold the lock (and the open transaction)
                                // until PostgreSQL shows the second waiting.
                                await proveContention();

                                return result;

                            }

                            const opened = await waitForFirst();

                            barrier.secondGateOpened = opened;

                            if (!opened) {
                                const error = new Error(
                                    `expiry barrier: the first operation ` +
                                    `(${first.role}) did not acquire the ` +
                                    `tournament lock within ` +
                                    `${EXPIRY_DEADLINE_MS} ms`);
                                barrier.errors.push(error.message);
                                throw error;
                            }

                            me.lockRequested = true;

                            return obj.query(sql, params);

                        };

                    }
                });

                return {
                    query: (...args) => db.query(...args),
                    connect: async () => {
                        me.connects += 1;
                        const client = await db.connect();
                        try {
                            me.pid = Number((await client.query(
                                "SELECT pg_backend_pid() AS pid"))
                                .rows[0].pid);
                        } catch (error) {
                            me.releases += 1;
                            client.release(error);
                            throw error;
                        }
                        return wrap(client);
                    }
                };

            };

            const settled = await Promise.allSettled([
                sweepOnce(handleFor(roles.sweep)),
                other(handleFor(roles.other))
            ]);

            return { roles, first, second, barrier, settled };

        };

        // The shared assertions for the four forced-order cases.
        const assertExpiryRace = async ({
            label, tournamentId, entrants, newcomer, firstRole,
            before, race, expectOther, otherCheck, extraFinal
        }) => {

            const { roles, first, second, barrier, settled } = race;

            const detail = JSON.stringify({
                first: first.role, second: second.role,
                pids: { sweep: roles.sweep.pid, other: roles.other.pid },
                ...barrier
            });

            check(`${label}.1 both operations ran on their own backend: ` +
                "both pids recorded and different",
                roles.sweep.pid !== null && roles.other.pid !== null &&
                roles.sweep.pid !== roles.other.pid,
                detail);

            check(`${label}.2 PostgreSQL confirms the ${second.role} was ` +
                `blocked by the ${first.role} on the tournament lock`,
                barrier.proven === true &&
                barrier.blockedByFirst === true &&
                barrier.firstLocked === true &&
                barrier.secondGateOpened === true &&
                barrier.firstPid === first.pid &&
                barrier.secondPid === second.pid,
                detail);

            const [sweepOutcome, otherOutcome] = settled;

            for (const [name, outcome] of [
                ["sweep", sweepOutcome], [expectOther, otherOutcome]
            ]) {
                if (outcome.status === "rejected") {
                    check(`${label}.REJ ${name} settled without rejecting`,
                        false,
                        outcome.reason && outcome.reason.message
                            ? outcome.reason.message
                            : String(outcome.reason));
                }
            }

            const bothFulfilled = sweepOutcome.status === "fulfilled" &&
                otherOutcome.status === "fulfilled";

            check(`${label}.3 both operations fulfilled`,
                bothFulfilled,
                `sweep=${sweepOutcome.status} ` +
                `${expectOther}=${otherOutcome.status}`);

            const participants = newcomer
                ? [...entrants, newcomer] : entrants;

            if (bothFulfilled) {

                const sweep = sweepOutcome.value;
                const result = otherOutcome.value;

                otherCheck(result);

                const mine = (sweep && Array.isArray(sweep.swept)
                    ? sweep.swept : [])
                    .filter((s) =>
                        String(s.tournamentId) === String(tournamentId));

                check(`${label}.5 the sweep cancelled this tournament ` +
                    "exactly once, refunding three players 6000000, and " +
                    "swept nothing else",
                    mine.length === 1 &&
                    mine[0].refundedPlayers === 3 &&
                    String(mine[0].refundedUnits) === "6000000" &&
                    sweep.swept.length === 1,
                    JSON.stringify(sweep));

                const after = await i20Snapshot(
                    db, tournamentId, participants);

                const entrantIds = entrants.map((p) => String(p.id)).sort();

                check(`${label}.6 the tournament is CANCELLED and its three ` +
                    "players WITHDRAWN" +
                    (newcomer ? "; the newcomer has no player row" : ""),
                    after.status === "CANCELLED" &&
                    after.playerStatuses.length === 3 &&
                    after.playerStatuses.every((p) =>
                        p.status === "WITHDRAWN") &&
                    JSON.stringify(after.playerStatuses
                        .map((p) => p.userId).sort()) ===
                        JSON.stringify(entrantIds),
                    JSON.stringify(after.playerStatuses));

                check(`${label}.7 three escrows REFUNDED with nothing ` +
                    "released" + (newcomer ? ", none for the newcomer" : ""),
                    after.escrows.length === 3 &&
                    after.escrows.every((e) =>
                        e.status === "REFUNDED" && e.released === "0") &&
                    (!newcomer || after.escrows.every((e) =>
                        e.userId !== String(newcomer.id))),
                    JSON.stringify(after.escrows));

                const refunds = i20OfType(after, "TOURNAMENT_REFUND");

                check(`${label}.8 exactly three entry rows and three refund ` +
                    "rows (one per entrant, each the fee), no prize row" +
                    (newcomer ? ", nothing for the newcomer" : ""),
                    i20OfType(after, "TOURNAMENT_ENTRY").length === 3 &&
                    refunds.length === 3 &&
                    JSON.stringify(refunds.map((r) => r.userId).sort()) ===
                        JSON.stringify(entrantIds) &&
                    refunds.every((r) => r.amount === I20_FEE) &&
                    i20OfType(after, "TOURNAMENT_PRIZE").length === 0 &&
                    after.ledger.length === 6 &&
                    (!newcomer || after.ledger.every((r) =>
                        r.userId !== String(newcomer.id))),
                    JSON.stringify(after.ledger));

                const start = String(FIXTURE_START_BALANCE);

                check(`${label}.9 every entrant is back to the start ` +
                    "balance with nothing locked" +
                    (newcomer ? "; the newcomer's wallet is unchanged" : ""),
                    entrants.every((p) => {
                        const w = i20WalletOf(after, p.id);
                        return w && w.available === start &&
                            w.locked === "0";
                    }) &&
                    (!newcomer || (
                        i20WalletOf(after, newcomer.id).available ===
                            i20WalletOf(before, newcomer.id).available &&
                        i20WalletOf(after, newcomer.id).locked ===
                            i20WalletOf(before, newcomer.id).locked)),
                    JSON.stringify(after.wallets));

                check(`${label}.10 available + locked across every ` +
                    "participant's wallet is conserved",
                    i20Total(before.wallets) === i20Total(after.wallets),
                    `${i20Total(before.wallets)} -> ` +
                    `${i20Total(after.wallets)}`);

                if (extraFinal) {
                    await extraFinal(after);
                }

                // ---- a second sweep is idempotent ----
                const again = await sweepOnce(db);
                const afterAgain = await i20Snapshot(
                    db, tournamentId, participants);

                check(`${label}.12 a second sweep refunds nothing and the ` +
                    "snapshot is unchanged",
                    Array.isArray(again.swept) &&
                    !again.swept.some((s) =>
                        String(s.tournamentId) === String(tournamentId)) &&
                    i20SameSnapshot(after, afterAgain),
                    JSON.stringify({ again, after, afterAgain }));

            }

            check(`${label}.11 each operation's client was released ` +
                "exactly once, and the pool is idle",
                roles.sweep.connects === 1 && roles.sweep.releases === 1 &&
                roles.other.connects === 1 && roles.other.releases === 1 &&
                db.waitingCount === 0 &&
                db.totalCount === db.idleCount,
                `sweep=${roles.sweep.connects}/${roles.sweep.releases} ` +
                `other=${roles.other.connects}/${roles.other.releases} ` +
                `waiting=${db.waitingCount} total=${db.totalCount} ` +
                `idle=${db.idleCount}`);

        };

        // Fresh 3-of-4 REGISTRATION tournament, deadline passed.
        const expiredFixture = async (label) => {

            const { tournament, players } = await seedTournament({
                db, service: TournamentService, registerCount: 3
            });

            await expireTournament(tournament.id);

            return { tournament, entrants: players };

        };

        const baselineCheck = async (label, tournamentId, before,
            entrants, newcomer) => {
            check(`${label}.0 baseline: REGISTRATION, three of four, ` +
                "three LOCKED escrows and three entry rows, deadline past " +
                "the expiry grace" +
                (newcomer ? ", newcomer funded and unregistered" : ""),
                before.status === "REGISTRATION" &&
                await isPastGrace(tournamentId) &&
                before.escrows.length === 3 &&
                before.escrows.every((e) =>
                    e.status === "LOCKED" && e.released === "0" &&
                    e.amount === I20_FEE) &&
                before.ledger.length === 3 &&
                i20OfType(before, "TOURNAMENT_ENTRY").length === 3 &&
                entrants.every((p) =>
                    i20WalletOf(before, p.id).locked === I20_FEE) &&
                (!newcomer || (
                    i20WalletOf(before, newcomer.id).available ===
                        String(FIXTURE_START_BALANCE) &&
                    i20WalletOf(before, newcomer.id).locked === "0")),
                JSON.stringify(before));
        };

        // ---- I18a / I18b: expiry vs registration ----
        for (const [label, firstRole] of [
            ["I18a", "other"],
            ["I18b", "sweep"]
        ]) {

            try {

                const { tournament, entrants } =
                    await expiredFixture(label);

                const newcomer = await makeUser({ db, label: "late" });

                const before = await i20Snapshot(db, tournament.id,
                    [...entrants, newcomer]);

                await baselineCheck(label, tournament.id, before,
                    entrants, newcomer);

                const race = await expiryRace({
                    tournamentId: tournament.id,
                    firstRole,
                    other: (handle) => TournamentService.register(
                        tournament.id, newcomer.id, { db: handle })
                });

                await assertExpiryRace({
                    label,
                    tournamentId: tournament.id,
                    entrants,
                    newcomer,
                    firstRole,
                    before,
                    race,
                    expectOther: "register",
                    otherCheck: (result) => {
                        if (firstRole === "other") {
                            check(`${label}.4 registration was refused ` +
                                "REGISTRATION_CLOSED at the deadline check",
                                Boolean(result) &&
                                result.success === false &&
                                result.reason === "REGISTRATION_CLOSED",
                                JSON.stringify(result));
                        } else {
                            check(`${label}.4 registration was refused ` +
                                "REGISTRATION_CLOSED with status CANCELLED",
                                Boolean(result) &&
                                result.success === false &&
                                result.reason === "REGISTRATION_CLOSED" &&
                                result.status === "CANCELLED",
                                JSON.stringify(result));
                        }
                    }
                });

            } catch (error) {

                check(`${label}.ERR the ${label} case ran to completion`,
                    false, error && error.message);

            }

        }

        // ---- I19a: expired REGISTRATION vs start ----
        for (const [label, firstRole] of [
            ["I19a-start-first", "other"],
            ["I19a-sweep-first", "sweep"]
        ]) {

            try {

                const { tournament, entrants } =
                    await expiredFixture(label);

                const before = await i20Snapshot(
                    db, tournament.id, entrants);

                await baselineCheck(label, tournament.id, before,
                    entrants, null);

                const race = await expiryRace({
                    tournamentId: tournament.id,
                    firstRole,
                    other: (handle) => TournamentService.start(
                        tournament.id, { db: handle })
                });

                await assertExpiryRace({
                    label,
                    tournamentId: tournament.id,
                    entrants,
                    newcomer: null,
                    firstRole,
                    before,
                    race,
                    expectOther: "start",
                    otherCheck: (result) => {
                        const status = firstRole === "other"
                            ? "REGISTRATION" : "CANCELLED";
                        check(`${label}.4 start() was refused NOT_STARTABLE ` +
                            `with status ${status}`,
                            Boolean(result) &&
                            result.success === false &&
                            result.reason === "NOT_STARTABLE" &&
                            result.status === status,
                            JSON.stringify(result));
                    },
                    extraFinal: async () => {
                        const { bracket } = await i20BracketOf(tournament.id);
                        const matches = await matchCountOf(tournament.id);
                        check(`${label}.6b the bracket is still null and no ` +
                            "match was created",
                            (bracket === null || bracket === undefined) &&
                            matches === 0,
                            `bracket=${JSON.stringify(bracket)} ` +
                            `matches=${matches}`);
                    }
                });

            } catch (error) {

                check(`${label}.ERR the ${label} case ran to completion`,
                    false, error && error.message);

            }

        }

        // ---- I19b: an expired FULL tournament is never swept ----
        //
        // Not a race: a regression test for current behaviour. The scan
        // selects only REGISTRATION/UPCOMING, so a FULL tournament past
        // its deadline is invisible to it and can still start.
        try {

            const { tournament, players } = await seedTournament({
                db, service: TournamentService, registerCount: 4
            });

            await expireTournament(tournament.id);

            const before = await i20Snapshot(db, tournament.id, players);

            check("I19b.0 baseline: FULL, four LOCKED escrows, four entry " +
                "rows, deadline past the expiry grace",
                before.status === "FULL" &&
                await isPastGrace(tournament.id) &&
                before.escrows.length === 4 &&
                before.escrows.every((e) =>
                    e.status === "LOCKED" && e.released === "0") &&
                i20OfType(before, "TOURNAMENT_ENTRY").length === 4 &&
                before.ledger.length === 4,
                JSON.stringify(before));

            const sweep = await sweepOnce(db);

            check("I19b.1 the expiry sweep does not include the FULL " +
                "tournament and sweeps nothing else",
                Array.isArray(sweep.swept) &&
                !sweep.swept.some((s) =>
                    String(s.tournamentId) === String(tournament.id)) &&
                sweep.swept.length === 0,
                JSON.stringify(sweep));

            const afterSweep = await i20Snapshot(db, tournament.id, players);

            check("I19b.2 the tournament is not cancelled: the snapshot is " +
                "unchanged by the sweep",
                afterSweep.status === "FULL" &&
                i20SameSnapshot(before, afterSweep),
                JSON.stringify(afterSweep));

            const started = await TournamentService.start(
                tournament.id, { db });

            check("I19b.3 start() still succeeds",
                Boolean(started) &&
                started.success === true &&
                started.alreadyStarted === false,
                JSON.stringify(started));

            const afterStart = await i20Snapshot(db, tournament.id, players);
            const { bracket } = await i20BracketOf(tournament.id);
            const matches = await matchCountOf(tournament.id);

            check("I19b.4 the tournament is IN_PROGRESS with a bracket and " +
                "its two round-1 matches",
                afterStart.status === "IN_PROGRESS" &&
                bracket !== null && bracket !== undefined &&
                matches === 2,
                `status=${afterStart.status} matches=${matches}`);

            check("I19b.5 all four escrows remain LOCKED, nothing released, " +
                "and no refund row exists",
                afterStart.escrows.length === 4 &&
                afterStart.escrows.every((e) =>
                    e.status === "LOCKED" && e.released === "0") &&
                i20OfType(afterStart, "TOURNAMENT_REFUND").length === 0 &&
                afterStart.ledger.length === 4,
                JSON.stringify({ escrows: afterStart.escrows,
                    ledger: afterStart.ledger }));

            check("I19b.6 all four players are PLAYING",
                afterStart.playerStatuses.length === 4 &&
                afterStart.playerStatuses.every((p) =>
                    p.status === "PLAYING"),
                JSON.stringify(afterStart.playerStatuses));

        } catch (error) {

            check("I19b.ERR the I19b case ran to completion", false,
                error && error.message);

        }

        // ---- I12 (P1F-70): concurrent finalisations pay once ----
        //
        // Two finalize() calls on one complete-but-unpaid tournament,
        // each on its own handle and pooled client (backend pid
        // recorded). finalize() takes the tournament row FOR UPDATE as
        // its first lock (TournamentService.js:1125-1133, the
        // multi-line form EXPIRY_LOCK already matches), filtered here on
        // params[0] === this tournament's id. The order is FORCED:
        //
        //   - A sends its lock; when it returns, A signals and then
        //     HOLDS its open transaction and the row lock, polling from
        //     a third connection every EXPIRY_POLL_MS (25 ms) up to
        //     EXPIRY_DEADLINE_MS (5 s) until pg_blocking_pids(B)
        //     contains A (ungranted pg_locks rows as support);
        //   - B does not send its lock until A's has returned (5 s
        //     bound, else B throws a barrier error and its promise
        //     rejects - a failure, never a silent continuation).
        //
        // After A commits FINISHED, B's lock returns the committed row,
        // finalize() takes its FINISHED branch, reads the prize rows,
        // COMMITs and reports alreadyFinalized - writing nothing.
        // Reuses the I20 helpers and the I18/I19 lock constants.
        try {

            const { tournament, players } = await seedTournament({
                db, service: TournamentService, registerCount: 4
            });

            const started = await TournamentService.start(
                tournament.id, { db });

            if (!started || started.success !== true) {
                throw new Error("start() did not succeed: " +
                    JSON.stringify(started));
            }

            const places = await i20PlayToCompletion(tournament.id);

            const before = await i20Snapshot(db, tournament.id, players);
            const { bracket: bracketBefore } =
                await i20BracketOf(tournament.id);

            check("I12.0 baseline: a complete but unpaid bracket - " +
                "IN_PROGRESS, champion persisted, four LOCKED escrows, " +
                "four entry rows and no prize row",
                before.status === "IN_PROGRESS" &&
                Boolean(bracketBefore) &&
                before.championId === places.championId &&
                before.escrows.length === 4 &&
                before.escrows.every((e) =>
                    e.status === "LOCKED" && e.released === "0" &&
                    e.amount === I20_FEE && e.matchId === null) &&
                before.wallets.every((w) => w.locked === I20_FEE) &&
                i20OfType(before, "TOURNAMENT_ENTRY").length === 4 &&
                i20OfType(before, "TOURNAMENT_PRIZE").length === 0 &&
                before.ledger.length === 4,
                JSON.stringify(before));

            // ---- the forced-order barrier ----
            const roles = {
                A: { role: "A", pid: null, lockRequested: false,
                    connects: 0, releases: 0 },
                B: { role: "B", pid: null, lockRequested: false,
                    connects: 0, releases: 0 }
            };

            const first = roles.A;
            const second = roles.B;

            const barrier = {
                firstPid: null,
                secondPid: null,
                firstLocked: false,
                secondGateOpened: false,
                blockedByFirst: false,
                ungrantedLocks: 0,
                polls: 0,
                proven: false,
                errors: []
            };

            let signalFirstLocked;
            const firstLockedSignal = new Promise((resolve) => {
                signalFirstLocked = resolve;
            });

            const waitForFirst = () => new Promise((resolve) => {
                const timer = setTimeout(
                    () => resolve(false), EXPIRY_DEADLINE_MS);
                firstLockedSignal.then(() => {
                    clearTimeout(timer);
                    resolve(true);
                });
            });

            const proveContention = async () => {

                const deadline = Date.now() + EXPIRY_DEADLINE_MS;

                try {

                    while (Date.now() < deadline) {

                        barrier.polls += 1;

                        if (second.pid !== null && second.lockRequested) {

                            const blocked = (await db.query(
                                `SELECT $2::int = ANY(
                                     pg_blocking_pids($1::int)) AS blocked`,
                                [second.pid, first.pid])).rows[0].blocked;

                            const ungranted = Number((await db.query(
                                `SELECT COUNT(*)::int AS n FROM pg_locks
                                 WHERE pid = $1 AND NOT granted`,
                                [second.pid])).rows[0].n);

                            barrier.secondPid = second.pid;
                            barrier.blockedByFirst = blocked === true;
                            barrier.ungrantedLocks = ungranted;

                            if (blocked === true) {
                                barrier.proven = true;
                                return;
                            }

                        }

                        await expiryPause(EXPIRY_POLL_MS);

                    }

                    barrier.errors.push("contention not observed within " +
                        `${EXPIRY_DEADLINE_MS} ms`);

                } catch (error) {
                    barrier.errors.push(
                        `observer: ${error && error.message}`);
                }

            };

            const handleFor = (me) => {

                const wrap = (target) => new Proxy(target, {
                    get(obj, prop) {

                        if (prop === "release") {
                            return (...args) => {
                                me.releases += 1;
                                return obj.release(...args);
                            };
                        }

                        if (prop !== "query") {
                            const value = obj[prop];
                            return typeof value === "function"
                                ? value.bind(obj) : value;
                        }

                        return async (sql, params) => {

                            const text = typeof sql === "string"
                                ? sql : String(sql && sql.text);
                            const values = Array.isArray(params)
                                ? params
                                : (sql && Array.isArray(sql.values)
                                    ? sql.values : []);

                            if (!EXPIRY_LOCK.test(text) ||
                                String(values[0]) !==
                                    String(tournament.id)) {
                                return params === undefined
                                    ? obj.query(sql)
                                    : obj.query(sql, params);
                            }

                            if (me === first) {

                                me.lockRequested = true;

                                const result = await obj.query(sql, params);

                                barrier.firstPid = me.pid;
                                barrier.firstLocked = true;
                                signalFirstLocked(true);

                                // Hold the lock (and the open transaction)
                                // until PostgreSQL shows B waiting on it.
                                await proveContention();

                                return result;

                            }

                            const opened = await waitForFirst();

                            barrier.secondGateOpened = opened;

                            if (!opened) {
                                const error = new Error(
                                    "I12 barrier: A did not acquire the " +
                                    "tournament lock within " +
                                    `${EXPIRY_DEADLINE_MS} ms`);
                                barrier.errors.push(error.message);
                                throw error;
                            }

                            me.lockRequested = true;

                            return obj.query(sql, params);

                        };

                    }
                });

                return {
                    query: (...args) => db.query(...args),
                    connect: async () => {
                        me.connects += 1;
                        const client = await db.connect();
                        try {
                            me.pid = Number((await client.query(
                                "SELECT pg_backend_pid() AS pid"))
                                .rows[0].pid);
                        } catch (error) {
                            me.releases += 1;
                            client.release(error);
                            throw error;
                        }
                        return wrap(client);
                    }
                };

            };

            // ---- the race ----
            const settled = await Promise.allSettled([
                TournamentService.finalize(tournament.id,
                    { db: handleFor(roles.A) }),
                TournamentService.finalize(tournament.id,
                    { db: handleFor(roles.B) })
            ]);

            const detail = JSON.stringify({
                pids: { A: roles.A.pid, B: roles.B.pid }, ...barrier
            });

            check("I12.1 both finalisations ran on their own backend: " +
                "both pids recorded and different",
                roles.A.pid !== null && roles.B.pid !== null &&
                roles.A.pid !== roles.B.pid,
                detail);

            check("I12.2 PostgreSQL confirms B was blocked by A on the " +
                "tournament row lock",
                barrier.proven === true &&
                barrier.blockedByFirst === true &&
                barrier.firstLocked === true &&
                barrier.secondGateOpened === true &&
                barrier.firstPid === roles.A.pid &&
                barrier.secondPid === roles.B.pid,
                detail);

            const [outA, outB] = settled;

            for (const [name, outcome] of [["A", outA], ["B", outB]]) {
                if (outcome.status === "rejected") {
                    check(`I12.REJ finalize ${name} settled without ` +
                        "rejecting", false,
                        outcome.reason && outcome.reason.message
                            ? outcome.reason.message
                            : String(outcome.reason));
                }
            }

            const bothFulfilled = outA.status === "fulfilled" &&
                outB.status === "fulfilled";

            check("I12.3 both finalisations fulfilled",
                bothFulfilled,
                `A=${outA.status} B=${outB.status}`);

            if (bothFulfilled) {

                const a = outA.value;
                const b = outB.value;

                check("I12.4 A finalised for the first time over the " +
                    "8000000 pool",
                    Boolean(a) &&
                    a.success === true &&
                    a.alreadyFinalized === false &&
                    String(a.poolUnits) === I20_POOL &&
                    String(a.championId) === places.championId,
                    JSON.stringify(a));

                check("I12.5 B saw the committed result and reported " +
                    "alreadyFinalized",
                    Boolean(b) &&
                    b.success === true &&
                    b.alreadyFinalized === true,
                    JSON.stringify(b));

                const after = await i20Snapshot(db, tournament.id, players);
                const prizes = i20OfType(after, "TOURNAMENT_PRIZE");

                const prizeOf = (id) =>
                    prizes.filter((r) => r.userId === String(id));

                const normalise = (payouts) => (payouts || [])
                    .map((p) => ({ userId: String(p.playerId),
                        amount: String(p.amount) }))
                    .sort((x, y) => x.userId.localeCompare(y.userId));

                const ledgerPrizes = prizes
                    .map((r) => ({ userId: r.userId, amount: r.amount }))
                    .sort((x, y) => x.userId.localeCompare(y.userId));

                check("I12.6 B's and A's reported payouts both match the " +
                    "persisted prize ledger, per player",
                    i20SameRows(normalise(b.payouts), ledgerPrizes,
                        ["userId", "amount"]) &&
                    i20SameRows(normalise(a.payouts), ledgerPrizes,
                        ["userId", "amount"]),
                    JSON.stringify({ a: a.payouts, b: b.payouts,
                        ledgerPrizes }));

                // Re-baselined 2026-12-13 (winner takes all, decided
                // 2026-12-06): exactly one prize row, the champion's
                // 7,200,000 - no duplicate, and no runner-up row.
                check("I12.7 exactly one prize row, the champion's " +
                    "7200000 - no duplicate, no runner-up row",
                    prizes.length === 1 &&
                    new Set(prizes.map((r) => r.userId)).size === 1 &&
                    prizeOf(places.championId).length === 1 &&
                    prizeOf(places.championId)[0].amount ===
                        I20_CHAMPION_PRIZE &&
                    prizeOf(places.runnerUpId).length === 0,
                    JSON.stringify(prizes));

                check("I12.8 all four escrows SETTLED and fully released",
                    after.escrows.length === 4 &&
                    after.escrows.every((e) =>
                        e.status === "SETTLED" && e.released === e.amount),
                    JSON.stringify(after.escrows));

                check("I12.9 every player's locked balance is zero",
                    after.wallets.length === 4 &&
                    after.wallets.every((w) => w.locked === "0"),
                    JSON.stringify(after.wallets));

                // Re-baselined 2026-12-13 (fee decided 2026-12-06):
                // the wallets hold the starting balances less the
                // 800,000 fee, which sits in platform_fees.
                check("I12.10 available + locked across all four wallets " +
                    "is conserved once the platform fee is counted",
                    i20Total(before.wallets) ===
                        i20Total(after.wallets) +
                        BigInt(a.platformFee),
                    `${i20Total(before.wallets)} -> ` +
                    `${i20Total(after.wallets)}`);

                // ---- the expected finalised state, record by record ----
                const prizeAmountOf = (userId) =>
                    userId === places.championId ? I20_CHAMPION_PRIZE
                        : userId === places.runnerUpId
                            ? I20_RUNNER_UP_PRIZE : "0";

                const expectedWallets = before.wallets.map((w) => ({
                    userId: w.userId,
                    available: (BigInt(w.available) +
                        BigInt(prizeAmountOf(w.userId))).toString(),
                    locked: "0"
                }));

                const expectedEscrows = before.escrows.map((e) => ({
                    ...e, released: e.amount, status: "SETTLED"
                }));

                const expectedStatuses = before.playerStatuses.map((p) => ({
                    userId: p.userId,
                    status: p.userId === places.championId
                        ? "CHAMPION" : p.status
                }));

                // Re-baselined 2026-12-13 (winner takes all, decided
                // 2026-12-06): five ledger rows (four entry + one
                // prize).
                check("I12.11 the post-race snapshot is exactly one " +
                    "finalisation's: FINISHED, champion unchanged, wallets " +
                    "+prize / locked 0, escrows SETTLED, entry rows " +
                    "untouched, five ledger rows, no refund row",
                    after.status === "FINISHED" &&
                    after.championId === before.championId &&
                    i20SameRows(expectedWallets, after.wallets,
                        ["userId", "available", "locked"]) &&
                    i20SameRows(expectedEscrows, after.escrows,
                        ["id", "userId", "amount", "released", "status",
                            "matchId"]) &&
                    i20SameRows(expectedStatuses, after.playerStatuses,
                        ["userId", "status"]) &&
                    i20SameRows(i20OfType(before, "TOURNAMENT_ENTRY"),
                        i20OfType(after, "TOURNAMENT_ENTRY"),
                        I20_LEDGER_KEYS) &&
                    i20OfType(after, "TOURNAMENT_REFUND").length === 0 &&
                    after.ledger.length === 5,
                    JSON.stringify({ before, after }));

            }

            check("I12.12 each finalisation's client was connected and " +
                "released exactly once, and the pool is idle",
                roles.A.connects === 1 && roles.A.releases === 1 &&
                roles.B.connects === 1 && roles.B.releases === 1 &&
                db.waitingCount === 0 &&
                db.totalCount === db.idleCount,
                `A=${roles.A.connects}/${roles.A.releases} ` +
                `B=${roles.B.connects}/${roles.B.releases} ` +
                `waiting=${db.waitingCount} total=${db.totalCount} ` +
                `idle=${db.idleCount}`);

        } catch (error) {

            check("I12.ERR the I12 case ran to completion", false,
                error && error.message);

        }

        // ---- I10 (P1F-72): concurrent game-overs advance once ----
        //
        // recordMatchResult() (TournamentService.js:747-989) locks the
        // MATCH row first -
        //   SELECT id, status, winner_id, tournament_id,
        //          tournament_match_id FROM matches WHERE id = $1
        //          FOR UPDATE
        // - then the TOURNAMENT row (the single-line form EXPIRY_LOCK
        // matches). Its idempotency guard is the persisted bracket
        // node's `resolved` flag, read under the tournament lock.
        //
        //   I10a: the same match recorded twice - forced, and proven,
        //         contention on the MATCH lock (params[0] = match id);
        //   I10b: both semi-finals recorded at once - different match
        //         locks, so forced and proven contention on the
        //         TOURNAMENT lock (params[0] = tournament id).
        //
        // Barrier mechanics as I12 (copied, I12 untouched): each call
        // on its own handle and pooled client, pids recorded; the FIRST
        // holds its open transaction and lock while a third connection
        // polls pg_blocking_pids(second) every EXPIRY_POLL_MS up to
        // EXPIRY_DEADLINE_MS; the SECOND does not send its lock until
        // the first's has returned (5 s bound, else it throws and its
        // promise rejects). Match rows are written FINISHED by a
        // test-side UPDATE (settleMatch() takes no db and is never
        // called here). No money moves; the full money snapshot must
        // equal the baseline record for record.

        const I10_MATCH_LOCK =
            /^\s*SELECT\s+id,\s*status,\s*winner_id,\s*tournament_id,\s*tournament_match_id\s+FROM\s+matches\s+WHERE\s+id\s*=\s*\$1\s+FOR\s+UPDATE\s*$/i;

        // Forced-order race of two operations on one lock statement.
        const i10LockRace = async ({ lockPattern, lockKey, opFirst,
            opSecond }) => {

            const roles = {
                first: { role: "first", pid: null, lockRequested: false,
                    connects: 0, releases: 0 },
                second: { role: "second", pid: null, lockRequested: false,
                    connects: 0, releases: 0 }
            };

            const first = roles.first;
            const second = roles.second;

            const barrier = {
                firstPid: null,
                secondPid: null,
                firstLocked: false,
                secondGateOpened: false,
                blockedByFirst: false,
                ungrantedLocks: 0,
                polls: 0,
                proven: false,
                errors: []
            };

            let signalFirstLocked;
            const firstLockedSignal = new Promise((resolve) => {
                signalFirstLocked = resolve;
            });

            const waitForFirst = () => new Promise((resolve) => {
                const timer = setTimeout(
                    () => resolve(false), EXPIRY_DEADLINE_MS);
                firstLockedSignal.then(() => {
                    clearTimeout(timer);
                    resolve(true);
                });
            });

            const proveContention = async () => {

                const deadline = Date.now() + EXPIRY_DEADLINE_MS;

                try {

                    while (Date.now() < deadline) {

                        barrier.polls += 1;

                        if (second.pid !== null && second.lockRequested) {

                            const blocked = (await db.query(
                                `SELECT $2::int = ANY(
                                     pg_blocking_pids($1::int)) AS blocked`,
                                [second.pid, first.pid])).rows[0].blocked;

                            const ungranted = Number((await db.query(
                                `SELECT COUNT(*)::int AS n FROM pg_locks
                                 WHERE pid = $1 AND NOT granted`,
                                [second.pid])).rows[0].n);

                            barrier.secondPid = second.pid;
                            barrier.blockedByFirst = blocked === true;
                            barrier.ungrantedLocks = ungranted;

                            if (blocked === true) {
                                barrier.proven = true;
                                return;
                            }

                        }

                        await expiryPause(EXPIRY_POLL_MS);

                    }

                    barrier.errors.push("contention not observed within " +
                        `${EXPIRY_DEADLINE_MS} ms`);

                } catch (error) {
                    barrier.errors.push(
                        `observer: ${error && error.message}`);
                }

            };

            const handleFor = (me) => {

                const wrap = (target) => new Proxy(target, {
                    get(obj, prop) {

                        if (prop === "release") {
                            return (...args) => {
                                me.releases += 1;
                                return obj.release(...args);
                            };
                        }

                        if (prop !== "query") {
                            const value = obj[prop];
                            return typeof value === "function"
                                ? value.bind(obj) : value;
                        }

                        return async (sql, params) => {

                            const text = typeof sql === "string"
                                ? sql : String(sql && sql.text);
                            const values = Array.isArray(params)
                                ? params
                                : (sql && Array.isArray(sql.values)
                                    ? sql.values : []);

                            if (!lockPattern.test(text) ||
                                String(values[0]) !== String(lockKey)) {
                                return params === undefined
                                    ? obj.query(sql)
                                    : obj.query(sql, params);
                            }

                            if (me === first) {

                                me.lockRequested = true;

                                const result = await obj.query(sql, params);

                                barrier.firstPid = me.pid;
                                barrier.firstLocked = true;
                                signalFirstLocked(true);

                                // Hold the lock (and the open transaction)
                                // until PostgreSQL shows the second waiting.
                                await proveContention();

                                return result;

                            }

                            const opened = await waitForFirst();

                            barrier.secondGateOpened = opened;

                            if (!opened) {
                                const error = new Error(
                                    "I10 barrier: the first operation did " +
                                    "not acquire the lock within " +
                                    `${EXPIRY_DEADLINE_MS} ms`);
                                barrier.errors.push(error.message);
                                throw error;
                            }

                            me.lockRequested = true;

                            return obj.query(sql, params);

                        };

                    }
                });

                return {
                    query: (...args) => db.query(...args),
                    connect: async () => {
                        me.connects += 1;
                        const client = await db.connect();
                        try {
                            me.pid = Number((await client.query(
                                "SELECT pg_backend_pid() AS pid"))
                                .rows[0].pid);
                        } catch (error) {
                            me.releases += 1;
                            client.release(error);
                            throw error;
                        }
                        return wrap(client);
                    }
                };

            };

            const settled = await Promise.allSettled([
                opFirst(handleFor(roles.first)),
                opSecond(handleFor(roles.second))
            ]);

            return { roles, barrier, settled };

        };

        // Semantic bracket view: per node id, sorted - independent of
        // JSONB key or array order.
        const i10Bracket = (bracket) => ({
            championId: bracket && bracket.championId != null
                ? String(bracket.championId) : null,
            nodes: (bracket && Array.isArray(bracket.matches)
                ? bracket.matches : [])
                .map((m) => ({
                    id: String(m.id),
                    round: Number(m.round),
                    playerA: m.playerA == null ? null : String(m.playerA),
                    playerB: m.playerB == null ? null : String(m.playerB),
                    winner: m.winner == null ? null : String(m.winner),
                    resolved: m.resolved === true,
                    isFinal: m.nextMatchId === null
                }))
                .sort((x, y) => x.id.localeCompare(y.id))
        });

        const i10NodeOf = (view, id) =>
            view.nodes.find((n) => n.id === String(id));

        const i10Matches = async (tournamentId) => (await db.query(
            `SELECT id, tournament_match_id, status, winner_id
             FROM matches WHERE tournament_id = $1
             ORDER BY tournament_match_id`,
            [tournamentId])).rows.map((m) => ({
            id: String(m.id),
            node: String(m.tournament_match_id),
            status: m.status,
            winnerId: m.winner_id === null ? null : String(m.winner_id)
        }));

        const i10Seats = async (matchId) => (await db.query(
            `SELECT user_id FROM match_players WHERE match_id = $1
             ORDER BY seat_number`,
            [matchId])).rows.map((r) => String(r.user_id)).sort();

        const i10WriteFinished = async (tournamentId, matchId, winnerId) => {
            const written = await db.query(
                `UPDATE matches
                 SET status = 'FINISHED', winner_id = $2
                 WHERE id = $1 AND tournament_id = $3`,
                [matchId, winnerId, tournamentId]);
            if (written.rowCount !== 1) {
                throw new Error(
                    `i10WriteFinished: no tournament match ${matchId}`);
            }
        };

        // A started 4-player cup and its persisted round-1 assignment.
        const i10StartedCup = async () => {

            const { tournament, players } = await seedTournament({
                db, service: TournamentService, registerCount: 4
            });

            const started = await TournamentService.start(
                tournament.id, { db });

            if (!started || started.success !== true) {
                throw new Error("start() did not succeed: " +
                    JSON.stringify(started));
            }

            const view = i10Bracket(
                (await i20BracketOf(tournament.id)).bracket);

            const semis = view.nodes.filter((n) => n.round === 1);
            const finalNode = view.nodes.find((n) => n.isFinal);

            const rows = await i10Matches(tournament.id);

            const matchOf = (nodeId) =>
                rows.find((r) => r.node === nodeId);

            if (semis.length !== 2 || !finalNode ||
                !matchOf(semis[0].id) || !matchOf(semis[1].id)) {
                throw new Error("unexpected bracket shape: " +
                    JSON.stringify({ view, rows }));
            }

            const semi = (n) => ({
                nodeId: n.id,
                matchId: matchOf(n.id).id,
                winner: n.playerA,
                loser: n.playerB
            });

            return {
                tournament, players,
                semiA: semi(semis[0]),
                semiB: semi(semis[1]),
                finalNodeId: finalNode.id
            };

        };

        const i10Status = (snapshot, userId) => {
            const p = snapshot.playerStatuses.find(
                (s) => s.userId === String(userId));
            return p ? p.status : null;
        };

        const i10RaceDetail = (race) => JSON.stringify({
            pids: { first: race.roles.first.pid,
                second: race.roles.second.pid },
            ...race.barrier
        });

        const i10ContentionChecks = (label, race, lockName) => {

            const { roles, barrier } = race;

            check(`${label}.1 both calls ran on their own backend: both ` +
                "pids recorded and different",
                roles.first.pid !== null && roles.second.pid !== null &&
                roles.first.pid !== roles.second.pid,
                i10RaceDetail(race));

            check(`${label}.2 PostgreSQL confirms the second call was ` +
                `blocked by the first on the ${lockName} lock`,
                barrier.proven === true &&
                barrier.blockedByFirst === true &&
                barrier.firstLocked === true &&
                barrier.secondGateOpened === true &&
                barrier.firstPid === roles.first.pid &&
                barrier.secondPid === roles.second.pid,
                i10RaceDetail(race));

            const [one, two] = race.settled;

            for (const [name, outcome] of [["first", one],
                ["second", two]]) {
                if (outcome.status === "rejected") {
                    check(`${label}.REJ the ${name} call settled without ` +
                        "rejecting", false,
                        outcome.reason && outcome.reason.message
                            ? outcome.reason.message
                            : String(outcome.reason));
                }
            }

            const bothFulfilled = one.status === "fulfilled" &&
                two.status === "fulfilled";

            check(`${label}.3 both calls fulfilled`,
                bothFulfilled,
                `first=${one.status} second=${two.status}`);

            return bothFulfilled;

        };

        const i10ReleaseCheck = (label, race) => {
            const { roles } = race;
            check(`${label}.12 each call's client was connected and ` +
                "released exactly once, and the pool is idle",
                roles.first.connects === 1 && roles.first.releases === 1 &&
                roles.second.connects === 1 &&
                roles.second.releases === 1 &&
                db.waitingCount === 0 &&
                db.totalCount === db.idleCount,
                `first=${roles.first.connects}/${roles.first.releases} ` +
                `second=${roles.second.connects}/${roles.second.releases} ` +
                `waiting=${db.waitingCount} total=${db.totalCount} ` +
                `idle=${db.idleCount}`);
        };

        // The shared post-conditions once both semis are resolved.
        const i10FinalState = async ({ label, cup, before }) => {

            const { tournament, players, semiA, semiB, finalNodeId } = cup;

            const rows = await i10Matches(tournament.id);
            const finals = rows.filter((r) => r.node === finalNodeId);

            const winners = [String(semiA.winner), String(semiB.winner)]
                .sort();

            const seats = finals.length === 1
                ? await i10Seats(finals[0].id) : [];

            check(`${label}.6 exactly three match rows, exactly one final, ` +
                "seated by the two semi-final winners",
                rows.length === 3 &&
                new Set(rows.map((r) => r.node)).size === 3 &&
                finals.length === 1 &&
                JSON.stringify(seats) === JSON.stringify(winners),
                JSON.stringify({ rows, seats, winners }));

            const view = i10Bracket(
                (await i20BracketOf(tournament.id)).bracket);

            const nodeA = i10NodeOf(view, semiA.nodeId);
            const nodeB = i10NodeOf(view, semiB.nodeId);
            const nodeF = i10NodeOf(view, finalNodeId);

            const rowA = rows.find((r) => r.id === semiA.matchId);
            const rowB = rows.find((r) => r.id === semiB.matchId);

            check(`${label}.7 both semi-final nodes resolved with the ` +
                "winners from their persisted match rows; the final is " +
                "unresolved, holds both winners, and there is no champion",
                Boolean(nodeA) && Boolean(nodeB) && Boolean(nodeF) &&
                nodeA.resolved === true &&
                nodeA.winner === rowA.winnerId &&
                nodeB.resolved === true &&
                nodeB.winner === rowB.winnerId &&
                nodeF.resolved === false &&
                JSON.stringify([nodeF.playerA, nodeF.playerB].sort()) ===
                    JSON.stringify(winners) &&
                view.championId === null,
                JSON.stringify(view));

            check(`${label}.8 both semi-final match rows are still FINISHED ` +
                "with their original winners",
                rowA.status === "FINISHED" &&
                rowA.winnerId === String(semiA.winner) &&
                rowB.status === "FINISHED" &&
                rowB.winnerId === String(semiB.winner),
                JSON.stringify({ rowA, rowB }));

            const after = await i20Snapshot(db, tournament.id, players);

            check(`${label}.9 both semi-final losers ELIMINATED, both ` +
                "winners PLAYING",
                i10Status(after, semiA.loser) === "ELIMINATED" &&
                i10Status(after, semiB.loser) === "ELIMINATED" &&
                i10Status(after, semiA.winner) === "PLAYING" &&
                i10Status(after, semiB.winner) === "PLAYING",
                JSON.stringify(after.playerStatuses));

            check(`${label}.10 no money moved: wallets, escrows and every ` +
                "ledger record identical to the baseline; no prize or " +
                "refund row; still IN_PROGRESS",
                after.status === "IN_PROGRESS" &&
                i20SameRows(before.wallets, after.wallets,
                    ["userId", "available", "locked"]) &&
                i20SameRows(before.escrows, after.escrows,
                    ["id", "userId", "amount", "released", "status",
                        "matchId"]) &&
                i20SameRows(before.ledger, after.ledger, I20_LEDGER_KEYS) &&
                i20OfType(after, "TOURNAMENT_PRIZE").length === 0 &&
                i20OfType(after, "TOURNAMENT_REFUND").length === 0,
                JSON.stringify({ before, after }));

            check(`${label}.11 available + locked across all four wallets ` +
                "is conserved",
                i20Total(before.wallets) === i20Total(after.wallets),
                `${i20Total(before.wallets)} -> ` +
                `${i20Total(after.wallets)}`);

        };

        const i10MoneyBaseline = (label, before) => {
            check(`${label}.0b money baseline: IN_PROGRESS, four LOCKED ` +
                "escrows with nothing released, four entry rows, no prize " +
                "or refund row",
                before.status === "IN_PROGRESS" &&
                before.escrows.length === 4 &&
                before.escrows.every((e) =>
                    e.status === "LOCKED" && e.released === "0" &&
                    e.amount === I20_FEE && e.matchId === null) &&
                i20OfType(before, "TOURNAMENT_ENTRY").length === 4 &&
                i20OfType(before, "TOURNAMENT_PRIZE").length === 0 &&
                i20OfType(before, "TOURNAMENT_REFUND").length === 0 &&
                before.ledger.length === 4,
                JSON.stringify(before));
        };

        // ---- I10a: the same match recorded twice ----
        try {

            const cup = await i10StartedCup();
            const { tournament, players, semiA, semiB } = cup;

            await i20Finish(tournament.id, semiA.matchId, semiA.winner);

            await i10WriteFinished(tournament.id, semiB.matchId,
                semiB.winner);

            const view0 = i10Bracket(
                (await i20BracketOf(tournament.id)).bracket);
            const rows0 = await i10Matches(tournament.id);
            const rowB0 = rows0.find((r) => r.id === semiB.matchId);

            check("I10a.0 baseline: semi A resolved; semi B's match row " +
                "FINISHED with its winner but its node unresolved; two " +
                "match rows",
                i10NodeOf(view0, semiA.nodeId).resolved === true &&
                Boolean(rowB0) &&
                rowB0.status === "FINISHED" &&
                rowB0.winnerId === String(semiB.winner) &&
                i10NodeOf(view0, semiB.nodeId).resolved === false &&
                rows0.length === 2,
                JSON.stringify({ view0, rows0 }));

            const before = await i20Snapshot(db, tournament.id, players);

            i10MoneyBaseline("I10a", before);

            const race = await i10LockRace({
                lockPattern: I10_MATCH_LOCK,
                lockKey: semiB.matchId,
                opFirst: (handle) => TournamentService.recordMatchResult(
                    semiB.matchId, { db: handle }),
                opSecond: (handle) => TournamentService.recordMatchResult(
                    semiB.matchId, { db: handle })
            });

            if (i10ContentionChecks("I10a", race, "match")) {

                const r1 = race.settled[0].value;
                const r2 = race.settled[1].value;

                check("I10a.4 the first call advanced semi B; the second " +
                    "reported alreadyAdvanced for the same node",
                    Boolean(r1) && r1.success === true &&
                    r1.alreadyAdvanced === false &&
                    r1.nodeId === semiB.nodeId &&
                    Boolean(r2) && r2.success === true &&
                    r2.alreadyAdvanced === true &&
                    r2.nodeId === semiB.nodeId &&
                    !("nextMatches" in r2) &&
                    !("tournamentComplete" in r2),
                    JSON.stringify({ r1, r2 }));

                check("I10a.5 the first call opened exactly one match: " +
                    "the final",
                    Array.isArray(r1.nextMatches) &&
                    r1.nextMatches.length === 1 &&
                    r1.nextMatches[0].node === cup.finalNodeId,
                    JSON.stringify(r1.nextMatches));

                await i10FinalState({ label: "I10a", cup, before });

            }

            i10ReleaseCheck("I10a", race);

        } catch (error) {

            check("I10a.ERR the I10a case ran to completion", false,
                error && error.message);

        }

        // ---- I10b: both semi-finals recorded at once ----
        try {

            const cup = await i10StartedCup();
            const { tournament, players, semiA, semiB } = cup;

            await i10WriteFinished(tournament.id, semiA.matchId,
                semiA.winner);
            await i10WriteFinished(tournament.id, semiB.matchId,
                semiB.winner);

            const view0 = i10Bracket(
                (await i20BracketOf(tournament.id)).bracket);
            const rows0 = await i10Matches(tournament.id);

            check("I10b.0 baseline: both semi-final match rows FINISHED " +
                "with their winners, both nodes unresolved, two match rows",
                rows0.length === 2 &&
                rows0.every((r) => r.status === "FINISHED") &&
                rows0.find((r) => r.id === semiA.matchId).winnerId ===
                    String(semiA.winner) &&
                rows0.find((r) => r.id === semiB.matchId).winnerId ===
                    String(semiB.winner) &&
                i10NodeOf(view0, semiA.nodeId).resolved === false &&
                i10NodeOf(view0, semiB.nodeId).resolved === false,
                JSON.stringify({ view0, rows0 }));

            const before = await i20Snapshot(db, tournament.id, players);

            i10MoneyBaseline("I10b", before);

            const race = await i10LockRace({
                lockPattern: EXPIRY_LOCK,
                lockKey: tournament.id,
                opFirst: (handle) => TournamentService.recordMatchResult(
                    semiA.matchId, { db: handle }),
                opSecond: (handle) => TournamentService.recordMatchResult(
                    semiB.matchId, { db: handle })
            });

            if (i10ContentionChecks("I10b", race, "tournament")) {

                const results = race.settled.map((s) => s.value);

                const opened = results.map((r) =>
                    r && Array.isArray(r.nextMatches)
                        ? r.nextMatches.length : -1);

                // Derived from the results, not from which semi was
                // designated first.
                const firstDone = results[opened.indexOf(0)];
                const secondDone = results[opened.indexOf(1)];

                check("I10b.4 both calls advanced (neither alreadyAdvanced), " +
                    "each its own semi-final node",
                    results.every((r) =>
                        Boolean(r) && r.success === true &&
                        r.alreadyAdvanced === false) &&
                    JSON.stringify(results.map((r) => r.nodeId).sort()) ===
                        JSON.stringify(
                            [semiA.nodeId, semiB.nodeId].sort()),
                    JSON.stringify(results));

                check("I10b.5 one advancement opened no match and the " +
                    "other opened exactly the final, after the first's " +
                    "committed bracket",
                    Boolean(firstDone) && Boolean(secondDone) &&
                    JSON.stringify([...opened].sort()) === "[0,1]" &&
                    secondDone.nextMatches[0].node === cup.finalNodeId &&
                    secondDone.tournamentComplete === false &&
                    firstDone.tournamentComplete === false,
                    JSON.stringify({ opened, results }));

                await i10FinalState({ label: "I10b", cup, before });

            }

            i10ReleaseCheck("I10b", race);

        } catch (error) {

            check("I10b.ERR the I10b case ran to completion", false,
                error && error.message);

        }

        // ---- I22 (P1F-73): a foreign tournament match is refused ----
        //
        // canPlayMatch(matchId, userId, { db }) takes NO tournament id:
        // the tournament is derived from the match row (matches JOIN
        // tournaments), and the player must be playerA/playerB of that
        // match's node in THAT tournament's persisted bracket, not
        // eliminated in THAT bracket (TournamentService.js:1001-1065).
        //
        // Two running tournaments. Player X is entered in BOTH: X loses
        // a semi-final in A (ELIMINATED there) while still PLAYING in B
        // - so this also proves an elimination does not leak across
        // tournaments. Every match, node id and round is read from the
        // persisted brackets; no seeding position is assumed. The A
        // semi-final result is recorded the C1 way (FINISHED row +
        // recordMatchResult); no settlement function is called.
        // canPlayMatch is read-only: I22.8 proves both tournaments are
        // untouched by the checks.
        try {

            // ---- tournament A: four entrants, started ----
            const { tournament: tA, players: playersA } =
                await seedTournament({
                    db, service: TournamentService, registerCount: 4
                });

            const startedA = await TournamentService.start(
                tA.id, { db });

            if (!startedA || startedA.success !== true) {
                throw new Error("start(A) did not succeed: " +
                    JSON.stringify(startedA));
            }

            const viewA0 = i10Bracket((await i20BracketOf(tA.id)).bracket);
            const rowsA = await i10Matches(tA.id);
            const semisA = viewA0.nodes.filter((n) => n.round === 1);

            if (semisA.length !== 2 || rowsA.length !== 2) {
                throw new Error("unexpected A bracket: " +
                    JSON.stringify({ viewA0, rowsA }));
            }

            const matchOfNodeA = (nodeId) =>
                rowsA.find((r) => r.node === nodeId);

            // X: any A entrant; the persisted bracket says where X sits.
            const X = String(playersA[0].id);

            const xSemiA = semisA.find((n) =>
                n.playerA === X || n.playerB === X);
            const otherSemiA = semisA.find((n) => n !== xSemiA);

            if (!xSemiA || !otherSemiA ||
                !matchOfNodeA(xSemiA.id) || !matchOfNodeA(otherSemiA.id)) {
                throw new Error("X's A semi-final not found: " +
                    JSON.stringify(viewA0));
            }

            const xOpponentA = xSemiA.playerA === X
                ? xSemiA.playerB : xSemiA.playerA;

            // Z: an ACTIVE A-only player (the other A semi-final).
            const Z = otherSemiA.playerA;

            // ---- tournament B: three fresh entrants + X, started ----
            const { tournament: tB, players: freshB } =
                await seedTournament({
                    db, service: TournamentService, registerCount: 3
                });

            const xEntersB = await TournamentService.register(
                tB.id, X, { db });

            if (!xEntersB || xEntersB.success !== true) {
                throw new Error("X could not register in B: " +
                    JSON.stringify(xEntersB));
            }

            const startedB = await TournamentService.start(
                tB.id, { db });

            if (!startedB || startedB.success !== true) {
                throw new Error("start(B) did not succeed: " +
                    JSON.stringify(startedB));
            }

            const viewB0 = i10Bracket((await i20BracketOf(tB.id)).bracket);
            const rowsB = await i10Matches(tB.id);
            const semisB = viewB0.nodes.filter((n) => n.round === 1);

            if (semisB.length !== 2 || rowsB.length !== 2) {
                throw new Error("unexpected B bracket: " +
                    JSON.stringify({ viewB0, rowsB }));
            }

            const matchOfNodeB = (nodeId) =>
                rowsB.find((r) => r.node === nodeId);

            const xSemiB = semisB.find((n) =>
                n.playerA === X || n.playerB === X);
            const otherSemiB = semisB.find((n) => n !== xSemiB);

            if (!xSemiB || !otherSemiB ||
                !matchOfNodeB(xSemiB.id) || !matchOfNodeB(otherSemiB.id)) {
                throw new Error("X's B semi-final not found: " +
                    JSON.stringify(viewB0));
            }

            // Y: a B-only player, seated in the B semi-final X is not in.
            const Y = otherSemiB.playerA;

            const playersB = [...freshB, { id: X }];

            // ---- X loses in A ----
            await i20Finish(tA.id, matchOfNodeA(xSemiA.id).id, xOpponentA);

            // ---- snapshots, before any authorization check ----
            const snapA = await i20Snapshot(db, tA.id, playersA);
            const snapB = await i20Snapshot(db, tB.id, playersB);
            const viewA = i10Bracket((await i20BracketOf(tA.id)).bracket);
            const viewB = i10Bracket((await i20BracketOf(tB.id)).bracket);

            check("I22.0 both tournaments IN_PROGRESS; X is ELIMINATED in " +
                "A and PLAYING in B; Z and Y are entered in one tournament " +
                "only",
                snapA.status === "IN_PROGRESS" &&
                snapB.status === "IN_PROGRESS" &&
                i10Status(snapA, X) === "ELIMINATED" &&
                i10Status(snapB, X) === "PLAYING" &&
                i10Status(snapA, Z) === "PLAYING" &&
                i10Status(snapB, Z) === null &&
                i10Status(snapB, Y) === "PLAYING" &&
                i10Status(snapA, Y) === null,
                JSON.stringify({ a: snapA.playerStatuses,
                    b: snapB.playerStatuses }));

            const can = (matchId, userId) =>
                TournamentService.canPlayMatch(matchId, userId, { db });

            // ---- I22.1 / I22.2: an active A player on B's matches ----
            const zOnB1 = await can(matchOfNodeB(xSemiB.id).id, Z);

            check("I22.1 an active A-only player is refused B's first " +
                "semi-final (NOT_YOUR_MATCH)",
                zOnB1.allowed === false &&
                zOnB1.reason === "NOT_YOUR_MATCH",
                JSON.stringify(zOnB1));

            const zOnB2 = await can(matchOfNodeB(otherSemiB.id).id, Z);

            check("I22.2 ...and B's second semi-final (NOT_YOUR_MATCH)",
                zOnB2.allowed === false &&
                zOnB2.reason === "NOT_YOUR_MATCH",
                JSON.stringify(zOnB2));

            // ---- I22.3: control - a B player on their own B match ----
            const yOnB = await can(matchOfNodeB(otherSemiB.id).id, Y);

            check("I22.3 a legitimate B player is allowed their own B " +
                "match, at the persisted node and round",
                yOnB.allowed === true &&
                yOnB.nodeId === otherSemiB.id &&
                yOnB.round === otherSemiB.round,
                JSON.stringify(yOnB));

            // ---- I22.4: X in B, despite being eliminated in A ----
            const xOnB = await can(matchOfNodeB(xSemiB.id).id, X);

            check("I22.4 X is allowed X's own B match despite being " +
                "ELIMINATED in A - elimination does not leak across " +
                "tournaments",
                xOnB.allowed === true &&
                xOnB.nodeId === xSemiB.id &&
                xOnB.round === xSemiB.round,
                JSON.stringify(xOnB));

            // ---- I22.5 / I22.6: X in A ----
            const xOnOtherA = await can(matchOfNodeA(otherSemiA.id).id, X);

            check("I22.5 X is refused an A match X is not seated in " +
                "(NOT_YOUR_MATCH)",
                xOnOtherA.allowed === false &&
                xOnOtherA.reason === "NOT_YOUR_MATCH",
                JSON.stringify(xOnOtherA));

            const xOnOwnA = await can(matchOfNodeA(xSemiA.id).id, X);

            check("I22.6 X is refused X's own finished A semi-final " +
                "(MATCH_FINISHED)",
                xOnOwnA.allowed === false &&
                xOnOwnA.reason === "MATCH_FINISHED",
                JSON.stringify(xOnOwnA));

            // ---- I22.7: a B-only player on an A match ----
            const yOnA = await can(matchOfNodeA(otherSemiA.id).id, Y);

            check("I22.7 a B-only player is refused an A match " +
                "(NOT_YOUR_MATCH)",
                yOnA.allowed === false &&
                yOnA.reason === "NOT_YOUR_MATCH",
                JSON.stringify(yOnA));

            // ---- I22.8: the checks changed nothing ----
            const snapA2 = await i20Snapshot(db, tA.id, playersA);
            const snapB2 = await i20Snapshot(db, tB.id, playersB);
            const viewA2 = i10Bracket((await i20BracketOf(tA.id)).bracket);
            const viewB2 = i10Bracket((await i20BracketOf(tB.id)).bracket);

            const sameView = (p, q) =>
                p.championId === q.championId &&
                i20SameRows(p.nodes, q.nodes,
                    ["id", "round", "playerA", "playerB", "winner",
                        "resolved", "isFinal"]);

            check("I22.8 both tournaments' financial snapshots and " +
                "persisted brackets are unchanged by the authorization " +
                "checks",
                i20SameSnapshot(snapA, snapA2) &&
                i20SameSnapshot(snapB, snapB2) &&
                sameView(viewA, viewA2) &&
                sameView(viewB, viewB2),
                JSON.stringify({ snapA, snapA2, snapB, snapB2 }));

        } catch (error) {

            check("I22.ERR the I22 case ran to completion", false,
                error && error.message);

        }

        // ---- I3 (P1F-74): a 16-player tournament, end to end ----
        //
        // Sixteen entrants through the real register(), start(),
        // recordMatchResult() and finalize(), all on { db }. Every round
        // is re-read from the persisted bracket and match rows; seat A
        // wins every node (results written the C1 way: FINISHED row +
        // the real recordMatchResult; no settlement function is called).
        //
        // Expected prizes are HARD-CODED, not recomputed with the module
        // under test: a 32,000,000 pool, a 10% platform fee of
        // 3,200,000 (decided 2026-12-06), and the winner taking the
        // whole 28,800,000 net pool (decided 2026-12-06). Re-baselined
        // 2026-12-13: the old 70/20/5/5 split (22,400,000 / 6,400,000 /
        // 1,600,000 + 1,600,000) predates that decision.
        const I3_POOL = "32000000";
        const I3_PLATFORM_FEE = "3200000";
        const I3_NET_POOL = "28800000";
        const I3_CHAMPION = "28800000";
        const I3_RUNNER_UP = "0";
        const I3_THIRD_EACH = "0";
        const I3_TOTAL = "160000000";
        const I3_PAID_TOTAL = "156800000";
        const I3_ROUND_SIZES = [8, 4, 2, 1];

        try {

            const { tournament, players } = await seedTournament({
                db, service: TournamentService,
                maxPlayers: 16, registerCount: 16
            });

            const tid = tournament.id;
            const playerIds = players.map((p) => String(p.id)).sort();

            const counters = async () => (await db.query(
                `SELECT status, registered_players, prize_pool
                 FROM tournaments WHERE id = $1`, [tid])).rows[0];

            const seatCount = async () => Number((await db.query(
                `SELECT COUNT(*)::int AS n FROM match_players
                 WHERE match_id IN (
                     SELECT id FROM matches WHERE tournament_id = $1)`,
                [tid])).rows[0].n);

            // ---- after registration ----
            const seeded = await i20Snapshot(db, tid, players);
            const c0 = await counters();
            const seeds = (await db.query(
                `SELECT seed FROM tournament_players
                 WHERE tournament_id = $1 ORDER BY seed`,
                [tid])).rows.map((r) => Number(r.seed));

            check("I3.0 sixteen registrations: FULL, 16 registered, pool " +
                "32000000, seeds 1-16, every wallet 8000000 available / " +
                "2000000 locked, 16 LOCKED escrows, 16 entry rows",
                c0.status === "FULL" &&
                Number(c0.registered_players) === 16 &&
                String(c0.prize_pool) === I3_POOL &&
                seeds.length === 16 &&
                seeds.every((s, i) => s === i + 1) &&
                seeded.wallets.length === 16 &&
                seeded.wallets.every((w) =>
                    w.available === "8000000" && w.locked === I20_FEE) &&
                seeded.escrows.length === 16 &&
                seeded.escrows.every((e) =>
                    e.status === "LOCKED" && e.released === "0" &&
                    e.amount === I20_FEE && e.matchId === null) &&
                i20OfType(seeded, "TOURNAMENT_ENTRY").length === 16 &&
                seeded.ledger.length === 16,
                JSON.stringify({ c0, seeds }));

            // ---- start ----
            const started = await TournamentService.start(tid, { db });

            const rows1 = await i10Matches(tid);

            check("I3.1 start() opens exactly 8 round-1 matches with 16 " +
                "seats and no match escrow",
                Boolean(started) && started.success === true &&
                started.alreadyStarted === false &&
                Array.isArray(started.matches) &&
                started.matches.length === 8 &&
                rows1.length === 8 &&
                await seatCount() === 16 &&
                Number((await db.query(
                    `SELECT COUNT(*)::int AS n FROM escrows
                     WHERE match_id IN (
                         SELECT id FROM matches WHERE tournament_id = $1)`,
                    [tid])).rows[0].n) === 0,
                JSON.stringify({ started, rows1 }));

            if (!started || started.success !== true) {
                throw new Error("start() did not succeed: " +
                    JSON.stringify(started));
            }

            const postStart = await i20Snapshot(db, tid, players);

            // ---- play, round by round ----
            const losers = { 1: [], 2: [], 3: [], 4: [] };
            const resolvedIds = new Set();
            let finalWinner = null;

            const i3PlayRound = async (round) => {

                const raw = (await i20BracketOf(tid)).bracket;
                const view = i10Bracket(raw);
                const nextOf = new Map(raw.matches.map(
                    (m) => [String(m.id),
                        m.nextMatchId == null ? null
                            : String(m.nextMatchId)]));

                const nodes = view.nodes.filter((n) => n.round === round);
                const rows = await i10Matches(tid);
                const open = rows.filter((r) => r.status !== "FINISHED");
                const expected = I3_ROUND_SIZES[round - 1];

                const shapeProblems = [];

                if (nodes.length !== expected) {
                    shapeProblems.push(`nodes=${nodes.length}`);
                }
                if (open.length !== expected) {
                    shapeProblems.push(`open=${open.length}`);
                }
                for (const r of open) {
                    if (!nodes.some((n) => n.id === r.node)) {
                        shapeProblems.push(`row ${r.node} not in round`);
                    }
                }
                for (const n of nodes) {
                    const forNode = rows.filter((r) => r.node === n.id);
                    if (forNode.length !== 1) {
                        shapeProblems.push(
                            `node ${n.id} has ${forNode.length} rows`);
                        continue;
                    }
                    const seats = await i10Seats(forNode[0].id);
                    if (JSON.stringify(seats) !==
                        JSON.stringify([n.playerA, n.playerB].sort())) {
                        shapeProblems.push(`seats of ${n.id}`);
                    }
                }

                check(`I3.2.r${round}a round ${round}: exactly ${expected} ` +
                    "open matches, one per node of this round, seated by " +
                    "the node's players",
                    shapeProblems.length === 0,
                    JSON.stringify(shapeProblems));

                if (shapeProblems.length > 0) {
                    throw new Error(`round ${round} shape: ` +
                        JSON.stringify(shapeProblems));
                }

                const resultProblems = [];

                for (const n of [...nodes].sort(
                    (x, y) => x.id.localeCompare(y.id))) {

                    const row = rows.find((r) => r.node === n.id);
                    const next = nextOf.get(n.id);

                    const sibling = next === null ? null
                        : nodes.find((m) =>
                            m.id !== n.id && nextOf.get(m.id) === next);

                    const siblingResolved =
                        Boolean(sibling) && resolvedIds.has(sibling.id);

                    const result = await i20Finish(tid, row.id, n.playerA);

                    resolvedIds.add(n.id);
                    losers[round].push(n.playerB);

                    if (round === 4) {
                        finalWinner = n.playerA;
                    }

                    const nm = Array.isArray(result.nextMatches)
                        ? result.nextMatches : null;

                    const ok =
                        result.success === true &&
                        result.alreadyAdvanced === false &&
                        result.nodeId === n.id &&
                        String(result.winnerId) === n.playerA &&
                        String(result.eliminatedId) === n.playerB &&
                        nm !== null &&
                        (siblingResolved
                            ? (nm.length === 1 && nm[0].node === next)
                            : nm.length === 0) &&
                        result.tournamentComplete === (round === 4);

                    if (!ok) {
                        resultProblems.push({ node: n.id, siblingResolved,
                            result });
                    }

                }

                check(`I3.2.r${round}b round ${round}: every result advanced ` +
                    "its node (winner A, loser B), opened the next match " +
                    "only once its sibling feeder had resolved, and only " +
                    "the final completed the bracket",
                    resultProblems.length === 0,
                    JSON.stringify(resultProblems));

            };

            for (const round of [1, 2, 3, 4]) {
                await i3PlayRound(round);
            }

            // ---- the completed bracket ----
            const rowsDone = await i10Matches(tid);
            const viewDone = i10Bracket((await i20BracketOf(tid)).bracket);

            check("I3.3 exactly 15 distinct match rows, all FINISHED, and " +
                "30 match-player rows",
                rowsDone.length === 15 &&
                new Set(rowsDone.map((r) => r.node)).size === 15 &&
                rowsDone.every((r) => r.status === "FINISHED") &&
                await seatCount() === 30,
                JSON.stringify(rowsDone));

            check("I3.4 all 15 nodes resolved, each winner equal to its " +
                "persisted match row's winner_id, and championId equal to " +
                "the final winner",
                viewDone.nodes.length === 15 &&
                viewDone.nodes.every((n) => {
                    const row = rowsDone.find((r) => r.node === n.id);
                    return n.resolved === true && Boolean(row) &&
                        n.winner === row.winnerId;
                }) &&
                finalWinner !== null &&
                viewDone.championId === finalWinner,
                JSON.stringify(viewDone));

            const postPlay = await i20Snapshot(db, tid, players);

            check("I3.5 the champion is PLAYING and the other 15 players " +
                "ELIMINATED",
                postPlay.playerStatuses.length === 16 &&
                i10Status(postPlay, finalWinner) === "PLAYING" &&
                postPlay.playerStatuses
                    .filter((p) => p.userId !== finalWinner)
                    .every((p) => p.status === "ELIMINATED"),
                JSON.stringify(postPlay.playerStatuses));

            check("I3.6 no money moved during play: wallets, escrows and " +
                "every ledger record identical to the post-start snapshot",
                postPlay.status === "IN_PROGRESS" &&
                postStart.status === "IN_PROGRESS" &&
                i20SameRows(postStart.wallets, postPlay.wallets,
                    ["userId", "available", "locked"]) &&
                i20SameRows(postStart.escrows, postPlay.escrows,
                    ["id", "userId", "amount", "released", "status",
                        "matchId"]) &&
                i20SameRows(postStart.ledger, postPlay.ledger,
                    I20_LEDGER_KEYS),
                JSON.stringify({ postStart, postPlay }));

            // ---- who placed where, from the recorded losers ----
            const champion = finalWinner;
            const runnerUp = losers[4][0];
            const thirds = [...losers[3]].sort();

            // Re-baselined 2026-12-13 (winner takes all, decided
            // 2026-12-06): only the champion is paid, the whole
            // 28,800,000 net pool; the runner-up and the two
            // semi-final losers receive nothing.
            const expectedPrize = new Map([
                [champion, I3_CHAMPION]
            ]);

            const expectedAvailable = new Map([
                [champion, "36800000"]
            ]);

            // ---- first finalize ----
            const first = await TournamentService.finalize(tid, { db });

            check("I3.7 the first finalize() succeeds over the 32000000 " +
                "pool for the bracket champion",
                Boolean(first) && first.success === true &&
                first.alreadyFinalized === false &&
                String(first.poolUnits) === I3_POOL &&
                String(first.platformFee) === I3_PLATFORM_FEE &&
                String(first.netPoolUnits) === I3_NET_POOL &&
                String(first.championId) === champion,
                JSON.stringify(first));

            const paid = await i20Snapshot(db, tid, players);
            const prizes = i20OfType(paid, "TOURNAMENT_PRIZE");

            // Re-baselined 2026-12-13 (winner takes all, decided
            // 2026-12-06): exactly one prize row, the champion's.
            check("I3.8 exactly one prize row with the exact amount to " +
                "the champion, and no prize row for the runner-up or " +
                "either semi-final loser",
                losers[4].length === 1 && losers[3].length === 2 &&
                prizes.length === 1 &&
                new Set(prizes.map((r) => r.userId)).size === 1 &&
                prizes.every((r) =>
                    expectedPrize.get(r.userId) === r.amount),
                JSON.stringify({ prizes, champion, runnerUp, thirds }));

            check("I3.9 each prize row's balance_before is the recipient's " +
                "available before finalize and balance_after adds exactly " +
                "the prize",
                prizes.length === 1 &&
                prizes.every((r) => {
                    const w = i20WalletOf(postPlay, r.userId);
                    return Boolean(w) &&
                        r.balanceBefore === w.available &&
                        r.balanceAfter === (BigInt(w.available) +
                            BigInt(r.amount)).toString();
                }),
                JSON.stringify(prizes));

            check("I3.10 all 16 escrows SETTLED and fully released",
                paid.escrows.length === 16 &&
                paid.escrows.every((e) =>
                    e.status === "SETTLED" && e.released === e.amount),
                JSON.stringify(paid.escrows));

            // Re-baselined 2026-12-13 (winner takes all, decided
            // 2026-12-06): champion 36,800,000 (8,000,000 +
            // 28,800,000); the other 15 players stay at 8,000,000.
            check("I3.11 wallets exact: champion 36800000, the other 15 " +
                "players 8000000; nothing locked",
                paid.wallets.length === 16 &&
                paid.wallets.every((w) =>
                    w.locked === "0" &&
                    w.available ===
                        (expectedAvailable.get(w.userId) || "8000000")) &&
                paid.wallets.filter((w) =>
                    !expectedAvailable.has(w.userId)).length === 15,
                JSON.stringify(paid.wallets));

            // Re-baselined 2026-12-13 (fee decided 2026-12-06):
            // the wallets hold 3,200,000 less than the 160,000,000
            // they started with - the fee, which sits in
            // platform_fees - and there are 17 ledger rows (16
            // entry + 1 prize).
            check("I3.12 available + locked is 160000000 before and " +
                "156800000 after (the 3200000 fee); " +
                "17 ledger rows (16 entry, 1 prize, 0 refund); entry rows " +
                "identical field for field",
                i20Total(seeded.wallets).toString() === I3_TOTAL &&
                i20Total(paid.wallets).toString() === I3_PAID_TOTAL &&
                paid.ledger.length === 17 &&
                i20OfType(paid, "TOURNAMENT_ENTRY").length === 16 &&
                i20OfType(paid, "TOURNAMENT_REFUND").length === 0 &&
                i20SameRows(i20OfType(postStart, "TOURNAMENT_ENTRY"),
                    i20OfType(paid, "TOURNAMENT_ENTRY"), I20_LEDGER_KEYS),
                JSON.stringify(paid.ledger));

            check("I3.13 the tournament is FINISHED and the champion's " +
                "player row is CHAMPION",
                paid.status === "FINISHED" &&
                i10Status(paid, champion) === "CHAMPION" &&
                JSON.stringify(paid.playerStatuses
                    .map((p) => p.userId).sort()) ===
                    JSON.stringify(playerIds),
                JSON.stringify(paid.playerStatuses));

            // ---- second finalize ----
            const second = await TournamentService.finalize(tid, { db });
            const paidAgain = await i20Snapshot(db, tid, players);

            const normalise = (payouts) => (payouts || [])
                .map((p) => ({ userId: String(p.playerId),
                    amount: String(p.amount) }))
                .sort((x, y) => x.userId.localeCompare(y.userId));

            const ledgerPrizes = prizes
                .map((r) => ({ userId: r.userId, amount: r.amount }))
                .sort((x, y) => x.userId.localeCompare(y.userId));

            check("I3.14 a second finalize() is alreadyFinalized, reports " +
                "the persisted payouts, and changes nothing",
                Boolean(second) && second.success === true &&
                second.alreadyFinalized === true &&
                i20SameRows(normalise(second.payouts), ledgerPrizes,
                    ["userId", "amount"]) &&
                i20SameRows(normalise(first.payouts), ledgerPrizes,
                    ["userId", "amount"]) &&
                i20SameSnapshot(paid, paidAgain),
                JSON.stringify({ second, paid, paidAgain }));

            check("I3.15 no pool waiter remains and every client is idle",
                db.waitingCount === 0 && db.totalCount === db.idleCount,
                `waiting=${db.waitingCount} total=${db.totalCount} ` +
                `idle=${db.idleCount}`);

        } catch (error) {

            check("I3.ERR the I3 case ran to completion", false,
                error && error.message);

        }

        // ============================================================
        // P1F-132B: I23, I24, I5, I4, I9, I21, I1, I6, I7, I8, I11, I2,
        // I16 and I17
        // ============================================================
        //
        // Every bracket result below is written the C1 way - the scratch
        // match row FINISHED with its winner_id, then the REAL
        // recordMatchResult(..., { db }). No settlement function runs, so
        // none of these cases is evidence about the settlement
        // transaction or about ordinary paid 1v1 settlement; that is
        // I25, with I13, I14 and I15, implemented for real in
        // TournamentPostgresIntegrationTest (see I.SKIP below).
        //
        // Every tournament is built fresh by seedTournament(): distinct
        // users, each funded 10,000,000, each paying the 2,000,000 fee
        // through the real register(). Expected prizes are HARD-CODED
        // from the decided settlement (10% platform fee + winner
        // takes the whole net pool, decided 2026-12-06) - never
        // recomputed with the module under test:
        //   4 players, pool  8,000,000: fee 800,000, champion 7,200,000
        //   8 players, pool 16,000,000: fee 1,600,000, champion 14,400,000
        // Re-baselined 2026-12-13: the old 70/20/10 split (a field of
        // 4 paying two placings, renormalised to 7778/2222 bps) predates
        // that decision.

        const P132_AFTER_FEE = "8000000";
        const P132_REFUNDED = "10000000";
        const P132_FOUR_TOTAL = "40000000";
        const P132_FOUR_PAID_TOTAL = "39200000";
        const P132_THREE_TOTAL = "30000000";
        const P132_THREE_POOL = "6000000";
        const P132_EIGHT_POOL = "16000000";
        const P132_EIGHT_CHAMPION = "14400000";
        const P132_EIGHT_RUNNER_UP = "0";
        const P132_EIGHT_THIRD_EACH = "0";
        const P132_EIGHT_TOTAL = "80000000";
        const P132_EIGHT_PAID_TOTAL = "78400000";

        const p132Record = async (tournamentId, matchId, winnerId) => {
            await i10WriteFinished(tournamentId, matchId, winnerId);
            return TournamentService.recordMatchResult(matchId, { db });
        };

        const p132View = async (tournamentId) =>
            i10Bracket((await i20BracketOf(tournamentId)).bracket);

        const p132Fees = async (tournamentId) => (await db.query(
            `SELECT tournament_match_id, entry_fee
             FROM matches WHERE tournament_id = $1
             ORDER BY tournament_match_id`,
            [tournamentId])).rows;

        const p132MatchEscrows = async (tournamentId) => Number((await db.query(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE match_id IN (
                 SELECT id FROM matches WHERE tournament_id = $1)`,
            [tournamentId])).rows[0].n);

        const p132PlayerEscrows = async (players) => (await db.query(
            `SELECT tournament_id, match_id, status FROM escrows
             WHERE user_id = ANY($1::uuid[])`,
            [players.map((p) => String(p.id))])).rows;

        const p132SeatTotal = async (tournamentId) => Number((await db.query(
            `SELECT COUNT(*)::int AS n FROM match_players
             WHERE match_id IN (
                 SELECT id FROM matches WHERE tournament_id = $1)`,
            [tournamentId])).rows[0].n);

        const p132Counters = async (tournamentId) => (await db.query(
            `SELECT status, registered_players, prize_pool
             FROM tournaments WHERE id = $1`, [tournamentId])).rows[0];

        // Wallets, escrows and every ledger row - player statuses
        // excluded, so it can compare across an elimination.
        const p132SameMoney = (a, b) =>
            i20SameRows(a.wallets, b.wallets,
                ["userId", "available", "locked"]) &&
            i20SameRows(a.escrows, b.escrows,
                ["id", "userId", "amount", "released", "status",
                    "matchId"]) &&
            i20SameRows(a.ledger, b.ledger, I20_LEDGER_KEYS);

        const p132Sum = (rows) =>
            rows.reduce((sum, r) => sum + BigInt(r.amount), 0n);

        const p132Payouts = (payouts) => (payouts || [])
            .map((p) => ({ userId: String(p.playerId),
                amount: String(p.amount) }))
            .sort((x, y) => x.userId.localeCompare(y.userId));

        const p132LedgerPayouts = (rows) => rows
            .map((r) => ({ userId: r.userId, amount: r.amount }))
            .sort((x, y) => x.userId.localeCompare(y.userId));

        // ---- Batch 1: I23, I24, I5 - bracket structure ----
        try {

            const cup = await i10StartedCup();
            const tid = cup.tournament.id;

            const feesAtStart = await p132Fees(tid);
            const escrowsAtStart = await p132PlayerEscrows(cup.players);
            const matchEscrowsAtStart = await p132MatchEscrows(tid);

            const afterA = await p132Record(
                tid, cup.semiA.matchId, cup.semiA.winner);
            const rowsAfterA = await i10Matches(tid);
            const finalAfterA = i10NodeOf(await p132View(tid),
                cup.finalNodeId);
            const finalSlotsA = finalAfterA
                ? [finalAfterA.playerA, finalAfterA.playerB] : [];

            check("I5.1 after ONE semi-final the final is not created: " +
                "no next match is opened, still exactly 2 match rows, and " +
                "the final node is unresolved and not yet playable",
                Boolean(afterA) && afterA.success === true &&
                afterA.alreadyAdvanced === false &&
                Array.isArray(afterA.nextMatches) &&
                afterA.nextMatches.length === 0 &&
                afterA.tournamentComplete === false &&
                rowsAfterA.length === 2 &&
                !rowsAfterA.some((r) => r.node === cup.finalNodeId) &&
                Boolean(finalAfterA) && finalAfterA.resolved === false &&
                finalSlotsA.some((s) => s === null) &&
                finalSlotsA.every((s) => s === null || s === cup.semiA.winner),
                JSON.stringify({ afterA, rowsAfterA, finalAfterA }));

            const afterB = await p132Record(
                tid, cup.semiB.matchId, cup.semiB.winner);
            const rowsAfterB = await i10Matches(tid);
            const finalRows = rowsAfterB.filter(
                (r) => r.node === cup.finalNodeId);
            const finalSeats = finalRows.length === 1
                ? await i10Seats(finalRows[0].id) : null;

            check("I5.2 the second semi-final opens the final exactly once, " +
                "seated by the two semi-final winners and still unplayed",
                Boolean(afterB) && afterB.success === true &&
                afterB.alreadyAdvanced === false &&
                Array.isArray(afterB.nextMatches) &&
                afterB.nextMatches.length === 1 &&
                afterB.nextMatches[0].node === cup.finalNodeId &&
                afterB.tournamentComplete === false &&
                rowsAfterB.length === 3 && finalRows.length === 1 &&
                finalRows[0].status !== "FINISHED" &&
                finalRows[0].winnerId === null &&
                JSON.stringify(finalSeats) === JSON.stringify(
                    [cup.semiA.winner, cup.semiB.winner].sort()),
                JSON.stringify({ afterB, rowsAfterB, finalSeats }));

            const feesAll = await p132Fees(tid);

            check("I23 every tournament match has entry_fee 0 - both " +
                "semi-finals at start and the final the bracket opened later",
                feesAtStart.length === 2 && feesAll.length === 3 &&
                feesAtStart.every((r) => Number(r.entry_fee) === 0) &&
                feesAll.every((r) => Number(r.entry_fee) === 0) &&
                feesAll.some((r) =>
                    String(r.tournament_match_id) === cup.finalNodeId),
                JSON.stringify({ feesAtStart, feesAll }));

            const matchEscrowsAll = await p132MatchEscrows(tid);
            const escrowsAll = await p132PlayerEscrows(cup.players);
            const onlyTournamentEscrows = (list) => list.length === 4 &&
                list.every((e) => String(e.tournament_id) === String(tid) &&
                    e.match_id === null && e.status === "LOCKED");

            check("I24 no tournament match has an escrow row: zero escrows " +
                "reference any of the three matches, at start and after the " +
                "final opened, and each entrant's only escrow is the " +
                "tournament one (match_id NULL, still LOCKED)",
                matchEscrowsAtStart === 0 && matchEscrowsAll === 0 &&
                onlyTournamentEscrows(escrowsAtStart) &&
                onlyTournamentEscrows(escrowsAll),
                JSON.stringify({ matchEscrowsAtStart, matchEscrowsAll,
                    escrowsAtStart, escrowsAll }));

        } catch (error) {

            check("I5/I23/I24.ERR the batch 1 cases ran to completion",
                false, error && error.message);

        }

        // ---- Batch 2: I4, I9, I21 - single-match bracket behaviour ----
        try {

            const cup = await i10StartedCup();
            const tid = cup.tournament.id;

            const before = await i20Snapshot(db, tid, cup.players);
            const nodeBefore = i10NodeOf(await p132View(tid),
                cup.semiA.nodeId);

            const first = await p132Record(
                tid, cup.semiA.matchId, cup.semiA.winner);

            const viewA = await p132View(tid);
            const nodeA = i10NodeOf(viewA, cup.semiA.nodeId);
            const nodeOtherA = i10NodeOf(viewA, cup.semiB.nodeId);
            const finalA = i10NodeOf(viewA, cup.finalNodeId);
            const rowsA = await i10Matches(tid);
            const afterA = await i20Snapshot(db, tid, cup.players);
            const otherRowA = rowsA.find((r) => r.id === cup.semiB.matchId);

            check("I4.1 a first-round result advances its node for the " +
                "recorded winner, eliminates exactly the other seat, and " +
                "carries the winner - not the loser - into the final node",
                Boolean(nodeBefore) && nodeBefore.resolved === false &&
                nodeBefore.winner === null &&
                Boolean(first) && first.success === true &&
                first.alreadyAdvanced === false &&
                first.nodeId === cup.semiA.nodeId &&
                String(first.winnerId) === cup.semiA.winner &&
                String(first.eliminatedId) === cup.semiA.loser &&
                Boolean(nodeA) && nodeA.resolved === true &&
                nodeA.winner === cup.semiA.winner &&
                Boolean(finalA) &&
                [finalA.playerA, finalA.playerB].includes(cup.semiA.winner) &&
                ![finalA.playerA, finalA.playerB].includes(cup.semiA.loser),
                JSON.stringify({ nodeBefore, first, nodeA, finalA }));

            check("I4.2 only the loser is ELIMINATED; the winner and both " +
                "players of the other semi-final are still PLAYING; the " +
                "other semi-final is untouched; and no money moved",
                i10Status(afterA, cup.semiA.loser) === "ELIMINATED" &&
                i10Status(afterA, cup.semiA.winner) === "PLAYING" &&
                i10Status(afterA, cup.semiB.winner) === "PLAYING" &&
                i10Status(afterA, cup.semiB.loser) === "PLAYING" &&
                Boolean(nodeOtherA) && nodeOtherA.resolved === false &&
                Boolean(otherRowA) && otherRowA.status !== "FINISHED" &&
                p132SameMoney(before, afterA),
                JSON.stringify({ statuses: afterA.playerStatuses,
                    nodeOtherA, otherRowA }));

            // ---- I9: the same result recorded again ----
            const again = await TournamentService.recordMatchResult(
                cup.semiA.matchId, { db });

            const viewAgain = await p132View(tid);
            const rowsAgain = await i10Matches(tid);
            const afterAgain = await i20Snapshot(db, tid, cup.players);

            check("I9.1 recording the same result again is alreadyAdvanced " +
                "for that node and reports no further advancement",
                Boolean(again) && again.success === true &&
                again.alreadyAdvanced === true &&
                again.nodeId === cup.semiA.nodeId &&
                again.tournamentComplete !== true &&
                !(Array.isArray(again.nextMatches) &&
                    again.nextMatches.length > 0),
                JSON.stringify(again));

            check("I9.2 ...and changes nothing: bracket, match rows, " +
                "player statuses, wallets, escrows and every ledger row " +
                "identical to the state after the first recording",
                JSON.stringify(viewAgain) === JSON.stringify(viewA) &&
                JSON.stringify(rowsAgain) === JSON.stringify(rowsA) &&
                i20SameSnapshot(afterA, afterAgain),
                JSON.stringify({ viewA, viewAgain, rowsA, rowsAgain }));

            // ---- I21: the eliminated player asks to play ----
            const ownFinished = await TournamentService.canPlayMatch(
                cup.semiA.matchId, cup.semiA.loser, { db });
            const otherSemi = await TournamentService.canPlayMatch(
                cup.semiB.matchId, cup.semiA.loser, { db });

            const decidedB = await p132Record(
                tid, cup.semiB.matchId, cup.semiB.winner);
            const finalRow = (await i10Matches(tid)).find(
                (r) => r.node === cup.finalNodeId);

            const loserFinal = finalRow
                ? await TournamentService.canPlayMatch(
                    finalRow.id, cup.semiA.loser, { db }) : null;
            const winnerFinal = finalRow
                ? await TournamentService.canPlayMatch(
                    finalRow.id, cup.semiA.winner, { db }) : null;
            const afterB = await i20Snapshot(db, tid, cup.players);

            check("I21.1 the eliminated semi-final loser is refused its own " +
                "finished match (MATCH_FINISHED), the other semi-final " +
                "(NOT_YOUR_MATCH) and the final (NOT_YOUR_MATCH), and stays " +
                "ELIMINATED",
                ownFinished.allowed === false &&
                ownFinished.reason === "MATCH_FINISHED" &&
                otherSemi.allowed === false &&
                otherSemi.reason === "NOT_YOUR_MATCH" &&
                Boolean(decidedB) && decidedB.success === true &&
                Boolean(loserFinal) && loserFinal.allowed === false &&
                loserFinal.reason === "NOT_YOUR_MATCH" &&
                i10Status(afterB, cup.semiA.loser) === "ELIMINATED",
                JSON.stringify({ ownFinished, otherSemi, loserFinal }));

            check("I21.2 control: the semi-final winner IS allowed the " +
                "final, at the final node",
                Boolean(winnerFinal) && winnerFinal.allowed === true &&
                winnerFinal.nodeId === cup.finalNodeId,
                JSON.stringify(winnerFinal));

        } catch (error) {

            check("I4/I9/I21.ERR the batch 2 cases ran to completion",
                false, error && error.message);

        }

        // ---- Batch 3: I1, I6, I7, I8, I11 - a 4-player tournament ----
        try {

            const { tournament, players } = await seedTournament({
                db, service: TournamentService, registerCount: 4
            });

            const tid = tournament.id;
            const playerIds = players.map((p) => String(p.id)).sort();

            const seeded = await i20Snapshot(db, tid, players);
            const c0 = await p132Counters(tid);

            check("I1.0 four registrations: FULL, pool 8000000, every " +
                "wallet 8000000 available / 2000000 locked, 4 LOCKED " +
                "tournament escrows and 4 entry rows; 40000000 in total",
                c0.status === "FULL" &&
                Number(c0.registered_players) === 4 &&
                String(c0.prize_pool) === I20_POOL &&
                seeded.wallets.length === 4 &&
                seeded.wallets.every((w) => w.available === P132_AFTER_FEE &&
                    w.locked === I20_FEE) &&
                seeded.escrows.length === 4 &&
                seeded.escrows.every((e) => e.status === "LOCKED" &&
                    e.released === "0" && e.amount === I20_FEE &&
                    e.matchId === null) &&
                i20OfType(seeded, "TOURNAMENT_ENTRY").length === 4 &&
                seeded.ledger.length === 4 &&
                i20Total(seeded.wallets).toString() === P132_FOUR_TOTAL,
                JSON.stringify({ c0, seeded }));

            const started = await TournamentService.start(tid, { db });

            if (!started || started.success !== true) {
                throw new Error("start() did not succeed: " +
                    JSON.stringify(started));
            }

            const postStart = await i20Snapshot(db, tid, players);
            const view0 = await p132View(tid);
            const semis = view0.nodes.filter((n) => n.round === 1);
            const rows0 = await i10Matches(tid);

            check("I1.1 start() opens exactly 2 semi-final matches, " +
                "IN_PROGRESS, every player PLAYING",
                started.alreadyStarted === false &&
                Array.isArray(started.matches) &&
                started.matches.length === 2 &&
                semis.length === 2 && rows0.length === 2 &&
                postStart.status === "IN_PROGRESS" &&
                postStart.playerStatuses.length === 4 &&
                postStart.playerStatuses.every((p) => p.status === "PLAYING"),
                JSON.stringify({ started, rows0 }));

            const semiResults = [];

            for (const n of semis) {
                const row = rows0.find((r) => r.node === n.id);
                if (!row || !n.playerA || !n.playerB) {
                    throw new Error(`semi-final ${n.id} is not playable`);
                }
                semiResults.push(await p132Record(tid, row.id, n.playerA));
            }

            const view1 = await p132View(tid);
            const finalNode = view1.nodes.find((n) => n.isFinal);
            const finalRow = (await i10Matches(tid)).find(
                (r) => finalNode && r.node === finalNode.id);

            if (!finalNode || !finalRow ||
                !finalNode.playerA || !finalNode.playerB) {
                throw new Error("the final was not opened: " +
                    JSON.stringify(view1));
            }

            const champion = finalNode.playerA;
            const runnerUp = finalNode.playerB;

            const finalResult = await p132Record(tid, finalRow.id, champion);
            const repeatFinal = await TournamentService.recordMatchResult(
                finalRow.id, { db });

            const viewDone = await p132View(tid);
            const rowsDone = await i10Matches(tid);
            const postPlay = await i20Snapshot(db, tid, players);

            check("I6.1 completion is detected exactly once: neither " +
                "semi-final completes the bracket, the final does, and " +
                "recording the final again is alreadyAdvanced with no " +
                "second completion",
                semiResults.length === 2 &&
                semiResults.every((r) => Boolean(r) && r.success === true &&
                    r.alreadyAdvanced === false &&
                    r.tournamentComplete === false) &&
                Boolean(finalResult) && finalResult.success === true &&
                finalResult.alreadyAdvanced === false &&
                finalResult.tournamentComplete === true &&
                Boolean(repeatFinal) && repeatFinal.success === true &&
                repeatFinal.alreadyAdvanced === true &&
                repeatFinal.tournamentComplete !== true &&
                viewDone.championId === champion,
                JSON.stringify({ semiResults, finalResult, repeatFinal }));

            check("I1.2 the bracket is complete: 3 match rows, all " +
                "FINISHED, 6 seats; the champion PLAYING and the other 3 " +
                "ELIMINATED; and no money moved during play",
                rowsDone.length === 3 &&
                rowsDone.every((r) => r.status === "FINISHED") &&
                await p132SeatTotal(tid) === 6 &&
                viewDone.nodes.every((n) => n.resolved === true) &&
                i10Status(postPlay, champion) === "PLAYING" &&
                postPlay.playerStatuses
                    .filter((p) => p.userId !== champion)
                    .every((p) => p.status === "ELIMINATED") &&
                postPlay.status === "IN_PROGRESS" &&
                p132SameMoney(postStart, postPlay),
                JSON.stringify({ rowsDone, statuses: postPlay.playerStatuses }));

            // ---- the one finalisation ----
            const first = await TournamentService.finalize(tid, { db });
            const paid = await i20Snapshot(db, tid, players);
            const prizes = i20OfType(paid, "TOURNAMENT_PRIZE");
            const prizeOf = (id) => prizes.find((r) => r.userId === id);

            check("I6.2 the first finalize() pays the decided bracket: " +
                "success, not alreadyFinalized, the 8000000 pool, the " +
                "bracket champion",
                Boolean(first) && first.success === true &&
                first.alreadyFinalized === false &&
                String(first.poolUnits) === I20_POOL &&
                String(first.championId) === champion,
                JSON.stringify(first));

            check("I7.1 the champion is persisted: bracket championId, " +
                "exactly one CHAMPION row and it is the final's winner, " +
                "every other entrant ELIMINATED, the tournament FINISHED",
                paid.championId === champion &&
                paid.status === "FINISHED" &&
                paid.playerStatuses.length === 4 &&
                JSON.stringify(paid.playerStatuses.map((p) => p.userId)
                    .sort()) === JSON.stringify(playerIds) &&
                paid.playerStatuses.filter((p) => p.status === "CHAMPION")
                    .length === 1 &&
                i10Status(paid, champion) === "CHAMPION" &&
                paid.playerStatuses.filter((p) => p.userId !== champion)
                    .every((p) => p.status === "ELIMINATED"),
                JSON.stringify(paid.playerStatuses));

            // Re-baselined 2026-12-13 (winner takes all, decided
            // 2026-12-06): the champion takes the whole 7,200,000
            // net pool; the runner-up and the semi-final losers
            // receive nothing.
            check("I8a.1 exact prizes: the champion 7200000, nobody " +
                "else; the prize rows sum to the 7200000 net pool " +
                "(BigInt)",
                prizes.length === 1 &&
                Boolean(prizeOf(champion)) &&
                prizeOf(champion).amount === I20_CHAMPION_PRIZE &&
                !prizeOf(runnerUp) &&
                p132Sum(prizes).toString() === I20_NET_POOL &&
                String(first.netPoolUnits) === I20_NET_POOL,
                JSON.stringify(prizes));

            // Re-baselined 2026-12-13 (winner takes all + 10% fee,
            // decided 2026-12-06): champion 15,200,000 (8,000,000 +
            // 7,200,000), everyone else 8,000,000; 39,200,000 in
            // total after the 800,000 fee; 5 ledger rows.
            check("I8a.2 every escrow SETTLED and fully released; wallets " +
                "exact (champion 15200000, runner-up 8000000, both semi-" +
                "final losers 8000000), nothing locked; 40000000 in total " +
                "before, 39200000 after (the 800000 fee); 5 ledger rows " +
                "(4 entry, 1 prize, 0 refund), the entry rows unchanged",
                paid.escrows.length === 4 &&
                paid.escrows.every((e) => e.status === "SETTLED" &&
                    e.released === e.amount) &&
                paid.wallets.every((w) => w.locked === "0") &&
                i20WalletOf(paid, champion).available === "15200000" &&
                i20WalletOf(paid, runnerUp).available === "8000000" &&
                paid.wallets.filter((w) =>
                    w.userId !== champion && w.userId !== runnerUp)
                    .every((w) => w.available === P132_AFTER_FEE) &&
                i20Total(postPlay.wallets).toString() === P132_FOUR_TOTAL &&
                i20Total(paid.wallets).toString() ===
                    P132_FOUR_PAID_TOTAL &&
                paid.ledger.length === 5 &&
                i20OfType(paid, "TOURNAMENT_REFUND").length === 0 &&
                i20SameRows(i20OfType(postStart, "TOURNAMENT_ENTRY"),
                    i20OfType(paid, "TOURNAMENT_ENTRY"), I20_LEDGER_KEYS),
                JSON.stringify({ wallets: paid.wallets,
                    escrows: paid.escrows }));

            // Re-baselined 2026-12-13 (winner takes all, decided
            // 2026-12-06): one prize row.
            check("I8a.3 each prize row's balance_before is the recipient's " +
                "available before finalize and balance_after adds exactly " +
                "the prize",
                prizes.length === 1 &&
                prizes.every((r) => {
                    const w = i20WalletOf(postPlay, r.userId);
                    return Boolean(w) && r.balanceBefore === w.available &&
                        r.balanceAfter === (BigInt(w.available) +
                            BigInt(r.amount)).toString();
                }),
                JSON.stringify(prizes));

            // ---- I11: finalize again ----
            const second = await TournamentService.finalize(tid, { db });
            const paidAgain = await i20Snapshot(db, tid, players);

            check("I11.1 a second finalize() is alreadyFinalized and reports " +
                "exactly the persisted prizes",
                Boolean(second) && second.success === true &&
                second.alreadyFinalized === true &&
                JSON.stringify(p132Payouts(second.payouts)) ===
                    JSON.stringify(p132LedgerPayouts(prizes)),
                JSON.stringify(second));

            // Re-baselined 2026-12-13 (winner takes all, decided
            // 2026-12-06): still exactly 1 prize row.
            check("I11.2 ...and pays nobody: wallets, escrows, every ledger " +
                "row and every player status identical; still exactly 1 " +
                "prize row",
                i20SameSnapshot(paid, paidAgain) &&
                i20OfType(paidAgain, "TOURNAMENT_PRIZE").length === 1,
                JSON.stringify({ paid, paidAgain }));

        } catch (error) {

            check("I1/I6/I7/I8a/I11.ERR the batch 3 cases ran to completion",
                false, error && error.message);

        }

        // ---- Batch 4: I2 and I8 - an 8-player tournament ----
        try {

            const { tournament, players } = await seedTournament({
                db, service: TournamentService,
                maxPlayers: 8, registerCount: 8
            });

            const tid = tournament.id;
            const c0 = await p132Counters(tid);
            const seeded = await i20Snapshot(db, tid, players);

            const started = await TournamentService.start(tid, { db });

            if (!started || started.success !== true) {
                throw new Error("start() did not succeed: " +
                    JSON.stringify(started));
            }

            const postStart = await i20Snapshot(db, tid, players);

            const ROUND_SIZES = [4, 2, 1];
            const losers = { 1: [], 2: [], 3: [] };
            const problems = [];
            const completions = [];
            let champion = null;

            for (const round of [1, 2, 3]) {

                const view = await p132View(tid);
                const nodes = view.nodes.filter((n) => n.round === round)
                    .sort((x, y) => x.id.localeCompare(y.id));
                const rows = await i10Matches(tid);
                const open = rows.filter((r) => r.status !== "FINISHED");

                if (nodes.length !== ROUND_SIZES[round - 1] ||
                    open.length !== nodes.length) {
                    problems.push({ round, nodes: nodes.length,
                        open: open.length });
                }

                for (const n of nodes) {

                    const row = rows.find((r) => r.node === n.id);

                    if (!row || !n.playerA || !n.playerB) {
                        problems.push({ round, node: n.id, unplayable: true });
                        continue;
                    }

                    const seats = await i10Seats(row.id);

                    if (JSON.stringify(seats) !==
                        JSON.stringify([n.playerA, n.playerB].sort())) {
                        problems.push({ round, node: n.id, seats });
                    }

                    const res = await p132Record(tid, row.id, n.playerA);

                    if (!res || res.success !== true ||
                        res.alreadyAdvanced !== false ||
                        String(res.winnerId) !== n.playerA ||
                        String(res.eliminatedId) !== n.playerB) {
                        problems.push({ round, node: n.id, res });
                    }

                    completions.push(Boolean(res) &&
                        res.tournamentComplete === true);
                    losers[round].push(n.playerB);

                    if (round === 3) {
                        champion = n.playerA;
                    }

                }

            }

            check("I2.1 three rounds of 4, 2 and 1 matches, each round's " +
                "matches opened by the bracket and seated by its node's " +
                "players, every result advancing seat A and eliminating " +
                "seat B",
                problems.length === 0, JSON.stringify(problems));

            const rowsDone = await i10Matches(tid);
            const viewDone = await p132View(tid);
            const postPlay = await i20Snapshot(db, tid, players);

            check("I2.2 exactly 7 match rows, all FINISHED, 14 seats; only " +
                "the 7th result (the final) completes the bracket; " +
                "championId is the final's winner, who is PLAYING while " +
                "the other 7 are ELIMINATED; no money moved during play",
                rowsDone.length === 7 &&
                new Set(rowsDone.map((r) => r.node)).size === 7 &&
                rowsDone.every((r) => r.status === "FINISHED") &&
                await p132SeatTotal(tid) === 14 &&
                completions.length === 7 &&
                completions.slice(0, 6).every((c) => c === false) &&
                completions[6] === true &&
                champion !== null && viewDone.championId === champion &&
                i10Status(postPlay, champion) === "PLAYING" &&
                postPlay.playerStatuses
                    .filter((p) => p.userId !== champion)
                    .every((p) => p.status === "ELIMINATED") &&
                p132SameMoney(postStart, postPlay),
                JSON.stringify({ rowsDone, completions,
                    statuses: postPlay.playerStatuses }));

            const runnerUp = losers[3][0];
            const thirds = [...losers[2]].sort();

            // Re-baselined 2026-12-13 (winner takes all, decided
            // 2026-12-06): only the champion is paid, the whole
            // 14,400,000 net pool; the runner-up and the semi-final
            // losers receive nothing.
            const expectedPrize = new Map([
                [champion, P132_EIGHT_CHAMPION]
            ]);

            const expectedAvailable = new Map([
                [champion, "22400000"]
            ]);

            const first = await TournamentService.finalize(tid, { db });
            const paid = await i20Snapshot(db, tid, players);
            const prizes = i20OfType(paid, "TOURNAMENT_PRIZE");

            check("I2.3 finalize() succeeds once over the 16000000 pool for " +
                "the bracket champion; the tournament is FINISHED with the " +
                "champion CHAMPION",
                String(c0.prize_pool) === P132_EIGHT_POOL &&
                Boolean(first) && first.success === true &&
                first.alreadyFinalized === false &&
                String(first.poolUnits) === P132_EIGHT_POOL &&
                String(first.championId) === champion &&
                paid.status === "FINISHED" &&
                i10Status(paid, champion) === "CHAMPION" &&
                paid.playerStatuses.filter((p) => p.status === "CHAMPION")
                    .length === 1,
                JSON.stringify({ c0, first }));

            // Re-baselined 2026-12-13 (winner takes all, decided
            // 2026-12-06): exactly one prize row, the champion's
            // 14,400,000; the rows sum to the 14,400,000 net pool.
            check("I8b.1 exactly one prize row: 14400000 to the champion, " +
                "nothing to the runner-up, the semi-final losers or the " +
                "quarter-final losers; the rows sum to the " +
                "14400000 net pool (BigInt)",
                losers[3].length === 1 && losers[2].length === 2 &&
                losers[1].length === 4 &&
                prizes.length === 1 &&
                new Set(prizes.map((r) => r.userId)).size === 1 &&
                prizes.every((r) => expectedPrize.get(r.userId) === r.amount) &&
                !prizes.some((r) => losers[1].includes(r.userId)) &&
                p132Sum(prizes).toString() === P132_EIGHT_CHAMPION,
                JSON.stringify({ prizes, champion, runnerUp, thirds }));

            // Re-baselined 2026-12-13 (winner takes all + 10% fee,
            // decided 2026-12-06): champion 22,400,000 (8,000,000 +
            // 14,400,000), everyone else 8,000,000; 78,400,000 in
            // total after the 1,600,000 fee; 9 ledger rows.
            check("I8b.2 every escrow SETTLED and fully released; wallets " +
                "exact (champion 22400000, everyone else 8000000), " +
                "nothing locked; 80000000 in total before, 78400000 " +
                "after (the 1600000 fee); 9 ledger rows " +
                "(8 entry, 1 prize, 0 refund), the entry rows unchanged",
                paid.escrows.length === 8 &&
                paid.escrows.every((e) => e.status === "SETTLED" &&
                    e.released === e.amount) &&
                paid.wallets.length === 8 &&
                paid.wallets.every((w) => w.locked === "0" &&
                    w.available ===
                        (expectedAvailable.get(w.userId) || P132_AFTER_FEE)) &&
                paid.wallets.filter((w) =>
                    !expectedAvailable.has(w.userId)).length === 7 &&
                i20Total(seeded.wallets).toString() === P132_EIGHT_TOTAL &&
                i20Total(paid.wallets).toString() ===
                    P132_EIGHT_PAID_TOTAL &&
                paid.ledger.length === 9 &&
                i20OfType(paid, "TOURNAMENT_ENTRY").length === 8 &&
                i20OfType(paid, "TOURNAMENT_REFUND").length === 0 &&
                i20SameRows(i20OfType(postStart, "TOURNAMENT_ENTRY"),
                    i20OfType(paid, "TOURNAMENT_ENTRY"), I20_LEDGER_KEYS),
                JSON.stringify({ wallets: paid.wallets,
                    escrows: paid.escrows }));

            // Re-baselined 2026-12-13 (winner takes all, decided
            // 2026-12-06): one prize row.
            check("I8b.3 each prize row's balance_before is the recipient's " +
                "available before finalize and balance_after adds exactly " +
                "the prize",
                prizes.length === 1 &&
                prizes.every((r) => {
                    const w = i20WalletOf(postPlay, r.userId);
                    return Boolean(w) && r.balanceBefore === w.available &&
                        r.balanceAfter === (BigInt(w.available) +
                            BigInt(r.amount)).toString();
                }),
                JSON.stringify(prizes));

        } catch (error) {

            check("I2/I8b.ERR the batch 4 cases ran to completion",
                false, error && error.message);

        }

        // ---- Batch 5: I16, I17 - refunds (no race) ----

        // A refunded registrant: back to the funded balance, exactly one
        // TOURNAMENT_REFUND row for the fee, entry rows untouched.
        const p132RefundedOnce = (before, after, players) => {
            const refunds = i20OfType(after, "TOURNAMENT_REFUND");
            const ids = players.map((p) => String(p.id));
            return after.wallets.length === players.length &&
                after.wallets.every((w) => w.available === P132_REFUNDED &&
                    w.locked === "0") &&
                refunds.length === players.length &&
                new Set(refunds.map((r) => r.userId)).size === players.length &&
                refunds.every((r) => ids.includes(r.userId) &&
                    r.amount === I20_FEE &&
                    r.balanceBefore === P132_AFTER_FEE &&
                    r.balanceAfter === P132_REFUNDED) &&
                i20SameRows(i20OfType(before, "TOURNAMENT_ENTRY"),
                    i20OfType(after, "TOURNAMENT_ENTRY"), I20_LEDGER_KEYS) &&
                after.ledger.length === 2 * players.length &&
                after.escrows.length === players.length &&
                after.escrows.every((e) => e.status === "REFUNDED") &&
                i20Total(before.wallets) === i20Total(after.wallets);
        };

        try {

            const { tournament, players } = await seedTournament({
                db, service: TournamentService,
                maxPlayers: 4, registerCount: 3
            });

            const tid = tournament.id;
            const c0 = await p132Counters(tid);
            const before = await i20Snapshot(db, tid, players);

            const r = await TournamentService.cancel(tid, {
                reason: "P1F-132B I16 cancellation.", db });

            const after = await i20Snapshot(db, tid, players);

            check("I16.1 cancel() of a 3-of-4 REGISTRATION cup succeeds " +
                "once, reporting 3 players and 6000000 refunded",
                c0.status === "REGISTRATION" &&
                String(c0.prize_pool) === P132_THREE_POOL &&
                Boolean(r) && r.success === true &&
                r.alreadyCancelled === false &&
                r.refundedPlayers === 3 &&
                String(r.refundedUnits) === P132_THREE_POOL,
                JSON.stringify({ c0, r }));

            check("I16.2 every registrant is refunded exactly once: wallets " +
                "10000000 / 0, one 2000000 TOURNAMENT_REFUND row each " +
                "(8000000 -> 10000000), entry rows unchanged, every escrow " +
                "REFUNDED, 30000000 in total before and after",
                p132RefundedOnce(before, after, players) &&
                i20Total(after.wallets).toString() === P132_THREE_TOTAL,
                JSON.stringify({ before, after }));

            check("I16.3 the tournament is CANCELLED, every player " +
                "WITHDRAWN, and no match was ever created",
                after.status === "CANCELLED" &&
                after.playerStatuses.length === 3 &&
                after.playerStatuses.every((p) => p.status === "WITHDRAWN") &&
                (await i10Matches(tid)).length === 0,
                JSON.stringify(after.playerStatuses));

            const again = await TournamentService.cancel(tid, {
                reason: "P1F-132B I16 cancellation.", db });
            const afterAgain = await i20Snapshot(db, tid, players);

            check("I16.4 a second cancel() is alreadyCancelled, refunds " +
                "nobody, and changes nothing",
                Boolean(again) && again.success === true &&
                again.alreadyCancelled === true &&
                again.refundedPlayers === 0 &&
                i20SameSnapshot(after, afterAgain),
                JSON.stringify({ again }));

        } catch (error) {

            check("I16.ERR the I16 case ran to completion", false,
                error && error.message);

        }

        try {

            const expired = await seedTournament({
                db, service: TournamentService,
                maxPlayers: 4, registerCount: 3, name: "I17 expired"
            });
            const control = await seedTournament({
                db, service: TournamentService,
                maxPlayers: 4, registerCount: 1, name: "I17 control"
            });

            const tid = expired.tournament.id;
            const cid = control.tournament.id;

            await expireTournament(tid);

            const pastA = await isPastGrace(tid);
            const pastC = await isPastGrace(cid);
            const beforeA = await i20Snapshot(db, tid, expired.players);
            const beforeC = await i20Snapshot(db, cid, control.players);

            const sweep = await TournamentService.reapExpiredTournaments({
                graceMs: EXPIRY_GRACE_MS, db });

            const swept = (s, id) => (s && Array.isArray(s.swept)
                ? s.swept : []).filter((x) =>
                String(x.tournamentId) === String(id));

            const mine = swept(sweep, tid);
            const afterA = await i20Snapshot(db, tid, expired.players);
            const afterC = await i20Snapshot(db, cid, control.players);

            check("I17.1 the expiry sweep cancels the expired tournament " +
                "exactly once, refunding 3 players and 6000000, and does " +
                "not sweep the control tournament whose deadline has not " +
                "passed",
                pastA === true && pastC === false &&
                mine.length === 1 &&
                mine[0].refundedPlayers === 3 &&
                String(mine[0].refundedUnits) === P132_THREE_POOL &&
                swept(sweep, cid).length === 0,
                JSON.stringify({ pastA, pastC, sweep }));

            check("I17.2 every eligible registrant is refunded exactly once: " +
                "wallets 10000000 / 0, one 2000000 TOURNAMENT_REFUND row " +
                "each, entry rows unchanged, every escrow REFUNDED, money " +
                "conserved",
                p132RefundedOnce(beforeA, afterA, expired.players) &&
                i20Total(afterA.wallets).toString() === P132_THREE_TOTAL,
                JSON.stringify({ beforeA, afterA }));

            check("I17.3 the expired tournament is CANCELLED with every " +
                "player WITHDRAWN; the control tournament is untouched - " +
                "still REGISTRATION, its escrow LOCKED, its wallet, ledger " +
                "and player status identical",
                afterA.status === "CANCELLED" &&
                afterA.playerStatuses.every((p) => p.status === "WITHDRAWN") &&
                afterC.status === "REGISTRATION" &&
                afterC.escrows.length === 1 &&
                afterC.escrows[0].status === "LOCKED" &&
                i20SameSnapshot(beforeC, afterC),
                JSON.stringify({ afterA: afterA.status, beforeC, afterC }));

            const sweepAgain = await TournamentService.reapExpiredTournaments({
                graceMs: EXPIRY_GRACE_MS, db });
            const afterA2 = await i20Snapshot(db, tid, expired.players);

            check("I17.4 a second sweep does not touch the cancelled " +
                "tournament again and changes nothing",
                swept(sweepAgain, tid).length === 0 &&
                i20SameSnapshot(afterA, afterA2),
                JSON.stringify(sweepAgain));

        } catch (error) {

            check("I17.ERR the I17 case ran to completion", false,
                error && error.message);

        }

        // Cases implemented above or earlier in this section.
        // I13, I14, I15 and I25 need real settlement, which this
        // severed suite cannot run: settleMatch takes its client
        // from the application pool (no { db } seam), and that pool
        // is severed at import - un-severing it here would weaken
        // the isolation this suite exists to prove.
        //
        // RE-BASELINED 2026-12-17: the four placeholder SKIPs are
        // removed because the cases ARE implemented for real in
        // TournamentPostgresIntegrationTest, which redirects the
        // application pool to its scratch database before importing
        // any service: section P is I13/I14 (P1/P2), section J is
        // I15 (both lock orders forced), section M is I25. The
        // guards below fail if that coverage disappears, so removing
        // the skips does not silently drop the cases.
        const IMPLEMENTED = ["I20", "I18", "I19", "I12", "I10", "I22",
            "I3 ", "I23", "I24", "I5 ", "I4 ", "I9 ", "I21", "I1 ",
            "I6 ", "I7 ", "I8 ", "I11", "I2 ", "I16", "I17"];
        const ELSEWHERE = ["I13", "I14", "I15", "I25"];

        const stillSkipped = DB_CASES.filter(
            (n) => !IMPLEMENTED.some((p) => n.startsWith(p)) &&
                !ELSEWHERE.some((p) => n.startsWith(p)));

        check("I.SKIP no database case is left unimplemented: " +
            "I13, I14, I15 and I25 run for real in " +
            "TournamentPostgresIntegrationTest",
            stillSkipped.length === 0,
            JSON.stringify(stillSkipped));

        const integration = await read(
            "./TournamentPostgresIntegrationTest.js");

        check("I13/I14 coverage exists: section P settles an " +
            "abandoned bracket match and moves no tournament escrow",
            integration.includes('check("P1 (I13)') &&
            integration.includes('check("P2 (I14)'));

        check("I15 coverage exists: section J races abandonment " +
            "against game-over in both lock orders",
            integration.includes(
                'section("J. I15: abandonment vs game-over'));

        check("I25 coverage exists: section M settles an ordinary " +
            "paid 1v1 beside locked tournament funds",
            integration.includes(
                'section("M. ordinary paid 1v1 settlement'));

    }

} finally {

    if (live) await live.close();

}

console.log(
    `\n  ${passed} passed, ${failed} failed` +
    (skipped ? `, ${skipped} skipped` : "") + "\n"
);

process.exitCode = failed > 0 ? 1 : (skipped > 0 ? 2 : 0);
