// ============================================================
// REWARDS + ECONOMY (2026-12-12, plan §12/§13)
// ============================================================
//
// Coins, daily rewards, temporary skins, best-shot prizes and
// board designs — against an in-memory fake database, because
// this VM has no PostgreSQL to run the scratch-database suites
// against. The fake implements exactly the statements the
// services issue (same tables, same unique guards, same atomic
// spend), so a service that double-grants or double-spends
// fails here the same way it would fail against Postgres.
//
// The DB-backed behaviour (real unique indexes, real row locks)
// is covered by the migration itself (049) plus the live
// scratch suites for the neighbouring CueShop — run those where
// Postgres exists. What this suite pins instead:
//   * Coins can never be withdrawn or converted to USDT
//   * daily rewards never touch a wallet / never give USDT
//   * the 7-day ladder, streak reset on a missed day, one claim
//   * temporary skins expire and disappear
//   * the best-shot prize needs a genuinely good shot over a few
//     matches, not one lucky pot
//   * board designs are permanent; contest + elite gift recorded
//
// Run: node server/tests/RewardsEconomyTest.js

// CP534X.31: this suite statically imports services that build the
// application pool at import, so the pool must be severed first.
// The suite runs against an in-memory fake database only.
import "./support/severApplicationDatabase.js";

import { readFileSync } from "node:fs";

import {
    DAILY_REWARDS, COIN_USES, COIN_EARN_SOURCES, RARITY_TIERS,
    BOARD_DESIGNS, BEST_SHOT, MYSTERY_BOX,
    rarityForSpend, cycleDayFor
} from "../config/rewards.js";
import CoinsService, { COINS_ERROR } from "../services/CoinsService.js";
import TemporarySkinService from "../services/TemporarySkinService.js";
import DailyRewardsService, { mysteryBoxPrize } from "../services/DailyRewardsService.js";
import BestShotService, { rateShot, isEligible } from "../services/BestShotService.js";
import { shotEntry } from "../services/ShotRecorder.js";
import { summarizeMatchShots } from "../services/ShotStatsFeed.js";
import BoardDesignService from "../services/BoardDesignService.js";
import CueSkinService from "../services/CueSkinService.js";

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

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

/** Code without its comments, so a static check tests code, not prose. */
const strip = (src) => src.split("\n")
    .filter((l) => !l.trim().startsWith("//") && !l.trim().startsWith("*"))
    .join("\n");
const USDT = 1_000_000;

const ANN = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";
const CAT = "33333333-3333-4333-8333-333333333333";

/** In-memory stand-in for the 049 tables + the wallet tables. */
class FakeDb {

    constructor() {
        this.coins = new Map();
        this.coinTx = [];
        this.streaks = new Map();
        this.claims = [];
        this.entitlements = new Map();
        this.tempSkins = new Map();
        this.prizes = [];
        this.boardPurchases = new Map();
        this.contestEntries = new Map();
        this.contestVotes = new Set();
        this.eliteGifts = [];
        this.wallets = new Map();
        this.walletTx = [];
        this.entrySeq = 0;
        this.rareSkinGrants = new Set();
        // match_shot_records, as FairPlayService writes them:
        // { match_id, user_id, shots } with shots the raw
        // recorded entries (the feed rates them on read).
        this.shotRecords = [];
    }

    async connect() {
        const client = {
            query: (sql, params) => this.query(sql, params),
            release: () => {}
        };
        return client;
    }

    async query(sql, params = []) {

        const q = String(sql).replace(/\s+/g, " ");

        if (/^(BEGIN|COMMIT|ROLLBACK)/.test(q.trim())) {
            return { rows: [], rowCount: 0 };
        }

        // ---- coins ----
        if (q.includes("FROM coin_balances")) {
            const balance = this.coins.get(params[0]);
            return { rows: balance === undefined ? [] : [{ balance }], rowCount: 0 };
        }
        if (q.includes("INSERT INTO coin_balances")) {
            const next = (this.coins.get(params[0]) || 0) + params[1];
            this.coins.set(params[0], next);
            return { rows: [{ balance: next }], rowCount: 1 };
        }
        if (q.includes("FROM coin_transactions")) {
            const rows = this.coinTx
                .filter((t) => t.user === params[0])
                .slice(-params[1])
                .reverse()
                .map((t) => ({ ...t }));
            return { rows, rowCount: rows.length };
        }
        if (q.includes("INSERT INTO coin_transactions")) {
            this.coinTx.push({
                user: params[0], type: q.includes("'EARN'") ? "EARN" : "SPEND",
                amount: params[1], balance_after: params[2], source: params[3],
                reference_id: params[4], description: params[5],
                created_at: new Date().toISOString()
            });
            return { rows: [], rowCount: 1 };
        }
        if (q.includes("UPDATE coin_balances")) {
            const balance = this.coins.get(params[0]) || 0;
            if (balance < params[1]) {
                return { rows: [], rowCount: 0 };
            }
            this.coins.set(params[0], balance - params[1]);
            return { rows: [{ balance: balance - params[1] }], rowCount: 1 };
        }

        // ---- streaks / daily claims ----
        if (q.includes("FROM daily_streaks")) {
            const row = this.streaks.get(params[0]);
            return { rows: row ? [{ ...row }] : [], rowCount: 0 };
        }
        if (q.includes("SELECT id FROM daily_reward_claims")) {
            const found = this.claims.find((c) =>
                c.user_id === params[0] && c.claim_day === params[1]);
            return { rows: found ? [{ id: found.id }] : [], rowCount: 0 };
        }
        if (q.includes("SELECT cycle_day, reward FROM daily_reward_claims")) {
            const found = this.claims.find((c) =>
                c.user_id === params[0] && c.claim_day === params[1]);
            return { rows: found ? [{ cycle_day: found.cycle_day, reward: found.reward }] : [], rowCount: 0 };
        }
        if (q.includes("INSERT INTO daily_reward_claims")) {
            if (this.claims.some((c) => c.user_id === params[0] && c.claim_day === params[1])) {
                return { rows: [], rowCount: 0 };
            }
            const id = `claim-${this.claims.length + 1}`;
            this.claims.push({
                id, user_id: params[0], claim_day: params[1],
                cycle_day: params[2], reward: JSON.parse(params[3])
            });
            return { rows: [{ id }], rowCount: 1 };
        }
        if (q.includes("INSERT INTO daily_streaks")) {
            const prev = this.streaks.get(params[0]);
            this.streaks.set(params[0], {
                streak: params[1],
                best: Math.max(prev ? prev.best : 0, params[1]),
                last_day: params[2]
            });
            return { rows: [], rowCount: 1 };
        }
        if (q.includes("SELECT practice_tickets")) {
            const row = this.entitlements.get(params[0]);
            return { rows: row ? [{ ...row }] : [], rowCount: 0 };
        }
        if (q.includes("INSERT INTO reward_entitlements")) {
            const prev = this.entitlements.get(params[0]) ||
                { practice_tickets: 0, free_challenge_entries: 0 };
            this.entitlements.set(params[0], {
                practice_tickets: prev.practice_tickets + params[1],
                free_challenge_entries: prev.free_challenge_entries + params[2]
            });
            return { rows: [], rowCount: 1 };
        }

        // ---- temporary skins ----
        if (q.includes("INSERT INTO temporary_skins")) {
            const key = `${params[0]}|${params[1]}`;
            const prev = this.tempSkins.get(key);
            const expires_at = prev && prev.expires_at > params[3]
                ? prev.expires_at : params[3];
            this.tempSkins.set(key, { skin_id: params[1], source: params[2], expires_at });
            return { rows: [{ skin_id: params[1], source: params[2], expires_at }], rowCount: 1 };
        }
        if (q.includes("DELETE FROM temporary_skins")) {
            let removed = 0;
            for (const [key, row] of [...this.tempSkins.entries()]) {
                if (row.expires_at <= params[0]) {
                    this.tempSkins.delete(key);
                    removed += 1;
                }
            }
            return { rows: [], rowCount: removed };
        }
        if (q.includes("FROM temporary_skins")) {
            const cutoff = params[1] || new Date().toISOString();
            const rows = [...this.tempSkins.entries()]
                .filter(([key, row]) => key.startsWith(`${params[0]}|`) && row.expires_at > cutoff)
                .map(([, row]) => ({ skin_id: row.skin_id, source: row.source, expires_at: row.expires_at }));
            return { rows, rowCount: rows.length };
        }

        // ---- best-shot prizes ----
        if (q.includes("INSERT INTO best_shot_prizes")) {
            if (this.prizes.some((p) => p.user_id === params[0] && p.match_id === params[1])) {
                return { rows: [], rowCount: 0 };
            }
            this.prizes.push({
                user_id: params[0], match_id: params[1], shot_number: params[2],
                score: params[3], skin_id: params[4], stake_lost_units: params[5],
                expires_at: params[6], created_at: new Date().toISOString()
            });
            return { rows: [{ id: `prize-${this.prizes.length}` }], rowCount: 1 };
        }
        if (q.includes("FROM best_shot_prizes")) {
            const rows = this.prizes
                .filter((p) => p.user_id === params[0])
                .slice(-1)
                .map((p) => ({ ...p }));
            return { rows, rowCount: rows.length };
        }

        // ---- shot records (BestShotService.recentShotsFor) ----
        // params: [excludeMatchId, userId, limit]. Newest
        // first, like the real ORDER BY finished_at DESC.
        if (q.includes("FROM match_shot_records")) {
            const rows = this.shotRecords
                .filter((r) => r.user_id === params[1] &&
                    r.match_id !== params[0])
                .slice(-params[2])
                .reverse()
                .map((r) => ({ shots: r.shots }));
            return { rows, rowCount: rows.length };
        }

        // ---- rare-skin auto-grant (2026-12-14, plan §12) ----
        // The purchase hook runs behind a SAVEPOINT; the fake
        // has no transaction to roll back, so these are no-ops.
        if (q.startsWith("SAVEPOINT") ||
            q.startsWith("RELEASE SAVEPOINT") ||
            q.startsWith("ROLLBACK TO SAVEPOINT")) {
            return { rows: [], rowCount: 0 };
        }
        if (q.includes("AS spend_units")) {
            let spend = 0;
            for (const [key, row] of this.boardPurchases.entries()) {
                if (key.startsWith(`${params[0]}|`) &&
                    row.source === "PURCHASE") {
                    spend += row.price_units;
                }
            }
            return { rows: [{ spend_units: spend }], rowCount: 1 };
        }
        if (q.includes("INSERT INTO rare_skin_grants")) {
            const key = `${params[0]}|${params[1]}`;
            if (this.rareSkinGrants.has(key)) {
                return { rows: [], rowCount: 0 };
            }
            this.rareSkinGrants.add(key);
            return { rows: [{ id: `rare-${this.rareSkinGrants.size}` }], rowCount: 1 };
        }

        // ---- boards ----
        // Step427: equipped board choice in users.preferences.
        if (q.includes("boardDesign") && q.trimStart().startsWith("SELECT")) {
            return { rows: [{
                board_design: this.boardEquipped?.get(params[0]) ?? null
            }], rowCount: 1 };
        }
        if (q.includes("boardDesign") && q.trimStart().startsWith("UPDATE")) {
            const [userId, designId, isFree] = params;
            const ownedRow = this.boardPurchases.has(
                `${userId}|${designId}`);
            const contestWin = [...this.contestEntries.values()]
                .some((e) => e.status === "WINNER" &&
                    `contest-${String(e.id).toLowerCase()
                        .replace(/[^a-z0-9]/g, "").slice(0, 16)}`
                        === designId);
            if (!isFree && !ownedRow && !contestWin) {
                return { rows: [], rowCount: 0 };
            }
            if (!this.boardEquipped) this.boardEquipped = new Map();
            this.boardEquipped.set(userId, designId);
            return { rows: [{ id: userId }], rowCount: 1 };
        }
        if (q.includes("FROM board_design_purchases")) {
            const rows = [...this.boardPurchases.keys()]
                .filter((key) => key.startsWith(`${params[0]}|`))
                .map((key) => ({ design_id: key.split("|")[1] }));
            return { rows, rowCount: rows.length };
        }
        if (q.includes("INSERT INTO board_design_purchases")) {
            const key = `${params[0]}|${params[1]}`;
            if (this.boardPurchases.has(key)) {
                return { rows: [], rowCount: 0 };
            }
            this.boardPurchases.set(key, {
                price_units: params[2], source: params[3],
                // 2026-12-14: grant time orders contest winners
                // (most recently decided = featured main board).
                created_at: ++this.entrySeq
            });
            return { rows: [{ id: `board-${this.boardPurchases.size}` }], rowCount: 1 };
        }
        if (q.includes("INSERT INTO board_contest_entries")) {
            this.entrySeq += 1;
            const id = `entry-${this.entrySeq}`;
            this.contestEntries.set(id, {
                id, user_id: params[0], design_name: params[1],
                description: params[2], votes: 0, status: "SUBMITTED", decided_by: null,
                created_at: this.entrySeq
            });
            return { rows: [{ id, design_name: params[1], description: params[2], votes: 0, status: "SUBMITTED" }], rowCount: 1 };
        }
        if (q.includes("INSERT INTO board_contest_votes")) {
            const key = `${params[0]}|${params[1]}`;
            if (this.contestVotes.has(key)) {
                return { rows: [], rowCount: 0 };
            }
            this.contestVotes.add(key);
            return { rows: [{ id: `vote-${this.contestVotes.size}` }], rowCount: 1 };
        }
        if (q.includes("UPDATE board_contest_entries SET votes")) {
            const entry = this.contestEntries.get(params[0]);
            if (entry) {
                entry.votes += 1;
            }
            return { rows: [], rowCount: 1 };
        }
        // 2026-12-14: decided winners for the main-board catalog
        // (BoardDesignService.list). Most recently decided first:
        // the winner's CONTEST grant time, nulls last.
        if (q.includes("FROM board_contest_entries e")) {
            const designIdOf = (id) =>
                `contest-${String(id).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 16)}`;
            const grantAt = (e) => {
                const grant = this.boardPurchases.get(`${e.user_id}|${designIdOf(e.id)}`);
                return grant && grant.source === "CONTEST" ? grant.created_at : null;
            };
            const rows = [...this.contestEntries.values()]
                .filter((e) => e.status === "WINNER")
                .sort((a, b) => {
                    const ga = grantAt(a);
                    const gb = grantAt(b);
                    if (ga === null && gb !== null) return 1;
                    if (gb === null && ga !== null) return -1;
                    if (ga !== null && gb !== null && ga !== gb) return gb - ga;
                    return (b.created_at || 0) - (a.created_at || 0);
                })
                .map((e) => ({ id: e.id, design_name: e.design_name, decided_by: e.decided_by }));
            return { rows, rowCount: rows.length };
        }
        if (q.includes("FROM board_contest_entries") && q.includes("ORDER BY")) {
            const rows = [...this.contestEntries.values()]
                .sort((a, b) => b.votes - a.votes)
                .map((e) => ({ ...e }));
            return { rows, rowCount: rows.length };
        }
        if (q.includes("FROM board_contest_entries WHERE id")) {
            const entry = this.contestEntries.get(params[0]);
            return { rows: entry ? [{ ...entry }] : [], rowCount: 0 };
        }
        if (q.includes("UPDATE board_contest_entries SET status")) {
            const entry = this.contestEntries.get(params[0]);
            if (entry) {
                entry.status = "WINNER";
                entry.decided_by = params[1];
            }
            return { rows: [], rowCount: 1 };
        }
        if (q.includes("INSERT INTO elite_board_gifts")) {
            this.eliteGifts.push({ user_id: params[0], design_id: params[1], reason: params[2] });
            return { rows: [{ id: `gift-${this.eliteGifts.length}` }], rowCount: 1 };
        }

        // ---- wallet (boards only) ----
        if (q.includes("SELECT available_balance FROM wallets")) {
            const balance = this.wallets.get(params[0]);
            return { rows: balance === undefined ? [] : [{ available_balance: balance }], rowCount: 0 };
        }
        if (q.includes("SELECT balance_after FROM wallet_transactions")) {
            const last = this.walletTx.filter((t) => t.user === params[0]).slice(-1)[0];
            return { rows: last ? [{ balance_after: last.after }] : [], rowCount: 0 };
        }
        if (q.includes("UPDATE wallets")) {
            const balance = this.wallets.get(params[0]) || 0;
            this.wallets.set(params[0], balance - params[1]);
            return { rows: [{ available_balance: balance - params[1] }], rowCount: 1 };
        }
        if (q.includes("INSERT INTO wallet_transactions")) {
            this.walletTx.push({ user: params[0], type: params[1], amount: params[2], after: params[4] });
            return { rows: [], rowCount: 1 };
        }

        // ---- cue skins (temp integration only) ----
        if (q.includes("FROM cue_skin_purchases")) {
            return { rows: [], rowCount: 0 };
        }
        if (q.includes("FROM cue_skin_grants")) {
            return { rows: [], rowCount: 0 };
        }
        if (q.includes("SELECT cue_skin FROM users")) {
            return { rows: [{ cue_skin: null }], rowCount: 1 };
        }

        throw new Error(`FakeDb: unhandled query: ${q.slice(0, 120)}`);
    }
}

const day = (isoDate) => Date.parse(`${isoDate}T00:00:00Z`);
const d12 = day("2026-12-12");
const d13 = day("2026-12-13");
const d14 = day("2026-12-14");

console.log("\nREWARDS + ECONOMY\n");

section("A. the ladder and the config, plan §13 verbatim");

check("A1 the 7-day ladder is exactly the plan's",
    JSON.stringify(DAILY_REWARDS.map((r) => [r.day, r.coins, r.practiceTickets, r.freeChallengeEntries, r.skinDays])) ===
    JSON.stringify([[1, 100, 0, 0, 0], [2, 200, 1, 0, 0], [3, 0, 0, 0, 1], [4, 500, 0, 0, 0], [5, 0, 0, 0, 3], [6, 0, 0, 1, 0], [7, 1000, 0, 0, 7]]));

check("A2 no daily reward, mystery box or coin use mentions USDT",
    !JSON.stringify({ DAILY_REWARDS, MYSTERY_BOX, COIN_USES }).includes("USDT"));

// NOTE (2026-12-13, Worker D): SEASON added for the season-end
// tier-reward grant source; the amount paid is whatever
// SeasonService.rewardForTier() specifies, not a value pinned here.
check("A3 coins earned only by allowlisted sources (+club gift/league, Wave 24-B; +INVITE Step460O)",
    JSON.stringify([...COIN_EARN_SOURCES].sort()) ===
    JSON.stringify(["CLUB_GIFT", "CLUB_LEAGUE", "DAILY_LOGIN", "INVITE", "MISSION", "MYSTERY_BOX", "PLAY", "SEASON", "WIN_STREAK"]));

check("A4 coin uses are the plan's four + club gift, nothing else",
    JSON.stringify(Object.keys(COIN_USES).sort()) ===
    JSON.stringify(["CLUB_GIFT", "CUE_TRIAL", "FREE_BRACKET_ENTRY", "PRACTICE_ENTRY", "SKIN_RENTAL_PER_DAY"]));

check("A5 rarity tiers rise common -> rare -> epic -> legendary",
    RARITY_TIERS.map((t) => t.tier).join() === "common,rare,epic,legendary" &&
    RARITY_TIERS.every((t, i) => i === 0 || t.minSpendUnits > RARITY_TIERS[i - 1].minSpendUnits) &&
    rarityForSpend(0).tier === "common" &&
    rarityForSpend(10 * USDT).tier === "rare" &&
    rarityForSpend(200 * USDT).tier === "legendary");

check("A6 board designs are permanent: no expiry anywhere in the catalog",
    BOARD_DESIGNS.length === 5 && !JSON.stringify(BOARD_DESIGNS).includes("expir"));

check("A7 cycle days wrap 7 -> 1",
    cycleDayFor(1) === 1 && cycleDayFor(7) === 7 && cycleDayFor(8) === 1 && cycleDayFor(14) === 7);

section("B. Coins: earn, spend, and the two hard refusals");

{
    const db = new FakeDb();

    const earned = await CoinsService.earn(db, ANN, 100, "DAILY_LOGIN");
    check("B1 earn 100 Coins by daily login",
        earned.ok && earned.coins === 100, JSON.stringify(earned));

    const badSource = await CoinsService.earn(db, ANN, 100, "DEPOSIT");
    check("B2 a deposit source cannot mint Coins",
        !badSource.ok && badSource.error === COINS_ERROR.INVALID_SOURCE);

    const badAmount = await CoinsService.earn(db, ANN, -5, "PLAY");
    check("B3 a negative earn is refused",
        !badAmount.ok && badAmount.error === COINS_ERROR.INVALID_AMOUNT);

    const spent = await CoinsService.spend(db, ANN, "PRACTICE_ENTRY");
    check("B4 practice entry spends the server price (50), not a requested amount",
        spent.ok && spent.spent === 50 && spent.coins === 50, JSON.stringify(spent));

    const unknown = await CoinsService.spend(db, ANN, "BUY_USDT");
    check("B5 an unknown use is refused",
        !unknown.ok && unknown.error === COINS_ERROR.INVALID_USE);

    const broke = await CoinsService.spend(db, ANN, "FREE_BRACKET_ENTRY");
    check("B6 spending more than the balance is refused and costs nothing",
        !broke.ok && broke.error === COINS_ERROR.INSUFFICIENT_COINS &&
        (await CoinsService.balance(db, ANN)).coins === 50, JSON.stringify(broke));

    // Two spends of 60 against a balance of 50: at most one can
    // ever succeed, and the fake's atomic UPDATE is what decides.
    const race = await Promise.all([
        CoinsService.spendAmount(db, ANN, 60, "PRACTICE_ENTRY"),
        CoinsService.spendAmount(db, ANN, 60, "PRACTICE_ENTRY")
    ]);
    check("B7 two concurrent overspends: none succeeds, balance untouched",
        race.every((r) => !r.ok) && (await CoinsService.balance(db, ANN)).coins === 50);

    check("B8 withdraw() refuses: Coins can NEVER be withdrawn",
        CoinsService.withdraw().error === "COINS_NOT_WITHDRAWABLE");

    check("B9 convertToUsdt() refuses: Coins can NEVER convert to USDT",
        CoinsService.convertToUsdt().error === "COINS_NOT_CONVERTIBLE");

    const history = await CoinsService.history(db, ANN);
    check("B10 history shows the earn and the spend, and nothing else",
        history.ok && history.entries.length === 2 &&
        history.entries[0].type === "SPEND" && history.entries[1].type === "EARN",
        JSON.stringify(history.entries.map((e) => e.type)));

    const matchCoins = await CoinsService.earnForMatch(db, BOB, { won: true, winStreak: 3, matchId: "m-1" });
    check("B11 playing earns Coins: played + won + streak = 20 + 50 + 25",
        matchCoins.ok && matchCoins.earned === 95 && matchCoins.coins === 95,
        JSON.stringify(matchCoins));

    const coinsSrc = read("../services/CoinsService.js");
    check("B12 CoinsService never touches a wallet, a ledger or a payment rail",
        !/WalletService|wallet_transactions|\bwallets\b|WithdrawalService/.test(strip(coinsSrc)));

    const dailySrc = read("../services/DailyRewardsService.js");
    check("B13 DailyRewardsService never touches a wallet or a ledger",
        !/WalletService|wallet_transactions|\bwallets\b/.test(strip(dailySrc)));

    const walletSrc = read("../services/WalletService.js");
    const withdrawalsSrc = read("../routes/withdrawals.routes.js");
    check("B14 the USDT side never touches a coin table",
        !/coin_balances|coin_transactions|CoinsService/.test(strip(walletSrc + withdrawalsSrc)));

    // SEASON (2026-12-13, Worker D): the new source is accepted
    // by earn() — the future rollover job pays the tier amount
    // SeasonService decides (e.g. GOLD 2500) through this source.
    // Fresh db so the grant cannot disturb the balances above.
    const seasonDb = new FakeDb();
    const seasonGrant = await CoinsService.earn(seasonDb, ANN, 2500, "SEASON", "2026-12");
    check("B15 season-end tier reward earns Coins via the SEASON source",
        seasonGrant.ok && seasonGrant.earned === 2500 && seasonGrant.coins === 2500 &&
        (await CoinsService.balance(seasonDb, ANN)).coins === 2500,
        JSON.stringify(seasonGrant));
}

section("C. daily rewards: ladder, one claim, streak reset");

{
    const db = new FakeDb();

    const status0 = await DailyRewardsService.status(db, ANN, { now: d12 });
    check("C1 before any claim: streak 0, not claimed, day 1 is 100 Coins",
        status0.ok && status0.streak === 0 && !status0.claimedToday &&
        status0.todayReward.day === 1 && status0.todayReward.coins === 100,
        JSON.stringify(status0));

    const day1 = await DailyRewardsService.claim(db, ANN, { now: d12 });
    check("C2 day 1 claims 100 Coins, streak 1",
        day1.ok && day1.streak === 1 && day1.cycleDay === 1 &&
        day1.reward.coins === 100 &&
        (await CoinsService.balance(db, ANN)).coins === 100, JSON.stringify(day1));

    const again = await DailyRewardsService.claim(db, ANN, { now: d12 });
    check("C3 claiming twice the same day is refused and grants nothing",
        !again.ok && again.error === "ALREADY_CLAIMED" &&
        (await CoinsService.balance(db, ANN)).coins === 100, JSON.stringify(again));

    const day2 = await DailyRewardsService.claim(db, ANN, { now: d13 });
    check("C4 day 2: streak 2, +200 Coins and 1 practice ticket",
        day2.ok && day2.streak === 2 && day2.cycleDay === 2 &&
        day2.reward.coins === 200 && day2.reward.practiceTickets === 1 &&
        (await CoinsService.balance(db, ANN)).coins === 300, JSON.stringify(day2));

    const ents = db.entitlements.get(ANN);
    check("C5 the practice ticket is banked, not spent",
        ents && ents.practice_tickets === 1 && ents.free_challenge_entries === 0);

    // Miss a day (Dec 13 -> Dec 15 is a gap of 2): the streak resets.
    const reset = await DailyRewardsService.claim(db, ANN, { now: day("2026-12-15") });
    check("C6 a missed day resets the streak to 1 and the ladder to day 1",
        reset.ok && reset.streak === 1 && reset.cycleDay === 1 &&
        reset.reward.coins === 100, JSON.stringify(reset));

    check("C7 no wallet row was ever written by any daily claim",
        db.wallets.size === 0 && db.walletTx.length === 0);
}

section("D. the full 7-day cycle, including the mystery box");

{
    const db = new FakeDb();
    const roll = () => 0.25; // deterministic: Coins half of the box
    let last = null;

    for (let i = 0; i < 7; i++) {
        last = await DailyRewardsService.claim(
            db, BOB, { now: day(`2026-12-${12 + i}`), random: roll });
        if (!last.ok) {
            break;
        }
    }

    check("D1 seven consecutive claims: streak 7, cycle day 7",
        last && last.ok && last.streak === 7 && last.cycleDay === 7, JSON.stringify(last));

    check("D2 day 7 gives 1000 Coins + the 7-day rare skin",
        last && last.reward.coins === 1000 && last.reward.skinDays === 7 &&
        last.reward.skinId === "streak-7", JSON.stringify(last && last.reward));

    check("D3 the 7-day streak opens a mystery box — Coins, never USDT",
        last && last.reward.mysteryBox &&
        last.reward.mysteryBox.kind === "COINS" &&
        last.reward.mysteryBox.coins === 500, JSON.stringify(last && last.reward.mysteryBox));

    check("D4 total Coins over the week: 100+200+0+500+0+0+1000+500 box = 2300",
        (await CoinsService.balance(db, BOB)).coins === 2300);

    const temps = await TemporarySkinService.list(db, BOB, { now: day("2026-12-18") });
    check("D5 the week leaves temporary skins in the inventory (day-3 skin expired Dec 15; day 5 + day 7 remain)",
        temps.ok && temps.skins.length === 2 &&
        temps.skins.some((s) => s.skinId === "neon") &&
        temps.skins.some((s) => s.skinId === "streak-7"),
        JSON.stringify(temps.skins.map((s) => s.skinId)));

    const box = mysteryBoxPrize(0.75);
    check("D6 the other half of the box is a temporary skin, never USDT",
        box.kind === "SKIN" && box.days >= 3 && !("coins" in box), JSON.stringify(box));
}

section("E. temporary skins: grant, extend, expire, disappear");

{
    const db = new FakeDb();

    const granted = await TemporarySkinService.grant(db, ANN, "neon", 3, "MATCH_WIN", { now: d12 });
    check("E1 a match win grants a 3-day skin",
        granted.ok && granted.skinId === "neon" && granted.days === 3, JSON.stringify(granted));

    const listed = await TemporarySkinService.list(db, ANN, { now: d13 });
    check("E2 the inventory shows it with ~2 days left",
        listed.ok && listed.skins.length === 1 &&
        listed.skins[0].secondsLeft > 80000 && listed.skins[0].secondsLeft <= 172800,
        JSON.stringify(listed.skins));

    const extended = await TemporarySkinService.grant(db, ANN, "neon", 7, "WIN_STREAK", { now: d13 });
    const listed2 = await TemporarySkinService.list(db, ANN, { now: d13 });
    check("E3 a re-grant extends the expiry, never shortens it or duplicates it",
        extended.ok && listed2.skins.length === 1 &&
        listed2.skins[0].secondsLeft > 6 * 86400, JSON.stringify(listed2.skins));

    const expired = await TemporarySkinService.list(db, ANN, { now: day("2026-12-25") });
    check("E4 after expiry the skin disappears from the inventory",
        expired.ok && expired.skins.length === 0);

    const bad = await TemporarySkinService.grant(db, ANN, "neon", 3, "PURCHASE", { now: d12 });
    check("E5 a purchase is not a temporary-skin source",
        !bad.ok && bad.error === "INVALID_SOURCE");

    const purged = await TemporarySkinService.purgeExpired(db, { now: day("2026-12-25") });
    check("E6 purgeExpired removes the expired row",
        purged.ok && purged.removed === 1 && db.tempSkins.size === 0);

    // CueSkinService sees the temporary grant: owned + countdown.
    const db2 = new FakeDb();
    await TemporarySkinService.grant(db2, ANN, "royal-gold", 365, "MATCH_WIN", { now: d12 });
    const cues = await CueSkinService.list(db2, ANN);
    const royal = cues.skins.find((s) => s.id === "royal-gold");
    check("E7 the cue shop lists a temporary skin as owned, with its expiry",
        cues.ok && royal && royal.owned === true && royal.temporary &&
        typeof royal.temporary.secondsLeft === "number" &&
        royal.temporary.secondsLeft > 0, JSON.stringify(royal));
}

section("F. best-shot prize: genuinely good, over a few matches");

{
    const easy = { distance: 0.3, cutAngleDeg: 5, pottedCount: 1 };
    const hard = { distance: 2, cutAngleDeg: 80, pottedCount: 2 };
    const good = { distance: 1.8, cutAngleDeg: 70, pottedCount: 1 };
    const safety = { distance: 1.5, cutAngleDeg: 60, pottedCount: 0, safety: true, turnedTable: true };
    const foul = { distance: 2, cutAngleDeg: 80, pottedCount: 1, foul: true };

    check("F1 a short straight pot scores low",
        rateShot(easy) < 30, String(rateShot(easy)));
    check("F2 a long thin cut with two balls scores high",
        rateShot(hard) >= BEST_SHOT.MIN_SCORE, String(rateShot(hard)));
    check("F3 a safety that turned the table scores high without a pot",
        rateShot(safety) >= BEST_SHOT.MIN_SCORE, String(rateShot(safety)));
    check("F4 a foul scores zero, however hard the shot looked",
        rateShot(foul) === 0);

    const won = isEligible({ lost: false, stakeLostUnits: 5 * USDT, matchShots: [hard], priorMatches: [[good], [good]] });
    check("F5 a win earns no loser prize",
        !won.eligible && won.reason === "NOT_A_LOSS");

    const small = isEligible({ lost: true, stakeLostUnits: 100, matchShots: [hard], priorMatches: [[good], [good]] });
    check("F6 a tiny loss does not qualify",
        !small.eligible && small.reason === "LOSS_TOO_SMALL");

    const lucky = isEligible({ lost: true, stakeLostUnits: 5 * USDT, matchShots: [hard], priorMatches: [[easy], [easy]] });
    check("F7 one lucky pot with no supporting good shots wins nothing",
        !lucky.eligible && lucky.reason === "NO_CONSISTENT_EVIDENCE");

    const real = isEligible({ lost: true, stakeLostUnits: 5 * USDT, matchShots: [hard], priorMatches: [[good], [good]] });
    check("F8 a great shot backed by good shots in two prior matches qualifies",
        real.eligible && real.best.score >= BEST_SHOT.MIN_SCORE);

    const db = new FakeDb();
    const awarded = await BestShotService.awardIfEligible(db, {
        userId: ANN, matchId: "match-1", stakeLostUnits: 5 * USDT,
        matchShots: [{ ...hard, n: 12 }], priorMatches: [[good], [good]],
        skinId: "midnight"
    });
    check("F9 the prize is a 3-day temporary skin with the message and a clip reference",
        awarded.ok && awarded.skinId === "midnight" && awarded.skinDays === 3 &&
        awarded.message === BEST_SHOT.MESSAGE &&
        awarded.clip.matchId === "match-1" && awarded.clip.shotNumber === 12,
        JSON.stringify(awarded));

    const temps = await TemporarySkinService.list(db, ANN, { now: d12 });
    check("F10 the prize skin is in the inventory",
        temps.skins.some((s) => s.skinId === "midnight"));

    const twice = await BestShotService.awardIfEligible(db, {
        userId: ANN, matchId: "match-1", stakeLostUnits: 5 * USDT,
        matchShots: [{ ...hard, n: 12 }], priorMatches: [[good], [good]],
        skinId: "midnight"
    });
    check("F11 one prize per match at most",
        !twice.ok && twice.reason === "ALREADY_AWARDED", JSON.stringify(twice));

    const latest = await BestShotService.latest(db, ANN);
    check("F12 latest() returns the prize for the client banner",
        latest.ok && latest.prize && latest.prize.skinId === "midnight" &&
        latest.prize.message === BEST_SHOT.MESSAGE, JSON.stringify(latest.prize));

    const none = await BestShotService.latest(db, CAT);
    check("F13 a player with no prize gets null, not an error",
        none.ok && none.prize === null);
}

section("G. board designs: permanent purchase, contest, elite gift");

{
    const db = new FakeDb();
    db.wallets.set(ANN, 10 * USDT);
    db.walletTx.push({ user: ANN, type: "DEPOSIT", amount: 10 * USDT, after: 10 * USDT });

    const list = await BoardDesignService.list(db, ANN);
    check("G1 the free board is owned; the wooden boards are not",
        list.ok && list.designs.find((d) => d.id === "classic-green").owned === true &&
        list.designs.find((d) => d.id === "walnut").owned === false,
        JSON.stringify(list.designs.map((d) => [d.id, d.owned])));

    const bought = await BoardDesignService.purchase(db, ANN, "walnut");
    check("G2 buying a board costs 5 USDT from the wallet, once",
        bought.ok && bought.priceUnits === 5 * USDT && bought.availableUnits === 5 * USDT &&
        db.wallets.get(ANN) === 5 * USDT, JSON.stringify(bought));

    check("G3 the purchase wrote a PURCHASE ledger row naming the board",
        db.walletTx.some((t) => t.type === "PURCHASE" && t.amount === -5 * USDT));

    const again = await BoardDesignService.purchase(db, ANN, "walnut");
    check("G4 buying it again is refused and costs nothing",
        !again.ok && again.error === "ALREADY_OWNED" && db.wallets.get(ANN) === 5 * USDT);

    const poor = await BoardDesignService.purchase(db, BOB, "mahogany");
    check("G5 no wallet, no purchase",
        !poor.ok && poor.error === "WALLET_NOT_FOUND");

    const entry = await BoardDesignService.submitContestEntry(db, ANN, {
        name: "Dragon Wood", description: "A red-and-gold dragon inlay."
    });
    check("G6 a contest design can be submitted",
        entry.ok && entry.entry.design_name === "Dragon Wood", JSON.stringify(entry));

    const vote = await BoardDesignService.voteContestEntry(db, BOB, entry.entry.id);
    const vote2 = await BoardDesignService.voteContestEntry(db, BOB, entry.entry.id);
    check("G7 one vote per player per entry",
        vote.ok && !vote2.ok && vote2.error === "ALREADY_VOTED");

    const winner = await BoardDesignService.pickWinner(db, entry.entry.id, "VOTES");
    const entries = await BoardDesignService.listContestEntries(db);
    check("G8 picking a winner records the method (votes vs admin pick is open)",
        winner.ok && winner.method === "VOTES" &&
        entries.entries[0].status === "WINNER" && entries.entries[0].decided_by === "VOTES",
        JSON.stringify(entries.entries[0]));

    const gift = await BoardDesignService.grantEliteGift(db, CAT, "mahogany", "Top player and top spender, December");
    const catBoards = await BoardDesignService.list(db, CAT);
    check("G9 an elite gift grants a premium board free, and records why",
        gift.ok && db.eliteGifts.length === 1 &&
        catBoards.designs.find((d) => d.id === "mahogany").owned === true,
        JSON.stringify(gift));

    const badGift = await BoardDesignService.grantEliteGift(db, CAT, "classic-green", "free board");
    check("G10 the free board cannot be an elite gift",
        !badGift.ok && badGift.error === "UNKNOWN_DESIGN");

    // 2026-12-14: contest winner -> main board.
    const bobBoards = await BoardDesignService.list(db, BOB);
    const featured = bobBoards.designs.find((d) => d.featured);
    check("G11 the winner is featured on the main board for every player",
        winner.designId === featured.id && featured.name === "Dragon Wood" &&
        featured.owned === true && featured.priceUnits === 0 &&
        featured.mainBoard === true &&
        bobBoards.mainBoardDesignId === winner.designId,
        JSON.stringify(featured));

    check("G12 the winner holds exactly one free CONTEST grant row",
        [...db.boardPurchases.entries()].filter(([key, row]) =>
            key === `${ANN}|${winner.designId}` &&
            row.source === "CONTEST" && row.price_units === 0).length === 1);

    const walletTxBefore = db.walletTx.length;
    const replay = await BoardDesignService.pickWinner(db, entry.entry.id, "ADMIN_PICK");
    check("G13 re-deciding is idempotent: same design, first method stands, no new grant",
        replay.ok && replay.alreadyDecided === true &&
        replay.designId === winner.designId && replay.method === "VOTES" &&
        replay.granted === false &&
        [...db.boardPurchases.keys()].filter((k) => k.endsWith(winner.designId)).length === 1 &&
        db.walletTx.length === walletTxBefore,
        JSON.stringify(replay));

    const loser = await BoardDesignService.submitContestEntry(db, BOB, {
        name: "Plain Pine", description: "Not picked."
    });
    const afterLoser = await BoardDesignService.list(db, CAT);
    check("G14 a non-winner entry is never featured or listed as a design",
        loser.ok &&
        !afterLoser.designs.some((d) => d.name === "Plain Pine") &&
        afterLoser.designs.filter((d) => d.featured).length === 1);

    // Step427 deep-QA: equip (USE) - owned only, list reflects it.
    const equipOwned = await BoardDesignService.equip(db, ANN, "walnut");
    const annBoards = await BoardDesignService.list(db, ANN);
    check("G15 equip owned board; list marks it equipped",
        equipOwned.ok && equipOwned.equipped === "walnut" &&
        annBoards.equipped === "walnut" &&
        annBoards.designs.find((d) => d.id === "walnut")
            .equipped === true &&
        annBoards.designs.filter((d) => d.equipped).length === 1,
        JSON.stringify(equipOwned));
    const equipUnowned = await BoardDesignService.equip(
        db, BOB, "royal-gold-board");
    check("G16 equip unowned board refused NOT_OWNED, choice stands",
        !equipUnowned.ok && equipUnowned.error === "NOT_OWNED" &&
        (await BoardDesignService.list(db, BOB)).equipped ===
            "classic-green");
    const equipContest = await BoardDesignService.equip(
        db, BOB, winner.designId);
    check("G17 contest winner equippable by every player",
        equipContest.ok &&
        (await BoardDesignService.list(db, BOB)).equipped ===
            winner.designId);
    const equipUnknown = await BoardDesignService.equip(
        db, ANN, "contest-nope123");
    const equipBad = await BoardDesignService.equip(
        db, ANN, "not-a-board");
    check("G18 unknown design refused UNKNOWN_DESIGN",
        !equipUnknown.ok &&
        equipUnknown.error === "UNKNOWN_DESIGN" &&
        !equipBad.ok && equipBad.error === "UNKNOWN_DESIGN");
    const equipFree = await BoardDesignService.equip(
        db, ANN, "classic-green");
    check("G19 free board equippable (back to venue table)",
        equipFree.ok &&
        (await BoardDesignService.list(db, ANN)).equipped ===
            "classic-green");
}

section("H. wiring: migration, routes, client");

{
    const migration = read("../../database/migrations/052_rewards_economy.sql");
    const migrationSql = migration.split("\n")
        .filter((line) => !line.trim().startsWith("--"))
        .join("\n");
    check("H1 migration 052 creates every rewards table",
        ["coin_balances", "coin_transactions", "daily_reward_claims",
            "reward_entitlements", "temporary_skins", "best_shot_prizes",
            "board_design_purchases", "board_contest_entries",
            "board_contest_votes", "elite_board_gifts"]
            .every((t) => migration.includes(`CREATE TABLE IF NOT EXISTS ${t}`)));

    check("H2 the migration never touches a wallet or ledger table",
        !/wallets|wallet_transactions/.test(migrationSql));

    check("H3 coin balances cannot go negative at the database level",
        migration.includes("coin_balances_balance_check") && migration.includes("balance >= 0"));

    check("H4 one daily claim per player per day at the database level",
        migration.includes("daily_reward_claims_once") && migration.includes("UNIQUE (user_id, claim_day)"));

    const server = read("../server.js");
    check("H5 /api/rewards is mounted in server.js",
        server.includes('"/api/rewards"') && server.includes("createRewardsRouter"));

    const routes = read("../routes/rewards.routes.js");
    check("H6 the routes read no price, amount or user id from the request",
        !/req\.body\.(amount|price|userId|coins)/.test(routes) &&
        !/req\.query/.test(routes));

    check("H7 there is no client-triggered Coins earn route",
        !routes.includes("/coins/earn") && !routes.includes("CoinsService.earn"));

    const client = read("../../src/network/RewardsClient.js");
    check("H8 the client has no earn call: Coins cannot be minted from the client",
        !/\bearn\w*\s*\(/.test(strip(client)));

    const view = read("../../src/game3d/ui/RewardsView.js");
    check("H9 coins stay hidden in the view (step 223b)",
        !view.includes("Coins are a free currency"));

    const cueService = read("../services/CueSkinService.js");
    check("H10 the cue shop honours unexpired temporary skins (list, equip, match display)",
        (cueService.match(/temporary_skins/g) || []).length >= 3 &&
        cueService.includes("expires_at > NOW()"));

    const rewardsSummaryCheck = read("../config/rewards.js");
    check("H11 the mystery box contains no USDT option anywhere in config",
        !/USDT/.test(JSON.stringify(MYSTERY_BOX)));
}

section("I. settlement wires the rewards in, after COMMIT");

{
    // MatchSettlementService's import chain needs the token
    // secrets present (config/auth.js requires them); the values
    // are dummies for this fake-DB suite, never real secrets.
    process.env.ACCESS_TOKEN_SECRET ||= "test-dummy-secret-123";
    process.env.REFRESH_TOKEN_SECRET ||= "test-dummy-refresh-456";

    const { default: MatchSettlementService } =
        await import("../services/MatchSettlementService.js");

    const db = new FakeDb();
    await MatchSettlementService._grantMatchRewards({
        db, matchId: "match-9",
        winnerUserId: ANN, loserUserId: BOB, winnerStreak: 5
    });
    check("I1 winner earns played+won+streak Coins (20+50+25), loser earns played (20)",
        (await CoinsService.balance(db, ANN)).coins === 95 &&
        (await CoinsService.balance(db, BOB)).coins === 20);

    const temps = await TemporarySkinService.list(db, ANN, { now: d12 });
    check("I2 a 5-win streak earns the winner a 7-day neon skin",
        temps.skins.some((s) => s.skinId === "neon" && s.secondsLeft > 6 * 86400),
        JSON.stringify(temps.skins));

    const db2 = new FakeDb();
    await MatchSettlementService._grantMatchRewards({
        db: db2, matchId: "match-10",
        winnerUserId: ANN, loserUserId: BOB, winnerStreak: 2
    });
    const temps2 = await TemporarySkinService.list(db2, ANN, { now: d12 });
    check("I3 no streak skin below 3 wins",
        temps2.skins.length === 0);

    // A rewards failure must never throw out of the hook: the
    // payout already committed, and nothing may un-commit it.
    const broken = { query: async () => { throw new Error("db down"); } };
    let threw = false;
    try {
        await MatchSettlementService._grantMatchRewards({
            db: broken, matchId: "match-11",
            winnerUserId: ANN, loserUserId: BOB, winnerStreak: 5
        });
    } catch {
        threw = true;
    }
    check("I4 a rewards failure is swallowed, never thrown", !threw);

    const src = read("../services/MatchSettlementService.js");
    check("I5 the hook runs AFTER commit, on both settlement branches",
        (src.match(/"COMMIT"\)\;\s+await MatchSettlementService\._grantMatchRewards\(\{/g) || []).length === 2);
}

section("J. the best-shot prize is fed by the shot-stats feed, after COMMIT");

{
    const { default: MatchSettlementService } =
        await import("../services/MatchSettlementService.js");

    // Raw recorder entries (the shape match_shot_records
    // stores). Geometries found by search, scores verified in
    // ShotStatsFeedTest: great 85, support 60.
    const tableForShot = (cue, ball) => ({
        cue,
        balls: [{ number: 1, x: ball.x, z: ball.z }],
        targets: [1], group: "NONE", isBreak: false,
        eightOn: false, ballInHand: false, zone: "ANYWHERE"
    });
    const greatEntry = shotEntry(1, {
        userId: BOB, direction: { x: 0, z: 1 }, power: 0.5,
        english: null, calledPocket: 0,
        result: {
            pocketedBalls: [1, 2, 3], firstContactBall: 1,
            foul: false, nextPlayerId: BOB, gameOver: false
        },
        table: tableForShot({ x: 2.23, z: 4.47 }, { x: -2.26, z: 4.52 })
    });
    const supportEntry = shotEntry(1, {
        userId: BOB, direction: { x: 0, z: 1 }, power: 0.5,
        english: null, calledPocket: 4,
        result: {
            pocketedBalls: [1], firstContactBall: 1,
            foul: false, nextPlayerId: BOB, gameOver: false
        },
        table: tableForShot({ x: 2.37, z: -4.23 }, { x: -0.56, z: -4.51 })
    });
    const greatShots =
        summarizeMatchShots([greatEntry]).ratedShotsByUserId[BOB];

    const seedPriors = (db) => {
        for (const id of ["match-old-1", "match-old-2", "match-old-3", "match-old-4"]) {
            db.shotRecords.push({ match_id: id, user_id: BOB, shots: [supportEntry] });
        }
        db.shotRecords.push({ match_id: "match-now", user_id: BOB, shots: [greatEntry] });
        db.shotRecords.push({ match_id: "match-ann", user_id: ANN, shots: [supportEntry] });
    };

    const db = new FakeDb();
    seedPriors(db);
    const priors = await BestShotService.recentShotsFor(db, BOB, {
        excludeMatchId: "match-now"
    });
    check("J1 prior matches come from the shot records: newest 3, current excluded, other players excluded",
        priors.ok && priors.matches.length === 3 &&
        priors.matches.every((shots) => shots.length === 1 &&
            rateShot(shots[0]) >= BEST_SHOT.SUPPORT_MIN_SCORE),
        JSON.stringify(priors));

    const db2 = new FakeDb();
    seedPriors(db2);
    await MatchSettlementService._grantMatchRewards({
        db: db2, matchId: "match-now",
        winnerUserId: ANN, loserUserId: BOB, winnerStreak: 0,
        loserStakeUnits: 5 * USDT, loserShots: greatShots
    });
    check("J2 the prize is awarded after COMMIT when the feed shows a great shot backed by priors",
        db2.prizes.length === 1 &&
        db2.prizes[0].user_id === BOB &&
        db2.prizes[0].match_id === "match-now" &&
        db2.prizes[0].score >= BEST_SHOT.MIN_SCORE,
        JSON.stringify(db2.prizes));
    const bobTemps = await TemporarySkinService.list(db2, BOB, { now: d12 });
    check("J3 the prize skin lands in the loser's inventory",
        bobTemps.skins.some((s) => s.skinId === "midnight"));
    check("J4 Coins are still granted alongside the prize",
        (await CoinsService.balance(db2, ANN)).coins === 70 &&
        (await CoinsService.balance(db2, BOB)).coins === 20);

    const db3 = new FakeDb();
    await MatchSettlementService._grantMatchRewards({
        db: db3, matchId: "match-now",
        winnerUserId: ANN, loserUserId: BOB, winnerStreak: 0,
        loserStakeUnits: 5 * USDT, loserShots: greatShots
    });
    check("J5 the same great shot with no prior records wins nothing",
        db3.prizes.length === 0 &&
        (await CoinsService.balance(db3, BOB)).coins === 20);

    const db4 = new FakeDb();
    seedPriors(db4);
    await MatchSettlementService._grantMatchRewards({
        db: db4, matchId: "match-now",
        winnerUserId: ANN, loserUserId: BOB, winnerStreak: 0,
        loserStakeUnits: 100, loserShots: greatShots
    });
    check("J6 a sub-1-USDT loss never reaches the prize, however great the shot",
        db4.prizes.length === 0);

    const db5 = new FakeDb();
    seedPriors(db5);
    const flaky = {
        query: (sql, params) => {
            if (String(sql).includes("match_shot_records")) {
                throw new Error("shot records down");
            }
            return db5.query(sql, params);
        }
    };
    let threw = false;
    try {
        await MatchSettlementService._grantMatchRewards({
            db: flaky, matchId: "match-now",
            winnerUserId: ANN, loserUserId: BOB, winnerStreak: 0,
            loserStakeUnits: 5 * USDT, loserShots: greatShots
        });
    } catch {
        threw = true;
    }
    check("J7 a failing shot-record read is swallowed: Coins land, no prize, no throw",
        !threw && db5.prizes.length === 0 &&
        (await CoinsService.balance(db5, BOB)).coins === 20);
}

console.log(`\nREWARDS + ECONOMY: ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
