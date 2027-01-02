// ============================================================
// THE TABLE A CHALLENGE IS PLAYED AT (2 Jan 2027, migration 089)
// ============================================================
//
// The owner asked for venue selection in Challenge. What has to hold:
//
//   1. For USDT the venue sets the entry, free opens every table.
//      A venue that costs something else, or one that doesn't exist,
//      is refused before any money moves.
//   2. Both players, and every match of a bracket, get the table that
//      was picked. A rematch keeps it.
//   3. Older challenges and older apps (no venue) still work, at the
//      table their entry buys.
//   4. The same through the real database, and through the address
//      the app calls.
//
// Part 4's database half needs PostgreSQL. Without one it's skipped and
// says so; the other parts always run.
//
// Run: node server/tests/ChallengeVenueTest.js

import "dotenv/config";
import { readFileSync } from "node:fs";

process.env.ACCESS_TOKEN_SECRET ||= "test-dummy-secret-123";
process.env.REFRESH_TOKEN_SECRET ||= "test-dummy-refresh-123";

import {
    checkCreateDatabasePermission, createScratchDatabase, migrateScratchDatabase,
    redirectProcessToScratch, scratchPool, scratchDatabaseName, assertNotProduction,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";
import {
    isVenueId, venueFitsEntry, venueForEntry, venueOfChallenge, venueWords
} from "../../src/challenges/ChallengeVenue.js";
import { STAKE_TIERS } from "../../src/match/StakeConfig.js";
import { environmentIds } from "../../src/game3d/table/TableEnvironmentConfig.js";
import { UNITS_PER_USDT as U } from "../../src/shared/money.js";

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

console.log("\nCHALLENGE VENUE\n");

// The database first: once the process points at the scratch one, every
// import below (the service, the routes) talks to that and nothing else.
const permission = await checkCreateDatabasePermission();
const scratch = permission.ok ? scratchDatabaseName() : null;
let db = null;
let appPool = null;

if (scratch) {
    assertNotProduction(scratch);
} else {
    await import("./support/severApplicationDatabase.js");
}

try {

    if (scratch) {
        await createScratchDatabase(scratch);
        await migrateScratchDatabase(scratch);
        redirectProcessToScratch(scratch);
        db = scratchPool(scratch);
        appPool = (await import("../config/database.js")).default;
    }

    const { default: ChallengeService, MemoryChallengeStore } =
        await import("../services/ChallengeService.js");

    section("1 the rule");
    check("1a the sixteen venues are the sixteen tables",
        STAKE_TIERS.length === 16 && STAKE_TIERS.every((t) => isVenueId(t.id)) &&
        STAKE_TIERS.map((t) => t.id).join() === environmentIds().join());
    check("1b for USDT only at the venue that costs this much",
        venueFitsEntry("tokyo", 8 * U) && !venueFitsEntry("tokyo", 1 * U) &&
        !venueFitsEntry("manhattan", 1 * U));
    check("1c free: every table", STAKE_TIERS.every((t) => venueFitsEntry(t.id, 0)));
    check("1d not a venue: never", !venueFitsEntry("atlantis", 0) &&
        !venueFitsEntry(null, 0) && !venueFitsEntry({}, 0) && !venueFitsEntry("__proto__", 0));
    check("1e no venue stored: the table the entry buys",
        venueForEntry(5 * U).id === "lisbon" && venueForEntry(25 * U).id === "las-vegas" &&
        venueForEntry(100 * U).id === "toronto" && venueForEntry(0).id === "london" &&
        venueOfChallenge({ entryFeeUnits: 0, venueId: "rio" }).id === "rio" &&
        venueOfChallenge({ entryFeeUnits: 0, venueId: "atlantis" }).id === "london");
    check("1f names in two parts",
        JSON.stringify(venueWords(venueForEntry(1 * U))) === '{"city":"London","room":"Downtown"}' &&
        JSON.stringify(venueWords(venueForEntry(16 * U))) === '{"city":"Las Vegas","room":"Neon Room"}' &&
        JSON.stringify(venueWords(venueForEntry(32 * U))) === '{"city":"Jakarta","room":"Ring of Fire"}');

    // ---- the service, on the store in memory ----
    const NOW = Date.now();
    let net = 0;

    const world = (...names) => {
        const store = new MemoryChallengeStore();
        for (const name of names) {
            net += 1;
            store.seedPlayer(name, { available: 50 * U, rating: 1000, lastIp: `10.9.0.${net}`, lastUserAgent: `ua-${name}` });
        }
        return { store, service: new ChallengeService(store) };
    };
    const held = (store) => store.escrows.filter((e) => e.status === "LOCKED").length;

    section("2 creating and joining");
    {
        const { store, service } = world("ana", "ben");
        const wrong = await service.create({ creatorId: "ana", category: "DUEL", entryFeeUnits: 1 * U, venueId: "manhattan", now: NOW });
        const none = await service.create({ creatorId: "ana", category: "PRACTICE", entryFeeUnits: 0, venueId: "atlantis", now: NOW });
        const odd = await service.create({ creatorId: "ana", category: "PRACTICE", entryFeeUnits: 0, venueId: { id: "tokyo" }, now: NOW });
        check("2a another venue's price is refused, and nothing is held",
            wrong.ok === false && wrong.reason === "BAD_VENUE" && held(store) === 0 &&
            store.wallets.get("ana").available === 50 * U && store.challenges.size === 0, JSON.stringify(wrong));
        check("2b an unknown venue is refused", none.reason === "BAD_VENUE" && odd.reason === "BAD_VENUE");

        const paid = await service.create({ creatorId: "ana", category: "DUEL", entryFeeUnits: 8 * U, venueId: "tokyo", now: NOW });
        check("2c Tokyo for 8 USDT", paid.ok && paid.challenge.venueId === "tokyo" &&
            paid.challenge.entryFeeUnits === 8 * U && store.wallets.get("ana").available === 42 * U, JSON.stringify(paid));
        check("2d the board names it", (await service.getBoard("ben")).challenges[0].venueId === "tokyo");

        const joined = await service.join({ challengeId: paid.challenge.id, userId: "ben", now: NOW });
        const match = [...store.matches.values()][0];
        check("2e the table both sit at is Tokyo's", joined.ok && joined.started && match.venueId === "tokyo" &&
            joined.challenge.venueId === "tokyo");
    }
    {
        const { store, service } = world("ana", "ben");
        const free = await service.create({ creatorId: "ana", category: "PRACTICE", entryFeeUnits: 0, venueId: "manhattan", now: NOW });
        await service.join({ challengeId: free.challenge.id, userId: "ben", now: NOW });
        check("2f free at Manhattan: played there, nothing held",
            free.ok && [...store.matches.values()][0].venueId === "manhattan" && store.escrows.length === 0 &&
            store.ledger.length === 0);
    }

    section("3 brackets, rematches and older challenges");
    {
        const { store, service } = world("a", "b", "c", "d");
        const cup = await service.create({ creatorId: "a", category: "BRACKET", entryFeeUnits: 2 * U, size: 4, venueId: "sydney", now: NOW });
        for (const name of ["b", "c", "d"]) await service.join({ challengeId: cup.challenge.id, userId: name, now: NOW });
        const first = [...store.matches.values()];
        for (const m of first) {
            for (const id of m.playerIds) await service.enterTable({ challengeId: cup.challenge.id, userId: id });
            await service.recordResult({ challengeId: cup.challenge.id, winnerId: m.playerIds[0], reporterId: m.playerIds[0], bracketMatchId: m.nodeId, now: NOW });
        }
        const all = [...store.matches.values()];
        check("3a every match of a bracket, the final too", first.length === 2 && all.length === 3 &&
            all.every((m) => m.venueId === "sydney"), JSON.stringify(all.map((m) => [m.nodeId, m.venueId])));
    }
    {
        const { service } = world("ana", "ben");
        const duel = await service.create({ creatorId: "ana", category: "DUEL", entryFeeUnits: 4 * U, venueId: "lisbon", now: NOW });
        await service.join({ challengeId: duel.challenge.id, userId: "ben", now: NOW });
        for (const id of ["ana", "ben"]) await service.enterTable({ challengeId: duel.challenge.id, userId: id });
        await service.recordResult({ challengeId: duel.challenge.id, winnerId: "ben", reporterId: "ben", now: NOW });
        const again = await service.rematch({ challengeId: duel.challenge.id, userId: "ana", now: NOW });
        check("3b a rematch keeps the table", again.ok && again.challenge.venueId === "lisbon", JSON.stringify(again));
    }
    {
        const { store, service } = world("ana", "ben");
        const old = await service.create({ creatorId: "ana", category: "DUEL", entryFeeUnits: 5 * U, now: NOW });
        await service.join({ challengeId: old.challenge.id, userId: "ben", now: NOW });
        check("3c an app that sends no venue: 5 USDT, at Lisbon's table",
            old.ok && old.challenge.venueId === "lisbon" &&
            store.challenges.get(old.challenge.id).venue_id === null &&
            [...store.matches.values()][0].venueId === "lisbon");
    }

    section("4 the address the app calls, and the start of a match");
    {
        const routes = read("../routes/challenge.routes.js");
        const server = read("../server.js");
        check("4a the address hands the venue on",
            /const \{[^}]*venueId[^}]*\} =\s*req\.body/.test(routes) && routes.includes("venueId: venueId === undefined ? null : venueId"));
        // whoever starts, comes back to or watches a match is told the same
        const starts = server.match(/"paidGame:started",?\s*\{[\s\S]*?\}\s*\)/g) || [];
        check("4b every start of a match carries the table",
            starts.length === 4 && starts.every((s) => /venue:\s*session\.venue/.test(s)), `${starts.length} starts`);
        check("4c a watcher is told too",
            /"spectate:joined", \{[\s\S]*?venue: session\.venue[\s\S]*?\}\);/.test(server));
        check("4d only a known venue leaves the server",
            server.includes("venue: isVenueId(match.venue_id) ? match.venue_id : null"));
    }

    section("5 the real database");
    if (!db) {
        console.log(`  SKIPPED - ${permission.reason}. No database check ran.`);
    } else {
        const service = new ChallengeService();
        const person = async (tag, units) => {
            const made = await db.query(
                "INSERT INTO users (username, email, password_hash) VALUES ($1, $2, 'not-a-real-hash') RETURNING id",
                [`venue_${tag}`, `venue_${tag}@test.invalid`]);
            await db.query("INSERT INTO wallets (user_id, available_balance, locked_balance) VALUES ($1, $2, 0)", [made.rows[0].id, units]);
            return made.rows[0].id;
        };
        const [ana, ben] = [await person("ana", 20 * U), await person("ben", 20 * U)];
        const made = await service.create({ creatorId: ana, category: "DUEL", entryFeeUnits: 8 * U, venueId: "tokyo" });
        const joined = await service.join({ challengeId: made.challenge.id, userId: ben });
        const rows = await db.query(
            `SELECT c.venue_id AS challenge, m.venue_id AS match, m.entry_fee::INTEGER AS fee
               FROM challenges c JOIN matches m ON m.challenge_id = c.id WHERE c.id = $1`, [made.challenge.id]);
        check("5a stored on the challenge and on its table",
            made.ok && joined.started && rows.rows.length === 1 && rows.rows[0].challenge === "tokyo" &&
            rows.rows[0].match === "tokyo" && rows.rows[0].fee === 0, JSON.stringify([made, rows.rows]));
        const free = await service.create({ creatorId: ana, category: "PRACTICE", entryFeeUnits: 0, venueId: "las-vegas" });
        const old = await service.create({ creatorId: ben, category: "PRACTICE", entryFeeUnits: 0 });
        check("5b a name of two words, and none at all",
            free.challenge.venueId === "las-vegas" && old.challenge.venueId === "london");
        const refused = async (sql) => db.query(sql).then(() => "stored", (error) => error.code);
        check("5c the database itself refuses what can't be a venue",
            await refused(`UPDATE challenges SET venue_id = 'Tokyo; DROP' WHERE id = '${made.challenge.id}'`) === "23514" &&
            await refused(`UPDATE matches SET venue_id = '' WHERE challenge_id = '${made.challenge.id}'`) === "23514");
        // run a second time: nothing changes, nothing breaks
        await db.query(read("../../database/migrations/089_challenge_venue.sql"));
        const kept = await db.query("SELECT venue_id FROM challenges WHERE id = $1", [made.challenge.id]);
        check("5d the database change can run twice", kept.rows[0].venue_id === "tokyo");
    }

} finally {

    if (scratch) {
        await db?.end().catch(() => {});
        await appPool?.end().catch(() => {});
        await cleanupScratchDatabase(scratch);
    }

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
