// CP534X.31: SEVER THE APPLICATION DATABASE FIRST. The static import of
// ../net/tournamentRooms.js below builds the application pool at load,
// before any scratch redirect - from .env's DB_*. The DB section passes
// its scratch pool explicitly; severed, the application pool cannot
// reach .env's server even if a call ever omitted { db }.
import "./support/severApplicationDatabase.js";

import { readFile } from "fs/promises";

import {
    subscribe,
    unsubscribe,
    isParticipant,
    isTournamentId,
    tournamentRoom,
    activeTournamentsFor,
    restoreSubscriptions
} from "../net/tournamentRooms.js";

import {
    bind,
    reset,
    isBound,
    tournamentStarted,
    registrationChanged
} from "../net/tournamentNotifier.js";

import { moneyKeys } from "./support/moneyKeys.js";

// ============================================================
// TOURNAMENT API + SOCKET SECURITY
// ============================================================
//
// The trust boundary for everything Phase 6G added: the REST
// routes, the automatic start, and the tournament socket room.
//
// ---- WHAT THIS IS FOR ----
// 6F proved the money is right. This proves nobody can reach it
// from the outside: that no route reads a fee, a pool, a winner
// or a status out of a request; that registration cannot be
// performed on somebody else's behalf; and that a socket cannot
// listen to a tournament it is not in.
//
// Sections A-E are structural, over the real source. Section F
// exercises the socket membership rules against a fake client,
// so the authorization decision is executed rather than merely
// read. Section G runs the same rules against real PostgreSQL
// when one is reachable.

let passed = 0;
let failed = 0;
let skipped = 0;

function check(name, condition, detail = "") {

    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }

}

function skip(name, why) {
    skipped += 1;
    console.log(`  SKIP  ${name}  ${why}`);
}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

const read = (relative) => readFile(
    new URL(relative, import.meta.url), "utf8");

/** Source with comments stripped, so prose cannot satisfy a regex. */
function executable(source) {

    return source
        .split("\n")
        .filter((line) => {
            const t = line.trim();
            return !t.startsWith("//") && !t.startsWith("*") &&
                !t.startsWith("/*");
        })
        .join("\n");

}

console.log("\nTOURNAMENT API + SOCKET SECURITY\n");

const routes = executable(await read("../routes/tournament.routes.js"));
const rooms = executable(await read("../net/tournamentRooms.js"));
const notifier = executable(await read("../net/tournamentNotifier.js"));
const server = executable(await read("../server.js"));

// ============================================================
section("A. every route is authenticated");
// ============================================================

{
    // Each router.<verb>( declaration, with what follows it.
    const handlers = [...routes.matchAll(
        /router\.(get|post|patch|put|delete)\(\s*"([^"]*)"\s*,\s*([a-zA-Z]+)/g)];

    check("A1 every declared route was found",
        handlers.length === 7,
        JSON.stringify(handlers.map((h) => `${h[1]} ${h[2]}`)));

    check("A2 EVERY route uses the shared authenticate middleware",
        handlers.every((h) => h[3] === "authenticate"),
        JSON.stringify(handlers.map((h) => `${h[2]}:${h[3]}`)));

    // Leave (the waiting room) only ever RETURNS the caller's own
    // entry, before the start; TournamentLeaveTest pins it.
    check("A3 the only mutating routes are registration, quick-join and leave",
        handlers.filter((h) => h[1] !== "get")
            .every((h) => h[2].endsWith("/register") ||
                h[2] === "/quick-join" || h[2] === "/:id/leave"),
        JSON.stringify(handlers
            .filter((h) => h[1] !== "get").map((h) => h[2])));

    check("A4 no admin-ish lifecycle route was invented",
        !/router\.(post|patch|put|delete)\(\s*"[^"]*\/(start|finalize|cancel)"/
            .test(routes));

    check("A5 there is no create route",
        !/router\.post\(\s*"\/"\s*/.test(routes));

    check("A6 /mine is declared before /:id",
        routes.indexOf('"/mine"') > -1 &&
        routes.indexOf('"/mine"') < routes.indexOf('"/:id"'),
        "otherwise the UUID guard answers it with a 400");
}

// ============================================================
section("B. identity is the token, never the request");
// ============================================================

{
    check("B1 registration uses req.userId",
        /TournamentService\.register\(\s*\n?\s*id,\s*req\.userId/
            .test(routes));

    check("B2 no route reads a user id out of a body",
        !/req\.body[\s\S]{0,40}(userId|user_id|playerId)/
            .test(routes));

    check("B3 no route reads a user id out of a query",
        !/req\.query[\s\S]{0,40}(userId|user_id|playerId)/
            .test(routes));

    // The ORDER BY and LIMIT sit between the predicate and the
    // parameter list, so this cannot be a short-window match.
    check("B4 /mine is scoped to the caller",
        /WHERE tp\.user_id = \$1[\s\S]{0,200}\[req\.userId\]/
            .test(routes));

    check("B5 my-match is scoped to the caller",
        /mp\.user_id = \$2[\s\S]{0,200}req\.userId/.test(routes));

    check("B6 my-match is re-checked through canPlayMatch",
        /canPlayMatch\(\s*\n?\s*row\.id,\s*req\.userId/
            .test(routes));

    // The body of the registration route must be ignored
    // ENTIRELY: there must be no path from req.body to anything.
    // Only quick-join (the lobby's 4X/8X/16X) takes a body, and only
    // its two choices; registration still reads none.
    const handlerBlock = (from) => {
        const start = routes.indexOf(from);
        const next = routes.indexOf("router.", start + from.length);
        const end = next === -1 ? routes.indexOf("export default", start) : next;
        return start === -1 ? "" : routes.slice(start, end);
    };

    check("B7 the register route never reads req.body",
        handlerBlock('router.post("/:id/register"').length > 0 &&
        !/req\.body/.test(handlerBlock('router.post("/:id/register"')));

    check("B8 only the quick-join route reads req.body at all",
        !/req\.body/.test(routes.replace(
            handlerBlock('router.post("/quick-join"'), "")));
}

// ============================================================
section("C. no authoritative value is client-supplied");
// ============================================================

{
    // quick-join is the one handler that receives a CHOICE: a
    // bracket size and a venue fee, each from a fixed server-side
    // set (C8). The fee actually charged is still the event row's
    // entry_fee, read by register(). Every other handler takes
    // nothing authoritative from the request.
    const qjStart = routes.indexOf('router.post("/quick-join"');
    const qjEnd = routes.indexOf("export default", qjStart);
    const quickJoinBlock = qjStart === -1 ? "" : routes.slice(qjStart, qjEnd);
    const withoutQuickJoin = routes.replace(quickJoinBlock, "");

    const FORBIDDEN = [
        "entryFee", "entry_fee", "prizePool", "prize_pool",
        "bracket", "winner", "champion", "payout", "standings",
        "status", "seed", "maxPlayers", "max_players"
    ];

    for (const field of FORBIDDEN) {

        const pattern = new RegExp(
            `req\\.(body|query|params)[\\s\\S]{0,60}${field}`, "i");

        check(`C1 ${field} is never read from the request (outside quick-join)`,
            !pattern.test(withoutQuickJoin));

    }

    check("C2 the only path input is the tournament id",
        [...routes.matchAll(/req\.params/g)].length ===
        [...routes.matchAll(/const \{ id \} = req\.params/g)].length,
        "every req.params read destructures exactly `id`");

    check("C3 the id is validated as a UUID before use",
        (routes.match(/UUID_PATTERN\.test/g) || []).length >= 3);

    check("C4 responses are shaped by the service whitelist",
        (routes.match(/TournamentService\.toPublic/g) || [])
            .length >= 2);

    check("C5 no route selects a password or an email",
        !/password_hash|u\.email|users\.email/.test(routes));

    check("C6 no route exposes escrow rows",
        !/FROM escrows|escrow_id|released_amount/.test(routes));

    check("C7 no route exposes wallet balances",
        !/available_balance|locked_balance/.test(routes));

    check("C8 quick-join reads exactly two body fields: size and entryFee",
        quickJoinBlock.length > 0 &&
        [...new Set([...quickJoinBlock.matchAll(/body\.(\w+)/g)].map((m) => m[1]))]
            .sort().join(",") === "entryFee,size",
        quickJoinBlock.slice(0, 200));

    const serviceSource = await read("../services/TournamentService.js");
    const qj = serviceSource.slice(serviceSource.indexOf("static async quickJoin("));

    check("C9 the service validates both against the server's sets before touching the database",
        qj.indexOf("ALLOWED_SIZES.includes(size)") > -1 &&
        qj.indexOf("isAllowedEntryFee(entryFeeUnits)") > -1 &&
        qj.indexOf("ALLOWED_SIZES.includes(size)") < qj.indexOf("db.connect()") &&
        qj.indexOf("isAllowedEntryFee(entryFeeUnits)") < qj.indexOf("db.connect()"));
}

// ============================================================
section("D. automatic start is safe by construction");
// ============================================================

{
    check("D1 the bracket is seeded through the EXISTING start()",
        /TournamentService\.start\(tournamentId\)/.test(routes));

    check("D2 no second seeding implementation was added",
        !/createBracket|INSERT INTO matches|tournament_match_id\s*=/
            .test(routes));

    // Measured INSIDE the register handler, not file-wide:
    // startFullTournament is DEFINED near the top of the file, so
    // a file-wide indexOf would compare the definition rather
    // than the call and would pass for the wrong reason.
    const registerHandler = routes.slice(
        routes.indexOf('router.post("/:id/register"'));

    check("D3 start is called only after register() returned",
        registerHandler.indexOf("TournamentService.register(") > -1 &&
        registerHandler.indexOf("TournamentService.register(") <
        registerHandler.indexOf("await startFullTournament("),
        "register() commits before it returns");

    check("D3a and only after the outcome was checked",
        registerHandler.indexOf("!outcome.success") <
        registerHandler.indexOf("await startFullTournament("),
        "a failed registration must never seed a bracket");

    check("D4 start is attempted only on a FULL tournament",
        /outcome\.tournament\.status === "FULL"[\s\S]{0,120}startFullTournament/
            .test(routes));

    check("D5 an already-seeded tournament creates nothing",
        /alreadyStarted[\s\S]{0,200}startedNow: false/.test(routes));

    check("D6 a refused start does not fail the registration",
        /!outcome\.success[\s\S]{0,260}return null/.test(routes));

    check("D7 a thrown start does not fail the registration",
        /catch \(error\)[\s\S]{0,300}automatic start failed[\s\S]{0,120}return null/
            .test(routes));

    check("D8 the start attempt is wrapped in try/catch",
        /async function startFullTournament[\s\S]{0,200}try \{/
            .test(routes));

    check("D9 no in-memory started flag guards it",
        !/startedSet|_starting|new Set\(|alreadyStarting/
            .test(routes),
        "the database row is the only guard");

    check("D10 the response reports the post-start tournament",
        /started && started\.tournament/.test(routes));
}

// ============================================================
section("E. the socket room is membership-gated");
// ============================================================

{
    check("E1 subscription is handled in server.js",
        /socket\.on\("tournament:subscribe"/.test(server));

    check("E2 unsubscription is handled",
        /socket\.on\("tournament:unsubscribe"/.test(server));

    check("E3 the decision is delegated, not inlined",
        /subscribeToTournament\(\s*\n?\s*socket, tournamentId\)/
            .test(server));

    check("E4 server.js never joins a tournament room itself",
        !/socket\.join\(`tournament:/.test(server),
        "membership must go through tournamentRooms.js");

    check("E5 the room name has ONE definition",
        (rooms.match(/return `tournament:\$\{tournamentId\}`/g) ||
            []).length === 1);

    check("E6 membership is read from tournament_players",
        /FROM tournament_players[\s\S]{0,140}user_id = \$2/
            .test(rooms));

    check("E7 the user id comes from socket.data",
        /socket\.data[\s\S]{0,40}userId/.test(rooms));

    // `socket.data.userId` is the verified handshake and is the
    // ONLY permitted source. The negative lookbehind is what
    // makes this assertion mean anything - without it the
    // legitimate read satisfies its own prohibition.
    check("E8 the user id is NEVER read from a payload",
        !/(?<!socket\.)\bdata\.userId|payload\.userId|options\.userId/
            .test(rooms),
        "socket.data.userId is the only allowed source");

    // Every PROPERTY read of userId in this file, with the eight
    // characters in front of it. All of them must be
    // `socket.data.userId` - there must be no other object from
    // which an identity is taken.
    const userIdReads = [...rooms.matchAll(/(.{0,11})\.userId/g)]
        .map((m) => m[1].trim());

    check("E8a there is at least one identity read to check",
        userIdReads.length > 0);

    check("E8a2 EVERY identity read is socket.data.userId",
        userIdReads.every((prefix) => prefix.endsWith("socket.data")),
        JSON.stringify(userIdReads));

    check("E9 the subscribe handler reads only a tournament id",
        /\(data \|\| \{\}\)\.tournamentId/.test(server));

    check("E10 reconnect re-reads membership from the database",
        /restoreSubscriptions[\s\S]{0,400}activeTournamentsFor/
            .test(rooms));

    check("E11 finished tournaments are not resubscribed",
        /status NOT IN \('FINISHED', 'CANCELLED'\)/.test(rooms));

    check("E12 the notifier emits identity and counts only",
        !/prize|payout|balance|escrow|entry_fee|entryFee/i
            .test(notifier));

    check("E13 an unbound notifier is a silent no-op",
        /if \(!io[\s\S]{0,60}return false/.test(notifier));
}

// ============================================================
section("F. the membership rules, executed");
// ============================================================

{
    // A fake pg client, so the authorization decision runs rather
    // than being read off the page.
    const dbWith = (rows) => ({
        query: async () => ({ rows })
    });

    const socketWith = (userId) => {

        const joined = [];
        const left = [];

        return {
            data: { userId },
            join: (room) => joined.push(room),
            leave: (room) => left.push(room),
            joined,
            left
        };

    };

    const REAL = "11111111-2222-4333-8444-555555555555";
    const OTHER = "99999999-8888-4777-8666-555555555555";

    check("F1 a well-formed id is accepted",
        isTournamentId(REAL) === true);

    for (const bad of [
        null, undefined, "", "not-a-uuid", 42, {},
        "'; DROP TABLE tournaments; --",
        "11111111-2222-4333-8444-55555555555"
    ]) {

        check(`F2 ${JSON.stringify(bad)} is refused as an id`,
            isTournamentId(bad) === false);

    }

    check("F3 the room name is derived, not supplied",
        tournamentRoom(REAL) === `tournament:${REAL}`);

    // ---- a participant may join ----
    {
        const socket = socketWith("user-in");

        const outcome = await subscribe(socket, REAL, {
            db: dbWith([{ "?column?": 1 }])
        });

        check("F4 a registered player is admitted",
            outcome.ok === true);

        check("F5 and the socket joined exactly that room",
            socket.joined.length === 1 &&
            socket.joined[0] === `tournament:${REAL}`,
            JSON.stringify(socket.joined));
    }

    // ---- a non-participant may NOT ----
    {
        const socket = socketWith("user-out");

        const outcome = await subscribe(socket, REAL, {
            db: dbWith([])
        });

        check("F6 a non-participant is REFUSED",
            outcome.ok === false &&
            outcome.reason === "NOT_A_PARTICIPANT",
            JSON.stringify(outcome));

        check("F7 and joined nothing at all",
            socket.joined.length === 0,
            JSON.stringify(socket.joined));
    }

    // ---- an unauthenticated socket may NOT ----
    {
        const socket = socketWith(null);

        const outcome = await subscribe(socket, REAL, {
            db: dbWith([{ "?column?": 1 }])
        });

        check("F8 a socket with no verified user is refused",
            outcome.ok === false &&
            outcome.reason === "UNAUTHENTICATED");

        check("F9 and joined nothing",
            socket.joined.length === 0);
    }

    // ---- a malformed id is refused before any query ----
    {
        const socket = socketWith("user-in");

        let queried = false;

        const outcome = await subscribe(socket, "nonsense", {
            db: { query: async () => {
                queried = true;
                return { rows: [{ "?column?": 1 }] };
            } }
        });

        check("F10 a malformed id is refused",
            outcome.ok === false &&
            outcome.reason === "INVALID_TOURNAMENT_ID");

        check("F11 and never reached the database",
            queried === false);

        check("F12 and joined nothing",
            socket.joined.length === 0);
    }

    // ---- membership is not transferable ----
    {
        const socket = socketWith("user-in");

        // The database is asked about REAL; the socket asks for
        // OTHER. A membership row for one tournament must not
        // admit anybody to another.
        let askedFor = null;

        const outcome = await subscribe(socket, OTHER, {
            db: {
                query: async (_sql, params) => {
                    askedFor = params[0];
                    return { rows: [] };
                }
            }
        });

        check("F13 the query asks about the REQUESTED tournament",
            askedFor === OTHER, String(askedFor));

        check("F14 and a non-member is refused for it",
            outcome.ok === false);
    }

    check("F15 isParticipant refuses a blank user",
        await isParticipant(REAL, null, {
            db: dbWith([{ "?column?": 1 }])
        }) === false);

    check("F16 isParticipant refuses a malformed tournament",
        await isParticipant("nope", "user", {
            db: dbWith([{ "?column?": 1 }])
        }) === false);

    // ---- leaving needs no permission ----
    {
        const socket = socketWith("anyone");

        const outcome = unsubscribe(socket, REAL);

        check("F17 unsubscribing succeeds",
            outcome.ok === true);

        check("F18 and leaves exactly that room",
            socket.left.length === 1 &&
            socket.left[0] === `tournament:${REAL}`);

        check("F19 a malformed id leaves nothing",
            unsubscribe(socket, "nope").ok === false &&
            socket.left.length === 1);
    }

    // ---- reconnect restores only real memberships ----
    {
        const socket = socketWith("user-in");

        const ids = await restoreSubscriptions(socket, {
            db: dbWith([{ id: REAL }, { id: OTHER }])
        });

        check("F20 reconnect rejoins what the database returned",
            ids.length === 2 && socket.joined.length === 2,
            JSON.stringify(socket.joined));

        check("F21 and joins the derived room names",
            socket.joined[0] === `tournament:${REAL}` &&
            socket.joined[1] === `tournament:${OTHER}`);
    }

    {
        const socket = socketWith(null);

        const ids = await restoreSubscriptions(socket, {
            db: dbWith([{ id: REAL }])
        });

        check("F22 an unauthenticated reconnect joins nothing",
            ids.length === 0 && socket.joined.length === 0);
    }

    check("F23 activeTournamentsFor refuses a blank user",
        (await activeTournamentsFor(null, {
            db: dbWith([{ id: REAL }])
        })).length === 0);
}

// ============================================================
section("G. the notifier cannot leak or crash");
// ============================================================

{
    reset();

    check("G1 it starts unbound",
        isBound() === false);

    check("G2 an unbound start announcement is a no-op",
        tournamentStarted({
            tournamentId: "t", matches: []
        }) === false);

    check("G3 an unbound registration announcement is a no-op",
        registrationChanged({ tournamentId: "t" }) === false);

    const sent = [];

    const fakeIo = {
        to: (room) => ({
            emit: (event, payload) => sent.push({
                room, event, payload
            })
        }),
        sockets: { sockets: new Map() }
    };

    check("G4 binding reports success",
        bind(fakeIo) === true && isBound() === true);

    tournamentStarted({
        tournamentId: "abc",
        matches: [{
            matchId: "m1", node: "r1m0",
            playerA: "pa", playerB: "pb"
        }]
    });

    check("G5 the start announcement went to the tournament room",
        sent.length === 1 && sent[0].room === "tournament:abc",
        JSON.stringify(sent));

    check("G6 it carries ids only",
        JSON.stringify(sent[0].payload) === JSON.stringify({
            tournamentId: "abc",
            matches: [{
                matchId: "m1",
                tournamentMatchId: "r1m0",
                players: ["pa", "pb"]
            }]
        }),
        JSON.stringify(sent[0].payload));

    // This one used literal ids ("abc", "m1", "pa") and so was
    // never flaky - but it is converted with the other two so
    // there is ONE way to make this claim. A substring search
    // would start colliding here the moment the fixture used a
    // real UUID, and the key check reports the offending name.
    check("G7 no money field is present anywhere in it",
        moneyKeys(sent[0].payload).length === 0,
        JSON.stringify(moneyKeys(sent[0].payload)));

    sent.length = 0;

    registrationChanged({
        tournamentId: "abc",
        registeredPlayers: 3,
        maxPlayers: 4,
        status: "REGISTRATION"
    });

    check("G8 the registration announcement carries counts only",
        sent.length === 1 &&
        !/prize|pool|payout|balance|escrow/i
            .test(JSON.stringify(sent[0].payload)),
        JSON.stringify(sent[0].payload));

    check("G9 a missing tournament id emits nothing",
        tournamentStarted({}) === false &&
        registrationChanged({}) === false);

    reset();

    check("G10 reset unbinds again",
        isBound() === false);
}

// ============================================================
section("H. the money path from 6F is untouched");
// ============================================================

{
    const service = executable(
        await read("../services/TournamentService.js"));

    check("H1 finalisation still derives standings itself",
        /const standingsTable = standings\(bracket\)/.test(service));

    check("H2 the one-placing-one-cash-row rule still holds "
        + "(Step414: bonus stake returns on its own BONUS row)",
        /deferLedgerToCaller: true/.test(service) &&
        /LEDGER_TOURNAMENT_PRIZE,[\s\S]{0,80}cashCreditTotal,/
            .test(service) &&
        /bonusCreditTotal > 0/.test(service));

    check("H3 conservation is still checked before paying",
        service.indexOf("isConserved(distribution)") <
        service.indexOf("EscrowService.releaseAmount"));

    check("H4 no route can reach finalisation",
        !/TournamentService\.finalize/.test(routes));

    check("H5 no route can reach cancellation",
        !/TournamentService\.cancel/.test(routes));

    check("H6 the notifier cannot move money",
        !/EscrowService|WalletService|wallet_transactions/
            .test(notifier));

    check("H7 the rooms module cannot move money",
        !/EscrowService|WalletService|wallet_transactions|UPDATE /
            .test(rooms));

    check("H8 the rooms module only ever reads",
        !/INSERT |DELETE |UPDATE /.test(rooms));
}

// ============================================================
section("I. membership against real PostgreSQL");
// ============================================================

{
    const {
        checkCreateDatabasePermission, scratchDatabaseName,
        assertNotProduction, createScratchDatabase,
        migrateScratchDatabase, dropScratchDatabase, scratchPool,
        cleanupScratchDatabase
    } = await import("./support/scratchDatabase.js");

    const permission = await checkCreateDatabasePermission();

    if (!permission.ok) {

        console.log(`\n  SKIPPED - ${permission.reason}`);

        for (const name of [
            "I1 a registered player is a participant",
            "I2 a stranger is not",
            "I3 an eliminated player still is",
            "I4 active tournaments exclude FINISHED",
            "I5 active tournaments exclude CANCELLED"
        ]) {
            skip(name, "requires PostgreSQL");
        }

    } else {

        const scratch = scratchDatabaseName();

        assertNotProduction(scratch);

        await createScratchDatabase(scratch);

        let db = null;

        try {

            await migrateScratchDatabase(scratch);

            db = scratchPool(scratch);

            const mkUser = async (tag) => (await db.query(
                `INSERT INTO users (username, email, password_hash)
                 VALUES ($1, $2, 'x') RETURNING id`,
                [tag, `${tag}@test.invalid`])).rows[0].id;

            const mkTournament = async (status) => (await db.query(
                `INSERT INTO tournaments
                     (name, status, entry_fee, max_players)
                 VALUES ('Sec Cup', $1, 0, 4) RETURNING id`,
                [status])).rows[0].id;

            const member = await mkUser("sec_member");
            const stranger = await mkUser("sec_stranger");
            const knocked = await mkUser("sec_knocked");

            const live = await mkTournament("IN_PROGRESS");
            const done = await mkTournament("FINISHED");
            const gone = await mkTournament("CANCELLED");

            await db.query(
                `INSERT INTO tournament_players
                     (tournament_id, user_id, seed, status)
                 VALUES ($1, $2, 1, 'PLAYING'),
                        ($1, $3, 2, 'ELIMINATED')`,
                [live, member, knocked]);

            await db.query(
                `INSERT INTO tournament_players
                     (tournament_id, user_id, seed, status)
                 VALUES ($1, $2, 1, 'CHAMPION'), ($3, $2, 1, 'WITHDRAWN')`,
                [done, member, gone]);

            check("I1 a registered player is a participant",
                await isParticipant(live, member, { db }) === true);

            check("I2 a stranger is not",
                await isParticipant(live, stranger, { db }) === false);

            check("I3 an eliminated player still is",
                await isParticipant(live, knocked, { db }) === true,
                "they still deserve the champion announcement");

            const active = await activeTournamentsFor(member, { db });

            check("I4 active tournaments exclude FINISHED",
                !active.includes(done), JSON.stringify(active));

            check("I5 active tournaments exclude CANCELLED",
                !active.includes(gone) && active.includes(live),
                JSON.stringify(active));

        } finally {

            if (db) {
                await db.end().catch(() => {});
            }

            await cleanupScratchDatabase(scratch);

        }

    }
}

console.log(
    `\n  ${passed} passed, ${failed} failed, ${skipped} skipped\n`);

if (failed > 0) {
    process.exitCode = 1;
} else if (passed === 0 || skipped > 0) {
    // CP534T: a skipped assertion did not run. Exit 2 makes the
    // runner report PARTIAL; exiting 0 here reported it as PASS.
    process.exitCode = 2;
}
