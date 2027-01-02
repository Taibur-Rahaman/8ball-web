// ============================================================
// WHAT A PLAYER IS TOLD AFTER A CHALLENGE (2 Jan 2027)
// ============================================================
//
// A challenge's money is the challenge's, not its match row's, which says
// 0. So the winner of 14.40 USDT read "You get 0.00", the history said the
// same, and the day's net left challenges out. What has to hold:
//
//   1. The two at the table hear the challenge's entry. The Watch strip and
//      a watcher don't: a challenge between friends isn't public.
//   2. The settlement reports what it moved: a duel, a free one, every
//      table of a bracket, a King run.
//   3. The history, the day's net and the profile's net count it.
//
// Who gets what didn't change; that is ChallengeServiceTest. Parts 2 and 3
// need PostgreSQL. Without one they're skipped and say so.
//
// Run: node server/tests/ChallengeResultTest.js

import "dotenv/config";
import { readFileSync } from "node:fs";

process.env.ACCESS_TOKEN_SECRET ||= "test-dummy-secret-123";
process.env.REFRESH_TOKEN_SECRET ||= "test-dummy-refresh-123";

import {
    checkCreateDatabasePermission, createScratchDatabase, migrateScratchDatabase,
    redirectProcessToScratch, scratchPool, scratchDatabaseName, assertNotProduction,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";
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

console.log("\nCHALLENGE RESULT\n");

section("1 who hears the entry");
{
    const server = read("../server.js");
    const starts = server.match(/"paidGame:started",?\s*\{[\s\S]*?\}\s*\)/g) || [];
    check("1a every start tells the two players what each put in",
        starts.length === 4 && starts.every((s) => /entryFee:\s*session\.seatEntry/.test(s)), `${starts.length} starts`);
    check("1b the match keeps its own 0, which the Watch strip reads",
        /entryFee: Number\(match\.entry_fee\),/.test(server) &&
        /export function isHighStakeSession[\s\S]*?session\.entryFee >= /.test(read("../net/spectate.js")));
    const watch = server.match(/"spectate:joined", \{[\s\S]*?\}\);/)[0];
    check("1c a watcher hears that one too, never the challenge's",
        watch.includes("session.entryFee") && !watch.includes("seatEntry"));
    check("1d not known is not free", /seatEntry: match\.mode === "CHALLENGE"\s*\? match\.seat_entry \?\? null/.test(server));
    // A restart in the middle of a match: every install does one.
    check("1e a match restored after a restart has its table and its entry",
        /SELECT id, mode, entry_fee, status, venue_id,/.test(server) &&
        server.includes("match.seat_entry = await challengeSeatEntry(client, matchId);"));
}

const permission = await checkCreateDatabasePermission();
const scratch = permission.ok ? scratchDatabaseName() : null;
let db = null;
let appPool = null;

try {

    if (!scratch) {
        console.log(`\n  SKIPPED - ${permission.reason}. Parts 2 and 3 did not run.`);
    } else {

        assertNotProduction(scratch);
        await createScratchDatabase(scratch);
        await migrateScratchDatabase(scratch);
        redirectProcessToScratch(scratch);
        db = scratchPool(scratch);
        appPool = (await import("../config/database.js")).default;

        const { default: ChallengeService } = await import("../services/ChallengeService.js");
        const { default: Settlement } = await import("../services/MatchSettlementService.js");
        const { default: RankingService } = await import("../services/RankingService.js");
        const { yourGameStats } = await import("../services/YourGameStatsService.js");
        const { lifetimeSummary } = await import("../services/ResponsiblePlayService.js");

        const service = new ChallengeService();
        const ids = {};
        for (const name of ["ana", "ben", "cy", "dee"]) {
            const made = await db.query(
                "INSERT INTO users (username, email, password_hash, rating) VALUES ($1, $2, 'not-a-real-hash', 1000) RETURNING id",
                [`result_${name}`, `result_${name}@test.invalid`]);
            ids[name] = made.rows[0].id;
            await db.query("INSERT INTO wallets (user_id, available_balance, locked_balance) VALUES ($1, $2, 0)", [ids[name], 100 * U]);
        }
        const nameOf = (id) => Object.keys(ids).find((name) => ids[name] === id);

        /** The tables of a challenge that wait for their players. */
        const tables = async (challengeId) => (await db.query(
            `SELECT m.id, array_agg(mp.user_id ORDER BY mp.seat_number) AS seats
               FROM matches m JOIN match_players mp ON mp.match_id = m.id
              WHERE m.challenge_id = $1 AND m.status = 'WAITING' GROUP BY m.id`, [challengeId])).rows;
        /** Everyone sits down, and `winner` wins: what the settlement reports. */
        const play = async (challengeId, table, winner) => {
            for (const userId of table.seats) await service.enterTable({ challengeId, userId });
            await db.query("UPDATE matches SET status = 'PLAYING', started_at = NOW() WHERE id = $1", [table.id]);
            return Settlement.settleMatch(table.id, winner);
        };
        const start = async (terms, ...others) => {
            const made = await service.create({ creatorId: ids.ana, ...terms });
            for (const name of others) await service.join({ challengeId: made.challenge.id, userId: ids[name] });
            return made.challenge.id;
        };
        const sums = (o) => [o.winnerStake, o.totalPot, o.platformFee, o.winnerPayout].map((units) => units / U).join(" ");
        const balance = async (name) => Number((await db.query(
            "SELECT available_balance FROM wallets WHERE user_id = $1", [ids[name]])).rows[0].available_balance) / U;

        section("2 what the settlement reports: entry, pot, fee, prize");
        {
            const id = await start({ category: "DUEL", entryFeeUnits: 8 * U, venueId: "tokyo" }, "ben");
            const [table] = await tables(id);
            const end = await play(id, table, ids.ana);
            check("2a a duel for 8 USDT", sums(end) === "8 16 1.6 14.4", sums(end));
            check("2b and that's what the wallets did", await balance("ana") === 106.4 && await balance("ben") === 92);
            check("2c which challenge, its table, and that it's over",
                end.challengeOutcome.challenge.id === id && end.challengeOutcome.challenge.venueId === "tokyo" &&
                end.challengeOutcome.challenge.status === "COMPLETED");
            const again = await Settlement.settleMatch(table.id, ids.ana);
            check("2d asked a second time: nothing moves, and no amount is claimed",
                again.winnerPayout === null && again.totalPot === null && await balance("ana") === 106.4);
        }
        {
            const id = await start({ category: "PRACTICE", entryFeeUnits: 0, venueId: "manhattan" }, "ben");
            const end = await play(id, (await tables(id))[0], ids.ben);
            check("2e a free one: 0, not unknown", sums(end) === "0 0 0 0" && end.winnerStake === 0);
        }
        {
            const id = await start({ category: "BRACKET", entryFeeUnits: 2 * U, size: 4, venueId: "sydney" }, "ben", "cy", "dee");
            const halves = [];
            for (const table of await tables(id)) halves.push(await play(id, table, table.seats[0]));
            check("2f a bracket before its final: an entry, no prize, and it goes on",
                halves.length === 2 && halves.every((end) => sums(end) === "2 0 0 0" && end.challengeOutcome.challenge.status === "PLAYING"),
                halves.map(sums).join(" | "));
            const [final] = await tables(id);
            const end = await play(id, final, final.seats[0]);
            check("2g its final: four entries, less the fee", sums(end) === "2 8 0.8 7.2" && end.challengeOutcome.challenge.status === "COMPLETED", sums(end));
        }
        {
            const id = await start({ category: "KING", entryFeeUnits: 4 * U, venueId: "lisbon" }, "ben");
            const first = await play(id, (await tables(id))[0], ids.ana);
            await service.join({ challengeId: id, userId: ids.cy });
            const second = await play(id, (await tables(id))[0], ids.ana);
            check("2h King: the second win in a row takes the whole pot",
                sums(first) === "4 8 0.8 7.2" && sums(second) === "4 8 0 8" && second.challengeOutcome.challenge.status === "OPEN",
                `${sums(first)} | ${sums(second)}`);
        }

        section("3 afterwards");
        {
            const { history } = await RankingService.getMatchHistory(db, ids.ana);
            const at = (venue) => history.filter((row) => row.venueId === venue);
            const duel = at("tokyo")[0];
            check("3a the history: the table, and the challenge's money",
                duel && duel.entryFeeUnits === 8 * U && duel.potUnits === 16 * U && duel.won === true, JSON.stringify(duel));
            check("3b free is 0; a bracket's or a King's table is unknown, not 0",
                at("manhattan")[0].entryFeeUnits === 0 &&
                [...at("sydney"), ...at("lisbon")].every((row) => row.entryFeeUnits === null && row.potUnits === null));

            // ana: duel +6.40; bracket -2 or +5.20; King +3.20 and +4, and 4 held for the next one
            const net = (await balance("ana")) - 100;
            const life = await lifetimeSummary(ids.ana, { db });
            const day = await yourGameStats(db, ids.ana);
            check("3c the profile's net is what the wallet says", Math.abs(life.netUnits / U - net) < 1e-9, `${life.netUnits / U} / ${net}`);
            check("3d and so is today's", Math.abs(day.todayNetUnits / U - net) < 1e-9, `${day.todayNetUnits / U} / ${net}`);
            check("3e the one who lost the duel sees it too",
                (await lifetimeSummary(ids.ben, { db })).netUnits / U === (await balance("ben")) - 100, nameOf(ids.ben));
        }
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
