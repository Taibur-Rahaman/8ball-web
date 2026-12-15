// WORKSTREAM 5 - SEASONS / CLANS / SPECTATE / REPLAY /
// SHOT COACH / DRILLS (2026-12-12)
//
// The four required assertions, plus the rest of the
// workstream, plus the server wiring read as text (the
// SpectateTest pattern - the handlers themselves need a
// live server and a database, so what is checked here is
// that the wiring exists and the pure parts are right).
//
// Run: node server/tests/Workstream5Test.js

// Dummy token secrets for the section K route test (the
// NotificationProducersTest pattern): set before any import
// reads server/config/auth.js. Never real values.
process.env.ACCESS_TOKEN_SECRET ||= "test-dummy-secret-123";
process.env.REFRESH_TOKEN_SECRET ||= "test-dummy-refresh-123";

// 2026-12-15 (Wave 13 merge): NotificationService now
// imports the application pool (producer default store),
// so this suite severs it first; injected fakes/memory only.
import "./support/severApplicationDatabase.js";

import { readFileSync } from "node:fs";
import { CoinsLedger } from "../services/CoinsService.js";
import {
    seasonIdFor, seasonEndsAt, tierForRating, rewardForTier,
    rolloverPlayer, currentSeason, SEASON_BASE_RATING
} from "../services/SeasonService.js";
import MissionService, {
    dayKey, weekKey
} from "../services/MissionService.js";
import ClubService from "../services/ClubService.js";
import ReplayService, {
    SLOW_MO_FACTOR, SLOW_MO_PHASES
} from "../services/ReplayService.js";
import { coachForMatch, suggestLine, MAX_COACH_SHOTS } from "../services/ShotCoachService.js";
import DrillService, {
    DRILL_DURATION_MS
} from "../services/DrillService.js";
import { shotEntry } from "../services/ShotRecorder.js";
import {
    tableSnapshotForSyncState
} from "../services/tableSnapshot.js";
import {
    HIGH_STAKE_MIN_ENTRY, WATCH_REFUSED, isHighStakeSession,
    highStakeWatchVerdict
} from "../net/spectate.js";

import {
    runSeasonRollover, previousSeasonId, seasonEndsAtFor
} from "../jobs/SeasonRolloverJob.js";
import {
    startSeasonRolloverScheduler, runScheduledSeasonRollover,
    stopSeasonRolloverScheduler, describeSeasonRolloverScheduler,
    __resetSeasonRolloverScheduler
} from "../jobs/SeasonRolloverScheduler.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const server = read("../server.js");
const jobSrc = read("../jobs/SeasonRolloverJob.js");
const coachSrc = read("../services/ShotCoachService.js");
const coinSrc = read("../services/CoinsService.js");
const missionSrc = read("../services/MissionService.js");
const stripComments = (s) => s
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|\s)\/\/.*$/gm, "$1");

// Real player ids are UUIDs: the Postgres ledger refuses
// anything else, so the Coins-backed sections use UUIDs.
const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const U3 = "33333333-3333-4333-8333-333333333333";
const U4 = "44444444-4444-4444-8444-444444444444";

/**
 * Minimal fake for the coin tables, mirroring the handlers in
 * RewardsEconomyTest's FakeDb: only the statements
 * CoinsService.earn() / .balance() issue — plus, for the season
 * rollover job (section J), the users table, the SEASON
 * already-paid check, the rating reset and temporary skins.
 * It also records every statement it is given, so the test can
 * prove the job never mentions the hidden point.
 */
class FakeCoinDb {

    constructor() {
        this.coins = new Map();
        this.coinTx = [];
        // Rollover-job tables: users (id, rating, created_at),
        // hidden points (never touched by the job — the test
        // proves they come back unchanged), temporary skins.
        this.users = new Map();
        this.hiddenPoints = new Map();
        this.tempSkins = new Map();
        // user_season_frames (073), keyed user|season.
        this.userSeasonFrames = new Map();
        this.queries = [];
    }

    // The pool shape: connect() hands out a client whose query
    // is this fake's, so the job's transactional path (BEGIN +
    // advisory lock + COMMIT) runs here exactly as against a pool.
    async connect() {
        return {
            query: (sql, params) => this.query(sql, params),
            release: () => {}
        };
    }

    async query(sql, params = []) {

        const q = String(sql).replace(/\s+/g, " ");
        this.queries.push(q);

        if (/^(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE SAVEPOINT)/
            .test(q.trim())) {
            return { rows: [], rowCount: 0 };
        }

        if (q.includes("pg_advisory_xact_lock")) {
            return { rows: [], rowCount: 0 };
        }

        if (q.includes("FROM users")) {
            const rows = [...this.users.values()]
                .filter((u) => u.created_at < params[0])
                .sort((a, b) => (a.id < b.id ? -1 : 1))
                .map((u) => ({ id: u.id, rating: u.rating }));
            return { rows, rowCount: rows.length };
        }

        if (q.includes("FROM coin_transactions") &&
            q.includes("reference_id = $2")) {
            const found = this.coinTx.find((t) =>
                t.user === params[0] && t.source === "SEASON" &&
                t.reference_id === params[1]);
            return {
                rows: found ? [{ amount: found.amount }] : [],
                rowCount: found ? 1 : 0
            };
        }

        if (q.includes("INSERT INTO user_season_frames")) {
            const key = `${params[0]}|${params[1]}`;
            if (this.userSeasonFrames.has(key)) {
                // ON CONFLICT (user_id, season_id) DO NOTHING.
                return { rows: [], rowCount: 0 };
            }
            this.userSeasonFrames.set(key, {
                user_id: params[0], season_id: params[1],
                frame_id: params[2],
                granted_at: "2027-01-02T00:00:00.000Z"
            });
            return {
                rows: [{ frame_id: params[2] }], rowCount: 1
            };
        }

        if (q.includes("FROM user_season_frames")) {
            const rows = [...this.userSeasonFrames.values()]
                .filter((f) => f.user_id === params[0])
                .sort((a, b) =>
                    a.season_id < b.season_id ? 1 : -1);
            return { rows, rowCount: rows.length };
        }

        if (q.includes("UPDATE users SET rating")) {
            const user = this.users.get(params[0]);
            if (user) {
                user.rating = params[1];
            }
            return { rows: [], rowCount: user ? 1 : 0 };
        }

        if (q.includes("INSERT INTO temporary_skins")) {
            const key = `${params[0]}|${params[1]}`;
            this.tempSkins.set(key, {
                user_id: params[0], skin_id: params[1],
                source: params[2], expires_at: params[3]
            });
            return {
                rows: [{
                    skin_id: params[1], source: params[2],
                    expires_at: params[3]
                }],
                rowCount: 1
            };
        }

        if (q.includes("FROM coin_balances")) {
            const balance = this.coins.get(params[0]);
            return { rows: balance === undefined ? [] : [{ balance }] };
        }

        if (q.includes("INSERT INTO coin_balances")) {
            const next = (this.coins.get(params[0]) || 0) + params[1];
            this.coins.set(params[0], next);
            return { rows: [{ balance: next }] };
        }

        if (q.includes("INSERT INTO coin_transactions")) {
            this.coinTx.push({
                user: params[0], amount: params[1],
                balance_after: params[2], source: params[3],
                reference_id: params[4], description: params[5]
            });
            return { rows: [] };
        }

        throw new Error("FakeCoinDb: unexpected query: " + q.slice(0, 80));

    }

}

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS ", label); }
    else { failed += 1; console.log("  FAIL ", label, detail ? `- ${detail}` : ""); }
}

// A table the PRO solver can plan on: ball 1 straight-ish
// at a corner, ball 2 out of the way, the 8 parked.
const TABLE = {
    cue: { x: -0.6708, z: 1.3416 },
    balls: [
        { number: 1, x: 0, z: 0 },
        { number: 2, x: -1.5, z: 2.0 },
        { number: 8, x: 1.8, z: -3.0 }
    ],
    targets: [1, 2],
    group: "NONE",
    isBreak: false,
    eightOn: false,
    ballInHand: false,
    zone: "ANYWHERE"
};

const shot = (n, userId, extra = {}) => ({
    n,
    userId,
    dir: [0.44, -0.89],
    power: 0.5,
    spin: null,
    called: null,
    first: 1,
    potted: [],
    foul: false,
    reason: null,
    kept: false,
    over: false,
    at: 1700000000000 + n,
    table: TABLE,
    ...extra
});

console.log("A. season reset keeps the hidden point");
{
    const dec12 = new Date("2026-12-12T10:00:00Z");
    check("A1 season id is the UTC month", seasonIdFor(dec12) === "2026-12" &&
        seasonIdFor(new Date("2027-01-01T00:30:00Z")) === "2027-01");
    check("A2 a season ends on the 1st of next month",
        seasonEndsAt(dec12) === "2027-01-01T00:00:00.000Z");
    check("A3 tier bands", tierForRating(900) === "BRONZE" &&
        tierForRating(1200) === "SILVER" && tierForRating(1400) === "GOLD" &&
        tierForRating(1700) === "DIAMOND");
    check("A4 rewards are Coins + real cue skins, never USDT",
        rewardForTier("DIAMOND").coins === 5000 &&
        rewardForTier("DIAMOND").cueSkin === "neon" &&
        !/usdt|USDT|wallet/i.test(JSON.stringify(rewardForTier("DIAMOND"))));
    const out = rolloverPlayer(
        { userId: "u1", rating: 1750, hiddenPoint: 1234 }, dec12);
    check("A5 reset takes the VISIBLE rating to base",
        out.rating === SEASON_BASE_RATING && out.previousRating === 1750);
    check("A6 reset leaves the hidden point EXACTLY as it was",
        out.hiddenPoint === 1234);
    check("A7 a player with no hidden point gets none invented",
        rolloverPlayer({ userId: "u2", rating: 1100 }, dec12).hiddenPoint === undefined);
    check("A8 current season carries the reward table",
        currentSeason(dec12).seasonId === "2026-12" &&
        currentSeason(dec12).rewards.GOLD.coins === 2500);
}

console.log("B. missions grant Coins only");
{
    const coins = new CoinsLedger(new FakeCoinDb());
    const fixedNow = () => Date.parse("2026-12-12T10:00:00Z");
    const missions = new MissionService({ coins, now: fixedNow });

    // Pot 5 balls across two recorded shots.
    missions.recordShots([
        shot(1, U1, { potted: [1, 2, 3] }),
        shot(2, U1, { potted: [4, 5] }),
        shot(3, U1, { potted: [], foul: true }),
        shot(4, U2, { potted: [6, 7, 8, 9, 10] })
    ]);
    const list = missions.list(U1);
    const pot5 = list.find((m) => m.id === "pot-5-balls");
    check("B1 potting 5 balls completes the mission",
        pot5.completed && pot5.progress === 5);
    check("B2 a foul pots nothing", missions.list(U2)
        .find((m) => m.id === "pot-5-balls").progress === 5);

    const claim = await missions.claim(U1, "pot-5-balls");
    check("B3 claiming pays Coins", claim.ok && claim.rewardCoins === 100 &&
        claim.balance === 100 && (await coins.balance(U1)) === 100);
    check("B4 a claim pays once per window",
        (await missions.claim(U1, "pot-5-balls")).error === "ALREADY_CLAIMED" &&
        (await coins.balance(U1)) === 100);
    check("B5 an incomplete mission cannot be claimed",
        (await missions.claim(U1, "win-2-duels")).error === "NOT_COMPLETED");

    // Win 2 duels, then a bracket match.
    missions.recordMatchEnd({
        matchId: "m1", winnerId: U1,
        playerUserIds: [U1, U2], kind: "duel"
    });
    missions.recordMatchEnd({
        matchId: "m2", winnerId: U1,
        playerUserIds: [U1, U2], kind: "duel"
    });
    check("B6 two duel wins complete win-2-duels",
        missions.list(U1).find((m) => m.id === "win-2-duels").completed);
    missions.recordMatchEnd({
        matchId: "m3", winnerId: U2,
        playerUserIds: [U1, U2], kind: "bracket"
    });
    check("B7 a bracket match counts for everyone seated",
        missions.list(U1).find((m) => m.id === "play-a-bracket").completed &&
        missions.list(U2).find((m) => m.id === "play-a-bracket").completed);
    const claim2 = await missions.claim(U1, "win-2-duels");
    const claim3 = await missions.claim(U1, "play-a-bracket");
    // RE-BASELINED 2026-12-15 (badges/avatars, plan §3): the
    // weekly claim also opens the weekly box (shared roller),
    // so the balance is the 600 mission Coins plus whatever
    // Coins the box rolled (a badge/avatar/skin adds none;
    // on this fake ledger a non-Coin prize reports boxError
    // instead of granting). The mission Coins themselves are
    // still exactly 100 + 200 + 300.
    check("B8 all three claims land in Coins, total 600 + box",
        claim2.ok && claim3.ok &&
        claim3.rewardCoins === 300 &&
        (claim3.box || claim3.boxError) &&
        (await coins.balance(U1)) >= 600);
    check("B9 windows: a new day starts clean",
        dayKey(new Date("2026-12-12T23:59:00Z")) === "2026-12-12" &&
        dayKey(new Date("2026-12-13T00:01:00Z")) === "2026-12-13" &&
        weekKey(new Date("2026-12-12T10:00:00Z")) === "2026-12-07" &&
        weekKey(new Date("2026-12-14T10:00:00Z")) === "2026-12-14");

    // No money path anywhere in the Coins / mission code: the
    // adapter delegates every grant to the Postgres ledger and
    // holds no balances of its own; missions never see a wallet.
    // (The ledger itself legitimately queries Postgres and
    // refuses withdrawals/conversions, so those words are only
    // banned in the mission code, not in the ledger source.)
    const ledgerCode = stripComments(coinSrc);
    const missionCode = stripComments(missionSrc);
    check("B10 missions grant Coins only, through the Postgres ledger",
        !/WalletService|wallet_transactions|\bwallets\b|withdraw|usdt/i.test(missionCode) &&
        /export class CoinsLedger/.test(ledgerCode) &&
        /CoinsService\.earn\(/.test(ledgerCode) &&
        !/this\.balances|new Map\(\)/.test(ledgerCode) &&
        /await this\.coins\.grant\(/.test(missionCode));
}

console.log("C. replay restores the shot sequence");
{
    const replays = new ReplayService();
    const shots = [
        shot(3, "u2", { table: null }),
        shot(1, "u1", { table: null }),
        shot(2, "u1", { potted: [1], table: null })
    ];
    check("C1 a match with no shots records nothing",
        replays.recordMatch("empty", { shots: [] }) === false);
    check("C2 a match records",
        replays.recordMatch("m1", {
            players: [{ userId: "u1", username: "A" }],
            shots
        }) === true);
    const restored = replays.restoreShotSequence("m1");
    check("C3 the sequence comes back in order, shot-by-shot",
        restored && restored.map((s) => s.n).join() === "1,2,3" &&
        restored[1].potted.join() === "1");
    check("C4 getReplay carries players + count",
        replays.getReplay("m1").players[0].username === "A" &&
        replays.getReplay("m1").shotCount === 3);
    check("C5 an unknown match has no replay",
        replays.getReplay("nope") === null &&
        replays.restoreShotSequence("nope") === null);
    const shared = replays.shareReplay("m1");
    check("C6 a share token resolves to the same match",
        shared.ok && typeof shared.token === "string" &&
        replays.resolveShareToken(shared.token).matchId === "m1" &&
        replays.resolveShareToken("bogus") === null);
    const slow = replays.slowMotionLastShot("m1");
    check("C7 slow-mo is the LAST shot, stretched, in phases",
        slow.ok && slow.shot.n === 3 &&
        slow.slowMoFactor === SLOW_MO_FACTOR &&
        slow.phases.join() === SLOW_MO_PHASES.join() &&
        slow.phases.length === 5);
}

console.log("D. shot coach returns 2-3 missed shots with a line");
{
    // Four misses for u1, one make, one foul, one by u2.
    const shots = [
        shot(1, "u1"),
        shot(2, "u1"),
        shot(3, "u1"),
        shot(4, "u1"),
        shot(5, "u1", { potted: [1] }),
        shot(6, "u1", { foul: true }),
        shot(7, "u2"),
        shot(8, "u1", { table: null }),
        shot(9, "u1", { table: { ...TABLE, isBreak: true } })
    ];
    const report = coachForMatch({
        shots, userId: "u1", random: () => 0.5
    });
    check("D1 at most 3 lines (MAX_COACH_SHOTS)", MAX_COACH_SHOTS === 3 &&
        report.shots.length === 3);
    check("D2 only missed shots are counted",
        report.missed === 5);
    check("D3 a shot with no table is skipped, a break is not a miss",
        report.skippedNoTable === 1);
    check("D4 every line names a ball, a pocket and a ghost-ball position",
        report.shots.every((s) =>
            Number.isInteger(s.targetBall) &&
            Number.isInteger(s.pocket) &&
            s.ghost && Number.isFinite(s.ghost.x) &&
            Number.isFinite(s.ghost.z) &&
            s.direction && Number.isFinite(s.direction.x) &&
            Number.isFinite(s.power) &&
            Number.isFinite(s.chance)));
    check("D5 lines are ranked by chance, best first",
        report.shots[0].chance >= report.shots[1].chance &&
        report.shots[1].chance >= report.shots[2].chance);
    check("D6 no shots, or no player, is an empty report",
        coachForMatch({ shots: [], userId: "u1" }).shots.length === 0 &&
        coachForMatch({ shots, userId: "" }).shots.length === 0);
    const line = suggestLine(TABLE, () => 0.5);
    // 15 Dec 2026: after the ball-ball friction calibration
    // (0.18->0.06) + throw-compensation re-fit, the PRO solver
    // rates ball 2 the better line on this table (chance ~1);
    // the claim is a legal target from the solver's numbers.
    check("D7 the suggested line comes from the PRO solver's own numbers",
        line && TABLE.targets.includes(line.targetBall) &&
        line.ghost !== null && line.chance > 0);
    check("D8 the coach builds no solver: it calls the existing one",
        /planShotPro|potCandidates/.test(coachSrc) &&
        /from "\.\.\/\.\.\/src\/game3d\/practice\/PracticeAI\.js"/.test(coachSrc) &&
        !/Math\.acos|pocketLine|2 \* R/.test(stripComments(coachSrc)));
    check("D9 server.js never imports PracticeAI itself",
        !/PracticeAI/.test(server));
}

console.log("E. clubs: create, join, chat, challenge, leaderboard");
{
    const account = {
        username: "A", created_at: new Date("2026-01-01"), matches_played: 99
    };
    const clubs = new ClubService({
        getAccount: async () => account
    });
    const made = clubs.createClub({ ownerId: "u1", name: "Breakers" });
    check("E1 a club is created with its owner as member",
        made.ok && made.club.memberCount === 1 &&
        made.club.members[0].role === "owner");
    const clubId = made.club.id;
    check("E2 one club per player in v1",
        clubs.createClub({ ownerId: "u1", name: "Second" }).error === "ALREADY_IN_CLUB");
    check("E3 a bad name is refused",
        clubs.createClub({ ownerId: "u9", name: "x" }).error === "INVALID_NAME");
    const joined = clubs.joinClub(clubId, "u2");
    check("E4 a second player joins",
        joined.ok && joined.club.memberCount === 2);
    check("E5 a stranger cannot read or write club chat",
        (await clubs.listChat(clubId, "u9")).error === "NOT_A_MEMBER" &&
        (await clubs.postChat(clubId, "u9", "hi")).error === "NOT_A_MEMBER");

    const t0 = Date.parse("2026-12-12T10:00:00Z");
    const posted = await clubs.postChat(clubId, "u1", "good luck all", t0);
    check("E6 a member posts, Global Chat rules apply",
        posted.ok && posted.message.body === "good luck all" &&
        posted.message.username === "A");
    const history = await clubs.listChat(clubId, "u1");
    check("E7 history returns the message, oldest first",
        history.ok && history.messages.length === 1 &&
        history.messages[0].body === "good luck all");
    check("E8 links are refused in club chat, like Global",
        (await clubs.postChat(clubId, "u1", "see https://x.io", t0 + 4000))
            .error === "LINKS_NOT_ALLOWED");
    check("E9 the 1-message-per-3-seconds limit holds in club chat",
        (await clubs.postChat(clubId, "u1", "too fast", t0 + 1000))
            .error === "RATE_LIMITED");

    const other = clubs.createClub({ ownerId: "u3", name: "Sharks" });
    const challenge = clubs.throwChallenge({
        fromClubId: clubId, toClubId: other.club.id,
        byUserId: "u1", format: "duel"
    });
    check("E10 a club vs club challenge is thrown",
        challenge.ok && challenge.challenge.status === "open");
    check("E11 the other club accepts",
        clubs.acceptChallenge(challenge.challenge.id, "u3").ok);
    const result = await clubs.recordChallengeResult(
        challenge.challenge.id, clubId);
    check("E12 the result moves wins + matches, both chats told",
        result.ok && clubs.getClub(clubId).club.wins === 1 &&
        clubs.getClub(clubId).club.matches === 1 &&
        clubs.getClub(other.club.id).club.matches === 1 &&
        (await clubs.listChat(clubId, "u1")).messages
            .some((m) => m.kind === "system" && /beat/.test(m.body)));
    const board = clubs.leaderboard();
    check("E13 the leaderboard puts the winning club first",
        board[0].clubId === clubId && board[0].wins === 1 &&
        board[1].clubId === other.club.id);
    check("E14 the owner cannot abandon their own club",
        clubs.leaveClub(clubId, "u1").error === "OWNER_CANNOT_LEAVE");
}

console.log("F. drills: scored, feeding the hidden-point interface");
{
    const coins = new CoinsLedger(new FakeCoinDb());
    // Fake clock: completions start a per-user cooldown
    // (audit fix batch 2), so back-to-back drills for U1
    // advance past it instead of tripping DRILL_COOLDOWN.
    let drillNow = Date.now();
    const drills = new DrillService({
        coins, now: () => drillNow
    });
    check("F1 three drills on offer, 2 minutes each",
        drills.list().length === 3 &&
        drills.list().every((d) => d.durationMs === DRILL_DURATION_MS));
    const started = drills.start(U1, "long-pot");
    check("F2 a drill starts",
        started.ok && started.drill.kind === "long-pot" &&
        started.drill.endsAt - started.drill.startedAt === DRILL_DURATION_MS);
    check("F3 one active drill per player",
        drills.start(U1, "break").error === "DRILL_ALREADY_ACTIVE");
    check("F4 an unknown drill is refused",
        drills.start(U2, "trick").error === "UNKNOWN_DRILL");
    const done = await drills.complete(started.drill.drillId, U1,
        { attempts: 10, pots: 8, keptTurn: 6 });
    check("F5 a long-pot drill scores pot + control",
        done.ok && done.score === 78 && done.passed &&
        done.subScores.pot === 80 && done.subScores.control === 75 &&
        done.subScores.safety === null);
    check("F6 a pass pays Coins, never USDT",
        done.rewardCoins === 50 && (await coins.balance(U1)) === 50);
    const feed = drills.feedRecords();
    check("F7 the feed record is what the skill workstream consumes",
        feed.length === 1 && feed[0].kind === "drill" &&
        feed[0].drill === "long-pot" && feed[0].score === 78 &&
        feed[0].userId === U1 && feed[0].subScores.safety === null);
    drillNow += 61_000;
    const br = drills.start(U1, "break");
    const brDone = await drills.complete(br.drill.drillId, U1,
        { attempts: 5, pots: 2 });
    check("F8 a weak break drill scores low and pays nothing",
        brDone.ok && brDone.score === 40 && !brDone.passed &&
        brDone.rewardCoins === 0 && (await coins.balance(U1)) === 50);
    drillNow += 61_000;
    const sf = drills.start(U1, "safety");
    const sfDone = await drills.complete(sf.drill.drillId, U1,
        { attempts: 4, successful: 3 });
    check("F9 a safety drill scores safety only",
        sfDone.ok && sfDone.score === 75 && sfDone.passed &&
        sfDone.subScores.safety === 75 && sfDone.subScores.pot === null);
    check("F10 completing someone else's drill is refused",
        (await drills.complete("drill-nope", U1, {})).error === "DRILL_NOT_FOUND");
    // F11 (2026-12-12, Worker C leak fix): the /feed route must
    // never hand one player another's drill sub-scores. The
    // full feed stays in-process for the skill workstream;
    // feedRecordsFor scopes to the caller.
    const u2 = drills.start("u2", "break");
    await drills.complete(u2.drill.drillId, "u2", { attempts: 5, pots: 3 });
    check("F11 feedRecordsFor returns only the caller's own records",
        drills.feedRecordsFor(U1).length === 3 &&
        drills.feedRecordsFor(U1).every((r) => r.userId === U1) &&
        drills.feedRecordsFor("u2").length === 1 &&
        drills.feedRecordsFor("u2")[0].userId === "u2" &&
        drills.feedRecords().length === 4);

    // F12-F13 (2026-12-12, shot-stats feed): the drill-feed
    // consumer is wired, not polled. complete() delivers each
    // feed record to onFeedRecord as it is made.
    const seen = [];
    const wired = new DrillService({
        coins,
        onFeedRecord: (record) => { seen.push(record); }
    });
    const wStarted = wired.start(U1, "long-pot");
    const wDone = await wired.complete(wStarted.drill.drillId, U1,
        { attempts: 10, pots: 8, keptTurn: 6 });
    check("F12 the consumer receives the feed record on completion",
        wDone.ok && seen.length === 1 &&
        seen[0].kind === "drill" && seen[0].drill === "long-pot" &&
        seen[0].score === 78 && seen[0].userId === U1 &&
        seen[0].subScores.pot === 80 && seen[0].subScores.control === 75);

    const throwing = new DrillService({
        coins,
        onFeedRecord: () => { throw new Error("consumer down"); }
    });
    const tStarted = throwing.start(U2, "safety");
    const tDone = await throwing.complete(tStarted.drill.drillId, U2,
        { attempts: 4, successful: 3 });
    check("F13 a throwing consumer never fails the drill or its Coins",
        tDone.ok && tDone.score === 75 && tDone.passed &&
        tDone.rewardCoins === 50 &&
        throwing.feedRecords().length === 1);

    const rejecting = new DrillService({
        coins,
        onFeedRecord: async () => { throw new Error("consumer down"); }
    });
    const rStarted = rejecting.start(U2, "break");
    const rDone = await rejecting.complete(rStarted.drill.drillId, U2,
        { attempts: 5, pots: 2 });
    check("F14 a rejecting consumer promise is swallowed, not unhandled",
        rDone.ok && rDone.score === 40 && !rDone.passed &&
        rejecting.feedRecords().length === 1);
}

console.log("G. pre-shot table snapshot + ShotRecorder carriage");
{
    const sync = {
        cueBall: { id: 0, x: -0.6708, y: 0.13, z: 1.3416 },
        balls: [
            { id: 1, x: 0, z: 0 }, { id: 2, x: -1.5, z: 2.0 },
            { id: 8, x: 1.8, z: -3.0 }
        ],
        pottedBalls: [],
        players: [
            { userId: "u1", seat: 1, group: null },
            { userId: "u2", seat: 2, group: null }
        ],
        currentPlayerId: "u1",
        gameState: "PLAYING",
        openTable: true,
        ballInHand: false,
        ballInHandZone: "ANYWHERE"
    };
    const snap = tableSnapshotForSyncState(sync);
    check("G1 an open table targets every ball but the 8",
        snap && snap.targets.join() === "1,2" && snap.group === "NONE" &&
        snap.eightOn === false && snap.isBreak === false);
    check("G2 a cleared group leaves only the 8",
        tableSnapshotForSyncState({
            ...sync,
            balls: [{ id: 8, x: 1.8, z: -3.0 }],
            players: [
                { userId: "u1", seat: 1, group: "SOLIDS" },
                { userId: "u2", seat: 2, group: "STRIPES" }
            ]
        }).targets.join() === "8");
    check("G3 no cue ball, no snapshot",
        tableSnapshotForSyncState({ ...sync, cueBall: null }) === null);
    const entry = shotEntry(1, {
        userId: "u1", direction: { x: 0.4, z: -0.9 }, power: 0.5,
        english: null, calledPocket: null,
        result: { pocketedBalls: [], foul: false },
        table: TABLE
    });
    check("G4 the recorder carries the table with the shot",
        entry.table && entry.table.balls.length === 3 &&
        entry.table.targets.join() === "1,2");
    const bad = shotEntry(1, {
        userId: "u1", direction: null, power: null, english: null,
        calledPocket: null, result: null, table: { cue: { x: 1 } }
    });
    check("G5 a malformed table becomes null, not a crash",
        bad.table === null);
}

console.log("H. high-stake spectate (public proof, friends-only below)");
{
    check("H1 the floor is 100 USDT in smallest units",
        HIGH_STAKE_MIN_ENTRY === 100_000_000);
    const seat = (userId, seatNumber) => ({
        userId, seatNumber, username: userId.toUpperCase(), avatar: "crown",
        cueSkin: "neon", rating: 1200
    });
    const live = () => ({
        paidGameSessions: new Map([
            ["m-high", {
                matchId: "m-high", mode: "1V1", entryFee: 100_000_000,
                players: [seat("a", 1), seat("b", 2)], currentTurn: "a"
            }],
            ["m-low", {
                matchId: "m-low", mode: "1V1", entryFee: 2_000_000,
                players: [seat("c", 1), seat("d", 2)], currentTurn: "c"
            }]
        ]),
        poolGames: new Map([
            ["m-high", { matchId: "m-high", rules: { gameOver: false } }],
            ["m-low", { matchId: "m-low", rules: { gameOver: false } }]
        ])
    });
    check("H2 anyone may watch a high-stake match",
        highStakeWatchVerdict("w", "a", live()).ok === true);
    check("H3 a low-stake match is refused, not high-stake",
        highStakeWatchVerdict("w", "c", live()).reason ===
            WATCH_REFUSED.NOT_HIGH_STAKE);
    check("H4 a seated player still cannot watch their own match",
        highStakeWatchVerdict("a", "b", live()).reason ===
            WATCH_REFUSED.IN_A_MATCH);
    check("H5 a player in the high-stake match cannot watch it",
        highStakeWatchVerdict("b", "a", live()).reason ===
            WATCH_REFUSED.IN_A_MATCH);
    check("H6 the floor check is on the session's fee",
        isHighStakeSession({ entryFee: 100_000_000 }) === true &&
        isHighStakeSession({ entryFee: 99_999_999 }) === false &&
        isHighStakeSession({}) === false);
}

console.log("I. server wiring (read as text)");
{
    check("I1 the WS5 routers are mounted",
        ["/api/seasons", "/api/missions", "/api/clubs",
         "/api/replays", "/api/coach", "/api/drills"]
            .every((p) => server.includes(`app.use("${p}"`)));
    check("I2 the services are instantiated once, near the recorder",
        /const coinService = new CoinsLedger\(pgPool\);/.test(server) &&
        /const missionService = new MissionService\(\{ coins: coinService \}\);/.test(server) &&
        /const replayService = new ReplayService\(\);/.test(server) &&
        /const clubService = new ClubService\(/.test(server) &&
        /const drillService = new DrillService\(\{/.test(server));
    check("I2b the drill service is constructed with its feed consumer",
        /const drillService = new DrillService\(\{[\s\S]*?coins: coinService,[\s\S]*?onFeedRecord: \(record\) => \{/.test(server) &&
        /recordDrillResult\(pgPool, \{/.test(server) &&
        server.includes("import { recordDrillResult } from \"./services/SkillPointService.js\";"));
    check("I2c settlePaidMatch peeks the recorder into ONE feed for settlement",
        /shotRecorder\.peek\(matchId\)/.test(server) &&
        /summarizeMatchShots\(recorded, \{/.test(server) &&
        /\.settleMatch\(matchId, winnerId, \{ \.\.\.\(options \|\| \{\}\), shotFeed \}\)/.test(server) &&
        server.includes("import { summarizeMatchShots } from \"./services/ShotStatsFeed.js\";"));
    check("I3 a finished match feeds the replay and the missions",
        /replayService\.recordMatch\(matchId, \{/.test(server) &&
        /missionService\.recordShots\(shots\);/.test(server));
    check("I4 a settled match records the win / bracket for missions",
        /missionService\.recordMatchEnd\(\{/.test(server) &&
        /kind: outcome\.status === "TOURNAMENT_ADVANCE"/.test(server));
    check("I5 the pre-shot table is taken before the simulation runs",
        /let preShotTable = null;/.test(server) &&
        /preShotTable = tableSnapshotForGame\(game\);/.test(server) &&
        server.indexOf("preShotTable = tableSnapshotForGame(game);") <
        server.indexOf("result = game.resolveShot(") &&
        /table: preShotTable/.test(server));
    check("I6 a high-stake match skips the friendship check",
        /isHighStakeSession\(first\.session\)/.test(server) &&
        /if \(!isHighStakeSession\(first\.session\)\) \{/.test(server));
    check("I7 the mission hooks cannot throw into money or a teardown",
        (server.match(/missionService\.recordMatchEnd/g) || []).length === 1 &&
        /catch \(error\) \{\s*console\.error\(\s*`\[missions\] match end skipped/.test(server));
}

console.log("J. season rollover job pays once, resets, never touches the hidden point");
{
    // The season that just ended, as the job sees it: 2 Jan 2027,
    // so the finished season is 2026-12 (ends 1 Jan 2027).
    const now = Date.parse("2027-01-02T00:00:00Z");
    const seasonId = "2026-12";

    const seedRolloverDb = () => {
        const db = new FakeCoinDb();
        db.users.set(U1, { id: U1, rating: 1750, created_at: "2026-12-10T08:00:00.000Z" });
        db.users.set(U2, { id: U2, rating: 1250, created_at: "2026-12-01T08:00:00.000Z" });
        db.users.set(U3, { id: U3, rating: 900, created_at: "2026-11-20T08:00:00.000Z" });
        // Joined after the season ended: never paid for it.
        db.users.set(U4, { id: U4, rating: 1800, created_at: "2027-01-05T08:00:00.000Z" });
        db.hiddenPoints.set(U1, 1234);
        db.hiddenPoints.set(U2, 777);
        db.hiddenPoints.set(U3, 42);
        db.hiddenPoints.set(U4, 2000);
        return db;
    };

    check("J1 the finished season resolves from the date",
        previousSeasonId(now) === seasonId &&
        seasonEndsAtFor(seasonId) === "2027-01-01T00:00:00.000Z");

    const refused = await runSeasonRollover(seedRolloverDb(), {
        seasonId: "2027-01", now
    });
    check("J2 a season that has not ended is refused, nothing paid",
        refused.ok === false &&
        refused.error === "SEASON_NOT_FINISHED");

    const db = seedRolloverDb();
    const first = await runSeasonRollover(db, { seasonId, now });
    const byUser = new Map(first.results.map((r) => [r.userId, r]));
    check("J3 first run pays three players, 6,500 Coins in total",
        first.ok && first.paid === 3 && first.alreadyPaid === 0 &&
        first.failed === 0 && first.totalCoins === 6500 &&
        first.players === 3);
    const coins = new CoinsLedger(db);
    check("J4 tier Coins land once, source SEASON, season as reference",
        (await coins.balance(U1)) === 5000 &&
        (await coins.balance(U2)) === 1000 &&
        (await coins.balance(U3)) === 500 &&
        (await coins.balance(U4)) === 0 &&
        db.coinTx.length === 3 &&
        db.coinTx.every((t) => t.source === "SEASON" &&
            t.reference_id === seasonId));
    check("J5 ratings reset to 1000; a later joiner is untouched",
        db.users.get(U1).rating === SEASON_BASE_RATING &&
        db.users.get(U2).rating === SEASON_BASE_RATING &&
        db.users.get(U3).rating === SEASON_BASE_RATING &&
        db.users.get(U4).rating === 1800);
    check("J6 the hidden point is EXACTLY unchanged, for everyone",
        db.hiddenPoints.get(U1) === 1234 &&
        db.hiddenPoints.get(U2) === 777 &&
        db.hiddenPoints.get(U3) === 42 &&
        db.hiddenPoints.get(U4) === 2000);
    check("J7 no statement the job issued mentions the hidden point",
        !db.queries.some((q) =>
            /player_skill_points|hidden_point/i.test(q)));
    check("J8 tier skins granted for 7 days, source SEASON; Bronze has none",
        first.skinsGranted === 2 && first.skinsFailed === 0 &&
        db.tempSkins.get(`${U1}|neon`)?.source === "SEASON" &&
        db.tempSkins.get(`${U1}|neon`)?.expires_at === "2027-01-09T00:00:00.000Z" &&
        db.tempSkins.get(`${U2}|midnight`)?.source === "SEASON" &&
        !db.tempSkins.has(`${U3}|midnight`) &&
        byUser.get(U3).skinGranted === false);
    check("J9 the tier frame is recorded on the result",
        byUser.get(U1).reward.frame === "frame-diamond" &&
        byUser.get(U2).reward.frame === "frame-silver" &&
        byUser.get(U3).reward.frame === "frame-bronze" &&
        byUser.get(U1).tier === "DIAMOND" &&
        byUser.get(U2).tier === "SILVER" &&
        byUser.get(U3).tier === "BRONZE");

    check("J9b the tier frames are persisted, one per finisher (073)",
        first.framesGranted === 3 &&
        db.userSeasonFrames.get(`${U1}|${seasonId}`)?.frame_id ===
            "frame-diamond" &&
        db.userSeasonFrames.get(`${U2}|${seasonId}`)?.frame_id ===
            "frame-silver" &&
        db.userSeasonFrames.get(`${U3}|${seasonId}`)?.frame_id ===
            "frame-bronze" &&
        !db.userSeasonFrames.has(`${U4}|${seasonId}`) &&
        byUser.get(U1).frameGranted === "frame-diamond");

    const second = await runSeasonRollover(db, { seasonId, now });
    check("J10 a second run pays nothing extra (idempotent)",
        second.ok && second.paid === 0 && second.alreadyPaid === 3 &&
        second.totalCoins === 0 && db.coinTx.length === 3 &&
        second.framesGranted === 0 &&
        second.results.every((r) => r.frameGranted === null) &&
        db.userSeasonFrames.size === 3 &&
        db.userSeasonFrames.get(`${U1}|${seasonId}`)?.frame_id ===
            "frame-diamond" &&
        (await coins.balance(U1)) === 5000 &&
        (await coins.balance(U2)) === 1000 &&
        (await coins.balance(U3)) === 500);

    // A skin store that is down must never block the Coins or
    // the rating reset.
    const brokenSkins = seedRolloverDb();
    const skinDown = await runSeasonRollover(brokenSkins, {
        seasonId, now,
        grantSeasonSkin: async () => {
            throw new Error("skin store down");
        }
    });
    const brokenCoins = new CoinsLedger(brokenSkins);
    check("J11 a failing skin grant never blocks Coins or the reset",
        skinDown.ok && skinDown.paid === 3 &&
        skinDown.skinsFailed === 2 && skinDown.skinsGranted === 0 &&
        (await brokenCoins.balance(U1)) === 5000 &&
        (await brokenCoins.balance(U2)) === 1000 &&
        brokenSkins.users.get(U1).rating === SEASON_BASE_RATING &&
        brokenSkins.users.get(U2).rating === SEASON_BASE_RATING &&
        skinDown.results.filter((r) => r.reward.cueSkin)
            .every((r) => r.skinError === "skin store down"));

    // The job is not a route and never touches the hidden point,
    // in code as well as in the statements it issued.
    const jobCode = stripComments(jobSrc);
    check("J12 the job module has no route, no HTTP, no hidden-point access",
        !/express|Router|app\.use|createSeasonsRouter/.test(jobCode) &&
        !/player_skill_points|hidden_point/i.test(jobCode) &&
        /pg_advisory_xact_lock/.test(jobCode) &&
        /reference_id = \$2/.test(jobCode));

    // The scheduler: importing it starts nothing, a tick runs one
    // rollover, an overlapping tick is refused, stop ends it.
    __resetSeasonRolloverScheduler();
    check("J13 the scheduler starts nothing unconfigured",
        startSeasonRolloverScheduler({}).started === false &&
        describeSeasonRolloverScheduler().state === "NOT_CONFIGURED");
    const seenJobs = [];
    const stubJob = async (handle, opts) => {
        seenJobs.push(opts.seasonId);
        return {
            ok: true, seasonId: opts.seasonId, players: 1, paid: 1,
            alreadyPaid: 0, failed: 0, skinsGranted: 0, skinsFailed: 0,
            totalCoins: 500, results: []
        };
    };
    const ticked = await runScheduledSeasonRollover({
        db, runJob: stubJob
    });
    check("J14 one driven tick runs one rollover for the last season",
        ticked.ok && ticked.paid === 1 && seenJobs.length === 1 &&
        describeSeasonRolloverScheduler().completed === 1);
    let releaseGate;
    const gate = new Promise((resolve) => { releaseGate = resolve; });
    const blockingJob = async (handle, opts) => {
        await gate;
        return stubJob(handle, opts);
    };
    const firstTick = runScheduledSeasonRollover({ db, runJob: blockingJob });
    const overlap = await runScheduledSeasonRollover({ db, runJob: stubJob });
    releaseGate();
    await firstTick;
    check("J15 an overlapping tick is refused, not queued",
        overlap.ok === false &&
        overlap.error === "OVERLAPPING_JOB_REFUSED" &&
        describeSeasonRolloverScheduler().refusedOverlap === 1 &&
        seenJobs.length === 2);
    const started = startSeasonRolloverScheduler({
        configured: true, db, runJob: stubJob,
        timerFactory: (fn, ms) => ({ unref() {}, __ms: ms })
    });
    check("J16 starting twice is refused; stop ends the cadence",
        started.started === true &&
        startSeasonRolloverScheduler({ configured: true }).started === false &&
        stopSeasonRolloverScheduler().state === "STOPPED");
    __resetSeasonRolloverScheduler();

    // Wired into server startup (2026-12-14): started with an
    // explicit configured:true inside the sweeps block (so the
    // startSweeps:false test harness starts no cadence) and
    // stopped from the existing shutdown path.
    const serverCode = stripComments(server);
    const sweepsGate = serverCode.indexOf("if (!startSweeps)");
    const seasonStart = serverCode.indexOf(
        "startSeasonRolloverScheduler({");
    check("J17 server.js wires the scheduler behind the sweeps gate",
        sweepsGate !== -1 && seasonStart > sweepsGate &&
        /startSeasonRolloverScheduler\(\{\s*configured: true,\s*db: pgPool\s*\}\)/
            .test(serverCode) &&
        serverCode.includes("stopSeasonRolloverScheduler();"));
}

console.log("K. season frames: ALREADY_PAID backfill, failure isolation, API ownership");
{
    const now = Date.parse("2027-01-02T00:00:00Z");
    const seasonId = "2026-12";

    // A season paid before migration 073: Coins landed, rating
    // reset, no frame row. The re-run must backfill the frame
    // for the tier actually finished in (Gold, 2500 Coins),
    // not the reset rating's Bronze.
    const legacy = new FakeCoinDb();
    legacy.users.set(U1, {
        id: U1, rating: SEASON_BASE_RATING,
        created_at: "2026-12-01T08:00:00.000Z"
    });
    legacy.coinTx.push({
        user: U1, amount: 2500, balance_after: 2500,
        source: "SEASON", reference_id: seasonId, description: ""
    });
    const backfilled = await runSeasonRollover(
        legacy, { seasonId, now });
    check("K1 ALREADY_PAID backfills the finishing tier's frame",
        backfilled.alreadyPaid === 1 && backfilled.paid === 0 &&
        backfilled.framesGranted === 1 &&
        legacy.userSeasonFrames.get(`${U1}|${seasonId}`)
            ?.frame_id === "frame-gold" &&
        backfilled.results[0].frameGranted === "frame-gold");
    const backfilledAgain = await runSeasonRollover(
        legacy, { seasonId, now });
    check("K2 the backfill is idempotent, frame never overwritten",
        backfilledAgain.framesGranted === 0 &&
        legacy.userSeasonFrames.size === 1 &&
        legacy.userSeasonFrames.get(`${U1}|${seasonId}`)
            ?.frame_id === "frame-gold");

    // A frame store that is down must never block Coins/reset.
    const brokenFrames = new FakeCoinDb();
    brokenFrames.users.set(U2, {
        id: U2, rating: 1250,
        created_at: "2026-12-01T08:00:00.000Z"
    });
    const realQuery = brokenFrames.query.bind(brokenFrames);
    brokenFrames.query = async (sql, params) => {
        if (String(sql).includes("user_season_frames")) {
            throw new Error("frame store down");
        }
        return realQuery(sql, params);
    };
    const frameDown = await runSeasonRollover(
        brokenFrames, { seasonId, now });
    check("K3 a failing frame grant never blocks Coins or the reset",
        frameDown.ok && frameDown.paid === 1 &&
        frameDown.framesGranted === 0 &&
        frameDown.results[0].frameGranted === null &&
        (await new CoinsLedger(brokenFrames).balance(U2)) === 1000 &&
        brokenFrames.users.get(U2).rating === SEASON_BASE_RATING);

    // API: GET /api/seasons/me returns only the caller's frames.
    const express = (await import("express")).default;
    const jwt = (await import("jsonwebtoken")).default;
    const { createSeasonsRouter } = await import(
        "../routes/seasons.routes.js");
    const apiDb = new FakeCoinDb();
    apiDb.userSeasonFrames.set(`${U1}|2026-11`, {
        user_id: U1, season_id: "2026-11",
        frame_id: "frame-gold",
        granted_at: "2026-12-01T00:00:00.000Z"
    });
    apiDb.userSeasonFrames.set(`${U2}|2026-11`, {
        user_id: U2, season_id: "2026-11",
        frame_id: "frame-diamond",
        granted_at: "2026-12-01T00:00:00.000Z"
    });
    const app = express();
    app.use("/api/seasons", createSeasonsRouter({
        db: apiDb,
        getProfile: async () => ({ rating: 1372 }),
        now: () => Date.parse("2026-12-15T00:00:00Z")
    }));
    const server = app.listen(0);
    try {
        const base =
            `http://127.0.0.1:${server.address().port}`;
        const tokenFor = (sub) => jwt.sign(
            { sub, username: sub },
            process.env.ACCESS_TOKEN_SECRET,
            { expiresIn: "5m", issuer: "8ball-platform" });
        const me = (sub, query = "") => fetch(
            `${base}/api/seasons/me${query}`, {
                headers: {
                    Authorization: "Bearer " + tokenFor(sub)
                }
            }).then(async (r) => ({
                status: r.status, body: await r.json()
            }));
        const mine = await me(U1);
        check("K4 /seasons/me returns my owned frames",
            mine.status === 200 && mine.body.success === true &&
            Array.isArray(mine.body.ownedFrames) &&
            mine.body.ownedFrames.length === 1 &&
            mine.body.ownedFrames[0].frameId === "frame-gold" &&
            mine.body.ownedFrames[0].seasonId === "2026-11",
            JSON.stringify(mine.body));
        // Asking for another player by query changes nothing:
        // the read is keyed to the token, never the request.
        const askedOther = await me(U1, `?userId=${U2}`);
        const theirs = await me(U2);
        check("K5 frames are own-user only, query id ignored",
            askedOther.body.ownedFrames.length === 1 &&
            askedOther.body.ownedFrames[0].frameId ===
                "frame-gold" &&
            theirs.body.ownedFrames.length === 1 &&
            theirs.body.ownedFrames[0].frameId ===
                "frame-diamond" &&
            !JSON.stringify(mine.body).includes(U2));
        const anon = await fetch(`${base}/api/seasons/me`);
        check("K6 no token, no frames (401)",
            anon.status === 401);
    } finally {
        server.close();
    }
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
