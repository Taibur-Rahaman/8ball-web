// ============================================================
// DURABLE PLAYING ABANDONMENT - HEADLESS
// ============================================================
//
// Exercises the REAL MatchAbandonmentService with an injected
// fake database, an injected settlement spy and an injected
// clock. No PostgreSQL, no sockets, no Rapier.
//
// The fake db answers the service's real queries by shape. What
// it CANNOT prove is that the SQL is correct against PostgreSQL -
// that is MatchAbandonmentReaperTest's job, and it requires a
// real database. What it proves here is the decision logic: who
// is judged abandoned, who is refused, and what is never touched.
//
// Run: node server/tests/MatchAbandonmentServiceTest.js

// CP534X.31: SEVER THE APPLICATION DATABASE FIRST. This suite reaches
// server/config/database.js (through the modules it imports) and creates
// no scratch database, so its application pool was built from .env's
// DB_* - which the runner hands every suite. No current path queries it;
// severed, a future one fails locally instead of reaching that server.
import "./support/severApplicationDatabase.js";

import { readFile } from "node:fs/promises";

import MatchAbandonmentService, {
    ABANDONMENT,
    PLAYING_RECONCILIATION_BOOT_GRACE_MS,
    PLAYING_ABANDONMENT_SWEEP_INTERVAL_MS
} from "../services/MatchAbandonmentService.js";

import { PLAYING_DISCONNECT_GRACE_MS }
    from "../net/PlayerDisconnectGrace.js";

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

const ALICE = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";
const M1 = "aaaaaaaa-0000-4000-8000-000000000001";
const M2 = "aaaaaaaa-0000-4000-8000-000000000002";

// ------------------------------------------------------------

/**
 * A fake database holding rows, answering the three queries the
 * service actually issues. Staleness is evaluated here the same
 * way PostgreSQL would - by comparing left_at against a clock -
 * so the decision logic is exercised end to end.
 */
function makeDb(matches, { now = () => Date.now() } = {}) {

    const queries = [];

    return {
        queries,
        matches,

        async query(sql, params = []) {

            queries.push({ sql, params });

            // Discovery
            if (/SELECT DISTINCT m\.id/.test(sql)) {

                const graceMs = params[0];
                const scope = params[1] || null;

                const rows = Object.values(matches)
                    .filter((m) =>
                        m.status === "PLAYING" &&
                        m.players.some((p) =>
                            p.left_at !== null &&
                            p.left_at < now() - graceMs))
                    .filter((m) => !scope || scope.includes(m.id))
                    .map((m) => ({ id: m.id }));

                return { rows };

            }

            // Match row. Wave 19 (2026-12-16): _inspect also
            // selects tournament_id (stranded bracket routing);
            // the stub answers it, null for these 1v1 fixtures.
            if (/SELECT id, status, tournament_id\s+FROM matches/
                .test(sql)) {
                const m = matches[params[0]];
                return {
                    rows: m
                        ? [{
                            id: m.id,
                            status: m.status,
                            tournament_id: m.tournament_id ?? null
                        }]
                        : []
                };
            }

            // Players
            if (/FROM match_players/.test(sql)) {
                const m = matches[params[0]];
                const graceMs = params[1];
                if (!m) return { rows: [] };
                return {
                    rows: m.players.map((p) => ({
                        user_id: p.user_id,
                        seat_number: p.seat_number,
                        left_at: p.left_at,
                        stale:
                            p.left_at !== null &&
                            p.left_at < now() - graceMs
                    }))
                };
            }

            throw new Error("unexpected query: " + sql);

        }
    };

}

function match(id, players, status = "PLAYING") {
    return {
        id,
        status,
        players: players.map((p, i) => ({
            user_id: p.userId,
            seat_number: i + 1,
            left_at: p.leftAt ?? null
        }))
    };
}

function makeLogger() {
    const lines = [];
    const push = (kind) => (...a) =>
        lines.push({ kind, text: a.join(" ") });
    return {
        lines, log: push("log"), warn: push("warn"),
        error: push("error"),
        text() { return lines.map((l) => l.text).join("\n"); }
    };
}

function makeSettler(impl = null) {
    const calls = [];
    const fn = async (matchId, winnerId, options) => {
        calls.push({ matchId, winnerId, options });
        if (impl) return impl(matchId, winnerId, options);
        return { success: true, totalPot: 4000000 };
    };
    fn.calls = calls;
    return fn;
}

const STALE = -PLAYING_DISCONNECT_GRACE_MS - 10_000;
const FRESH = -1_000;

function makeVoider(impl = null) {
    const calls = [];
    const fn = async (matchId, options) => {
        calls.push({ matchId, options });
        if (impl) return impl(matchId, options);
        return {
            ok: true, reason: "VOIDED", matchId,
            refundedCount: 2, refundedAmount: 4000000,
            players: [ALICE, BOB]
        };
    };
    fn.calls = calls;
    return fn;
}

function build({
    matches = {},
    settler = makeSettler(),
    voider = makeVoider(),
    poolGames = new Map(),
    bootedAgo = PLAYING_RECONCILIATION_BOOT_GRACE_MS + 1
} = {}) {

    let clock = 1_000_000_000_000;

    const now = () => clock;
    const db = makeDb(matches, { now });
    const logger = makeLogger();

    const voidedEvents = [];
    const settledEvents = [];

    const svc = new MatchAbandonmentService({
        db,
        settleMatch: settler,
        voidMatch: voider,
        onMatchVoided: (id) => voidedEvents.push(id),
        onMatchSettled: (matchId, winnerId, outcome) =>
            settledEvents.push({ matchId, winnerId, outcome }),
        poolGames, logger, now
    });

    svc.voidedEvents = voidedEvents;
    svc.settledEvents = settledEvents;

    svc.bootedAt = clock - bootedAgo;

    return {
        svc, db, logger, settler, voider, poolGames,
        voidedEvents, settledEvents,
        advance(ms) { clock += ms; },
        at(offset) { return clock + offset; }
    };

}

console.log("\nDURABLE PLAYING ABANDONMENT (headless)\n");

// ============================================================
section("1-3. constants are shared, not duplicated");
// ============================================================

{
    check("1  the durable grace IS the in-memory grace",
        new MatchAbandonmentService({ db: makeDb({}) }).graceMs ===
            PLAYING_DISCONNECT_GRACE_MS &&
        PLAYING_DISCONNECT_GRACE_MS === 120_000,
        "one definition - the timer and the sweep cannot drift");

    check("2  boot grace exceeds the disconnect grace",
        PLAYING_RECONCILIATION_BOOT_GRACE_MS >
            PLAYING_DISCONNECT_GRACE_MS &&
        PLAYING_RECONCILIATION_BOOT_GRACE_MS === 150_000,
        String(PLAYING_RECONCILIATION_BOOT_GRACE_MS));

    check("3  the sweep interval is shorter than the grace",
        PLAYING_ABANDONMENT_SWEEP_INTERVAL_MS <
            PLAYING_DISCONNECT_GRACE_MS,
        String(PLAYING_ABANDONMENT_SWEEP_INTERVAL_MS));
}

// ============================================================
section("4-7. the happy path");
// ============================================================

{
    const t = build({
        matches: {
            [M1]: match(M1, [
                { userId: ALICE, leftAt: null },
                { userId: BOB, leftAt: null }
            ])
        }
    });

    t.db.matches[M1].players[0].left_at = t.at(STALE);

    const summary = await t.svc.reapAbandonedMatches();

    check("4  exactly one settlement attempt",
        t.settler.calls.length === 1 &&
        summary.settled === 1 && summary.examined === 1,
        JSON.stringify(summary));

    check("5  the ABSENT player loses, the present one wins",
        t.settler.calls[0].matchId === M1 &&
        t.settler.calls[0].winnerId === BOB,
        JSON.stringify(t.settler.calls[0]));

    check("6  the forfeit guard is passed to settlement",
        t.settler.calls[0].options.requireAbandonedBy.userId ===
            ALICE &&
        t.settler.calls[0].options.requireAbandonedBy.graceMs ===
            PLAYING_DISCONNECT_GRACE_MS,
        JSON.stringify(t.settler.calls[0].options));

    check("7  the outcome names both sides",
        summary.outcomes[0].reason === ABANDONMENT.SETTLED &&
        summary.outcomes[0].loserId === ALICE &&
        summary.outcomes[0].winnerId === BOB);
}

// ============================================================
section("8-13. non-candidates");
// ============================================================

for (const [label, m] of [
    ["fresh left_at", match(M1, [
        { userId: ALICE, leftAt: null }, { userId: BOB }])],
    ["left_at NULL", match(M1, [
        { userId: ALICE }, { userId: BOB }])],
    ["WAITING", match(M1, [
        { userId: ALICE }, { userId: BOB }], "WAITING")],
    ["CANCELLED", match(M1, [
        { userId: ALICE }, { userId: BOB }], "CANCELLED")],
    ["FINISHED", match(M1, [
        { userId: ALICE }, { userId: BOB }], "FINISHED")]
]) {

    const t = build({ matches: { [M1]: m } });

    if (label === "fresh left_at") {
        t.db.matches[M1].players[0].left_at = t.at(FRESH);
    } else if (label !== "left_at NULL") {
        // Non-PLAYING fixtures carry a STALE marker on purpose:
        // only the status is protecting them.
        t.db.matches[M1].players[0].left_at = t.at(STALE);
    }

    const summary = await t.svc.reapAbandonedMatches();

    check(`8 ${label} -> no settlement`,
        t.settler.calls.length === 0 && summary.settled === 0,
        JSON.stringify(summary));

}

{
    const t = build({ matches: {} });

    const r = await t.svc.reconcileMatch(M2);

    check("13 a missing match is a controlled NOT_FOUND",
        r.reason === ABANDONMENT.NOT_FOUND &&
        t.settler.calls.length === 0);
}

// ============================================================
section("14-16d. BOTH players stale -> VOID + REFUND BOTH");
// ============================================================

{
    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }])
        }
    });

    t.db.matches[M1].players[0].left_at = t.at(STALE);
    t.db.matches[M1].players[1].left_at = t.at(STALE - 5000);

    const summary = await t.svc.reapAbandonedMatches();

    check("14 both stale -> NO settlement call at all",
        t.settler.calls.length === 0,
        JSON.stringify(t.settler.calls));

    check("14b exactly one void, for this match",
        t.voider.calls.length === 1 &&
        t.voider.calls[0].matchId === M1,
        JSON.stringify(t.voider.calls));

    check("14c the void is told the same grace period",
        t.voider.calls[0].options.graceMs ===
            PLAYING_DISCONNECT_GRACE_MS);

    check("14d no winner is passed to the void",
        !("winnerId" in t.voider.calls[0].options) &&
        !("winner" in t.voider.calls[0].options),
        JSON.stringify(t.voider.calls[0].options));

    check("15 reported as VOIDED",
        summary.voided === 1 &&
        summary.outcomes[0].reason === ABANDONMENT.VOIDED,
        JSON.stringify(summary));

    check("15b no winner was invented from disconnect order",
        !summary.outcomes[0].winnerId,
        "'last to leave wins' would be a policy nobody chose");

    check("16 both stakes are reported refunded",
        summary.outcomes[0].refundedCount === 2);

    // ---- the client event ----
    check("16a the void event fires exactly once",
        t.voidedEvents.length === 1 &&
        t.voidedEvents[0] === M1,
        JSON.stringify(t.voidedEvents));
}

{
    // A refusal from the void transaction - somebody came back,
    // or another worker got there first - must not be reported as
    // a success and must not be retried in this sweep.
    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }])
        },
        voider: makeVoider(() => ({
            ok: false, reason: "NOT_BOTH_ABANDONED", stale: 1
        }))
    });

    t.db.matches[M1].players[0].left_at = t.at(STALE);
    t.db.matches[M1].players[1].left_at = t.at(STALE);

    const summary = await t.svc.reapAbandonedMatches();

    check("16b a refused void is NOT reported as voided",
        summary.voided === 0 &&
        summary.outcomes[0].reason === ABANDONMENT.BOTH_ABANDONED &&
        summary.outcomes[0].voided === false,
        JSON.stringify(summary));

    check("16c no client event on a refusal",
        t.voidedEvents.length === 0);

    check("16c2 and it is not counted as a failure",
        summary.failed === 0);
}

{
    // A thrown void must not take the sweep down.
    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }])
        },
        voider: makeVoider(() => {
            throw new Error("connection terminated");
        })
    });

    t.db.matches[M1].players[0].left_at = t.at(STALE);
    t.db.matches[M1].players[1].left_at = t.at(STALE);

    let threw = false;
    let summary;

    try {
        summary = await t.svc.reapAbandonedMatches();
    } catch {
        threw = true;
    }

    check("16d a failed void is isolated and retryable",
        threw === false &&
        summary.failed === 1 &&
        /next sweep will retry/i.test(t.logger.text()),
        JSON.stringify(summary));

    check("16d2 no client event on a failure",
        t.voidedEvents.length === 0,
        "a player must not be told a match was voided when the " +
        "refund did not commit");
}

{
    // One stale, one present: a FORFEIT, never a void.
    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }])
        }
    });

    t.db.matches[M1].players[0].left_at = t.at(STALE);

    await t.svc.reapAbandonedMatches();

    check("16e one abandoned player is settled, NOT voided",
        t.settler.calls.length === 1 &&
        t.voider.calls.length === 0 &&
        t.voidedEvents.length === 0);
}

{
    // ---- CHANGED IN CP536 (deliberately) ----
    //
    // One stale, one fresh. This used to assert a FORFEIT to BOB
    // because BOB's own grace had not run out. The confirmed
    // policy is that the decision is "are both players
    // disconnected NOW", not "have both grace periods expired":
    // BOB has left too, so this is the BOTH_ABANDONED void +
    // refund - never a payout to an absent player.
    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }])
        }
    });

    t.db.matches[M1].players[0].left_at = t.at(STALE);
    t.db.matches[M1].players[1].left_at = t.at(FRESH);

    const summary = await t.svc.reapAbandonedMatches();

    check("16f a recently-dropped opponent is NOT paid",
        t.settler.calls.length === 0,
        JSON.stringify(t.settler.calls));

    check("16f2 it is voided through the existing void path",
        t.voider.calls.length === 1 &&
        t.voider.calls[0].matchId === M1 &&
        summary.outcomes[0].reason === ABANDONMENT.VOIDED &&
        summary.voided === 1,
        JSON.stringify({ calls: t.voider.calls, summary }));

    check("16f3 the void re-checks 'both currently away' (graceMs 0)",
        t.voider.calls[0].options.graceMs === 0,
        JSON.stringify(t.voider.calls[0].options));

    check("16f4 no winner is passed to the void",
        !("winnerId" in t.voider.calls[0].options) &&
        !("winner" in t.voider.calls[0].options));

    check("16f5 the void event fires exactly once",
        t.voidedEvents.length === 1 &&
        t.voidedEvents[0] === M1 &&
        t.settledEvents.length === 0);
}

// ============================================================
section("16g-16m. CP536 both disconnected at the decision point");
// ============================================================

{
    // 16g: the second player reconnects between discovery and the
    // void transaction. The void's own locked re-check refuses;
    // nothing is paid in this sweep, and the NEXT sweep - seeing
    // BOB genuinely back (left_at NULL) - forfeits to BOB.
    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }])
        },
        voider: makeVoider(() => ({
            ok: false, reason: "NOT_BOTH_ABANDONED", stale: 1
        }))
    });

    t.db.matches[M1].players[0].left_at = t.at(STALE);
    t.db.matches[M1].players[1].left_at = t.at(FRESH);

    const first = await t.svc.reapAbandonedMatches();

    check("16g refused void -> no payout in the same sweep",
        t.settler.calls.length === 0 &&
        first.voided === 0 &&
        first.outcomes[0].reason === ABANDONMENT.BOTH_ABANDONED &&
        first.outcomes[0].voided === false &&
        first.failed === 0,
        JSON.stringify(first));

    // BOB's genuine reconnect clears left_at.
    t.db.matches[M1].players[1].left_at = null;

    await t.svc.reapAbandonedMatches();

    check("16g2 next sweep, BOB genuinely back -> forfeit to BOB",
        t.settler.calls.length === 1 &&
        t.settler.calls[0].winnerId === BOB &&
        t.settler.calls[0].options.requireAbandonedBy.userId ===
            ALICE &&
        t.voider.calls.length === 1,
        JSON.stringify(t.settler.calls));
}

{
    // 16h: both stale - the pre-existing BOTH_ABANDONED path is
    // unchanged, including the full grace period it passes.
    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }])
        }
    });

    t.db.matches[M1].players[0].left_at = t.at(STALE);
    t.db.matches[M1].players[1].left_at = t.at(STALE);

    await t.svc.reapAbandonedMatches();

    check("16h both stale -> void with the FULL grace (unchanged)",
        t.settler.calls.length === 0 &&
        t.voider.calls.length === 1 &&
        t.voider.calls[0].options.graceMs ===
            PLAYING_DISCONNECT_GRACE_MS);
}

{
    // 16i: repeated sweep after a successful void. The second
    // pass sees ALREADY_VOIDED (another worker or a re-entry) and
    // must not fire a second event or pay anyone.
    let n = 0;
    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }])
        },
        voider: makeVoider(() => {
            n += 1;
            return n === 1
                ? { ok: true, reason: "VOIDED", matchId: M1,
                    refundedCount: 2, refundedAmount: 4000000,
                    players: [ALICE, BOB] }
                : { ok: true, reason: "ALREADY_VOIDED", matchId: M1,
                    refundedCount: 0, refundedAmount: 0,
                    players: [] };
        })
    });

    t.db.matches[M1].players[0].left_at = t.at(STALE);
    t.db.matches[M1].players[1].left_at = t.at(FRESH);

    await t.svc.reapAbandonedMatches();
    const second = await t.svc.reapAbandonedMatches();

    check("16i repeated sweep -> one void event, no payout",
        t.voidedEvents.length === 1 &&
        t.settler.calls.length === 0 &&
        second.outcomes[0].reason === ABANDONMENT.ALREADY_VOIDED,
        JSON.stringify({ events: t.voidedEvents, second }));
}

{
    // 16j: neither stale yet, both away - not a candidate at all.
    // The sweep only acts once the FIRST grace has run out.
    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }])
        }
    });

    t.db.matches[M1].players[0].left_at = t.at(FRESH);
    t.db.matches[M1].players[1].left_at = t.at(FRESH);

    const summary = await t.svc.reapAbandonedMatches();

    check("16j both inside their grace -> nothing happens yet",
        t.settler.calls.length === 0 &&
        t.voider.calls.length === 0 &&
        summary.outcomes.length === 0,
        JSON.stringify(summary));
}

{
    // 16k: a thrown void on the new path is isolated and
    // retryable, exactly like the both-stale path (16d).
    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }])
        },
        voider: makeVoider(() => {
            throw new Error("connection terminated");
        })
    });

    t.db.matches[M1].players[0].left_at = t.at(STALE);
    t.db.matches[M1].players[1].left_at = t.at(FRESH);

    const summary = await t.svc.reapAbandonedMatches();

    check("16k failed void -> no payout, retryable, no event",
        t.settler.calls.length === 0 &&
        summary.failed === 1 &&
        t.voidedEvents.length === 0,
        JSON.stringify(summary));
}

{
    // 16l: the new both-away branch honours the GAMEOVER
    // interlock: a game this process already decided belongs to
    // normal settlement and must not be voided out from under it.
    const poolGames = new Map([[M1, { rules: { gameOver: true } }]]);
    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }])
        },
        poolGames
    });

    t.db.matches[M1].players[0].left_at = t.at(STALE);
    t.db.matches[M1].players[1].left_at = t.at(FRESH);

    const summary = await t.svc.reapAbandonedMatches();

    check("16l both away + decided live game -> no void, no payout",
        t.settler.calls.length === 0 &&
        t.voider.calls.length === 0 &&
        summary.outcomes[0].reason === ABANDONMENT.LIVE_GAME_OVER,
        JSON.stringify(summary));
}

{
    // 16m: an undecided live game does not block the new void.
    const poolGames = new Map([[M1, { rules: { gameOver: false } }]]);
    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }])
        },
        poolGames
    });

    t.db.matches[M1].players[0].left_at = t.at(STALE);
    t.db.matches[M1].players[1].left_at = t.at(FRESH);

    await t.svc.reapAbandonedMatches();

    check("16m both away + live undecided game -> void, no payout",
        t.voider.calls.length === 1 &&
        t.settler.calls.length === 0);
}

// ============================================================
section("17-19. ambiguity and interlocks");
// ============================================================

{
    const t = build({
        matches: {
            [M1]: match(M1, [
                { userId: ALICE }, { userId: BOB },
                { userId: "33333333-3333-4333-8333-333333333333" }
            ])
        }
    });

    t.db.matches[M1].players[0].left_at = t.at(STALE);

    const summary = await t.svc.reapAbandonedMatches();

    check("17 a non-1v1 seat count refuses to settle",
        t.settler.calls.length === 0 &&
        summary.outcomes[0].reason ===
            ABANDONMENT.AMBIGUOUS_PLAYERS);
}

{
    // A live game that already reached game over.
    const poolGames = new Map([
        [M1, { matchId: M1, rules: { gameOver: true } }]
    ]);

    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }])
        },
        poolGames
    });

    t.db.matches[M1].players[0].left_at = t.at(STALE);

    const summary = await t.svc.reapAbandonedMatches();

    check("18 gameOver interlock blocks the forfeit",
        t.settler.calls.length === 0 &&
        summary.outcomes[0].reason === ABANDONMENT.LIVE_GAME_OVER);
}

{
    // The same match with an EMPTY poolGames must still settle -
    // emptiness after a restart is not evidence of a game over.
    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }])
        },
        poolGames: new Map()
    });

    t.db.matches[M1].players[0].left_at = t.at(STALE);

    await t.svc.reapAbandonedMatches();

    check("19 empty poolGames is NOT read as 'game over'",
        t.settler.calls.length === 1,
        "otherwise a restart would freeze every stale match");
}

// ============================================================
section("20-23. restart semantics");
// ============================================================

{
    // THE case that must never regress: server crashed while both
    // players were connected. No left_at anywhere.
    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }])
        },
        poolGames: new Map()
    });

    const summary = await t.svc.reapAbandonedMatches();

    check("20 PLAYING + left_at NULL + empty poolGames -> SAFE",
        t.settler.calls.length === 0 &&
        summary.examined === 0,
        "'the server restarted' must never become " +
        "'a player forfeited'");
}

{
    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }])
        },
        poolGames: new Map(),
        bootedAgo: 0
    });

    t.db.matches[M1].players[0].left_at = t.at(STALE);

    const early = await t.svc.reconcilePlayingMatches();

    check("21 reconciliation BEFORE boot grace does nothing",
        early.skipped === true &&
        early.reason === "BOOT_GRACE" &&
        t.settler.calls.length === 0,
        JSON.stringify(early));

    check("21b and it says how long is left",
        Number.isFinite(early.waitedMs));

    t.advance(PLAYING_RECONCILIATION_BOOT_GRACE_MS - 1);

    await t.svc.reconcilePlayingMatches();

    check("22 one millisecond short still does nothing",
        t.settler.calls.length === 0);

    t.advance(1);

    const late = await t.svc.reconcilePlayingMatches();

    check("23 after the boot grace the stale match is recovered",
        t.settler.calls.length === 1 &&
        late.settled === 1 &&
        t.settler.calls[0].winnerId === BOB,
        JSON.stringify(late));
}

// ============================================================
section("24-27. races and failure");
// ============================================================

{
    // The reconnect race: settlement refuses because left_at was
    // cleared inside its own transaction.
    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }])
        },
        settler: makeSettler(() => {
            throw new Error(
                `Refusing to forfeit match ${M1}: player ` +
                "X is no longer abandoned (reconnected or " +
                "within the grace period)."
            );
        })
    });

    t.db.matches[M1].players[0].left_at = t.at(STALE);

    const summary = await t.svc.reapAbandonedMatches();

    check("24 a reconnect during the race fails CLOSED",
        summary.settled === 0 &&
        summary.outcomes[0].reason === ABANDONMENT.RECONNECTED,
        JSON.stringify(summary));

    check("24b it is not misreported as a failure",
        summary.failed === 0);
}

{
    // The in-memory timer, or another process, got there first.
    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }])
        },
        settler: makeSettler(() => {
            throw new Error(
                `Match ${M1} is already FINISHED; refusing to ` +
                "settle it twice."
            );
        })
    });

    t.db.matches[M1].players[0].left_at = t.at(STALE);

    const summary = await t.svc.reapAbandonedMatches();

    check("25 'already FINISHED' is benign, not a failure",
        summary.outcomes[0].reason ===
            ABANDONMENT.ALREADY_SETTLED &&
        summary.failed === 0,
        JSON.stringify(summary));
}

{
    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }]),
            [M2]: match(M2, [{ userId: ALICE }, { userId: BOB }])
        },
        settler: makeSettler((matchId) => {
            if (matchId === M1) {
                throw new Error("connection terminated");
            }
            return { success: true };
        })
    });

    t.db.matches[M1].players[0].left_at = t.at(STALE);
    t.db.matches[M2].players[0].left_at = t.at(STALE);

    let threw = false;

    let summary;

    try {
        summary = await t.svc.reapAbandonedMatches();
    } catch {
        threw = true;
    }

    check("26 one bad match does not stop the sweep",
        threw === false &&
        summary.failed === 1 && summary.settled === 1,
        JSON.stringify(summary));

    check("26b the failure is logged with the escrow state",
        /Escrows remain LOCKED/.test(t.logger.text()));

    check("27 a failed match is retried by the NEXT sweep",
        /next sweep will retry/i.test(t.logger.text()),
        "no retry loop inside a single sweep");
}

// ============================================================
section("28-31. test-only scope cannot widen");
// ============================================================

{
    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }]),
            [M2]: match(M2, [{ userId: ALICE }, { userId: BOB }])
        }
    });

    t.db.matches[M1].players[0].left_at = t.at(STALE);
    t.db.matches[M2].players[0].left_at = t.at(STALE);

    const scoped =
        await t.svc.__reapOnlyTheseMatchIdsForTests([M1]);

    check("28 the scope excludes everything not named",
        scoped.examined === 1 &&
        t.settler.calls.length === 1 &&
        t.settler.calls[0].matchId === M1,
        JSON.stringify(scoped));

    check("28b and reports itself as scoped",
        scoped.scoped === true);

    const reject = async (label, arg) => {
        let threw = false;
        try {
            await t.svc.__reapOnlyTheseMatchIdsForTests(arg);
        } catch {
            threw = true;
        }
        check(`29 ${label} rejected`, threw);
    };

    await reject("no argument", undefined);
    await reject("null", null);
    await reject("empty array", []);
    await reject("non-array", "all");
    await reject("malformed uuid", ["'; DROP TABLE matches--"]);
    await reject("null member", [M1, null]);

    check("30 the production sweep is UNSCOPED",
        (await t.svc.reapAbandonedMatches()).scoped === false);
}

// ============================================================
section("34. durable forfeit NOTIFICATION - exactly once");
// ============================================================
//
// Before 17.11g the durable sweep settled the money and told
// nobody: settlePaidMatch emits pool:gameOver, but this service
// calls MatchSettlementService directly. onMatchSettled closes
// that gap. What matters most is not that it fires, but that it
// fires ONLY from the branch where the money actually committed.

{
    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }])
        }
    });

    t.db.matches[M1].players[0].left_at = t.at(STALE);

    const summary = await t.svc.reapAbandonedMatches();

    check("34a a successful SETTLED notifies exactly once",
        t.settledEvents.length === 1 &&
        summary.settled === 1,
        JSON.stringify(t.settledEvents));

    check("34b the callback receives the exact matchId",
        t.settledEvents[0].matchId === M1,
        t.settledEvents[0].matchId);

    check("34c and the ACTUAL winner - the player who stayed",
        t.settledEvents[0].winnerId === BOB &&
        t.settledEvents[0].winnerId !== ALICE,
        t.settledEvents[0].winnerId);

    check("34d and the settlement outcome, unaltered",
        t.settledEvents[0].outcome &&
        t.settledEvents[0].outcome.totalPot === 4000000,
        JSON.stringify(t.settledEvents[0].outcome));

    check("34e a settle does NOT fire the void callback",
        t.voidedEvents.length === 0);
}

{
    // ALREADY_SETTLED - a losing concurrent sweep.
    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }])
        },
        settler: makeSettler(() => {
            throw new Error(
                `Match ${M1} is already FINISHED; refusing to ` +
                "settle it twice.");
        })
    });

    t.db.matches[M1].players[0].left_at = t.at(STALE);

    const summary = await t.svc.reapAbandonedMatches();

    check("34f ALREADY_SETTLED -> NO notification",
        t.settledEvents.length === 0 &&
        summary.outcomes[0].reason ===
            ABANDONMENT.ALREADY_SETTLED,
        JSON.stringify(t.settledEvents));
}

{
    // RECONNECTED - the player came back mid-race.
    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }])
        },
        settler: makeSettler(() => {
            throw new Error(
                `Refusing to forfeit match ${M1}: player X is no ` +
                "longer abandoned (reconnected or within the " +
                "grace period).");
        })
    });

    t.db.matches[M1].players[0].left_at = t.at(STALE);

    await t.svc.reapAbandonedMatches();

    check("34g RECONNECTED -> NO notification",
        t.settledEvents.length === 0,
        "a player who came back must not be announced as a loser");
}

{
    // NOT_ABANDONED - nobody is stale.
    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }])
        }
    });

    t.db.matches[M1].players[0].left_at = t.at(FRESH);

    await t.svc.reconcileMatch(M1);

    check("34h NOT_ABANDONED -> NO notification",
        t.settledEvents.length === 0);
}

{
    // VOIDED - both abandoned.
    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }])
        }
    });

    t.db.matches[M1].players[0].left_at = t.at(STALE);
    t.db.matches[M1].players[1].left_at = t.at(STALE);

    await t.svc.reapAbandonedMatches();

    check("34i VOIDED -> NO settlement notification",
        t.settledEvents.length === 0 &&
        t.voidedEvents.length === 1,
        "a void has no winner to announce");
}

{
    // FAILED - the transaction did not commit.
    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }])
        },
        settler: makeSettler(() => {
            throw new Error("connection terminated");
        })
    });

    t.db.matches[M1].players[0].left_at = t.at(STALE);

    const summary = await t.svc.reapAbandonedMatches();

    check("34j FAILED -> NO notification",
        t.settledEvents.length === 0 &&
        summary.failed === 1,
        "never announce a payout that did not happen");
}

{
    // NOT_PLAYING / already terminal.
    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }],
                "FINISHED")
        }
    });

    t.db.matches[M1].players[0].left_at = t.at(STALE);

    await t.svc.reconcileMatch(M1);

    check("34k an already-terminal match -> NO notification",
        t.settledEvents.length === 0);
}

{
    // No callback supplied - behaviour must be exactly as before.
    const poolGames = new Map();
    const settler = makeSettler();
    const db = makeDb({
        [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }])
    }, { now: () => 1_000_000_000_000 });

    db.matches[M1].players[0].left_at =
        1_000_000_000_000 + STALE;

    const svc = new MatchAbandonmentService({
        db, settleMatch: settler, poolGames,
        logger: makeLogger(), now: () => 1_000_000_000_000
    });

    const summary = await svc.reapAbandonedMatches();

    check("34L no callback supplied -> unchanged behaviour",
        summary.settled === 1 &&
        settler.calls.length === 1 &&
        settler.calls[0].winnerId === BOB,
        JSON.stringify(summary));
}

{
    // A throwing callback must not undo a committed settlement.
    const t = build({
        matches: {
            [M1]: match(M1, [{ userId: ALICE }, { userId: BOB }])
        }
    });

    t.svc.onMatchSettled = () => {
        throw new Error("socket layer exploded");
    };

    t.db.matches[M1].players[0].left_at = t.at(STALE);

    let threw = false;
    let summary;

    try {
        summary = await t.svc.reapAbandonedMatches();
    } catch {
        threw = true;
    }

    check("34m a throwing callback does not propagate",
        threw === false);

    check("34n the settlement is still reported as SETTLED",
        summary.settled === 1 &&
        summary.failed === 0 &&
        summary.outcomes[0].reason === ABANDONMENT.SETTLED,
        JSON.stringify(summary));

    check("34o the money call still happened exactly once",
        t.settler.calls.length === 1,
        "the notification is downstream of the commit");

    check("34p and the failure is logged, not swallowed silently",
        /notification failed/i.test(t.logger.text()),
        t.logger.text());
}

// ============================================================
section("32. no accounting anywhere in the orchestration layer");
// ============================================================

{
    const src = await readFile(
        new URL("../services/MatchAbandonmentService.js",
            import.meta.url),
        "utf8"
    );

    const code = src.split("\n").filter((line) => {
        const s = line.trim();
        return !s.startsWith("//") && !s.startsWith("*") &&
            !s.startsWith("/*");
    }).join("\n");

    check("32a no wallet UPDATE",
        !/UPDATE\s+wallets/i.test(code));

    check("32b no escrow mutation",
        !/UPDATE\s+escrows|INSERT\s+INTO\s+escrows/i.test(code));

    check("32c no ledger INSERT",
        !/INSERT\s+INTO\s+wallet_transactions/i.test(code));

    check("32d no MATCH_WIN / MATCH_LOSS / MATCH_REFUND",
        !/MATCH_WIN|MATCH_LOSS|MATCH_REFUND|MATCH_ENTRY/
            .test(code));

    check("32e no wallet or escrow service import",
        !/WalletService|EscrowService|PrizeService/.test(code));

    check("32f the ONLY write paths are settleMatch and " +
        "voidAbandonedMatch",
        !/\bUPDATE\b|\bINSERT\b|\bDELETE\b/i.test(code) &&
        /settleMatch\(/.test(code) &&
        /voidAbandonedMatch\(/.test(code),
        "discovery is SELECT-only; all mutation is delegated");

    check("32g no UI or socket dependency",
        !/socket|io\.to|document|window/i.test(code));
}

// ============================================================
section("33. scope tripwires - the rest of the system");
// ============================================================

{
    const serverSrc = await readFile(
        new URL("../server.js", import.meta.url), "utf8");

    check("33a the WAITING reaper is untouched",
        /MatchmakingService\.reapStaleWaitingMatches\(\)/
            .test(serverSrc) &&
        /REAPER_INTERVAL_MS = 60_000/.test(serverSrc));

    check("33b the PLAYING sweep is a SEPARATE scheduler",
        /startAbandonmentSweep/.test(serverSrc) &&
        /startStaleMatchReaper/.test(serverSrc),
        "two money paths must not share one switch");

    // ---- RE-BASELINED 2026-12-13 (bot-fill sweeper) ----
    //
    // The count was two; the deliberate bot-fill sweeper added
    // 13 Dec 2026 (WORKER.BOT_FILL, 15 s, fills WAITING practice
    // matches with a bot, never touches money) made it three.
    // The property is unchanged: exactly ONE interval per sweep,
    // and there are now five sweeps - reaper, bot-fill,
    // abandonment, and the two disclosed House Computer fallback
    // sweeps (offer/fill sweep + authoritative bot-turn runner,
    // 2026-12-31) - each with its own named timer.
    check("33c exactly one interval per sweep",
        (serverSrc.match(/setInterval\(/g) || []).length === 5 &&
        /reaperTimer = setInterval/.test(serverSrc) &&
        /botFillTimer = setInterval/.test(serverSrc) &&
        /abandonmentTimer = setInterval/.test(serverSrc) &&
        /houseFallbackTimer = setInterval/.test(serverSrc) &&
        /houseBotPlayTimer = setInterval/.test(serverSrc),
        String((serverSrc.match(/setInterval\(/g) || []).length));

    check("33d startup waits for the boot grace",
        /PLAYING_RECONCILIATION_BOOT_GRACE_MS\)/.test(serverSrc) &&
        /runAbandonmentOnce\("startup"\)/.test(serverSrc));

    check("33e overlap protection exists",
        /abandonmentRunning/.test(serverSrc));

    check("33f the test-only entry is unreachable from server.js",
        !/__reapOnlyTheseMatchIdsForTests/.test(serverSrc));

    check("33g the in-memory grace timer is still wired",
        /playerGrace\.arm\(matchId, socket\.data\.userId\)/
            .test(serverSrc) &&
        /playerGrace\.cancel\(game\.matchId, socket\.data\.userId\)/
            .test(serverSrc));

    check("33h left_at persistence is unchanged",
        /persistLeft:\s*recordPlayerLeft/.test(serverSrc) &&
        /clearPlayerLeft\(game\.matchId, socket\.data\.userId\)/
            .test(serverSrc));

    const main3d = await readFile(
        new URL("../../src/game3d/main3d.js", import.meta.url),
        "utf8").catch(() => "");

    const main3dCode = main3d.split("\n").filter(
        (l) => !l.trim().startsWith("//")).join("\n");

    // ---- INVERTED IN THE ACTIVATION COMMIT ----
    //
    // Asserted that Play was still OFF. That was a product
    // state, not a safety property, and it has deliberately
    // changed. The property kept is the one that always
    // mattered: activation happens in EXACTLY ONE place, the
    // entry point, and no service, view or test may do it.
    check("33i Play is enabled from main3d, exactly once",
        main3d.length > 0 &&
        (main3dCode.match(/setPlayEnabled\(\s*true\s*\)/g) || [])
            .length === 1);

    // The settlement guard must be a PREDICATE, not accounting.
    const settleSrc = await readFile(
        new URL("../services/MatchSettlementService.js",
            import.meta.url), "utf8");

    // ---- END MARKER MOVED (P1F-83) ----
    //
    // P1F-81B moved the forfeit and idle guards ABOVE the tournament
    // branch, so "Get all escrows" now lies beyond that branch and
    // the old slice swept in its `UPDATE matches`. The guards now end
    // where the tournament branch begins, which is what this check
    // has always meant to inspect.
    const guard = settleSrc.slice(
        settleSrc.indexOf("const abandonedBy"),
        settleSrc.indexOf(
            "TOURNAMENT BRACKET MATCH - no money moves here")
    );

    check("33j the forfeit guard only READS",
        guard.length > 0 &&
        !/UPDATE|INSERT|DELETE/i.test(guard),
        guard.slice(0, 200));

    check("33k it refuses to pay the abandoning player",
        /abandonedBy\.userId === winnerUserId/.test(guard));

    // The comment above the throw explains that it is
    // deliberately NOT phrased with "already", so the negative
    // match has to run on code with comments stripped.
    const guardCode = guard.split("\n").filter((l) => {
        const s2 = l.trim();
        return !s2.startsWith("//") && !s2.startsWith("*");
    }).join("\n");

    check("33l its refusal is not phrased as 'already'",
        /longer abandoned/.test(guardCode) &&
        !/already/i.test(guardCode),
        "benign-repeat handlers must not swallow a real refusal");

    // ---- 33m: THE PRESENCE LOCK (P1F-82) ----
    //
    // Both seats are locked FOR UPDATE, ordered by user_id, after the
    // match-status guard and before the forfeit guards read them - so
    // a reconnect or disconnect write either waits for the
    // settlement or is seen by it. Asserted on code with comments
    // stripped, so the explanation above the query cannot satisfy it.
    const settleCode = settleSrc.split("\n").filter((l) => {
        const s3 = l.trim();
        return !s3.startsWith("//") && !s3.startsWith("*");
    }).join("\n");

    const presenceLock =
        /SELECT\s+user_id\s+FROM\s+match_players\s+WHERE\s+match_id\s*=\s*\$1\s+ORDER\s+BY\s+user_id\s+FOR\s+UPDATE/;

    const lockMatch = presenceLock.exec(settleCode);
    const lockAt = lockMatch ? lockMatch.index : -1;
    const statusGuardAt = settleCode.indexOf("`${SETTLEABLE_STATUS}.`");
    const abandonedAt = settleCode.indexOf("const abandonedBy");

    check("33m the presence lock locks both seats FOR UPDATE by " +
        "user_id, after the status guard and before the forfeit " +
        "guards",
        lockAt > -1 &&
        statusGuardAt > -1 && abandonedAt > -1 &&
        statusGuardAt < lockAt && lockAt < abandonedAt &&
        /FROM\s+match_players/.test(lockMatch[0]) &&
        /ORDER\s+BY\s+user_id/.test(lockMatch[0]) &&
        /FOR\s+UPDATE/.test(lockMatch[0]),
        `status@${statusGuardAt} lock@${lockAt} ` +
        `abandonedBy@${abandonedAt}`);
}

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
