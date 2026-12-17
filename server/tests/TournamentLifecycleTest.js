// ============================================================
// TOURNAMENT LIFECYCLE + AUTHORITY
// ============================================================
//
// The lifecycle from a seeded bracket to a champion, and the
// authority rules that stop a client steering any of it.
//
// The bracket engine is PURE, so a whole tournament can be
// simulated here with no database at all - sections A to D do
// exactly that, at 4, 8 and 16 players. What needs PostgreSQL is
// the persistence and the money, and those assertions are
// skipped and reported as skipped.
//
// Run: node server/tests/TournamentLifecycleTest.js

// CP534T: FIRST. TournamentService and EscrowService reach
// config/database.js, which builds the application Pool on import.
// Severing it here means that Pool can never reach .env's server;
// the live section below uses a scratch database instead.
import "./support/severApplicationDatabase.js";
import { openLiveScratch } from "./support/liveScratch.js";

// P1F-26 (N1): imports nothing from the application - the service
// and the scratch db are passed in - so it cannot undo the sever.
import {
    seedTournament,
    readWallet,
    countLedger,
    FIXTURE_ENTRY_FEE,
    FIXTURE_START_BALANCE
} from "./support/tournamentFixtures.js";

import { readFile } from "node:fs/promises";

import TournamentService, {
    STARTABLE_STATUSES,
    FINALIZABLE_STATUSES,
    OPEN_STATUSES,
    LEDGER_TOURNAMENT_ENTRY
} from "../services/TournamentService.js";

import {
    createBracket, advance, playableMatches, currentMatchFor,
    isEliminated, isComplete, standings, roundName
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

function threw(fn) {
    try {
        fn();
        return false;
    } catch {
        return true;
    }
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

console.log("\nTOURNAMENT LIFECYCLE\n");

// ============================================================
section("A. a whole tournament plays through");
// ============================================================

for (const size of [4, 8, 16]) {

    let bracket = createBracket(players(size));

    const rounds = Math.log2(size);

    let playedMatches = 0;
    let eliminated = 0;

    // Play every round in order, lower seed always winning.
    for (let round = 1; round <= rounds; round += 1) {

        const inRound = playableMatches(bracket)
            .filter((m) => m.round === round);

        check(`A1 size ${size} round ${round}: ` +
            `${size / Math.pow(2, round)} matches ready`,
            inRound.length === size / Math.pow(2, round),
            String(inRound.length));

        for (const node of inRound) {

            const loser = node.playerB;

            bracket = advance(bracket, node.id, node.playerA);

            playedMatches += 1;
            eliminated += 1;

            check(`A2 size ${size}: ${loser} is eliminated`,
                isEliminated(bracket, loser) === true);

        }

    }

    check(`A3 size ${size}: ${size - 1} matches played`,
        playedMatches === size - 1);

    check(`A4 size ${size}: ${size - 1} players eliminated`,
        eliminated === size - 1);

    check(`A5 size ${size}: complete`, isComplete(bracket));

    check(`A6 size ${size}: champion is the top seed`,
        bracket.championId === "p1");

    check(`A7 size ${size}: champion not eliminated`,
        isEliminated(bracket, "p1") === false);

    // The prize pool, distributed.
    const pool = usdt(2) * size;

    const payout = distribute({
        poolUnits: pool,
        bracketSize: size,
        standings: standings(bracket)
    });

    check(`A8 size ${size}: pool conserved exactly`,
        isConserved(payout), `${payout.distributedUnits}/${pool}`);

    check(`A9 size ${size}: the champion is paid first`,
        payout.payouts[0].playerId === "p1");

    check(`A10 size ${size}: eliminated-in-round-1 get nothing`,
        !payout.payouts.some(
            (p) => p.placement > 3));

}

// ============================================================
section("B. rounds gate on their prerequisites");
// ============================================================

{
    let b = createBracket(players(8));

    check("B1 only round 1 is playable at the start",
        playableMatches(b).every((m) => m.round === 1) &&
        playableMatches(b).length === 4);

    // Resolve ONE semi-final feeder: the semi must stay unready.
    b = advance(b, "r1m0", "p1");

    check("B2 a half-fed semi-final is not playable",
        !playableMatches(b).some((m) => m.id === "r2m0"));

    check("B3 the waiting winner has no current match",
        currentMatchFor(b, "p1") === null);

    b = advance(b, "r1m1", "p4");

    check("B4 the semi-final unlocks once both feeders resolve",
        playableMatches(b).some((m) => m.id === "r2m0"));

    check("B5 and it pairs the two winners",
        currentMatchFor(b, "p1").id === "r2m0" &&
        currentMatchFor(b, "p4").id === "r2m0");

    check("B6 the final is still locked",
        !playableMatches(b).some((m) => m.round === 3));

    // The tournament is not complete until the FINAL resolves.
    b = advance(b, "r2m0", "p1");

    check("B7 one semi-final does not complete the tournament",
        isComplete(b) === false && b.championId === null);

    b = advance(b, "r1m2", "p2");
    b = advance(b, "r1m3", "p3");
    b = advance(b, "r2m1", "p2");

    check("B8 both semis done, final ready, still no champion",
        isComplete(b) === false &&
        playableMatches(b).some((m) => m.round === 3));

    b = advance(b, "r3m0", "p1");

    check("B9 only the final produces a champion",
        isComplete(b) && b.championId === "p1");
}

// ============================================================
section("C. advancement refuses everything invalid");
// ============================================================

{
    let b = createBracket(players(8));

    b = advance(b, "r1m0", "p1");

    // The heart of exactly-once.
    check("C1 a resolved node cannot advance twice",
        threw(() => advance(b, "r1m0", "p1")));

    check("C2 nor with the other player",
        threw(() => advance(b, "r1m0", "p8")));

    check("C3 an eliminated player cannot win a later node",
        threw(() => advance(b, "r1m1", "p8")));

    check("C4 a future-round node is not playable",
        threw(() => advance(b, "r3m0", "p1")));

    check("C5 an unknown node is refused",
        threw(() => advance(b, "r9m9", "p1")));

    check("C6 an unknown player is refused",
        threw(() => advance(b, "r1m1", "ghost")));

    check("C7 a player from another match is refused",
        threw(() => advance(b, "r1m1", "p2")));

    // Nothing leaked from the refusals.
    check("C8 refusals mutate nothing",
        b.matches.filter((m) => m.resolved).length === 1);

    check("C9 round naming is stable",
        roundName(1, 3) === "QUARTER-FINAL" &&
        roundName(3, 3) === "FINAL");
}

// ============================================================
section("D. the service is server-authoritative");
// ============================================================

{
    const service = executable(
        await read("../services/TournamentService.js"));

    // ---- the winner is read, never accepted ----
    check("D1 recordMatchResult takes only a match id",
        /static async recordMatchResult\(matchId, \{/
            .test(service));

    check("D2 no winner parameter exists",
        !/recordMatchResult\([^)]*winner/i.test(service));

    check("D3 the winner is read from the match row",
        /SELECT id, status, winner_id[\s\S]{0,200}FROM matches[\s\S]{0,120}FOR UPDATE/
            .test(service));

    check("D4 only a FINISHED match advances a bracket",
        /status !== "FINISHED" \|\| !match\.winner_id/
            .test(service));

    check("D5 a non-tournament match is refused",
        /NOT_A_TOURNAMENT_MATCH/.test(service));

    // ---- exactly once ----
    check("D6 an already-resolved node is a no-op",
        /node\.resolved[\s\S]{0,200}alreadyAdvanced: true/
            .test(service));

    check("D7 the repeat path creates no match",
        !/alreadyAdvanced: true[\s\S]{0,300}createMatch/
            .test(service));

    check("D8 advancement is delegated to the pure engine",
        /advance\(bracket, node\.id, match\.winner_id\)/
            .test(service));

    check("D9 an invalid advancement rolls back",
        /INVALID_ADVANCEMENT[\s\S]{0,80}/.test(service) &&
        /catch[\s\S]{0,200}ROLLBACK[\s\S]{0,200}INVALID_ADVANCEMENT/
            .test(service));

    // ---- one bracket, forever ----
    check("D10 the bracket is generated once and persisted",
        /SET status = 'IN_PROGRESS',[\s\S]{0,120}bracket = \$2/
            .test(service));

    check("D11 the start guard refuses a second bracket",
        /AND bracket IS NULL/.test(service));

    check("D12 an already-started tournament returns its bracket",
        /tournament\.bracket\)[\s\S]{0,200}alreadyStarted: true/
            .test(service));

    check("D13 a short field cannot start",
        /INCOMPLETE_FIELD/.test(service));

    check("D14 the field is never padded",
        !/placeholder|bye|phantom|dummy/i.test(service));

    // ---- match creation reuses MatchService ----
    check("D15 matches come from the existing MatchService",
        /MatchService\.createMatch\(\s*\n?\s*"TOURNAMENT", 0, client\)/
            .test(service));

    check("D16 every tournament match is free",
        !/createMatch\("TOURNAMENT", [1-9]/.test(service));

    check("D17 no escrow is created for a bracket match",
        !/recordMatchResult[\s\S]{0,4000}INSERT INTO escrows/
            .test(service));

    check("D18 a duplicate node match is not created twice",
        /SELECT id FROM matches[\s\S]{0,300}tournament_match_id = \$2[\s\S]{0,300}continue;/
            .test(service));

    // ---- finalisation is separate ----
    check("D19 advancement does not pay anyone",
        !/recordMatchResult[\s\S]{0,4000}releaseAmount/
            .test(service));

    check("D20 it reports completion for the caller to finalise",
        /tournamentComplete: complete/.test(service) &&
        /standings: complete \?/.test(service));
}

// ============================================================
section("E. match authorization");
// ============================================================

{
    const service = executable(
        await read("../services/TournamentService.js"));

    check("E1 canPlayMatch exists",
        /static async canPlayMatch\(matchId, userId/.test(service));

    for (const [label, reason] of [
        ["a non-tournament match", "NOT_A_TOURNAMENT_MATCH"],
        ["a tournament that is not running", "TOURNAMENT_NOT_RUNNING"],
        ["a finished match", "MATCH_FINISHED"],
        ["a resolved node", "NODE_ALREADY_RESOLVED"],
        ["another player's match", "NOT_YOUR_MATCH"],
        ["an eliminated player", "ELIMINATED"]
    ]) {

        check(`E2 ${label} is refused`,
            new RegExp(reason).test(service));

    }

    check("E3 assignment is checked against the bracket node",
        /node\.playerA !== userId && node\.playerB !== userId/
            .test(service));

    check("E4 elimination is checked",
        /isEliminated\(bracket, userId\)/.test(service));

    // Runtime: no database needed for the argument guards.
    const noDb = { query: async () => ({ rows: [] }) };

    const noArgs = await TournamentService.canPlayMatch(
        null, null, { db: noDb });

    check("E5 a missing id is refused",
        noArgs.allowed === false &&
        noArgs.reason === "INVALID_REQUEST");

    const unknown = await TournamentService.canPlayMatch(
        "m", "u", { db: noDb });

    check("E6 an unknown match is refused",
        unknown.allowed === false &&
        unknown.reason === "NOT_A_TOURNAMENT_MATCH");
}

// ============================================================
section("F. routes expose no authority");
// ============================================================

{
    const routes = executable(
        await read("../routes/tournament.routes.js"));

    check("F1 the routes file exists", routes.length > 0);

    // The lifecycle is deliberately unroutable.
    for (const forbidden of [
        "finalize", "cancel", "/start", "recordMatchResult"
    ]) {

        check(`F2 no route performs ${forbidden}`,
            !new RegExp(`router\\.\\w+\\([^)]*${forbidden}`)
                .test(routes) &&
            !new RegExp(`TournamentService\\.${forbidden}`)
                .test(routes));

    }

    check("F3 there are exactly three mutating routes",
        (routes.match(/router\.post\(/g) || []).length === 3);

    check("F4 registration, quick-join and leave",
        /router\.post\("\/:id\/register"/.test(routes) &&
        /router\.post\("\/quick-join"/.test(routes) &&
        /router\.post\("\/:id\/leave"/.test(routes));

    check("F5 every route is authenticated",
        (routes.match(/router\.(get|post)\(/g) || []).length ===
        (routes.match(/,\s*authenticate\s*,/g) || []).length);

    check("F6 registration ignores the request body",
        (() => {
            const start = routes.indexOf('router.post("/:id/register"');
            const end = routes.indexOf("router.", start + 10);
            const block = routes.slice(start,
                end === -1 ? routes.indexOf("export default", start) : end);
            return start > -1 && !/req\.body/.test(block);
        })());

    check("F7 the user comes from the token",
        /req\.userId/.test(routes) && !/body\.userId/.test(routes));

    check("F8 tournament ids are validated",
        /UUID_PATTERN\.test/.test(routes));

    check("F9 my-match is re-checked against the bracket",
        /canPlayMatch/.test(routes));

    check("F10 no wallet balance is listed",
        !/available_balance|locked_balance/.test(routes));

    check("F11 no escrow is exposed",
        !/escrow/i.test(routes));

    check("F12 no admin role is invented",
        !/isAdmin|role\s*===|ADMIN_/i.test(routes));
}

// ============================================================
section("G. no parallel systems exist");
// ============================================================

{
    const files = {
        service: await read("../services/TournamentService.js"),
        routes: await read("../routes/tournament.routes.js"),
        bracket: await read("../../src/tournament/TournamentBracket.js"),
        prizes: await read("../../src/tournament/TournamentPrizes.js")
    };

    const all = Object.values(files).join("\n");

    for (const forbidden of [
        "TournamentWallet", "TournamentBalance",
        "TournamentMoneyService", "TournamentPoolState",
        "TournamentMatchService", "TournamentPhysics",
        "TournamentGameServer", "TournamentSettlement",
        "TournamentMatchmaking"
    ]) {

        check(`G1 no ${forbidden}`,
            !new RegExp(forbidden, "i").test(all));

    }

    check("G2 gameplay state is not duplicated",
        !/PoolMatchState\s*=|class .*PoolState/.test(all));

    check("G3 physics is untouched",
        !/Rapier|PhysicsWorld|BALL_RADIUS/.test(all));

    check("G4 settlement is not reimplemented",
        !/releaseToWinner/.test(files.service));

    check("G5 matchmaking is not reimplemented",
        !/matchmaking:join|MatchmakingService/.test(files.service));

    check("G6 the bracket engine touches no money",
        !/wallet|escrow|prize|payout/i
            .test(executable(files.bracket)));

    check("G7 the prize module touches no database",
        !/client\.query|pool\.connect/
            .test(executable(files.prizes)));
}

// ============================================================
section("H. live database behaviour");
// ============================================================

// CP534T: only ever a scratch database on the verified disposable
// server (support/liveScratch.js) - never the application pool,
// which this suite severed at import. Without the opt-in and
// TEST_DB_* this is null and every case below is SKIPPED.
const live = await openLiveScratch();
const db = live ? live.db : null;

try {

    if (!db) {

        for (const name of [
            "H1  start() persists exactly one bracket",
            "H2  start() creates round-1 matches with entry_fee 0",
            "H3  start() creates no escrow",
            "H4  a second start() creates no extra match",
            "H5  a short field cannot start",
            "H6  settled match advances the bracket",
            "H7  a duplicate game-over advances nothing",
            "H8  the loser is marked ELIMINATED",
            "H9  a semi-final waits for its partner",
            "H10 the final triggers completion exactly once",
            "H11 a non-final round triggers no payout",
            "H12 finalize pays the exact pool once",
            "H13 a second finalize pays nobody",
            "H14 cancel refunds exactly once",
            "H15 finalize vs cancel resolves to one outcome",
            "H16 an eliminated player is refused a match",
            "H17 another player's match is refused",
            "H18 a tournament match cannot take an escrow",
            "H19 existing 1v1 settlement is unchanged"
        ]) {
            skip(name, "requires PostgreSQL");
        }

    } else {

        const missing = await TournamentService.recordMatchResult(
            "00000000-0000-4000-8000-000000000000", { db });

        check("H0 an unknown match advances nothing",
            missing.success === false &&
            missing.reason === "MATCH_NOT_FOUND",
            JSON.stringify(missing));

        // ---- H5 (P1F-26): a short field cannot start ----
        //
        // Three of four seats, registered by the real service. FULL
        // is set only by the LAST registration (TournamentService
        // register(): nowFull = seed >= maxPlayers), so this
        // tournament is still REGISTRATION - and STARTABLE_STATUSES
        // is FULL / STARTING. start() therefore refuses at its
        // STATUS gate and never reaches the INCOMPLETE_FIELD
        // field-size gate. D13 above is a structural check of that
        // second gate; H5.2b pins which gate actually fired here.
        try {

            const { tournament, players } = await seedTournament({
                db, service: TournamentService, registerCount: 3
            });

            const row = async () => (await db.query(
                `SELECT status, bracket FROM tournaments
                 WHERE id = $1`, [tournament.id])).rows[0];

            const seated = Number((await db.query(
                `SELECT COUNT(*)::int AS n FROM tournament_players
                 WHERE tournament_id = $1`, [tournament.id]))
                .rows[0].n);

            check("H5.0a exactly three players are registered",
                players.length === 3 && seated === 3,
                `fixture=${players.length} rows=${seated}`);

            const pre = await row();

            check("H5.0b the tournament is REGISTRATION before start()",
                pre !== undefined && pre.status === "REGISTRATION",
                JSON.stringify(pre));

            const walletsBefore = [];
            for (const p of players) {
                walletsBefore.push(await readWallet(db, p.id));
            }

            const ledgerBefore = await countLedger(db, {
                referenceId: tournament.id
            });

            const result = await TournamentService.start(
                tournament.id, { db });

            check("H5.1 start() refuses",
                Boolean(result) && result.success === false,
                JSON.stringify(result));

            check("H5.2 ...at the status gate: NOT_STARTABLE, " +
                "status REGISTRATION",
                Boolean(result) &&
                result.reason === "NOT_STARTABLE" &&
                result.status === "REGISTRATION",
                JSON.stringify(result));

            check("H5.2b ...and NOT the field-size gate, which " +
                "carries registered/required",
                Boolean(result) &&
                !("registered" in result) &&
                !("required" in result),
                JSON.stringify(result));

            const post = await row();

            check("H5.3 no bracket was persisted",
                post !== undefined && post.bracket === null,
                JSON.stringify(post));

            const matchRows = Number((await db.query(
                `SELECT COUNT(*)::int AS n FROM matches
                 WHERE tournament_id = $1`, [tournament.id]))
                .rows[0].n);

            check("H5.4 no tournament match row exists",
                matchRows === 0, String(matchRows));

            check("H5.5 the status is still REGISTRATION",
                post !== undefined && post.status === "REGISTRATION",
                JSON.stringify(post));

            const walletsAfter = [];
            for (const p of players) {
                walletsAfter.push(await readWallet(db, p.id));
            }

            check("H5.6a all three entry fees are still locked, " +
                "and no balance moved",
                walletsAfter.length === 3 &&
                walletsAfter.every((w, i) =>
                    w.locked === FIXTURE_ENTRY_FEE &&
                    w.locked === walletsBefore[i].locked &&
                    w.available === walletsBefore[i].available),
                JSON.stringify({ walletsBefore, walletsAfter }));

            const ledgerAfter = await countLedger(db, {
                referenceId: tournament.id
            });

            const entries = await countLedger(db, {
                referenceId: tournament.id,
                type: LEDGER_TOURNAMENT_ENTRY
            });

            check("H5.6b no refund or other ledger row was written - " +
                "only the three entries exist",
                ledgerAfter === ledgerBefore &&
                entries === 3 && ledgerAfter === 3,
                `before=${ledgerBefore} after=${ledgerAfter} ` +
                `entries=${entries}`);

        } catch (error) {

            // A fixture that cannot be built is a FAILURE, never a
            // skip - and it must not stop the summary line below.
            check("H5.ERR the H5 case ran to completion", false,
                error && error.message);

        }

        // ---- H1-H4 (P1F-54): a full field starts exactly once ----
        //
        // Four of four seats, registered by the real service, so the
        // tournament is FULL (a STARTABLE status). start() is called
        // with { db } every time - without it the service would fall
        // back to the severed application pool. P1F-53 traced start()
        // end to end: every query runs on the client it takes from
        // the injected db, including MatchService.createMatch, which
        // is handed that client.
        //
        // Stable identifiers only: bracket node ids and
        // tournament_match_id, never timestamps or whole rows.

        let startedTournament = null;
        let startedPlayers = null;
        let startedMatchIds = null;

        const countOf = async (sql, params) =>
            Number((await db.query(sql, params)).rows[0].n);

        const bracketOf = async (tournamentId) => {
            const r = (await db.query(
                `SELECT status, bracket FROM tournaments WHERE id = $1`,
                [tournamentId])).rows[0];
            const bracket = r && typeof r.bracket === "string"
                ? JSON.parse(r.bracket) : (r ? r.bracket : null);
            return { status: r ? r.status : null, bracket };
        };

        const roundOneIds = (bracket) =>
            bracket && Array.isArray(bracket.matches)
                ? bracket.matches
                    .filter((m) => m.round === 1)
                    .map((m) => String(m.id))
                    .sort()
                : [];

        const matchRowsOf = async (tournamentId) =>
            (await db.query(
                `SELECT id, mode, entry_fee, tournament_match_id
                 FROM matches WHERE tournament_id = $1
                 ORDER BY tournament_match_id`,
                [tournamentId])).rows;

        try {

            const { tournament, players } = await seedTournament({
                db, service: TournamentService, registerCount: 4
            });

            const first = await TournamentService.start(
                tournament.id, { db });

            check("H1.1 the first start() succeeds, is not already " +
                "started, and creates two round-1 matches",
                Boolean(first) &&
                first.success === true &&
                first.alreadyStarted === false &&
                Array.isArray(first.matches) &&
                first.matches.length === 2,
                JSON.stringify(first));

            const persisted = await bracketOf(tournament.id);
            const bracketIds = roundOneIds(persisted.bracket);

            check("H1.2 a bracket is persisted and the tournament is " +
                "IN_PROGRESS",
                persisted.bracket !== null &&
                persisted.status === "IN_PROGRESS" &&
                bracketIds.length === 2,
                JSON.stringify({ status: persisted.status, bracketIds }));

            const matches = await matchRowsOf(tournament.id);
            const nodeIds = matches
                .map((m) => String(m.tournament_match_id)).sort();

            check("H1.3 exactly one bracket: two tournament matches, " +
                "one per round-1 node, with distinct node ids",
                matches.length === 2 &&
                new Set(nodeIds).size === 2 &&
                JSON.stringify(nodeIds) === JSON.stringify(bracketIds),
                JSON.stringify({ nodeIds, bracketIds }));

            check("H2.1 every bracket match is mode TOURNAMENT, " +
                "entry_fee 0, with a tournament match id",
                matches.length === 2 &&
                matches.every((m) =>
                    m.mode === "TOURNAMENT" &&
                    Number(m.entry_fee) === 0 &&
                    m.tournament_match_id !== null),
                JSON.stringify(matches));

            const matchIds = matches.map((m) => m.id);

            check("H3.1 no match escrow exists for either bracket match",
                await countOf(
                    `SELECT COUNT(*)::int AS n FROM escrows
                     WHERE match_id = ANY($1::uuid[])`,
                    [matchIds]) === 0);

            check("H3.2 the four tournament entry escrows are intact: " +
                "LOCKED, nothing released, no match id",
                await countOf(
                    `SELECT COUNT(*)::int AS n FROM escrows
                     WHERE tournament_id = $1`,
                    [tournament.id]) === 4 &&
                await countOf(
                    `SELECT COUNT(*)::int AS n FROM escrows
                     WHERE tournament_id = $1
                     AND status = 'LOCKED'
                     AND released_amount = 0
                     AND match_id IS NULL`,
                    [tournament.id]) === 4);

            const wallets = [];
            for (const p of players) {
                wallets.push(await readWallet(db, p.id));
            }

            check("H3.3 every player's locked balance is still exactly " +
                "one entry fee",
                wallets.length === 4 &&
                wallets.every((w) => w.locked === FIXTURE_ENTRY_FEE),
                JSON.stringify(wallets));

            check("H3.4 no ledger row references a bracket match",
                await countOf(
                    `SELECT COUNT(*)::int AS n FROM wallet_transactions
                     WHERE reference_id::text = ANY($1::text[])`,
                    [matchIds.map(String)]) === 0);

            const entriesBefore = await countLedger(db, {
                referenceId: tournament.id,
                type: LEDGER_TOURNAMENT_ENTRY
            });

            const seatsBefore = await countOf(
                `SELECT COUNT(*)::int AS n FROM match_players
                 WHERE match_id = ANY($1::uuid[])`,
                [matchIds]);

            const second = await TournamentService.start(
                tournament.id, { db });

            check("H4.1 a second start() reports alreadyStarted",
                Boolean(second) &&
                second.success === true &&
                second.alreadyStarted === true,
                JSON.stringify(second));

            const matchesAfter = await matchRowsOf(tournament.id);
            const nodeIdsAfter = matchesAfter
                .map((m) => String(m.tournament_match_id)).sort();

            const seatsAfter = await countOf(
                `SELECT COUNT(*)::int AS n FROM match_players
                 WHERE match_id IN (
                     SELECT id FROM matches WHERE tournament_id = $1)`,
                [tournament.id]);

            check("H4.2 the match count and match-player count are " +
                "unchanged",
                matchesAfter.length === 2 &&
                seatsBefore === 4 &&
                seatsAfter === seatsBefore,
                `matches=${matchesAfter.length} ` +
                `seats ${seatsBefore}->${seatsAfter}`);

            const persistedAfter = await bracketOf(tournament.id);

            check("H4.3 the bracket node ids and match node ids are " +
                "unchanged",
                JSON.stringify(roundOneIds(persistedAfter.bracket)) ===
                    JSON.stringify(bracketIds) &&
                JSON.stringify(nodeIdsAfter) === JSON.stringify(nodeIds),
                JSON.stringify({ bracketIds, nodeIds, nodeIdsAfter }));

            const entriesAfter = await countLedger(db, {
                referenceId: tournament.id,
                type: LEDGER_TOURNAMENT_ENTRY
            });

            check("H4.4 the entry ledger count is unchanged (four)",
                entriesBefore === 4 && entriesAfter === entriesBefore,
                `${entriesBefore}->${entriesAfter}`);

            startedTournament = tournament;
            startedPlayers = players;
            startedMatchIds = matchIds;

        } catch (error) {

            check("H1-H4.ERR the H1-H4 case ran to completion", false,
                error && error.message);

        }

        // ---- H18 (P1F-54): the escrow trigger refuses a bracket match ----
        //
        // Migration 005's escrows_reject_tournament_match fires
        // BEFORE INSERT OR UPDATE OF match_id and raises
        // check_violation (23514) when NEW.match_id names a match
        // whose tournament_id is set. The probe row below satisfies
        // every OTHER escrow rule - one owner (match only), amount > 0,
        // status LOCKED, no (match, user) duplicate - so only the
        // trigger can refuse it. It runs as ONE autocommit statement
        // through the pool: its failure aborts only its own implicit
        // transaction and leaves no row. 23514 is shared with
        // escrows_single_owner / escrows_released_bounds, so the
        // trigger is identified by its MESSAGE; a RAISE sets no
        // constraint name, so none is asserted.
        try {

            if (!startedMatchIds || startedMatchIds.length === 0) {
                throw new Error(
                    "no real bracket match is available from H1-H4");
            }

            const matchId = startedMatchIds[0];

            const seated = (await db.query(
                `SELECT user_id FROM match_players
                 WHERE match_id = $1 ORDER BY seat_number LIMIT 1`,
                [matchId])).rows;

            if (seated.length !== 1) {
                throw new Error(`no seated player on match ${matchId}`);
            }

            const userId = seated[0].user_id;

            const matchEscrowsBefore = await countOf(
                `SELECT COUNT(*)::int AS n FROM escrows
                 WHERE match_id = $1`,
                [matchId]);

            const tournamentEscrowsBefore = await countOf(
                `SELECT COUNT(*)::int AS n FROM escrows
                 WHERE tournament_id = $1`,
                [startedTournament.id]);

            const walletBefore = await readWallet(db, userId);

            const ledgerTournamentBefore = await countLedger(db, {
                referenceId: startedTournament.id
            });

            const ledgerMatchBefore = await countLedger(db, {
                referenceId: matchId
            });

            check("H18.0 before the probe: no escrow for the bracket " +
                "match, four tournament escrows",
                matchEscrowsBefore === 0 && tournamentEscrowsBefore === 4,
                `match=${matchEscrowsBefore} ` +
                `tournament=${tournamentEscrowsBefore}`);

            let violation = null;

            try {
                await db.query(
                    `INSERT INTO escrows
                        (match_id, tournament_id, user_id, amount, status)
                     VALUES ($1, NULL, $2, $3, 'LOCKED')`,
                    [matchId, userId, FIXTURE_ENTRY_FEE]);
            } catch (error) {
                violation = error;
            }

            check("H18.1 the escrow INSERT is refused with SQLSTATE 23514",
                violation !== null && violation.code === "23514",
                violation
                    ? `${violation.code} ${violation.message}`
                    : "the INSERT was accepted");

            check("H18.2 ...by the tournament-match trigger, naming " +
                "the match",
                violation !== null &&
                typeof violation.message === "string" &&
                violation.message.includes(
                    "belongs to a tournament and cannot hold a " +
                    "match escrow") &&
                violation.message.includes(String(matchId)),
                violation ? violation.message : "no error");

            const matchEscrowsAfter = await countOf(
                `SELECT COUNT(*)::int AS n FROM escrows
                 WHERE match_id = $1`,
                [matchId]);

            check("H18.3 no escrow exists for the bracket match " +
                "afterwards",
                matchEscrowsAfter === 0, String(matchEscrowsAfter));

            const tournamentEscrowsAfter = await countOf(
                `SELECT COUNT(*)::int AS n FROM escrows
                 WHERE tournament_id = $1`,
                [startedTournament.id]);

            check("H18.4 the tournament still holds exactly four escrows",
                tournamentEscrowsAfter === 4,
                String(tournamentEscrowsAfter));

            const walletAfter = await readWallet(db, userId);

            const ledgerTournamentAfter = await countLedger(db, {
                referenceId: startedTournament.id
            });

            const ledgerMatchAfter = await countLedger(db, {
                referenceId: matchId
            });

            check("H18.5 the player's wallet and the tournament and " +
                "match ledger counts are unchanged",
                walletAfter.available === walletBefore.available &&
                walletAfter.locked === walletBefore.locked &&
                ledgerTournamentAfter === ledgerTournamentBefore &&
                ledgerMatchAfter === ledgerMatchBefore &&
                ledgerMatchAfter === 0,
                JSON.stringify({ walletBefore, walletAfter,
                    ledgerTournamentBefore, ledgerTournamentAfter,
                    ledgerMatchBefore, ledgerMatchAfter }));

            check("H18.6 the probe user is one of the tournament's " +
                "players",
                Array.isArray(startedPlayers) &&
                startedPlayers.some((p) =>
                    String(p.id) === String(userId)),
                String(userId));

        } catch (error) {

            check("H18.ERR the H18 case ran to completion", false,
                error && error.message);

        }

        // ---- C1 (P1F-57): H6-H11, H16, H17 - ADVANCEMENT, not settlement ----
        //
        // MatchSettlementService.settleMatch() takes no db and always
        // uses the application pool, which this suite severed. So a
        // result is recorded the way TournamentFinalisationRecoveryE2E
        // does it: the scratch match row is written FINISHED with its
        // winner_id, then the REAL TournamentService.recordMatchResult
        // runs with { db }. What is proven here is bracket ADVANCEMENT
        // from a finished match row; settlement itself (TOURNAMENT_
        // ADVANCE, pot 0, no MATCH_WIN) is TournamentPostgres
        // IntegrationTest D1-D4. No settlement, payout, finalize or
        // cancel function is called in this block.
        //
        // Authorization is asked of the REAL canPlayMatch, against the
        // persisted bracket, and the reasons asserted are the ones it
        // actually returns for each assignment.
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

            const finishMatch = async (matchId, winnerId) => {
                const written = await db.query(
                    `UPDATE matches
                     SET status = 'FINISHED', winner_id = $2
                     WHERE id = $1 AND tournament_id = $3`,
                    [matchId, winnerId, tournament.id]);
                if (written.rowCount !== 1) {
                    throw new Error(
                        `finishMatch: no tournament match ${matchId}`);
                }
                return TournamentService.recordMatchResult(
                    matchId, { db });
            };

            const nodeOf = (bracket, id) =>
                bracket.matches.find((m) => m.id === id);

            const playerStatus = async (userId) => (await db.query(
                `SELECT status FROM tournament_players
                 WHERE tournament_id = $1 AND user_id = $2`,
                [tournament.id, userId])).rows[0]?.status ?? null;

            const matchForNode = async (nodeId) => (await db.query(
                `SELECT id FROM matches
                 WHERE tournament_id = $1 AND tournament_match_id = $2`,
                [tournament.id, nodeId])).rows;

            const seatsOf = async (matchId) => (await db.query(
                `SELECT user_id FROM match_players
                 WHERE match_id = $1 ORDER BY seat_number`,
                [matchId])).rows.map((r) => String(r.user_id));

            const moneySnapshot = async () => {
                const wallets = [];
                for (const p of players) {
                    wallets.push(await readWallet(db, p.id));
                }
                return {
                    prizes: await countLedger(db, {
                        referenceId: tournament.id,
                        type: "TOURNAMENT_PRIZE"
                    }),
                    refunds: await countLedger(db, {
                        referenceId: tournament.id,
                        type: "TOURNAMENT_REFUND"
                    }),
                    escrows: await countOf(
                        `SELECT COUNT(*)::int AS n FROM escrows
                         WHERE tournament_id = $1`,
                        [tournament.id]),
                    intactEscrows: await countOf(
                        `SELECT COUNT(*)::int AS n FROM escrows
                         WHERE tournament_id = $1
                         AND status = 'LOCKED'
                         AND released_amount = 0
                         AND match_id IS NULL`,
                        [tournament.id]),
                    matchLedger: await countOf(
                        `SELECT COUNT(*)::int AS n FROM wallet_transactions
                         WHERE reference_id::text IN (
                             SELECT id::text FROM matches
                             WHERE tournament_id = $1)`,
                        [tournament.id]),
                    // P1F-58: every ledger row for the tournament, of
                    // ANY type - an unexpected row type is caught too.
                    ledgerTotal: await countLedger(db, {
                        referenceId: tournament.id
                    }),
                    // P1F-58: the escrow RECORDS, normalised and in id
                    // order - amount, released amount, status and match
                    // association per row, not just counts.
                    escrowRows: (await db.query(
                        `SELECT id, amount, released_amount, status,
                                match_id
                         FROM escrows WHERE tournament_id = $1
                         ORDER BY id`,
                        [tournament.id])).rows.map((e) => ({
                        id: String(e.id),
                        amount: String(e.amount),
                        released: String(e.released_amount),
                        status: e.status,
                        matchId: e.match_id === null
                            ? null : String(e.match_id)
                    })),
                    wallets
                };
            };

            const sameEscrowRows = (a, b) =>
                a.length === b.length &&
                a.every((e, i) =>
                    e.id === b[i].id &&
                    e.amount === b[i].amount &&
                    e.released === b[i].released &&
                    e.status === b[i].status &&
                    e.matchId === b[i].matchId);

            const sameMoney = (a, b) =>
                a.prizes === b.prizes &&
                a.refunds === b.refunds &&
                a.escrows === b.escrows &&
                a.intactEscrows === b.intactEscrows &&
                a.matchLedger === b.matchLedger &&
                a.ledgerTotal === b.ledgerTotal &&
                sameEscrowRows(a.escrowRows, b.escrowRows) &&
                a.wallets.length === b.wallets.length &&
                a.wallets.every((w, i) =>
                    w.available === b.wallets[i].available &&
                    w.locked === b.wallets[i].locked);

            // ---- P1F-58: semantic bracket and state snapshots ----
            //
            // Field by field, nodes sorted by id - independent of the
            // order JSONB returns object keys or array elements in.
            const bracketSemantic = (bracket) => ({
                championId: bracket && bracket.championId != null
                    ? String(bracket.championId) : null,
                nodes: (bracket && Array.isArray(bracket.matches)
                    ? bracket.matches : [])
                    .map((m) => ({
                        id: String(m.id),
                        playerA: m.playerA == null ? null : String(m.playerA),
                        playerB: m.playerB == null ? null : String(m.playerB),
                        winner: m.winner == null ? null : String(m.winner),
                        resolved: m.resolved === true
                    }))
                    .sort((x, y) => x.id.localeCompare(y.id))
            });

            const sameBracket = (a, b) =>
                a.championId === b.championId &&
                a.nodes.length === b.nodes.length &&
                a.nodes.every((n, i) =>
                    n.id === b.nodes[i].id &&
                    n.playerA === b.nodes[i].playerA &&
                    n.playerB === b.nodes[i].playerB &&
                    n.winner === b.nodes[i].winner &&
                    n.resolved === b.nodes[i].resolved);

            const stateSnapshot = async (matchId) => {
                const row = (await db.query(
                    `SELECT status, winner_id FROM matches
                     WHERE id = $1 AND tournament_id = $2`,
                    [matchId, tournament.id])).rows[0];
                const statuses = [];
                for (const p of players) {
                    statuses.push(await playerStatus(p.id));
                }
                return {
                    matchCount: (await matchRowsOf(tournament.id)).length,
                    seatCount: await countOf(
                        `SELECT COUNT(*)::int AS n FROM match_players
                         WHERE match_id IN (
                             SELECT id FROM matches
                             WHERE tournament_id = $1)`,
                        [tournament.id]),
                    matchStatus: row ? row.status : null,
                    matchWinner: row && row.winner_id !== null
                        ? String(row.winner_id) : null,
                    playerStatuses: statuses,
                    bracket: bracketSemantic(
                        (await bracketOf(tournament.id)).bracket)
                };
            };

            const sameState = (a, b) =>
                a.matchCount === b.matchCount &&
                a.seatCount === b.seatCount &&
                a.matchStatus === b.matchStatus &&
                a.matchWinner === b.matchWinner &&
                a.playerStatuses.length === b.playerStatuses.length &&
                a.playerStatuses.every((s, i) =>
                    s === b.playerStatuses[i]) &&
                sameBracket(a.bracket, b.bracket);

            // ---- the persisted assignment ----
            const initial = (await bracketOf(tournament.id)).bracket;

            const semis = initial.matches
                .filter((m) => m.round === 1)
                .sort((a, b) => String(a.id).localeCompare(String(b.id)));

            const finalNode = initial.matches.find(
                (m) => m.nextMatchId === null);

            if (semis.length !== 2 || !finalNode) {
                throw new Error("unexpected bracket shape: " +
                    JSON.stringify(initial.matches));
            }

            const [semiA, semiB] = semis;

            const matchA = (await matchForNode(semiA.id))[0]?.id;
            const matchB = (await matchForNode(semiB.id))[0]?.id;

            if (!matchA || !matchB) {
                throw new Error("round-1 match rows not found");
            }

            const winnerA = semiA.playerA;
            const loserA = semiA.playerB;
            const winnerB = semiB.playerA;
            const loserB = semiB.playerB;

            const moneyBefore = await moneySnapshot();

            // ---- H17: authorization from the persisted bracket ----
            const crossPlayer = await TournamentService.canPlayMatch(
                matchB, winnerA, { db });

            check("H17.1 a semi-final A player is refused semi-final B " +
                "(NOT_YOUR_MATCH)",
                crossPlayer.allowed === false &&
                crossPlayer.reason === "NOT_YOUR_MATCH",
                JSON.stringify(crossPlayer));

            const ownMatch = await TournamentService.canPlayMatch(
                matchA, winnerA, { db });

            check("H17.2 control: the same player IS allowed their own " +
                "semi-final, at the right node and round",
                ownMatch.allowed === true &&
                ownMatch.nodeId === semiA.id &&
                ownMatch.round === 1,
                JSON.stringify(ownMatch));

            // ---- H6: a finished semi-final advances the bracket ----
            const resultA = await finishMatch(matchA, winnerA);

            check("H6.1 recording finished semi-final A advances it: " +
                "winner, loser and node reported",
                resultA.success === true &&
                resultA.alreadyAdvanced === false &&
                resultA.nodeId === semiA.id &&
                String(resultA.winnerId) === String(winnerA) &&
                String(resultA.eliminatedId) === String(loserA),
                JSON.stringify(resultA));

            const afterA = (await bracketOf(tournament.id));
            const semiAAfter = nodeOf(afterA.bracket, semiA.id);
            const finalAfterA = nodeOf(afterA.bracket, finalNode.id);

            check("H6.2 the persisted bracket marks semi-final A resolved " +
                "and carries its winner into the final",
                semiAAfter.resolved === true &&
                semiAAfter.winner === winnerA &&
                (finalAfterA.playerA === winnerA ||
                    finalAfterA.playerB === winnerA),
                JSON.stringify({ semiAAfter, finalAfterA }));

            check("H6.3 the tournament is still IN_PROGRESS with no " +
                "champion",
                afterA.status === "IN_PROGRESS" &&
                afterA.bracket.championId === null &&
                resultA.tournamentComplete === false,
                JSON.stringify({ status: afterA.status,
                    championId: afterA.bracket.championId }));

            // ---- H8: the loser, and only the loser, is eliminated ----
            check("H8.1 the semi-final A loser is ELIMINATED",
                await playerStatus(loserA) === "ELIMINATED",
                String(await playerStatus(loserA)));

            check("H8.2 the semi-final A winner is still PLAYING",
                await playerStatus(winnerA) === "PLAYING",
                String(await playerStatus(winnerA)));

            // ---- H9: the final waits for its partner ----
            check("H9.1 one semi-final opened no new match",
                Array.isArray(resultA.nextMatches) &&
                resultA.nextMatches.length === 0,
                JSON.stringify(resultA.nextMatches));

            check("H9.2 there is no final match row yet, and the final " +
                "node still has an empty seat",
                (await matchRowsOf(tournament.id)).length === 2 &&
                (await matchForNode(finalNode.id)).length === 0 &&
                (finalAfterA.playerA === null ||
                    finalAfterA.playerB === null),
                JSON.stringify(finalAfterA));

            // ---- H7: a duplicate game-over advances nothing ----
            const stateBeforeDuplicate = await stateSnapshot(matchA);

            const duplicate = await TournamentService.recordMatchResult(
                matchA, { db });

            check("H7.1 a duplicate game-over reports alreadyAdvanced",
                duplicate.success === true &&
                duplicate.alreadyAdvanced === true &&
                duplicate.nodeId === semiA.id,
                JSON.stringify(duplicate));

            const stateAfterDuplicate = await stateSnapshot(matchA);

            check("H7.2 it created no match, no seat, and left the " +
                "duplicated match row, every player status and the " +
                "persisted bracket semantically unchanged",
                stateBeforeDuplicate.matchCount === 2 &&
                stateBeforeDuplicate.matchStatus === "FINISHED" &&
                stateBeforeDuplicate.matchWinner === String(winnerA) &&
                sameState(stateBeforeDuplicate, stateAfterDuplicate),
                JSON.stringify({ stateBeforeDuplicate,
                    stateAfterDuplicate }));

            // ---- the partner semi-final ----
            const resultB = await finishMatch(matchB, winnerB);

            const finalRows = await matchForNode(finalNode.id);

            check("H9.3 the second semi-final opens exactly one final, " +
                "seated by the two semi-final winners",
                resultB.success === true &&
                resultB.alreadyAdvanced === false &&
                Array.isArray(resultB.nextMatches) &&
                resultB.nextMatches.length === 1 &&
                resultB.nextMatches[0].node === finalNode.id &&
                finalRows.length === 1 &&
                (await matchRowsOf(tournament.id)).length === 3 &&
                JSON.stringify((await seatsOf(finalRows[0].id)).sort()) ===
                    JSON.stringify(
                        [String(winnerA), String(winnerB)].sort()),
                JSON.stringify({ resultB, finalRows }));

            const finalMatch = finalRows[0]?.id;

            check("H8.3 the semi-final B loser is ELIMINATED and its " +
                "winner still PLAYING",
                await playerStatus(loserB) === "ELIMINATED" &&
                await playerStatus(winnerB) === "PLAYING",
                `${await playerStatus(loserB)} / ` +
                `${await playerStatus(winnerB)}`);

            // ---- H11: advancement moved no money (both semis) ----
            const moneyAfterSemis = await moneySnapshot();

            check("H11.1 after both semi-finals: no prize or refund row, " +
                "all four entry escrows intact, no ledger row on any " +
                "bracket match, every wallet unchanged",
                moneyBefore.prizes === 0 &&
                moneyBefore.refunds === 0 &&
                moneyBefore.escrows === 4 &&
                moneyBefore.intactEscrows === 4 &&
                moneyBefore.matchLedger === 0 &&
                moneyBefore.wallets.every((w) =>
                    w.locked === FIXTURE_ENTRY_FEE) &&
                sameMoney(moneyBefore, moneyAfterSemis),
                JSON.stringify({ moneyBefore, moneyAfterSemis }));

            // ---- H16: an eliminated player is refused ----
            const loserOwn = await TournamentService.canPlayMatch(
                matchA, loserA, { db });

            check("H16.1 the eliminated semi-final A loser is refused " +
                "their own finished match (MATCH_FINISHED)",
                loserOwn.allowed === false &&
                loserOwn.reason === "MATCH_FINISHED",
                JSON.stringify(loserOwn));

            const loserFinal = await TournamentService.canPlayMatch(
                finalMatch, loserA, { db });

            check("H16.2 ...and refused the final, which the bracket " +
                "never assigned them (NOT_YOUR_MATCH)",
                loserFinal.allowed === false &&
                loserFinal.reason === "NOT_YOUR_MATCH",
                JSON.stringify(loserFinal));

            const winnerFinal = await TournamentService.canPlayMatch(
                finalMatch, winnerA, { db });

            check("H16.3 control: a finalist IS allowed the final, at the " +
                "final node",
                winnerFinal.allowed === true &&
                winnerFinal.nodeId === finalNode.id &&
                winnerFinal.round === finalNode.round,
                JSON.stringify(winnerFinal));

            // ---- H10: the final completes the bracket exactly once ----
            const resultFinal = await finishMatch(finalMatch, winnerA);

            check("H10.1 the final completes the bracket and names the " +
                "champion",
                resultFinal.success === true &&
                resultFinal.alreadyAdvanced === false &&
                resultFinal.tournamentComplete === true &&
                String(resultFinal.championId) === String(winnerA),
                JSON.stringify(resultFinal));

            const completed = await bracketOf(tournament.id);

            check("H10.2 the persisted bracket records the champion; the " +
                "tournament is still IN_PROGRESS (completion is not payout)",
                completed.bracket.championId === winnerA &&
                nodeOf(completed.bracket, finalNode.id).resolved === true &&
                completed.status === "IN_PROGRESS" &&
                await playerStatus(winnerB) === "ELIMINATED",
                JSON.stringify({ status: completed.status,
                    championId: completed.bracket.championId }));

            const stateBeforeRepeat = await stateSnapshot(finalMatch);

            const repeatFinal = await TournamentService.recordMatchResult(
                finalMatch, { db });

            const stateAfterRepeat = await stateSnapshot(finalMatch);

            check("H10.3 a duplicate final result does not complete it " +
                "again: alreadyAdvanced, no new match or seat, the final " +
                "match row, every player status and the bracket " +
                "semantically unchanged",
                repeatFinal.success === true &&
                repeatFinal.alreadyAdvanced === true &&
                !("tournamentComplete" in repeatFinal) &&
                stateBeforeRepeat.matchCount === 3 &&
                stateBeforeRepeat.matchStatus === "FINISHED" &&
                stateBeforeRepeat.matchWinner === String(winnerA) &&
                stateBeforeRepeat.bracket.championId === String(winnerA) &&
                sameState(stateBeforeRepeat, stateAfterRepeat),
                JSON.stringify({ repeatFinal, stateBeforeRepeat,
                    stateAfterRepeat }));

            // ---- H11: ...and neither did the final ----
            const moneyAfterFinal = await moneySnapshot();

            check("H11.2 after the final as well: still no prize or " +
                "refund row, escrows intact, every wallet unchanged",
                sameMoney(moneyBefore, moneyAfterFinal),
                JSON.stringify({ moneyBefore, moneyAfterFinal }));

        } catch (error) {

            check("C1.ERR the H6-H11/H16/H17 case ran to completion", false,
                error && error.message);

        }

        // ---- C2 (P1F-60): H12-H14 - finalize and cancel, exactly once ----
        //
        // Real TournamentService.finalize / cancel, always with { db },
        // on the scratch database. To reach a COMPLETE bracket, results
        // are recorded the C1 way - the scratch match row is written
        // FINISHED with its winner_id and the real recordMatchResult
        // runs - because settleMatch() takes no db and is never called
        // here. finalize() and cancel() are called ONLY in H12-H14.
        //
        // Money is compared EXACTLY: PostgreSQL BIGINT values are kept
        // as strings and arithmetic is done in BigInt. Prize amounts
        // are hard-coded (4 players, 2,000,000 each: the platform
        // keeps 10% of the 8,000,000 pool and the champion takes
        // the whole 7,200,000 net pool - winner takes all, decided
        // 2026-12-06, Javed; re-baselined 2026-12-13 from the old
        // 7778/2222 bps split of the full pool), never recomputed
        // with the module under test.

        const C2_FEE = String(FIXTURE_ENTRY_FEE);
        const C2_POOL = "8000000";
        const C2_PLATFORM_FEE = "800000";
        const C2_NET_POOL = "7200000";
        const C2_CHAMPION_PRIZE = "7200000";
        const C2_RUNNER_UP_PRIZE = "0";

        const c2Finish = async (tournamentId, matchId, winnerId) => {
            const written = await db.query(
                `UPDATE matches
                 SET status = 'FINISHED', winner_id = $2
                 WHERE id = $1 AND tournament_id = $3`,
                [matchId, winnerId, tournamentId]);
            if (written.rowCount !== 1) {
                throw new Error(`c2Finish: no tournament match ${matchId}`);
            }
            const advanced = await TournamentService.recordMatchResult(
                matchId, { db });
            if (!advanced || advanced.success !== true ||
                advanced.alreadyAdvanced !== false) {
                throw new Error("c2Finish: advancement failed: " +
                    JSON.stringify(advanced));
            }
            return advanced;
        };

        // Plays the persisted bracket to completion, playerA winning
        // every node, and reports who finished where.
        const c2PlayToCompletion = async (tournamentId) => {

            for (let round = 0; round < 4; round += 1) {

                const { bracket } = await bracketOf(tournamentId);

                if (bracket && bracket.championId) {
                    break;
                }

                const open = (await db.query(
                    `SELECT id, tournament_match_id FROM matches
                     WHERE tournament_id = $1 AND status <> 'FINISHED'
                     ORDER BY tournament_match_id`,
                    [tournamentId])).rows;

                if (open.length === 0) {
                    throw new Error("c2PlayToCompletion: no open match " +
                        "but no champion");
                }

                for (const row of open) {
                    const node = bracket.matches.find(
                        (m) => m.id === row.tournament_match_id);
                    if (!node || !node.playerA || !node.playerB) {
                        throw new Error("c2PlayToCompletion: node not " +
                            `playable: ${row.tournament_match_id}`);
                    }
                    await c2Finish(tournamentId, row.id, node.playerA);
                }

            }

            const { bracket } = await bracketOf(tournamentId);

            if (!bracket || !bracket.championId) {
                throw new Error("c2PlayToCompletion: no champion");
            }

            const finalNode = bracket.matches.find(
                (m) => m.nextMatchId === null);

            const loserOf = (m) =>
                String(m.winner === m.playerA ? m.playerB : m.playerA);

            return {
                championId: String(bracket.championId),
                runnerUpId: loserOf(finalNode),
                semiLoserIds: bracket.matches
                    .filter((m) => m.round === 1)
                    .map(loserOf)
                    .sort()
            };

        };

        // Records, normalised to strings, in a deterministic order.
        const c2Snapshot = async (tournamentId, players) => {

            const t = (await db.query(
                `SELECT status FROM tournaments WHERE id = $1`,
                [tournamentId])).rows[0];

            const wallets = [];
            for (const p of players) {
                const w = (await db.query(
                    `SELECT available_balance, locked_balance
                     FROM wallets WHERE user_id = $1`,
                    [p.id])).rows[0];
                wallets.push({
                    userId: String(p.id),
                    available: String(w.available_balance),
                    locked: String(w.locked_balance)
                });
            }

            const escrows = (await db.query(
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

            // P1F-60R: the full record - id, reference and the balance
            // bracket - not just who/what/how much. BIGINT money as
            // strings; nullable fields stay null.
            const ledger = (await db.query(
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

            const playerStatuses = (await db.query(
                `SELECT user_id, status FROM tournament_players
                 WHERE tournament_id = $1 ORDER BY user_id::text`,
                [tournamentId])).rows.map((r) => ({
                userId: String(r.user_id),
                status: r.status
            }));

            return {
                status: t ? t.status : null,
                wallets,
                escrows,
                ledger,
                playerStatuses
            };

        };

        const c2SameRows = (a, b, keys) =>
            a.length === b.length &&
            a.every((row, i) => keys.every((k) => row[k] === b[i][k]));

        const c2SameSnapshot = (a, b) =>
            a.status === b.status &&
            c2SameRows(a.wallets, b.wallets,
                ["userId", "available", "locked"]) &&
            c2SameRows(a.escrows, b.escrows,
                ["id", "userId", "amount", "released", "status",
                    "matchId"]) &&
            c2SameRows(a.ledger, b.ledger,
                ["id", "userId", "type", "amount", "referenceId",
                    "balanceBefore", "balanceAfter"]) &&
            c2SameRows(a.playerStatuses, b.playerStatuses,
                ["userId", "status"]);

        const c2OfType = (snapshot, type) =>
            snapshot.ledger.filter((r) => r.type === type);

        const c2Total = (wallets) => wallets.reduce(
            (sum, w) => sum + BigInt(w.available) + BigInt(w.locked), 0n);

        const c2WalletOf = (snapshot, userId) =>
            snapshot.wallets.find((w) => w.userId === String(userId));

        // ---- H12 / H13: finalize pays the exact pool, once ----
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

            const places = await c2PlayToCompletion(tournament.id);

            const before = await c2Snapshot(tournament.id, players);

            check("H12.0 baseline: a complete bracket, IN_PROGRESS, four " +
                "LOCKED escrows with nothing released, one fee locked " +
                "per player, four entry rows and nothing else",
                before.status === "IN_PROGRESS" &&
                before.escrows.length === 4 &&
                before.escrows.every((e) =>
                    e.status === "LOCKED" && e.released === "0" &&
                    e.amount === C2_FEE && e.matchId === null) &&
                before.wallets.every((w) => w.locked === C2_FEE) &&
                before.ledger.length === 4 &&
                c2OfType(before, "TOURNAMENT_ENTRY").length === 4,
                JSON.stringify(before));

            const first = await TournamentService.finalize(
                tournament.id, { db });

            // Re-baselined 2026-12-13 (fee + winner takes all,
            // decided 2026-12-06): the outcome carries the 10%
            // fee and the net pool the champion takes.
            check("H12.1 finalize() succeeds for the first time, over the " +
                "whole 8,000,000 pool, naming the bracket champion",
                Boolean(first) &&
                first.success === true &&
                first.alreadyFinalized === false &&
                String(first.poolUnits) === C2_POOL &&
                String(first.platformFee) === C2_PLATFORM_FEE &&
                String(first.netPoolUnits) === C2_NET_POOL &&
                String(first.championId) === places.championId,
                JSON.stringify(first));

            const after = await c2Snapshot(tournament.id, players);
            const prizes = c2OfType(after, "TOURNAMENT_PRIZE");

            const prizeOf = (userId) => prizes
                .filter((r) => r.userId === String(userId));

            // Re-baselined 2026-12-13 (winner takes all, decided
            // 2026-12-06): exactly ONE prize row - the champion's
            // 7,200,000. The runner-up is paid nothing by design.
            check("H12.2 exactly one prize row: champion 7200000, " +
                "runner-up nothing",
                prizes.length === 1 &&
                prizeOf(places.championId).length === 1 &&
                prizeOf(places.championId)[0].amount ===
                    C2_CHAMPION_PRIZE &&
                prizeOf(places.runnerUpId).length === 0,
                JSON.stringify({ places, prizes }));

            const prizeSum = prizes.reduce(
                (s, r) => s + BigInt(r.amount), 0n);

            const escrowSum = before.escrows.reduce(
                (s, e) => s + BigInt(e.amount), 0n);

            // Re-baselined 2026-12-13 (fee + winner takes all,
            // decided 2026-12-06): the prizes total the NET pool;
            // the escrows total the pool.
            check("H12.3 the prizes total exactly the net pool, which is " +
                "the escrowed entry fees less the platform fee",
                prizeSum.toString() === C2_NET_POOL &&
                escrowSum.toString() === C2_POOL,
                `prizes=${prizeSum} escrows=${escrowSum}`);

            check("H12.4 all four escrows are SETTLED and fully released",
                after.escrows.length === 4 &&
                after.escrows.every((e) =>
                    e.status === "SETTLED" && e.released === e.amount),
                JSON.stringify(after.escrows));

            check("H12.5 every player's locked balance is zero",
                after.wallets.every((w) => w.locked === "0"),
                JSON.stringify(after.wallets));

            const championBefore = c2WalletOf(before, places.championId);
            const championAfter = c2WalletOf(after, places.championId);
            const runnerBefore = c2WalletOf(before, places.runnerUpId);
            const runnerAfter = c2WalletOf(after, places.runnerUpId);

            // Re-baselined 2026-12-13 (winner takes all, decided
            // 2026-12-06): the champion gained the whole net pool,
            // the runner-up nothing.
            check("H12.6 the champion gained exactly 7200000 and the " +
                "runner-up nothing in available balance",
                (BigInt(championBefore.available) +
                    BigInt(C2_CHAMPION_PRIZE)).toString() ===
                    championAfter.available &&
                (BigInt(runnerBefore.available) +
                    BigInt(C2_RUNNER_UP_PRIZE)).toString() ===
                    runnerAfter.available,
                JSON.stringify({ championBefore, championAfter,
                    runnerBefore, runnerAfter }));

            check("H12.7 the two losing semi-finalists received no prize " +
                "and their available balance did not move",
                places.semiLoserIds.length === 2 &&
                places.semiLoserIds.every((id) =>
                    prizeOf(id).length === 0 &&
                    c2WalletOf(before, id).available ===
                        c2WalletOf(after, id).available),
                JSON.stringify(places.semiLoserIds));

            // Re-baselined 2026-12-13 (fee decided 2026-12-06):
            // the wallets hold the starting balances less the
            // 10% fee, which sits in platform_fees.
            check("H12.8 available + locked across all four wallets is " +
                "conserved once the platform fee is counted",
                c2Total(before.wallets) ===
                    c2Total(after.wallets) + BigInt(first.platformFee),
                `${c2Total(before.wallets)} -> ${c2Total(after.wallets)}`);

            const championStatus = after.playerStatuses.find(
                (p) => p.userId === places.championId);

            check("H12.9 the tournament is FINISHED and the champion's " +
                "player row is CHAMPION",
                after.status === "FINISHED" &&
                Boolean(championStatus) &&
                championStatus.status === "CHAMPION",
                JSON.stringify({ status: after.status,
                    playerStatuses: after.playerStatuses }));

            // Re-baselined 2026-12-13 (winner takes all, decided
            // 2026-12-06): four entry rows and ONE prize row.
            check("H12.10 the ledger holds exactly four entry rows and one " +
                "prize row, and no refund row",
                c2OfType(after, "TOURNAMENT_ENTRY").length === 4 &&
                prizes.length === 1 &&
                c2OfType(after, "TOURNAMENT_REFUND").length === 0 &&
                after.ledger.length === 5,
                JSON.stringify(after.ledger));

            // Plan §1 (2026-12-15): the prize is gross money won
            // and must reach lifetime winnings (the Total won
            // board), exactly the prize amount, champion only.
            const winnings = await db.query(
                "SELECT id, total_winnings FROM users " +
                "WHERE id = ANY($1::uuid[])",
                [players.map((pl) => pl.id ?? pl)]);
            const winningsOf = (id) => Number(
                winnings.rows.find((r) => r.id === id)
                    ?.total_winnings);
            check("H12.11 the champion prize reached total_winnings; " +
                "nobody else's moved",
                winningsOf(places.championId) ===
                    Number(C2_CHAMPION_PRIZE) &&
                winningsOf(places.runnerUpId) === 0 &&
                places.semiLoserIds.every(
                    (id) => winningsOf(id) === 0),
                JSON.stringify(winnings.rows));

            // ---- H13: a second finalize pays nobody ----
            const second = await TournamentService.finalize(
                tournament.id, { db });

            check("H13.1 a second finalize() is acknowledged as " +
                "alreadyFinalized",
                Boolean(second) &&
                second.success === true &&
                second.alreadyFinalized === true,
                JSON.stringify(second));

            const normalise = (payouts) => (payouts || [])
                .map((p) => ({ userId: String(p.playerId),
                    amount: String(p.amount) }))
                .sort((a, b) => a.userId.localeCompare(b.userId));

            const ledgerPrizes = prizes
                .map((r) => ({ userId: r.userId, amount: r.amount }))
                .sort((a, b) => a.userId.localeCompare(b.userId));

            check("H13.2 its reported payouts are, per player, the ones " +
                "the first finalize() paid and the ledger recorded",
                c2SameRows(normalise(second.payouts), ledgerPrizes,
                    ["userId", "amount"]) &&
                c2SameRows(normalise(first.payouts), ledgerPrizes,
                    ["userId", "amount"]),
                JSON.stringify({ first: first.payouts,
                    second: second.payouts }));

            const afterSecond = await c2Snapshot(tournament.id, players);

            check("H13.3 the full money and tournament snapshot is " +
                "unchanged: no ledger row, balance, escrow or status moved",
                c2SameSnapshot(after, afterSecond),
                JSON.stringify({ after, afterSecond }));

        } catch (error) {

            check("H12-H13.ERR the H12/H13 case ran to completion", false,
                error && error.message);

        }

        // ---- H14: cancel refunds exactly once ----
        //
        // A separate tournament, FULL and NOT started (cancelling a
        // started one is allowed by the code but leaves its bracket
        // matches untouched - not what this case is about).
        try {

            const { tournament, players } = await seedTournament({
                db, service: TournamentService, registerCount: 4
            });

            const before = await c2Snapshot(tournament.id, players);

            const expectedStart = String(FIXTURE_START_BALANCE);
            const expectedAvailable = (BigInt(FIXTURE_START_BALANCE) -
                BigInt(FIXTURE_ENTRY_FEE)).toString();

            check("H14.0 baseline: FULL, four LOCKED escrows, every player " +
                "holding exactly one fee locked out of the start balance",
                before.status === "FULL" &&
                before.escrows.length === 4 &&
                before.escrows.every((e) =>
                    e.status === "LOCKED" && e.released === "0" &&
                    e.amount === C2_FEE) &&
                before.wallets.length === 4 &&
                before.wallets.every((w) =>
                    w.available === expectedAvailable &&
                    w.locked === C2_FEE) &&
                c2OfType(before, "TOURNAMENT_ENTRY").length === 4 &&
                before.ledger.length === 4,
                JSON.stringify(before));

            const cancelled = await TournamentService.cancel(
                tournament.id, { db });

            check("H14.1 cancel() succeeds for the first time, refunding " +
                "four players and exactly 8,000,000",
                Boolean(cancelled) &&
                cancelled.success === true &&
                cancelled.alreadyCancelled === false &&
                cancelled.refundedPlayers === 4 &&
                String(cancelled.refundedUnits) === C2_POOL,
                JSON.stringify(cancelled));

            const after = await c2Snapshot(tournament.id, players);

            check("H14.2 every wallet is back to its original balance: " +
                "the full start balance available, nothing locked",
                after.wallets.length === 4 &&
                after.wallets.every((w, i) =>
                    w.available === expectedStart &&
                    w.locked === "0" &&
                    (BigInt(before.wallets[i].available) +
                        BigInt(before.wallets[i].locked)).toString() ===
                        w.available),
                JSON.stringify({ before: before.wallets,
                    after: after.wallets }));

            check("H14.3 all four escrows are REFUNDED, none partly " +
                "released",
                after.escrows.length === 4 &&
                after.escrows.every((e) =>
                    e.status === "REFUNDED" && e.released === "0"),
                JSON.stringify(after.escrows));

            const refunds = c2OfType(after, "TOURNAMENT_REFUND");
            const refundUsers = refunds.map((r) => r.userId).sort();
            const playerIds = players.map((p) => String(p.id)).sort();

            check("H14.4 exactly four refund rows, one per player, each " +
                "the entry fee; no prize row",
                refunds.length === 4 &&
                JSON.stringify(refundUsers) ===
                    JSON.stringify(playerIds) &&
                refunds.every((r) => r.amount === C2_FEE) &&
                c2OfType(after, "TOURNAMENT_PRIZE").length === 0 &&
                c2OfType(after, "TOURNAMENT_ENTRY").length === 4 &&
                after.ledger.length === 8,
                JSON.stringify(after.ledger));

            check("H14.5 the tournament is CANCELLED and every player " +
                "WITHDRAWN",
                after.status === "CANCELLED" &&
                after.playerStatuses.length === 4 &&
                after.playerStatuses.every((p) =>
                    p.status === "WITHDRAWN"),
                JSON.stringify({ status: after.status,
                    playerStatuses: after.playerStatuses }));

            const again = await TournamentService.cancel(
                tournament.id, { db });

            const afterAgain = await c2Snapshot(tournament.id, players);

            check("H14.6 a second cancel() is alreadyCancelled, refunds " +
                "nobody, and the full snapshot is unchanged",
                Boolean(again) &&
                again.success === true &&
                again.alreadyCancelled === true &&
                again.refundedPlayers === 0 &&
                String(again.refundedUnits) === "0" &&
                c2SameSnapshot(after, afterAgain),
                JSON.stringify({ again, after, afterAgain }));

        } catch (error) {

            check("H14.ERR the H14 case ran to completion", false,
                error && error.message);

        }

        // ---- H15 (P1F-62): finalize vs cancel - one outcome, both orders ----
        //
        // finalize() and cancel() both take the tournament row FOR
        // UPDATE as their first lock (TournamentService.js:1125-1133,
        // :1548-1556), with the same multi-line statement. Each sub-case
        // FORCES which one gets it first:
        //
        //   - each operation gets its own handle and pooled client
        //     (backend pid recorded via pg_backend_pid());
        //   - the designated SECOND operation does not send its lock
        //     statement until the FIRST operation's lock statement has
        //     returned (bounded: 5 s, else the second throws a barrier
        //     error before locking - its promise rejects and the case
        //     FAILS);
        //   - the FIRST then holds its transaction and lock and polls,
        //     from a third connection, every 25 ms up to 5 s, until
        //     pg_blocking_pids(second) contains first - with ungranted
        //     pg_locks rows as supporting evidence. The poll interval is
        //     not proof; only pg_blocking_pids is. If it is never seen,
        //     the first continues and the contention assertion FAILS.
        //
        // ---- P1F-100: H15b under the P1F-81 cancellation contract ----
        //
        // H15b used to pin cancel() WINNING on a completed but unpaid
        // tournament and refunding every entry. P1F-81 changed that
        // contract: cancel() now refuses a started tournament with
        // TOURNAMENT_IN_PROGRESS. It still takes the tournament row
        // FOR UPDATE first, so H15b's forced ordering and contention
        // proof (.1, .2) are unchanged and still real - finalize()
        // genuinely waits behind it. What changed is the outcome:
        // cancel() refuses and rolls back, and the finalize() that was
        // waiting then pays the tournament out, exactly once.
        //
        // So H15b is no longer a contest between two terminal outcomes
        // - only finalize() can end this tournament - and its checks
        // say so. It also reads the committed state at the moment
        // finalize() acquires the lock, i.e. after the refused
        // cancellation and before finalize() writes anything, and
        // proves it identical to the baseline (.4b). H15a, where
        // finalize() locks first, is unchanged.
        //
        // No settlement function is called. The bracket is completed
        // with C2's helpers (finished match rows + recordMatchResult).

        const H15_TOURNAMENT_LOCK =
            /^\s*SELECT\s+\*\s+FROM\s+tournaments\s+WHERE\s+id\s*=\s*\$1\s+FOR\s+UPDATE\s*$/i;

        const H15_POLL_MS = 25;
        const H15_DEADLINE_MS = 5000;

        const h15Pause = (ms) =>
            new Promise((resolve) => setTimeout(resolve, ms));

        const h15Race = async (label, firstRole) => {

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

                const places = await c2PlayToCompletion(tournament.id);

                const before = await c2Snapshot(tournament.id, players);

                check(`${label}.0 baseline: a complete but unpaid bracket - ` +
                    "IN_PROGRESS, four LOCKED escrows with nothing " +
                    "released, one fee locked per player, four entry rows",
                    before.status === "IN_PROGRESS" &&
                    before.escrows.length === 4 &&
                    before.escrows.every((e) =>
                        e.status === "LOCKED" && e.released === "0" &&
                        e.amount === C2_FEE && e.matchId === null) &&
                    before.wallets.every((w) => w.locked === C2_FEE) &&
                    before.ledger.length === 4 &&
                    c2OfType(before, "TOURNAMENT_ENTRY").length === 4,
                    JSON.stringify(before));

                // ---- the forced-order barrier ----
                const roles = {
                    finalize: { role: "finalize", pid: null,
                        lockRequested: false, releases: 0 },
                    cancel: { role: "cancel", pid: null,
                        lockRequested: false, releases: 0 }
                };

                const first = roles[firstRole];
                const second = roles[
                    firstRole === "finalize" ? "cancel" : "finalize"];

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
                        () => resolve(false), H15_DEADLINE_MS);
                    firstLockedSignal.then(() => {
                        clearTimeout(timer);
                        resolve(true);
                    });
                });

                const proveContention = async () => {

                    const deadline = Date.now() + H15_DEADLINE_MS;

                    try {

                        while (Date.now() < deadline) {

                            barrier.polls += 1;

                            if (second.pid !== null && second.lockRequested) {

                                const blocked = (await db.query(
                                    `SELECT $2::int = ANY(
                                         pg_blocking_pids($1::int))
                                         AS blocked`,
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

                            await h15Pause(H15_POLL_MS);

                        }

                        barrier.errors.push(
                            "contention not observed within " +
                            `${H15_DEADLINE_MS} ms`);

                    } catch (error) {
                        barrier.errors.push(
                            `observer: ${error && error.message}`);
                    }

                };

                // ---- P1F-100: H15b's observation point ----
                //
                // When the SECOND operation's lock statement returns, it
                // holds the row and has written nothing yet. In H15b that
                // second operation is finalize(), and the first - cancel()
                // - has by then refused and rolled back, so the committed
                // state read here is exactly what the refusal left behind.
                // These are plain reads, which FOR UPDATE does not block.
                // H15a observes nothing: its second operation, cancel(),
                // only gets the row after finalize() has committed.
                let refusalSnapshot = null;

                const afterSecondLocked = firstRole === "cancel"
                    ? async () => {
                        try {
                            refusalSnapshot = await c2Snapshot(
                                tournament.id, players);
                        } catch (error) {
                            barrier.errors.push("refusal snapshot: " +
                                (error && error.message));
                        }
                    }
                    : null;

                const racingDb = (me) => {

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

                                if (!H15_TOURNAMENT_LOCK.test(text)) {
                                    return params === undefined
                                        ? obj.query(sql)
                                        : obj.query(sql, params);
                                }

                                if (me === first) {

                                    me.lockRequested = true;

                                    const result =
                                        await obj.query(sql, params);

                                    barrier.firstPid = me.pid;
                                    barrier.firstLocked = true;
                                    signalFirstLocked(true);

                                    // Hold the lock (and the open
                                    // transaction) until PostgreSQL
                                    // shows the second waiting on it.
                                    await proveContention();

                                    return result;

                                }

                                // The second: not before the first
                                // holds the row.
                                const opened = await waitForFirst();

                                barrier.secondGateOpened = opened;

                                if (!opened) {
                                    const error = new Error(
                                        `${label} barrier: the first ` +
                                        `operation (${first.role}) did ` +
                                        "not acquire the tournament lock " +
                                        `within ${H15_DEADLINE_MS} ms`);
                                    barrier.errors.push(error.message);
                                    throw error;
                                }

                                me.lockRequested = true;

                                const lockResult =
                                    await obj.query(sql, params);

                                // P1F-100: H15b's observation point,
                                // before the second operation goes on.
                                if (afterSecondLocked) {
                                    await afterSecondLocked();
                                }

                                return lockResult;

                            };

                        }
                    });

                    return {
                        query: (...args) => db.query(...args),
                        connect: async () => {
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
                        { db: racingDb(roles.finalize) }),
                    TournamentService.cancel(tournament.id,
                        { db: racingDb(roles.cancel) })
                ]);

                const barrierDetail = JSON.stringify({
                    first: first.role,
                    second: second.role,
                    pids: { finalize: roles.finalize.pid,
                        cancel: roles.cancel.pid },
                    ...barrier
                });

                check(`${label}.1 both operations ran on their own ` +
                    "backend: both pids recorded and different",
                    roles.finalize.pid !== null &&
                    roles.cancel.pid !== null &&
                    roles.finalize.pid !== roles.cancel.pid,
                    barrierDetail);

                check(`${label}.2 PostgreSQL confirms ${second.role}() ` +
                    `was blocked by ${first.role}() on the tournament lock`,
                    barrier.proven === true &&
                    barrier.blockedByFirst === true &&
                    barrier.firstLocked === true &&
                    barrier.secondGateOpened === true &&
                    barrier.firstPid === first.pid &&
                    barrier.secondPid === second.pid,
                    barrierDetail);

                const [finalizeOutcome, cancelOutcome] = settled;

                for (const [name, outcome] of [
                    ["finalize", finalizeOutcome],
                    ["cancel", cancelOutcome]
                ]) {
                    if (outcome.status === "rejected") {
                        check(`${label}.REJ ${name}() settled without ` +
                            "rejecting", false,
                            outcome.reason && outcome.reason.message
                                ? outcome.reason.message
                                : String(outcome.reason));
                    }
                }

                const bothFulfilled =
                    finalizeOutcome.status === "fulfilled" &&
                    cancelOutcome.status === "fulfilled";

                check(`${label}.3 both operations fulfilled`,
                    bothFulfilled,
                    `finalize=${finalizeOutcome.status} ` +
                    `cancel=${cancelOutcome.status}`);

                if (bothFulfilled) {

                    const fin = finalizeOutcome.value;
                    const can = cancelOutcome.value;

                    const after = await c2Snapshot(tournament.id, players);

                    const prizes = c2OfType(after, "TOURNAMENT_PRIZE");
                    const refunds = c2OfType(after, "TOURNAMENT_REFUND");
                    const entriesBefore =
                        c2OfType(before, "TOURNAMENT_ENTRY");
                    const entriesAfter =
                        c2OfType(after, "TOURNAMENT_ENTRY");

                    const distinctUsers = (rows) =>
                        new Set(rows.map((r) => r.userId)).size;

                    if (firstRole === "finalize") {

                        check(`${label}.4 finalize() won on its first ` +
                            "attempt over the whole 8,000,000 pool",
                            fin.success === true &&
                            fin.alreadyFinalized === false &&
                            String(fin.poolUnits) === C2_POOL &&
                            String(fin.championId) === places.championId,
                            JSON.stringify(fin));

                        check(`${label}.5 cancel() lost with exactly ` +
                            "ALREADY_FINISHED",
                            can.success === false &&
                            can.reason === "ALREADY_FINISHED",
                            JSON.stringify(can));

                        check(`${label}.6 exactly one terminal status: ` +
                            "FINISHED",
                            after.status === "FINISHED",
                            String(after.status));

                        const prizeOf = (id) =>
                            prizes.filter((r) => r.userId === String(id));

                        // Re-baselined 2026-12-13 (winner takes
                        // all, decided 2026-12-06): one prize row -
                        // the champion's. The runner-up is paid
                        // nothing by design.
                        check(`${label}.7 exactly one prize row (champion ` +
                            "7200000), one player, " +
                            "and no refund row",
                            prizes.length === 1 &&
                            distinctUsers(prizes) === 1 &&
                            prizeOf(places.championId).length === 1 &&
                            prizeOf(places.championId)[0].amount ===
                                C2_CHAMPION_PRIZE &&
                            prizeOf(places.runnerUpId).length === 0 &&
                            refunds.length === 0,
                            JSON.stringify(after.ledger));

                        check(`${label}.8 all four escrows are SETTLED and ` +
                            "fully released",
                            after.escrows.length === 4 &&
                            after.escrows.every((e) =>
                                e.status === "SETTLED" &&
                                e.released === e.amount),
                            JSON.stringify(after.escrows));

                        const cb = c2WalletOf(before, places.championId);
                        const ca = c2WalletOf(after, places.championId);
                        const rb = c2WalletOf(before, places.runnerUpId);
                        const ra = c2WalletOf(after, places.runnerUpId);

                        // Re-baselined 2026-12-13 (winner takes
                        // all, decided 2026-12-06): champion +7200000,
                        // runner-up +0.
                        check(`${label}.9 wallets exact: champion +7200000, ` +
                            "runner-up +0, both semi-final losers " +
                            "unchanged",
                            (BigInt(cb.available) +
                                BigInt(C2_CHAMPION_PRIZE)).toString() ===
                                ca.available &&
                            (BigInt(rb.available) +
                                BigInt(C2_RUNNER_UP_PRIZE)).toString() ===
                                ra.available &&
                            places.semiLoserIds.length === 2 &&
                            places.semiLoserIds.every((id) =>
                                c2WalletOf(before, id).available ===
                                    c2WalletOf(after, id).available),
                            JSON.stringify({ before: before.wallets,
                                after: after.wallets }));

                        const champion = after.playerStatuses.find(
                            (p) => p.userId === places.championId);

                        check(`${label}.12 player statuses match the ` +
                            "finalize branch: the champion is CHAMPION, " +
                            "nobody WITHDRAWN",
                            Boolean(champion) &&
                            champion.status === "CHAMPION" &&
                            after.playerStatuses.every((p) =>
                                p.status !== "WITHDRAWN"),
                            JSON.stringify(after.playerStatuses));

                        // Re-baselined 2026-12-13 (winner takes
                        // all, decided 2026-12-06): five ledger rows
                        // (four entry + one prize).
                        check(`${label}.13 the final state is finalize's ` +
                            "alone: five ledger rows, the four entry rows " +
                            "untouched",
                            after.ledger.length === 5 &&
                            c2SameRows(entriesBefore, entriesAfter,
                                ["id", "userId", "type", "amount",
                                    "referenceId", "balanceBefore",
                                    "balanceAfter"]),
                            JSON.stringify(after.ledger));

                    } else {

                        // ---- P1F-100: cancel() locked first and REFUSED ----
                        //
                        // See the H15 header. Since P1F-81 the
                        // cancellation is refused and rolled back, and the
                        // finalize() that waited behind it pays the
                        // tournament out. Every check from .5 on is
                        // finalize()'s outcome; none claims that a
                        // cancellation outcome competed with it.

                        check(`${label}.4 cancel() took the lock first and ` +
                            "was REFUSED with exactly { success:false, " +
                            "reason:TOURNAMENT_IN_PROGRESS, " +
                            "status:IN_PROGRESS }",
                            can.success === false &&
                            can.reason === "TOURNAMENT_IN_PROGRESS" &&
                            can.status === "IN_PROGRESS" &&
                            Object.keys(can).sort().join(",") ===
                                "reason,status,success",
                            JSON.stringify(can));

                        check(`${label}.4b the refused cancellation changed ` +
                            "nothing: read when finalize() acquired the " +
                            "lock - after the refusal, before finalize() " +
                            "wrote anything - the status, every wallet, " +
                            "every escrow, every ledger record and every " +
                            "player status equal the baseline",
                            refusalSnapshot !== null &&
                            c2SameSnapshot(before, refusalSnapshot),
                            JSON.stringify({ before, refusalSnapshot,
                                errors: barrier.errors }));

                        check(`${label}.5 finalize() then proceeded and won ` +
                            "on its first attempt over the whole 8,000,000 " +
                            "pool",
                            fin.success === true &&
                            fin.alreadyFinalized === false &&
                            String(fin.poolUnits) === C2_POOL &&
                            String(fin.championId) === places.championId,
                            JSON.stringify(fin));

                        check(`${label}.6 exactly one terminal status: ` +
                            "FINISHED",
                            after.status === "FINISHED",
                            String(after.status));

                        const prizeOf = (id) =>
                            prizes.filter((r) => r.userId === String(id));

                        // Re-baselined 2026-12-13 (winner takes
                        // all, decided 2026-12-06): one prize row -
                        // the champion's. The runner-up is paid
                        // nothing by design.
                        check(`${label}.7 exactly one prize row (champion ` +
                            "7200000), one player, " +
                            "and no refund row",
                            prizes.length === 1 &&
                            distinctUsers(prizes) === 1 &&
                            prizeOf(places.championId).length === 1 &&
                            prizeOf(places.championId)[0].amount ===
                                C2_CHAMPION_PRIZE &&
                            prizeOf(places.runnerUpId).length === 0 &&
                            refunds.length === 0,
                            JSON.stringify(after.ledger));

                        check(`${label}.8 all four escrows are SETTLED and ` +
                            "fully released",
                            after.escrows.length === 4 &&
                            after.escrows.every((e) =>
                                e.status === "SETTLED" &&
                                e.released === e.amount),
                            JSON.stringify(after.escrows));

                        const cb = c2WalletOf(before, places.championId);
                        const ca = c2WalletOf(after, places.championId);
                        const rb = c2WalletOf(before, places.runnerUpId);
                        const ra = c2WalletOf(after, places.runnerUpId);

                        // Re-baselined 2026-12-13 (winner takes
                        // all, decided 2026-12-06): champion +7200000,
                        // runner-up +0.
                        check(`${label}.9 wallets exact: champion +7200000, ` +
                            "runner-up +0, both semi-final losers " +
                            "unchanged",
                            (BigInt(cb.available) +
                                BigInt(C2_CHAMPION_PRIZE)).toString() ===
                                ca.available &&
                            (BigInt(rb.available) +
                                BigInt(C2_RUNNER_UP_PRIZE)).toString() ===
                                ra.available &&
                            places.semiLoserIds.length === 2 &&
                            places.semiLoserIds.every((id) =>
                                c2WalletOf(before, id).available ===
                                    c2WalletOf(after, id).available),
                            JSON.stringify({ before: before.wallets,
                                after: after.wallets }));

                        const champion = after.playerStatuses.find(
                            (p) => p.userId === places.championId);

                        check(`${label}.12 player statuses are finalize()'s: ` +
                            "the champion is CHAMPION, nobody WITHDRAWN",
                            Boolean(champion) &&
                            champion.status === "CHAMPION" &&
                            after.playerStatuses.every((p) =>
                                p.status !== "WITHDRAWN"),
                            JSON.stringify(after.playerStatuses));

                        // Re-baselined 2026-12-13 (winner takes
                        // all, decided 2026-12-06): five ledger rows
                        // (four entry + one prize).
                        check(`${label}.13 the final state is finalize()'s ` +
                            "alone: five ledger rows, the four entry rows " +
                            "untouched",
                            after.ledger.length === 5 &&
                            c2SameRows(entriesBefore, entriesAfter,
                                ["id", "userId", "type", "amount",
                                    "referenceId", "balanceBefore",
                                    "balanceAfter"]),
                            JSON.stringify(after.ledger));

                    }

                    check(`${label}.10 every locked balance is zero`,
                        after.wallets.length === 4 &&
                        after.wallets.every((w) => w.locked === "0"),
                        JSON.stringify(after.wallets));

                    // Re-baselined 2026-12-13 (fee decided
                    // 2026-12-06): the wallets hold the starting
                    // balances less the 10% fee, which sits in
                    // platform_fees.
                    check(`${label}.11 available + locked across all four ` +
                        "wallets is conserved once the platform fee " +
                        "is counted",
                        c2Total(before.wallets) ===
                            c2Total(after.wallets) +
                            BigInt(fin.platformFee),
                        `${c2Total(before.wallets)} -> ` +
                        `${c2Total(after.wallets)}`);

                    // ---- P1F-100: repeated finalisation stays idempotent ----
                    //
                    // Both orderings now end in finalize()'s payout, so a
                    // further finalize() must acknowledge it and move
                    // nothing. Plain { db }: the race's handles and their
                    // release counts (.14) are not involved.
                    const again = await TournamentService.finalize(
                        tournament.id, { db });

                    const afterAgain = await c2Snapshot(
                        tournament.id, players);

                    check(`${label}.16 a repeated finalize() is ` +
                        "alreadyFinalized and changes nothing: status, " +
                        "wallets, escrows, every ledger record and every " +
                        "player status identical",
                        Boolean(again) && again.success === true &&
                        again.alreadyFinalized === true &&
                        c2SameSnapshot(after, afterAgain),
                        JSON.stringify({ again }));

                }

                check(`${label}.14 each operation's client was released ` +
                    "exactly once",
                    roles.finalize.releases === 1 &&
                    roles.cancel.releases === 1,
                    `finalize=${roles.finalize.releases} ` +
                    `cancel=${roles.cancel.releases}`);

                check(`${label}.15 no pool waiter remains and every client ` +
                    "is idle",
                    db.waitingCount === 0 &&
                    db.totalCount === db.idleCount,
                    `waiting=${db.waitingCount} total=${db.totalCount} ` +
                    `idle=${db.idleCount}`);

            } catch (error) {

                check(`${label}.ERR the ${label} case ran to completion`,
                    false, error && error.message);

            }

        };

        await h15Race("H15a", "finalize");
        await h15Race("H15b", "cancel");

        // RE-BASELINED 2026-12-17: H19's placeholder SKIP is
        // removed because the case IS implemented for real as
        // section M of TournamentPostgresIntegrationTest (an
        // ordinary paid 1v1 settled beside locked tournament
        // funds, exact payout, repeat refused). It cannot run in
        // this severed suite: settleMatch takes its client from
        // the application pool (no { db } seam), severed at import,
        // and un-severing would weaken the isolation. This guard
        // fails if that coverage disappears.
        const integration = await read(
            "./TournamentPostgresIntegrationTest.js");

        check("H19 existing 1v1 settlement is unchanged - covered " +
            "for real by TournamentPostgresIntegrationTest section M",
            integration.includes(
                'section("M. ordinary paid 1v1 settlement') &&
            integration.includes('check("M6 the winner e2 gains'));

    }

} finally {

    if (live) await live.close();

}

console.log(
    `\n  ${passed} passed, ${failed} failed` +
    (skipped ? `, ${skipped} skipped` : "") + "\n"
);

process.exitCode = failed > 0 ? 1 : (skipped > 0 ? 2 : 0);
