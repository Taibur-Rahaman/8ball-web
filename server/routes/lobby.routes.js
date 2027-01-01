import express from "express";
import pool from "../config/database.js";
import authenticate from "../middleware/authenticate.js";
import { isAllowedEntryFee } from "../config/stakes.js";
import {
    ALLOWED_SIZES,
    QUICK_JOIN_MIN_TIME_LEFT
} from "../services/TournamentService.js";
import {
    readPlatformFeeBps,
    readVenueStrictness
} from "../services/PlatformConfigService.js";
import { SUPPORTED_DEPOSIT_NETWORKS }
    from "../config/deposits.js";
import { SUPPORTED_PAYOUT_NETWORKS }
    from "../payments/PayoutProviderContract.js";
import { describeGatewayPosture }
    from "../config/gateway.js";
import { describeMoneyRailsPosture }
    from "../config/moneyRails.js";
import { readPayoutPolicy }
    from "../providers/nowpayments-payout/policy.js";
import { DEPOSIT_MINIMUM_UNITS }
    from "../providers/nowpayments/amount.js";

// ============================================================
// LOBBY ACTIVITY - how many people are at the tables
// ============================================================
//
//   GET /api/lobby/activity
//   -> { success: true, asOf, tables: [
//          { size, entryFeeUnits, playing, waiting }, ... ] }
//
// COUNTS ONLY. No user id, username, match id or tournament id
// leaves this file: a lobby needs to know that one player is
// waiting at the 5 USDT table, never who. Read-only - it writes
// nothing, moves nothing and decides nothing; matchmaking and
// quick-join make their own choices exactly as before.
//
// ---- WHAT EACH NUMBER MEANS ----
//
//   size 2, the lobby's 2X (a paid 1v1):
//     playing  human players in a live paid session at that entry
//              fee - the same in-memory map the game itself runs
//              on, so a match the server is not running is not
//              counted. A disclosed House Computer seat is not a
//              person and is left out of the crowd figure.
//     waiting  players alone at a fresh 1v1 table at that fee: the
//              next PLAY there is matched with one of them. "Fresh"
//              is the matcher's own window (QUEUE_FRESH_FOR), so a
//              table it would skip is not counted either.
//
//   size 4 / 8 / 16, the lobby's knockouts:
//     waiting  seats taken in the event the next join at that size
//              and fee would enter - TournamentService.quickJoin's
//              own choice: the oldest open event with a free seat
//              and time left. "3 of 8 seated" is a fact about the
//              event a player would actually join.
//     playing  players still in an event that has started.
//
// A table with nobody at it is left out; the client reads a
// missing row as zero. Fees outside server/config/stakes.js and
// sizes outside the four lobby modes are never reported.
//
// ---- WHY A SHORT CACHE ----
// Every open lobby asks every twenty seconds. One answer is shared
// for ACTIVITY_TTL_MS, so the number of open lobbies does not set
// the number of queries, and two requests that arrive together
// share one read.

export const ACTIVITY_TTL_MS = 5_000;

/**
 * MatchmakingService's MATCH_STALE_AFTER. A WAITING 1v1 older than
 * this is skipped by the matcher and reaped, so it is not "waiting"
 * here. LobbyActivityTest reads both files and pins them together.
 */
export const QUEUE_FRESH_FOR = "10 minutes";

/**
 * A knockout that began longer ago than this and has still not
 * finished is not live play: its players are left out of
 * "playing" rather than shown as if they were at a table. A
 * 16-player event is four rounds; six hours is far beyond any
 * real one.
 */
export const KNOCKOUT_LIVE_FOR = "6 hours";

const SIZES = Object.freeze([2, ...ALLOWED_SIZES]);

const QUEUE_SQL = `
    SELECT m.entry_fee AS fee, COUNT(*)::int AS waiting
    FROM matches m
    WHERE m.mode = '1V1'
    AND m.status = 'WAITING'
    AND m.tournament_id IS NULL
    AND m.created_at > NOW() - INTERVAL '${QUEUE_FRESH_FOR}'
    AND (
        SELECT COUNT(*)
        FROM match_players mp
        WHERE mp.match_id = m.id
    ) = 1
    GROUP BY m.entry_fee
`;

const NEXT_EVENT_SQL = `
    SELECT DISTINCT ON (t.max_players, t.entry_fee)
        t.max_players AS size,
        t.entry_fee AS fee,
        t.registered_players AS seated
    FROM tournaments t
    WHERE t.status = 'REGISTRATION'
    AND t.bracket IS NULL
    AND t.registered_players < t.max_players
    AND (t.registration_closes_at IS NULL
         OR t.registration_closes_at > NOW() + $1::interval)
    ORDER BY t.max_players, t.entry_fee, t.created_at ASC
`;

const RUNNING_SQL = `
    SELECT t.max_players AS size,
        t.entry_fee AS fee,
        COUNT(*)::int AS playing
    FROM tournaments t
    JOIN tournament_players tp ON tp.tournament_id = t.id
    WHERE t.status IN ('FULL', 'STARTING', 'IN_PROGRESS')
    AND tp.status IN ('REGISTERED', 'PLAYING')
    AND t.created_at > NOW() - INTERVAL '${KNOCKOUT_LIVE_FOR}'
    GROUP BY t.max_players, t.entry_fee
`;

/**
 * The counts, read once. Exported for the test; the route below is
 * the only production caller.
 *
 * @param {object} deps
 * @param {{ query: Function }} deps.db
 * @param {Map} [deps.sessions] - the server's paidGameSessions.
 * @returns {Promise<Array<{size, entryFeeUnits, playing, waiting}>>}
 */
export async function readLobbyActivity({ db, sessions = null }) {

    const rows = new Map();

    const add = (size, fee, field, count) => {

        const n = Number(count);

        if (!SIZES.includes(size) || !Number.isSafeInteger(fee) ||
            !isAllowedEntryFee(fee) || !Number.isSafeInteger(n) ||
            n <= 0) {
            return;
        }

        const key = `${size}:${fee}`;
        const row = rows.get(key) ||
            { size, entryFeeUnits: fee, playing: 0, waiting: 0 };

        row[field] += n;
        rows.set(key, row);

    };

    if (sessions instanceof Map) {
        for (const session of sessions.values()) {
            if (session && session.mode === "1V1" &&
                session.status === "PLAYING" &&
                Array.isArray(session.players)) {
                const humans = session.players.filter(
                    (p) => !p || p.houseBot !== true);
                add(2, Number(session.entryFee), "playing",
                    humans.length);
            }
        }
    }

    const [queue, next, running] = await Promise.all([
        db.query(QUEUE_SQL),
        db.query(NEXT_EVENT_SQL, [QUICK_JOIN_MIN_TIME_LEFT]),
        db.query(RUNNING_SQL)
    ]);

    for (const r of queue.rows) {
        add(2, Number(r.fee), "waiting", r.waiting);
    }

    for (const r of next.rows) {
        add(Number(r.size), Number(r.fee), "waiting", r.seated);
    }

    for (const r of running.rows) {
        add(Number(r.size), Number(r.fee), "playing", r.playing);
    }

    return [...rows.values()].sort((a, b) =>
        a.size - b.size || a.entryFeeUnits - b.entryFeeUnits);

}

/**
 * @param {object} [options]
 * @param {Function} [options.getLiveState] - () => ({ paidGameSessions })
 * @param {{ query: Function }} [options.db]
 * @param {number} [options.ttlMs]
 * @param {Function} [options.now]
 */
export function createLobbyRouter({
    getLiveState,
    db = pool,
    ttlMs = ACTIVITY_TTL_MS,
    now = () => Date.now()
} = {}) {

    const router = express.Router();

    // ---- THE PLATFORM FEE, FOR DISPLAY (2026-12-14) ----
    //
    //   GET /api/lobby/fee -> { success: true, feeBps }
    //
    // Public, deliberately: the fee is printed on every venue
    // card, so it is not a secret, and the lobby must show the
    // configured figure (migration 056) rather than the old
    // hardcoded 10% - settlement honours an admin change
    // immediately, so the display must too. ONLY the fee bps
    // leaves here: the win-target bands in the same config are
    // admin-only and never reach a player payload (decision
    // #9), and GET /api/admin/config stays admin-gated.
    // Resolution (unset / malformed / pre-056 -> 1000) is
    // PlatformConfigService's, the same read settlement uses.
    router.get("/fee", async (req, res) => {

        res.set("Cache-Control", "no-store");

        try {

            const feeBps = await readPlatformFeeBps(db);

            return res.json({ success: true, feeBps });

        } catch (error) {

            console.error(
                "[lobby] fee read failed: " +
                (error && error.message));

            return res.status(503).json({
                success: false,
                error: "UNAVAILABLE"
            });

        }

    });

    // ---- VENUE STRICTNESS RULES, FOR DISPLAY (2026-12-15) ----
    //
    //   GET /api/lobby/venue-rules
    //   -> { success: true, venueStrictness }
    //
    // Public, like /fee: strictness must be advertised on the
    // venue card BEFORE entry (section 5), so the thresholds
    // are not a secret - unlike the win-target bands in the
    // same config, which never leave the admin gate. Null =
    // disabled (the shipped state): cards show no rule label
    // and every venue plays exactly as today. Resolution
    // (unset / malformed / pre-064 -> null) is
    // PlatformConfigService's.
    router.get("/venue-rules", async (req, res) => {

        res.set("Cache-Control", "no-store");

        try {

            const venueStrictness =
                await readVenueStrictness(db);

            return res.json({ success: true, venueStrictness });

        } catch (error) {

            console.error(
                "[lobby] venue-rules read failed: " +
                (error && error.message));

            return res.status(503).json({
                success: false,
                error: "UNAVAILABLE"
            });

        }

    });

    // ---- ARE THE MONEY RAILS OPEN? (2026-12-14) ----
    //
    //   GET /api/lobby/money-rails
    //   -> { success: true, depositsEnabled, payoutsEnabled }
    //
    // Public, like /fee: whether deposits exist is printed on
    // the lobby's own DEPOSIT button, so it is not a secret.
    // The answer is DERIVED from the same allowlists the money
    // paths enforce (server/config/deposits.js,
    // PayoutProviderContract.js) - empty allowlist, rail off -
    // so the button can never look live while the server would
    // refuse the deposit. Live-check defect 2026-12-14: the
    // lobby and wallet showed bright DEPOSIT/WITHDRAW while
    // both allowlists were empty by the owner's decision.
    // Only the two booleans leave here: no network names, no
    // provider, nothing about how a rail would work.
    router.get("/money-rails", async (req, res) => {

        res.set("Cache-Control", "no-store");

        // Step 406: derived from the EFFECTIVE posture the
        // money paths enforce (sandbox env networks in
        // sandbox mode; the empty live allowlists otherwise),
        // so the button can never look live while the server
        // would refuse - and a sandbox run honestly shows
        // sandbox:true with its limits and fee descriptor.
        const rails = describeMoneyRailsPosture(process.env, {
            liveDepositNetworks: SUPPORTED_DEPOSIT_NETWORKS,
            livePayoutNetworks: SUPPORTED_PAYOUT_NETWORKS
        });
        const payoutPolicy = readPayoutPolicy(process.env);
        return res.json({
            success: true,
            depositsEnabled: rails.depositEnabled,
            payoutsEnabled: rails.payoutEnabled,
            sandbox: rails.sandbox,
            depositMinUnits: DEPOSIT_MINIMUM_UNITS,
            depositMaxUnits: rails.depositMaxUnits,
            payoutMinUnits: payoutPolicy.minUnits,
            payoutMaxUnits: payoutPolicy.maxUnits,
            payoutInstantThresholdUnits:
                payoutPolicy.thresholdUnits,
            fees: rails.fees,
            // Wave24-C: DEMO topup only, derived from the same
            // posture the gateway route enforces. It is NOT a
            // deposit rail: depositsEnabled above stays governed
            // by the (empty) real-money allowlist alone.
            demoTopupEnabled:
                describeGatewayPosture().demoEnabled
        });

    });

    router.use(authenticate);

    // { at, promise } - the read in flight or just finished.
    let latest = null;

    router.get("/activity", async (req, res) => {

        const at = now();

        if (!latest || at - latest.at >= ttlMs) {

            const live = typeof getLiveState === "function"
                ? getLiveState()
                : null;

            // Players with a live socket, read with the tables so
            // both are as of the same moment. Null when the server
            // did not supply it - the lobby then says nothing
            // rather than "0 online".
            const online = live && Number.isInteger(live.onlineCount)
                ? live.onlineCount
                : null;

            const promise = readLobbyActivity({
                db,
                sessions: live ? live.paidGameSessions : null
            }).then((tables) => ({
                asOf: new Date(at).toISOString(),
                tables,
                online
            }));

            const entry = { at, promise };
            latest = entry;

            // A failed read is never served from the cache: the
            // next request asks again.
            promise.catch(() => {
                if (latest === entry) {
                    latest = null;
                }
            });

        }

        res.set("Cache-Control", "no-store");

        try {

            const { asOf, tables, online } = await latest.promise;

            return res.json({ success: true, asOf, tables, online });

        } catch (error) {

            console.error(
                "[lobby] activity read failed: " +
                (error && error.message));

            return res.status(503).json({
                success: false,
                error: "UNAVAILABLE"
            });

        }

    });

    return router;

}

export default createLobbyRouter;
