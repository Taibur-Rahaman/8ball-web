// ============================================================
// THE WEEKLY LEAGUE, THE DAILY STREAK, EARNED CUES (2026-12-08)
// ============================================================
//
// StreakService, LeagueService and the earned-cue half of
// CueSkinService against a real, disposable Postgres: the once-a-day
// count is one upsert and the once-only grant is a unique index, and
// a fake would only imitate both.
//
// Run: node server/tests/LeagueStreakTest.js

import "dotenv/config";

import { readFileSync } from "node:fs";

import {
    withScratchDatabase, scratchPool
} from "./support/scratchDatabase.js";

import CueSkinService from "../services/CueSkinService.js";
import StreakService, {
    utcDay, daysBetween, liveStreak, nextReward
} from "../services/StreakService.js";
import LeagueService, {
    weekStart, weekAfter, weekBefore, medalists,
    LEAGUE_TOP, LEAGUE_MIN_MATCHES
} from "../services/LeagueService.js";
import {
    CUE_SKINS, STREAK_SKINS, LEAGUE_SKIN, isFreeSkin, isEarnedSkin
} from "../config/cueSkins.js";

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

const strip = (src) => src.split("\n")
    .filter((l) => !l.trim().startsWith("//") && !l.trim().startsWith("*"))
    .join("\n");

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

const DAY = 86_400_000;
// Wednesday 2026-12-09 12:00 UTC
const WED = Date.UTC(2026, 11, 9, 12, 0, 0);

console.log("\nLEAGUE, STREAK AND EARNED CUES\n");

section("A. the calendar, with no database");

{
    check("A1 a day is the UTC date", utcDay(Date.UTC(2026, 11, 8, 23, 59, 59)) === "2026-12-08" &&
        utcDay(Date.UTC(2026, 11, 9, 0, 0, 0)) === "2026-12-09");
    check("A2 days between two dates", daysBetween("2026-12-08", "2026-12-09") === 1 &&
        daysBetween("2026-12-31", "2027-01-01") === 1 && daysBetween("2026-12-09", "2026-12-09") === 0);
    check("A3 a streak last touched today or yesterday still counts; older has lapsed",
        liveStreak({ streak: 5, lastDay: "2026-12-09" }, "2026-12-09") === 5 &&
        liveStreak({ streak: 5, lastDay: "2026-12-08" }, "2026-12-09") === 5 &&
        liveStreak({ streak: 5, lastDay: "2026-12-07" }, "2026-12-09") === 0 &&
        liveStreak(null, "2026-12-09") === 0);
    check("A4 the next cue: seven days, then thirty, then none",
        nextReward(0).days === 7 && nextReward(3).daysLeft === 4 &&
        nextReward(7).days === 30 && nextReward(30) === null);
    check("A5 the week starts on Monday 00:00 UTC",
        weekStart(WED) === "2026-12-07" &&
        weekStart(Date.UTC(2026, 11, 7, 0, 0, 0)) === "2026-12-07" &&
        weekStart(Date.UTC(2026, 11, 6, 23, 59, 59)) === "2026-11-30" &&
        weekStart(Date.UTC(2026, 11, 13, 23, 59, 59)) === "2026-12-07");
    check("A6 the weeks either side", weekAfter("2026-12-07") === "2026-12-14" && weekBefore("2026-12-07") === "2026-11-30");
    check("A7 a medal needs enough matches and a gain",
        medalists([{ played: 5, points: 40 }, { played: 2, points: 30 }, { played: 4, points: 0 },
            { played: 3, points: 10 }, { played: 9, points: 5 }, { played: 9, points: 4 }]).length === LEAGUE_TOP &&
        medalists([{ played: LEAGUE_MIN_MATCHES - 1, points: 99 }]).length === 0);
    check("A8 three earned cues: two for streaks, one for the league, none with a price",
        CUE_SKINS.filter(isEarnedSkin).length === 3 && STREAK_SKINS.map((s) => s.needs).join() === "7,30" &&
        LEAGUE_SKIN.id === "league-medal" && CUE_SKINS.filter(isEarnedSkin).every((s) => s.priceUnits === 0));
    check("A9 only one cue is free, and an earned cue is not it",
        CUE_SKINS.filter(isFreeSkin).length === 1 && CUE_SKINS.filter(isFreeSkin)[0].id === "classic");
}

section("B. what the code can reach");

{
    const streak = strip(read("../services/StreakService.js"));
    const league = strip(read("../services/LeagueService.js"));
    const routes = strip(read("../routes/league.routes.js"));
    const cues = strip(read("../services/CueSkinService.js"));
    // "DO UPDATE SET" is the upsert's own row, not a second table
    const writes = (src) => [...new Set((src.match(/\b(INSERT INTO|UPDATE)\s+(\w+)/g) || [])
        .map((m) => m.split(/\s+/).pop()).filter((t) => t !== "SET"))].sort().join();

    check("B1 the streak writes its own row and a grant, nothing else",
        writes(streak) === "cue_skin_grants,daily_streaks", writes(streak));
    check("B2 the league writes its week and a grant, nothing else",
        writes(league) === "cue_skin_grants,league_weeks", writes(league));
    check("B3 neither reads a balance, an escrow or the ledger",
        !/\b(wallets?|escrows?|wallet_transactions|available_balance)\b/.test(streak + league));
    check("B4 the routes take nothing from the request but who is asking",
        !/req\.body/.test(routes) && !/req\.query/.test(routes) && !/req\.params/.test(routes));
    check("B5 the shop never treats 'no price' as 'free'", !/priceUnits === 0/.test(cues));
    check("B6 an earned cue is refused for sale before a wallet is read",
        cues.indexOf("return fail(CUE_ERROR.NOT_FOR_SALE);") > cues.indexOf("static async purchase(") &&
        cues.indexOf("return fail(CUE_ERROR.NOT_FOR_SALE);") < cues.indexOf("pool.connect()") &&
        cues.indexOf("return fail(CUE_ERROR.NOT_FOR_SALE);") < cues.indexOf("INSERT INTO cue_skin_purchases"));
    check("B8 a day is never read back through a JavaScript Date, and the week's edges carry their zone",
        !/toISOString\(\)\.slice\(0, 10\)\s*:\s*String/.test(streak) && /last_day::text AS last_day/.test(streak) &&
        !/finished_at (>=|<) \$\d::date/.test(league) && /finished_at >= \$1::timestamptz/.test(league));
    check("B7 the league reads results the ranking service wrote, and no stake",
        /mp\.rating_after - mp\.rating_before/.test(league) && !/entry_fee|pot_amount/.test(league));
}

await withScratchDatabase(async (name) => {

    const db = scratchPool(name);

    try {

        const tag = Date.now().toString(36).slice(-5);
        const USDT = 1_000_000;

        const make = async (username, units = 0) => {
            const r = await db.query(
                `INSERT INTO users (username, email, password_hash, rating)
                 VALUES ($1, $2, 'not-a-real-hash', 1200)
                 RETURNING id, username`,
                [username, `${username.toLowerCase()}@test.local`]);
            const user = r.rows[0];
            await db.query(
                `INSERT INTO wallets (user_id, currency, available_balance, locked_balance)
                 VALUES ($1, 'USDT', $2, 0)`, [user.id, units]);
            return user;
        };

        const balance = async (u) => Number((await db.query(
            "SELECT available_balance FROM wallets WHERE user_id = $1", [u.id])).rows[0].available_balance);
        const grants = async (u) => (await db.query(
            "SELECT skin_id, source FROM cue_skin_grants WHERE user_id = $1 ORDER BY skin_id", [u.id])).rows;

        const ann = await make(`ann_${tag}`, 5 * USDT);
        const bob = await make(`bob_${tag}`);
        const cat = await make(`cat_${tag}`);
        const dan = await make(`dan_${tag}`);
        const eve = await make(`eve_${tag}`);

        section("C. the streak");

        const D0 = Date.UTC(2026, 10, 2, 9, 0, 0);   // a Monday
        let r = await StreakService.get(db, ann.id, { now: D0 });
        check("C1 a player who never came in has no streak", r.ok && r.streak === 0 && r.next.days === 7);

        r = await StreakService.checkIn(db, ann.id, { now: D0 });
        check("C2 the first day is day one", r.ok && r.streak === 1 && r.best === 1 && r.day === "2026-11-02" && r.granted.length === 0);

        const twice = await Promise.all([
            StreakService.checkIn(db, ann.id, { now: D0 + 3_600_000 }),
            StreakService.checkIn(db, ann.id, { now: D0 + 7_200_000 })
        ]);
        check("C3 the same day again, twice at once, is still day one", twice.every((x) => x.streak === 1));

        r = await StreakService.checkIn(db, ann.id, { now: D0 + DAY });
        check("C4 the next day is day two", r.streak === 2 && r.best === 2);

        r = await StreakService.checkIn(db, ann.id, { now: D0 + 3 * DAY });
        check("C5 a missed day starts again at one, and the best is kept", r.streak === 1 && r.best === 2);

        r = await StreakService.checkIn(db, ann.id, { now: D0 + 2 * DAY });
        check("C6 a clock that goes backwards changes nothing", r.streak === 1 && r.day === "2026-11-05");

        r = await StreakService.get(db, ann.id, { now: D0 + 6 * DAY });
        check("C7 read later without coming in: the streak has lapsed", r.streak === 0 && r.best === 2);

        const start = D0 + 10 * DAY;
        let last = null;
        for (let d = 0; d < 7; d += 1) {
            last = await StreakService.checkIn(db, bob.id, { now: start + d * DAY });
        }
        check("C8 seven days in a row earns the Seven Day cue, said once",
            last.streak === 7 && last.granted.length === 1 && last.granted[0].skinId === "streak-7" &&
            last.next.days === 30);
        r = await StreakService.checkIn(db, bob.id, { now: start + 6 * DAY + 60_000 });
        check("C9 asking again grants nothing more", r.granted.length === 0 &&
            (await grants(bob)).length === 1 && (await grants(bob))[0].source === "STREAK");
        r = await StreakService.checkIn(db, "not-a-uuid", { now: start });
        check("C10 no user, no row", r.ok === false);
        check("C11 bob paid nothing and played nothing for it",
            (await balance(bob)) === 0 &&
            Number((await db.query("SELECT count(*)::int AS n FROM wallet_transactions WHERE user_id = $1", [bob.id])).rows[0].n) === 0);

        section("D. an earned cue in the shop");

        let shop = await CueSkinService.list(db, bob.id);
        const seven = shop.skins.find((s) => s.id === "streak-7");
        const thirty = shop.skins.find((s) => s.id === "streak-30");
        check("D1 the earned cue is owned; the others are not", seven.owned === true && thirty.owned === false &&
            shop.skins.find((s) => s.id === "league-medal").owned === false);
        check("D2 the shop is told how each is earned", seven.earned.by === "STREAK" && seven.earned.needs === 7 &&
            thirty.earned.needs === 30 && shop.skins.find((s) => s.id === "classic").earned === undefined);

        r = await CueSkinService.equip(db, bob.id, "streak-7");
        check("D3 it can be put on", r.ok && r.equipped === "streak-7");
        check("D4 and the other player's screen is told", (await CueSkinService.equippedFor(db, [bob.id, ann.id])).get(bob.id) === "streak-7");

        r = await CueSkinService.equip(db, ann.id, "streak-7");
        check("D5 a player who has not earned it cannot", r.ok === false && r.error === "NOT_OWNED");

        const before = await balance(ann);
        r = await CueSkinService.purchase(db, ann.id, "streak-30");
        check("D6 it cannot be bought, and no USDT moves", r.ok === false && r.error === "NOT_FOR_SALE" &&
            (await balance(ann)) === before &&
            Number((await db.query("SELECT count(*)::int AS n FROM cue_skin_purchases WHERE user_id = $1", [ann.id])).rows[0].n) === 0);

        // A purchase row for an earned cue should be impossible; if
        // one ever existed it must still not unlock the cue.
        await db.query(
            "INSERT INTO cue_skin_purchases (user_id, skin_id, price_units) VALUES ($1, 'streak-30', 1)", [ann.id]);
        r = await CueSkinService.equip(db, ann.id, "streak-30");
        shop = await CueSkinService.list(db, ann.id);
        check("D7 a purchase row cannot stand in for a grant",
            r.ok === false && shop.skins.find((s) => s.id === "streak-30").owned === false);

        // And a grant cannot stand in for a purchase.
        await db.query(
            "INSERT INTO cue_skin_grants (user_id, skin_id, source) VALUES ($1, 'neon', 'STREAK')", [cat.id]);
        r = await CueSkinService.equip(db, cat.id, "neon");
        shop = await CueSkinService.list(db, cat.id);
        check("D8 a grant row cannot stand in for a purchase",
            r.ok === false && shop.skins.find((s) => s.id === "neon").owned === false);

        await db.query("UPDATE users SET cue_skin = 'league-medal' WHERE id = $1", [dan.id]);
        check("D9 a stored choice the player has not earned shows as the free cue",
            (await CueSkinService.equippedFor(db, [dan.id])).get(dan.id) === "classic" &&
            (await CueSkinService.list(db, dan.id)).equipped === "classic");

        section("E. the league");

        const week = weekStart(WED);                 // 2026-12-07
        const lastWeek = weekBefore(week);           // 2026-11-30
        const at = (day, hour = 12) => new Date(Date.parse(`${day}T00:00:00Z`) + hour * 3_600_000).toISOString();

        // winner gains `gain`, loser loses it
        const play = async (winner, loser, gain, when) => {
            const m = (await db.query(
                `INSERT INTO matches (mode, entry_fee, pot_amount, status, winner_id, started_at, finished_at)
                 VALUES ('1V1', 1000000, 2000000, 'FINISHED', $1, $2, $2) RETURNING id`,
                [winner.id, when])).rows[0].id;
            await db.query(
                `INSERT INTO match_players (match_id, user_id, seat_number, status, rating_before, rating_after)
                 VALUES ($1, $2, 1, 'WINNER', 1200, $3), ($1, $4, 2, 'LOSER', 1200, $5)`,
                [m, winner.id, 1200 + gain, loser.id, 1200 - gain]);
            return m;
        };

        // LAST week: ann +48 over 3, bob +16 over 3 (1 win, 2... keep positive), cat +30 over 2 (too few), dan negative
        await play(ann, dan, 16, at(lastWeek, 10));
        await play(ann, dan, 16, at(lastWeek, 11));
        await play(ann, eve, 16, at(lastWeek, 12));
        await play(bob, dan, 20, at(lastWeek, 13));
        await play(bob, eve, 20, at(lastWeek, 14));
        await play(eve, bob, 8, at(lastWeek, 15));
        await play(cat, dan, 15, at(lastWeek, 16));
        await play(cat, dan, 15, at(lastWeek, 17));
        // exactly on the boundary: belongs to THIS week
        await play(eve, ann, 10, at(week, 0));
        await play(dan, ann, 12, at(week, 30));
        // a match still being played, and one cancelled: never counted
        await db.query(
            `INSERT INTO matches (mode, entry_fee, status, started_at) VALUES ('1V1', 1000000, 'PLAYING', $1)`, [at(week, 31)]);

        const lw = await LeagueService.standings(db, lastWeek);
        check("E1 last week's table is ordered by rating gained",
            lw.map((e) => e.username.split("_")[0]).join() === "ann,bob,cat,eve,dan" &&
            lw[0].points === 48 && lw[1].points === 32 && lw[2].points === 30,
            JSON.stringify(lw.map((e) => [e.username, e.points, e.played, e.wins])));
        check("E2 wins and losses are the week's own", lw[1].played === 3 && lw[1].wins === 2 && lw[1].losses === 1 &&
            lw[4].points === -82 && lw[4].wins === 0);

        const tw = await LeagueService.standings(db, week);
        check("E3 a match finishing at Monday 00:00 belongs to the new week",
            tw.length === 3 && tw[0].username.startsWith("dan") && tw[0].points === 12 &&
            tw[2].username.startsWith("ann") && tw[2].points === -22,
            JSON.stringify(tw.map((e) => [e.username, e.points])));

        const over = await LeagueService.overview(db, ann.id, { now: WED });
        check("E4 the overview is this week, with my own line",
            over.ok && over.weekStart === week && over.weekEnd === weekAfter(week) &&
            over.me && over.me.points === -22 && over.me.position === 3);
        check("E5 and last week's top three, by name and points only",
            over.lastWeek.weekStart === lastWeek && over.lastWeek.top.length === 3 &&
            over.lastWeek.top[0].username.startsWith("ann") &&
            Object.keys(over.lastWeek.top[0]).sort().join() === "points,position,username");
        check("E6 the reward is named as a cue", over.reward.skinId === "league-medal" && over.reward.top === 3);

        check("E7 closing gave the medal to ann and bob: cat had too few matches, eve was fourth",
            (await grants(ann)).some((g) => g.skin_id === "league-medal" && g.source === "LEAGUE") &&
            (await grants(bob)).some((g) => g.skin_id === "league-medal") &&
            !(await grants(cat)).some((g) => g.skin_id === "league-medal") &&
            !(await grants(eve)).some((g) => g.skin_id === "league-medal") &&
            !(await grants(dan)).some((g) => g.skin_id === "league-medal"));

        const closedAgain = await Promise.all([
            LeagueService.closeLastWeek(db, { now: WED }),
            LeagueService.closeLastWeek(db, { now: WED }),
            LeagueService.overview(db, bob.id, { now: WED })
        ]);
        check("E8 a week is closed once, however many ask",
            closedAgain[0].closedNow === false && closedAgain[1].closedNow === false &&
            Number((await db.query("SELECT count(*)::int AS n FROM league_weeks")).rows[0].n) === 1 &&
            Number((await db.query("SELECT count(*)::int AS n FROM cue_skin_grants WHERE skin_id = 'league-medal'")).rows[0].n) === 2);

        const stranger = await LeagueService.overview(db, cat.id, { now: WED });
        check("E9 a player with no matches this week has no line", stranger.me === null);

        // Names follow the rule of the main ranks: whole for yourself and
        // your accepted friends, starred for everybody else - in this
        // week's table and in last week's top three alike.
        await db.query(
            `INSERT INTO friendships (requester_id, addressee_id, status, accepted_at)
             VALUES ($1, $2, 'ACCEPTED', NOW())`, [cat.id, dan.id]);
        const names = await LeagueService.overview(db, cat.id, { now: WED });
        const of = (list, name) => list.find((e) => e.username.startsWith(name.slice(0, 3)));
        check("E9b a friend's name is whole, a stranger's is starred",
            /^dan_/.test(of(names.entries, "dan").username) &&
            of(names.entries, "dan").usernameStarred === false &&
            /^ann\*\*\*/.test(of(names.entries, "ann").username) &&
            of(names.entries, "ann").usernameStarred === true &&
            /^eve\*\*\*/.test(of(names.entries, "eve").username),
            JSON.stringify(names.entries.map((e) => e.username)));
        check("E9c and so are last week's top three, the viewer's own name whole",
            /^ann\*\*\*/.test(names.lastWeek.top[0].username) &&
            /^bob\*\*\*/.test(names.lastWeek.top[1].username) &&
            /^cat_/.test(names.lastWeek.top[2].username),
            JSON.stringify(names.lastWeek.top.map((e) => e.username)));
        check("E9d what a closed week stores stays whole",
            (await db.query("SELECT standings FROM league_weeks")).rows[0].standings
                .every((r) => !String(r.username).includes("*")));

        check("E10 no USDT moved anywhere in this suite's league and streak work",
            (await balance(ann)) === 5 * USDT &&
            Number((await db.query("SELECT count(*)::int AS n FROM wallet_transactions")).rows[0].n) === 0);

        r = await CueSkinService.equip(db, ann.id, "league-medal");
        check("E11 the medal can be worn by a player who earned it", r.ok === true);

    } finally {
        await db.end().catch(() => {});
    }

});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
