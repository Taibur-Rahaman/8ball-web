// ============================================================
// CHALLENGE SERVICE - server authoritative
// ============================================================
//
// Create / join / cancel / start / enter / no-show / result /
// rematch for CoC-style challenges (plan §3, §5 P2-P4).
//
// ---- ONE SERVICE, TWO STORES ----
// The service holds the rules and the orchestration; a store
// holds the rows. MemoryChallengeStore (in this file) is the
// test double and the demo path: no database, same rules.
// PostgresChallengeStore (below it) is the real one, written
// on the TournamentService pattern - one transaction per
// operation, the challenge row FOR UPDATE, the wallet rows FOR
// UPDATE, the ledger written in the same transaction as the
// money moves. The routes use the Postgres store.
//
// ---- ONE WALLET, ONE LEDGER ----
// There is no challenge balance. An entry fee moves available
// -> locked on the SAME wallets row a 1v1 fee moves, is
// recorded in the SAME wallet_transactions table, and is held
// in the SAME escrows table (challenge_id leg, migration 049).
// Practice (0 USDT) moves nothing: no wallet row, no escrow,
// no ledger row - a zero-amount escrow would be a bug, not a
// free match (002_money_tables.sql says the same for matches).
//
// ---- THE MATCH ROW IS THE TABLE, THE CHALLENGE IS THE MONEY ----
// Starting creates real matches rows (mode CHALLENGE, entry 0,
// migration 049) with the players seated directly - the
// TournamentService pattern, because joinPaidMatch would lock
// the fee a second time. MatchSettlementService NEVER settles
// a match whose challenge_id is set: its pot is 0 and its
// money lives in challenge escrows, so a second settlement
// path would pay the same pot twice. recordResult() here is
// the only settlement for challenge matches.
//
// ---- RESULT REPORTING (P0-1, 2026-12-15) ----
// The winner comes from the SERVER match engine, never a
// client claim: MatchSettlementService.settleMatch() (the
// funnel for game-over, disconnect grace, shot-clock and
// abandonment forfeits) delegates a challenge_id match to
// recordMatchResult() here, which re-derives the challenge
// and bracket node from the match row, requires the winner
// to be seated at that match, re-checks the forfeit guards
// under the match/seat locks, and is idempotent on replay.
// recordResult() is the internal settlement core it calls;
// it is NOT routed (POST /:id/result was removed in P0-1 -
// a participant naming the winner could steal the pot).
// Terminal backstops: expireSweep() resolves IN_PROGRESS /
// PLAYING challenges past their no-show deadline (single-
// absent forfeit, both-absent void+bye+refund, both-entered
// but never readied void, stale/cancelled-match refund), so
// escrow can never lock forever.
//
// ---- RATING MOVEMENT AFTER RANKED CHALLENGES (plan P4,
// 13 Dec 2026) ----
// A decided RANKED challenge (entry fee > 0, any category
// except PRACTICE) moves both players' visible rating through
// RankingService.applyMatchResult(), the single mutating
// entry point for rating / XP / wins / losses / streaks -
// the same call the paid-match settlement makes, so a
// challenge win and a 1v1 win are the same kind of event in
// the ladder. The hook lives ONLY in the challenge
// result/settle paths below; MatchSettlementService never
// settles a challenge_id match and never calls it.
//
// Which outcomes count as "decided":
//   * recordResult() - DUEL / KING / PRACTICE, and every
//     BRACKET node it resolves (each node is one match; a
//     semi-final win moves rating even though the money only
//     settles when the cup completes).
//   * resolveNoShow() - a one-sided forfeit: the player who
//     entered wins, and a forfeit win moves rating like a
//     played win. A bracket node decided by a one-sided
//     forfeit moves rating the same way.
// Which outcomes do NOT move rating:
//   * PRACTICE (0 USDT) - unranked by design. It moves
//     neither the visible rating nor the hidden point: the
//     hook is gated on entry_fee > 0, so applyMatchResult()
//     is never called for a practice table at all.
//   * Cancel / expiry / void (nobody entered) - no match was
//     decided, so there is nothing to rate.
//   * A bracket node where BOTH players no-showed: both
//     forfeit and nobody advances (PM default 17c, 13 Dec
//     2026 - the higher seed used to advance; it no longer
//     does). Both entries are refunded, the next-round
//     opponent gets a bye, no match was played and no
//     forfeit win was earned. The match row is still
//     finished (see below, with NO winner) but no rating moves.
//
// Exactly once per match, not once per report:
//   * The settlement's own guards are the first boundary - a
//     DUEL/KING re-report fails because the challenge is
//     already COMPLETED (or re-OPENED for the next King
//     defence, which is a NEW match row), and a BRACKET
//     re-report fails because the node is already resolved.
//   * Defence in depth lives in the store: the Postgres
//     store refuses to apply rating for a match whose
//     match_players rows already carry rating_after, and the
//     memory store keeps an applied-match set. A rematch is a
//     fresh challenge with a fresh match row, so it moves
//     rating again - correctly, because it IS another match.
//
// A rating failure must NEVER roll back a prize:
//   * The hook is best-effort, the same way the hidden-point
//     hook inside applyMatchResult() is: the service wraps
//     the call in try/catch, logs loudly, and the settlement
//     still commits. On Postgres the store runs the rating
//     write behind a SAVEPOINT, so a database error inside
//     the hook rolls back only the rating writes - without
//     the savepoint, a Postgres error would abort the whole
//     settlement transaction and the prize with it.
//   * The price of that guarantee is that a failed rating
//     move is LOST, not retried: there is no outbox, so a
//     challenge whose rating hook failed keeps its prize and
//     its old rating. That is the deliberate trade-off, and
//     the log line is the audit trail.
//
// The hidden point (WS2) moves with the rating, because
// applyMatchResult() is also its only writer - a ranked
// challenge is a real match, so the matchmaking number
// learns from it exactly as it learns from a 1v1. The
// hidden point is never returned by this service: the
// rating hook's return value is dropped, and the challenge
// history / stats below are computed from challenge rows
// and users counters only.
//
// The decided match row is finished: every decided table
// gets status FINISHED + winner_id + finished_at, so it
// appears in RankingService.getMatchHistory() with its
// rating delta instead of lingering WAITING forever (where
// the matchmaking stale-match sweep would eventually cancel
// it). Finishing is a guarded UPDATE, not a rating write,
// so it is authoritative, not best-effort.
//
// ---- ANTI-COLLUSION (v1 HEURISTIC, READ THIS) ----
// Paid joins are refused when the joiner shares a last-known
// IP or user-agent with an already-seated player. There is no
// device-fingerprint column anywhere in the schema, so this is
// an IP + user-agent heuristic, not device identity: a shared
// household / NAT can false-positive, and a second device on
// a second network is not caught. Either side unknown (no
// recorded IP) cannot be compared and is allowed. FairPlay
// checks are reused only in the sense that a challenge match
// is a real match row: its shots are recorded and flaggable
// by FairPlayService exactly like any other match.

// ---- PRIVATE FRIEND CHALLENGE (Wave 6, 2026-12-15) ----
// create({ invitedUserId }) throws a targeted challenge: DUEL
// (paid) or PRACTICE (free) only, size 2, invitee an accepted
// friend of the creator, never the creator. Only the invitee
// may join (NOT_INVITED for everyone else); the challenge is
// hidden from every other player's board and detail read; no
// Global Chat card is posted; the invitee gets a
// CHALLENGE_INVITED notification and the challenge appears in
// their MY CHALLENGES before they join. Everything else is
// the open-challenge machinery unchanged: the creator's fee
// escrows at create, the invitee's at join, the 10-minute
// expiry sweep refunds an unanswered invite, the creator may
// cancel, the invitee may decline (refund + CANCELLED), and
// settlement / no-show / rating are the duel paths. Partner,
// tier-lock, level-tier and same-device guards apply exactly
// as open; partner / tier-lock / level-tier are also checked
// against the invitee at create, before escrow, so a creator
// never locks a fee for a table the invitee cannot enter.
// One open private challenge per pair (either direction).
// Migration 067 adds challenges.invited_user_id; NULL is an
// open challenge, which is every pre-Wave-6 row.
//
// ---- THE VENUE (2 Jan 2027, owner) ----
// create({ venueId }) says at which of the sixteen tables the
// challenge is played (ChallengeVenue.js, migration 089). For USDT
// it's the venue that costs exactly the entry, a free one may be
// played at any. It's copied to every match of the challenge, so
// both players, a reconnect and a watcher see the same table, and a
// rematch keeps it. A look only: no fee, escrow or payout reads it.
//
// ---- NOTIFICATIONS (plan P5, 2026-12-13) ----
// A successful join notifies the creator (CHALLENGE_JOINED)
// and a start notifies every seated player
// (CHALLENGE_STARTING), through an injected NotificationService
// (see the constructor). The notifications are created after
// the challenge transaction commits and are best-effort: a
// failure there is logged and never rolls back the join or the
// start. When no service is injected, nothing is notified.

import pool from "../config/database.js";
import {
    CATEGORIES,
    BRACKET_SIZES,
    MAX_OPEN_CHALLENGES_PER_PLAYER,
    CHALLENGE_EXPIRY_MS,
    NO_SHOW_MS,
    tierForEntryFeeUnits,
    tierForRating,
    tierLockAllows,
    isAllowedChallengeFee,
    minPlayersToStart,
    grossPotUnits,
    winnerPayoutUnits,
    kingStreakBonusUnits,
    kingPayoutUnits,
    noShowOutcome,
    seedBracket
} from "../../src/challenges/ChallengeRules.js";
import {
    venueFitsEntry, venueOfChallenge
} from "../../src/challenges/ChallengeVenue.js";
import EloSystem from "../../src/ranking/EloSystem.js";
import XpSystem from "../../src/ranking/XpSystem.js";
import MatchService from "./MatchService.js";
import BonusWalletService from "./BonusWalletService.js";
// Affiliate tracking (plan §7, Wave 6): entry wager at lockFee,
// rake at settleToWinner, first_match on a decided table - all
// SAVEPOINT-guarded in the Postgres store, never blocking money.
import AffiliateService from "./AffiliateService.js";
import RankingService from "./RankingService.js";
import {
    NOTIFICATION_KINDS,
    inviteDedupeKey,
    joinDedupeKey,
    startDedupeKey
} from "./NotificationService.js";
import { announceNotification } from "../net/notificationNotifier.js";
// Co-founder decision #6: the platform fee is admin-changeable;
// the Postgres store reads the configured value inside the
// settlement transaction (default 1000 bps = the decided 10%).
import {
    readPlatformFeeBps,
    readLevelTierConfig
} from "./PlatformConfigService.js";
// Level tiers (#3/#5): join guard, inert while the config
// is disabled / cutoffs null (Sir's numbers). See
// shared/tiers/playerTier.js.
import {
    DEFAULT_LEVEL_TIER_CONFIG,
    cloneLevelTierConfig,
    isLevelTierConfigActive,
    matchEligibility
} from "../../shared/tiers/playerTier.js";

export const LEDGER_CHALLENGE_ENTRY = "CHALLENGE_ENTRY";
export const LEDGER_CHALLENGE_REFUND = "CHALLENGE_REFUND";
export const LEDGER_CHALLENGE_WIN = "CHALLENGE_WIN";
export const LEDGER_CHALLENGE_STREAK = "CHALLENGE_STREAK";

export const CHALLENGE_REASONS = Object.freeze({
    NOT_FOUND: "NOT_FOUND",
    BAD_CATEGORY: "BAD_CATEGORY",
    BAD_SIZE: "BAD_SIZE",
    BAD_FEE: "BAD_FEE",
    // Not one of the sixteen venues, or a venue that costs
    // something else than this challenge.
    BAD_VENUE: "BAD_VENUE",
    TIER_LOCK: "TIER_LOCK",
    LEVEL_WINDOW: "LEVEL_WINDOW",
    TIER_BLOCKED: "TIER_BLOCKED",
    TOO_MANY_OPEN: "TOO_MANY_OPEN",
    NOT_OPEN: "NOT_OPEN",
    FULL: "FULL",
    ALREADY_JOINED: "ALREADY_JOINED",
    INSUFFICIENT_FUNDS: "INSUFFICIENT_FUNDS",
    SAME_DEVICE: "SAME_DEVICE",
    NOT_CREATOR: "NOT_CREATOR",
    NOT_PARTICIPANT: "NOT_PARTICIPANT",
    NOT_STARTED: "NOT_STARTED",
    NOT_READY: "NOT_READY",
    ALREADY_STARTED: "ALREADY_STARTED",
    NOT_ENOUGH_PLAYERS: "NOT_ENOUGH_PLAYERS",
    NOT_COMPLETED: "NOT_COMPLETED",
    START_FAILED: "START_FAILED",
    NO_SHOW_NOT_DUE: "NO_SHOW_NOT_DUE",
    // Partner ("influencer") accounts never enter paid
    // challenges against real players (plan §8).
    PARTNER_ACCOUNT: "PARTNER_ACCOUNT",
    // Private friend challenge (Wave 6).
    NOT_INVITED: "NOT_INVITED",
    NOT_FRIENDS: "NOT_FRIENDS",
    BAD_INVITEE: "BAD_INVITEE",
    PRIVATE_CATEGORY: "PRIVATE_CATEGORY",
    PRIVATE_PENDING: "PRIVATE_PENDING",
    NOT_INVITEE: "NOT_INVITEE",
    // Engine result replay naming a different winner than
    // the finished match row already recorded (P0-1).
    RESULT_CONFLICT: "RESULT_CONFLICT"
});

const fail = (reason, extra = {}) => ({ ok: false, reason, ...extra });

// ============================================================
// MEMORY STORE - the test double (and the demo path)
// ============================================================

export class MemoryChallengeStore {

    constructor() {
        this.challenges = new Map();
        this.players = new Map(); // challengeId -> [{...}]
        this.wallets = new Map(); // userId -> {available, locked, rating, lastIp, lastUserAgent}
        this.escrows = []; // {id, challengeId, userId, amount, status}
        this.ledger = []; // {userId, type, amount, balanceBefore, balanceAfter, referenceId}
        // platform_fees twin (069): one row per settlement,
        // keyed by the winner's escrow id, exactly as the
        // Postgres store inserts it - see settleToWinner.
        this.platformFees = [];
        this.matches = new Map();
        // Rating already applied, by match id - the memory
        // side of the exactly-once guard (the Postgres side
        // reads match_players.rating_after instead). A rematch
        // is a new match row, so it gets its own entry.
        this.appliedRatings = new Set();
        // Admin-configured platform fee (decision #6); the
        // memory twin of platform_settings. Default = 10%.
        this.platformFeeBps = 1000;
        // Level-tier config twin; disabled/null by default.
        this.levelTierConfig = cloneLevelTierConfig(
            DEFAULT_LEVEL_TIER_CONFIG);
        // Accepted friendships (Wave 6 private invites): a set
        // of "a|b" with a < b, the memory twin of the
        // friendships table's ACCEPTED rows.
        this.friendships = new Set();
        this._seq = 0;
        // Monotonic stamp clock (see _stamp): the database
        // stamps now() per statement at microsecond
        // resolution, so two creates never share a stamp.
        // Date.now() has millisecond resolution and a fast
        // test double creates several challenges inside one
        // millisecond - without this, the newest-first sort
        // cannot tell them apart and silently returns
        // insertion order.
        this._lastStampMs = 0;
    }

    _stamp() {
        let ms = Date.now();
        if (ms <= this._lastStampMs) ms = this._lastStampMs + 1;
        this._lastStampMs = ms;
        return new Date(ms).toISOString();
    }

    seedPlayer(userId, {
        available = 0,
        bonus = 0,
        rating = 1000,
        lastIp = null,
        lastUserAgent = null,
        wins = 0,
        losses = 0,
        matchesPlayed = 0,
        currentStreak = 0,
        bestStreak = 0,
        totalWinnings = 0,
        highestStake = 0,
        exp = 0,
        level = null,
        accountType = "player"
    } = {}) {
        this.wallets.set(userId, {
            available, locked: 0, bonus, bonusLocked: 0,
            rating, lastIp, lastUserAgent,
            wins, losses, matchesPlayed, currentStreak, bestStreak,
            totalWinnings, highestStake, exp, accountType,
            // Server-stored level; derived from exp when a
            // fixture does not pin it (one source, as live).
            level: level === null
                ? XpSystem.levelForXp(exp) : level
        });
    }

    _id(prefix) {
        this._seq += 1;
        return `${prefix}-${this._seq}`;
    }

    // Single-threaded JS has no races, but a failed auto-start
    // mid-join must not leave a half-joined challenge behind,
    // so a failed transaction restores the snapshot.
    async withTransaction(fn) {
        const snap = JSON.stringify({
            challenges: [...this.challenges],
            players: [...this.players],
            wallets: [...this.wallets],
            escrows: this.escrows,
            ledger: this.ledger,
            matches: [...this.matches],
            // A Set does not survive JSON - it serialises as
            // {} - so the guard set travels as an array and is
            // rebuilt on restore, or a rolled-back transaction
            // would silently lose the exactly-once record.
            appliedRatings: [...this.appliedRatings],
            levelTierConfig: this.levelTierConfig,
            friendships: [...this.friendships]
        });
        try {
            return await fn(this);
        } catch (error) {
            const s = JSON.parse(snap);
            this.challenges = new Map(s.challenges);
            this.players = new Map(s.players);
            this.wallets = new Map(s.wallets);
            this.escrows = s.escrows;
            this.ledger = s.ledger;
            this.matches = new Map(s.matches);
            this.appliedRatings = new Set(s.appliedRatings || []);
            if (s.levelTierConfig) {
                this.levelTierConfig = s.levelTierConfig;
            }
            this.friendships = new Set(s.friendships || []);
            throw error;
        }
    }

    async getPlayer(_tx, userId) {
        const w = this.wallets.get(userId);
        if (!w) return null;
        return { id: userId, rating: w.rating, level: w.level,
            available: w.available,
            locked: w.locked, bonus: w.bonus || 0,
            bonusLocked: w.bonusLocked || 0,
            lastIp: w.lastIp, lastUserAgent: w.lastUserAgent,
            accountType: w.accountType || "player" };
    }

    async getLevelTierConfig(_tx) {
        return cloneLevelTierConfig(this.levelTierConfig);
    }

    // Test/demo seeding for the friendship twin above.
    seedFriendship(a, b) {
        this.friendships.add([a, b].sort().join("|"));
    }

    async areFriends(_tx, a, b) {
        if (!a || !b || a === b) return false;
        return this.friendships.has([a, b].sort().join("|"));
    }

    // One open private challenge per pair, either direction.
    async hasOpenPrivateBetween(_tx, a, b) {
        for (const c of this.challenges.values()) {
            if (c.status !== "OPEN" || !c.invited_user_id) continue;
            if ((c.creator_id === a && c.invited_user_id === b) ||
                (c.creator_id === b && c.invited_user_id === a)) {
                return true;
            }
        }
        return false;
    }

    async updateLastSeen(_tx, userId, { ipAddress, userAgent }) {
        const w = this.wallets.get(userId);
        if (!w) return;
        if (ipAddress) w.lastIp = ipAddress;
        if (userAgent) w.lastUserAgent = userAgent;
    }

    async getChallenge(_tx, id) {
        return this.challenges.get(id) || null;
    }

    async getChallengeForUpdate(tx, id) {
        return this.getChallenge(tx, id);
    }

    async insertChallenge(_tx, data) {
        // The database defaults created_at / updated_at to
        // now(); the double must stamp them too, or the
        // newest-first history sort compares undefined and
        // silently returns insertion order. The stamp is
        // monotonic (see _stamp), because several creates can
        // fall inside one wall-clock millisecond.
        const stamp = this._stamp();
        const row = { id: this._id("ch"), created_at: stamp,
            updated_at: stamp, ...data };
        this.challenges.set(row.id, row);
        this.players.set(row.id, []);
        return row;
    }

    async updateChallenge(_tx, id, patch) {
        const row = this.challenges.get(id);
        if (!row) return null;
        Object.assign(row, patch,
            { updated_at: this._stamp() });
        return row;
    }

    async getPlayers(_tx, challengeId) {
        return [...(this.players.get(challengeId) || [])];
    }

    async insertPlayer(_tx, challengeId, userId, seat) {
        const row = { id: this._id("cp"), challengeId, userId, seat,
            status: "JOINED", enteredAt: null };
        this.players.get(challengeId).push(row);
        return row;
    }

    async setPlayerStatus(_tx, challengeId, userId, status, enteredAt = null) {
        const row = (this.players.get(challengeId) || [])
            .find((p) => p.userId === userId);
        if (!row) return null;
        row.status = status;
        if (enteredAt) row.enteredAt = enteredAt;
        return row;
    }

    async removePlayer(_tx, challengeId, userId) {
        const list = this.players.get(challengeId) || [];
        this.players.set(challengeId,
            list.filter((p) => p.userId !== userId));
    }

    async getEscrows(_tx, challengeId) {
        return this.escrows.filter((e) => e.challengeId === challengeId);
    }

    async getPlatformFeeBps(_tx) {
        return this.platformFeeBps;
    }

    async lockFee(_tx, userId, amount, challengeId) {
        const w = this.wallets.get(userId);
        if (!w) throw Object.assign(new Error("No wallet."), { code: "NO_WALLET" });
        // Step414: bonus-first split, parts on the escrow.
        const split = BonusWalletService.splitForStake(
            { cash: w.available, bonus: w.bonus || 0 }, amount);
        if (!split.ok) {
            throw Object.assign(new Error("Insufficient funds."),
                { code: "INSUFFICIENT_FUNDS" });
        }
        const before = w.available;
        const bonusBefore = w.bonus || 0;
        w.available -= split.cashPart;
        w.locked += split.cashPart;
        w.bonus = bonusBefore - split.bonusPart;
        w.bonusLocked = (w.bonusLocked || 0) + split.bonusPart;
        this.ledger.push({ userId, type: LEDGER_CHALLENGE_ENTRY,
            amount: split.cashPart, balanceBefore: before,
            balanceAfter: w.available, referenceId: challengeId,
            accountType: "CASH" });
        if (split.bonusPart > 0) {
            this.ledger.push({ userId, type: LEDGER_CHALLENGE_ENTRY,
                amount: split.bonusPart, balanceBefore: bonusBefore,
                balanceAfter: w.bonus, referenceId: challengeId,
                accountType: "BONUS" });
        }
        const escrow = { id: this._id("esc"), challengeId, userId,
            amount, cashPart: split.cashPart,
            bonusPart: split.bonusPart, status: "LOCKED" };
        this.escrows.push(escrow);
        return escrow;
    }

    async refundEscrow(_tx, escrow) {
        const w = this.wallets.get(escrow.userId);
        if (!w || escrow.status !== "LOCKED") return;
        const parts = BonusWalletService.escrowParts(escrow);
        const before = w.available;
        const bonusBefore = w.bonus || 0;
        w.locked -= parts.cashPart;
        w.available += parts.cashPart;
        w.bonusLocked = (w.bonusLocked || 0) - parts.bonusPart;
        w.bonus = bonusBefore + parts.bonusPart;
        escrow.status = "REFUNDED";
        this.ledger.push({ userId: escrow.userId,
            type: LEDGER_CHALLENGE_REFUND, amount: parts.cashPart,
            balanceBefore: before, balanceAfter: w.available,
            referenceId: escrow.challengeId, accountType: "CASH" });
        if (parts.bonusPart > 0) {
            this.ledger.push({ userId: escrow.userId,
                type: LEDGER_CHALLENGE_REFUND,
                amount: parts.bonusPart,
                balanceBefore: bonusBefore, balanceAfter: w.bonus,
                referenceId: escrow.challengeId,
                accountType: "BONUS" });
        }
    }

    async settleToWinner(_tx, challengeId, winnerId, netPayout, streakBonus) {
        const locked = this.escrows.filter((e) =>
            e.challengeId === challengeId && e.status === "LOCKED");
        const gross = locked.reduce((s, e) => s + e.amount, 0);
        if (netPayout + streakBonus > gross) {
            throw new Error("Payout exceeds the escrowed pot.");
        }
        for (const e of locked) e.status = "SETTLED";
        const w = this.wallets.get(winnerId);
        if (!w) throw Object.assign(new Error("No wallet."), { code: "NO_WALLET" });
        const before = w.available;
        const bonusBefore = w.bonus || 0;
        // Step414: own stake parts return to own accounts,
        // profit (incl. streak bonus) to cash.
        const own = locked.find((e) => e.userId === winnerId);
        const ownParts = own
            ? BonusWalletService.escrowParts(own)
            : { cashPart: 0, bonusPart: 0 };
        const credit = BonusWalletService.settlePayout(
            ownParts, netPayout + streakBonus);
        w.available += credit.cashCredit;
        w.bonus = bonusBefore + credit.bonusCredit;
        w.locked -= ownParts.cashPart;
        w.bonusLocked = (w.bonusLocked || 0) - ownParts.bonusPart;
        for (const e of locked) {
            if (e.userId === winnerId) continue;
            const lw = this.wallets.get(e.userId);
            if (lw) {
                const p = BonusWalletService.escrowParts(e);
                lw.locked -= p.cashPart;
                lw.bonusLocked = (lw.bonusLocked || 0) - p.bonusPart;
            }
        }
        this.ledger.push({ userId: winnerId, type: LEDGER_CHALLENGE_WIN,
            amount: credit.cashCredit, balanceBefore: before,
            balanceAfter: w.available, referenceId: challengeId,
            accountType: "CASH" });
        if (credit.bonusCredit > 0) {
            this.ledger.push({ userId: winnerId,
                type: LEDGER_CHALLENGE_WIN,
                amount: credit.bonusCredit,
                balanceBefore: bonusBefore, balanceAfter: w.bonus,
                referenceId: challengeId, accountType: "BONUS" });
        }
        if (streakBonus > 0) {
            this.ledger.push({ userId: winnerId,
                type: LEDGER_CHALLENGE_STREAK, amount: streakBonus,
                balanceBefore: w.available,
                balanceAfter: w.available, referenceId: challengeId });
        }
        // platform_fees twin (069): the retained fee, exactly
        // gross - payout - streak bonus (0 when the bonus
        // handed the whole fee back - the row is still
        // written, so every paid settlement is accounted).
        // Keyed by the winner's escrow id, one per
        // settlement: King defences under one challenge id
        // each get their own row, and a replay cannot
        // double-record. feeBps is the EFFECTIVE rate
        // (retained / gross), so the streak-bonus zero case
        // reads 0, not the nominal configured rate.
        if (gross > 0 && locked.length > 0) {
            const retained = gross - netPayout - streakBonus;
            const sourceId = (own ||
                [...locked].sort((a, b) =>
                    String(a.id).localeCompare(String(b.id)))[0]).id;
            if (!this.platformFees.some((f) =>
                f.sourceKind === "CHALLENGE" &&
                f.sourceId === sourceId)) {
                this.platformFees.push({
                    sourceKind: "CHALLENGE", sourceId, challengeId,
                    grossUnits: gross, feeUnits: retained,
                    feeBps: Math.round(retained * 10000 / gross)
                });
            }
        }
    }

    async createMatch(_tx, { challengeId, nodeId, playerIds,
        venueId = null }) {
        const id = this._id("match");
        this.matches.set(id, { id, challengeId, nodeId, venueId,
            playerIds: [...playerIds], status: "WAITING",
            winnerId: null, lastActivityAt: null,
            leftAtByUser: {} });
        return { id };
    }

    // P0-1: one match row by id, seats included - the engine
    // result path re-derives challenge/node/seats from it.
    async getMatchById(_tx, matchId) {
        const m = this.matches.get(matchId);
        return m ? { ...m, playerIds: [...m.playerIds] } : null;
    }

    async lockMatch(tx, matchId) {
        return this.getMatchById(tx, matchId);
    }

    async listChallengeMatches(_tx, challengeId) {
        return [...this.matches.values()]
            .filter((m) => m.challengeId === challengeId)
            .map((m) => ({ ...m, playerIds: [...m.playerIds] }));
    }

    async listActive(_tx) {
        return [...this.challenges.values()]
            .filter((c) => c.status === "IN_PROGRESS" ||
                c.status === "PLAYING");
    }

    // A fresh pairing (next bracket round) starts un-entered:
    // last round's ENTERED must not count as presence here.
    async resetPlayerEntered(_tx, challengeId, userId) {
        const row = (this.players.get(challengeId) || [])
            .find((pl) => pl.userId === userId);
        if (!row) return null;
        row.status = "JOINED";
        row.enteredAt = null;
        return row;
    }

    async getMatchForNode(_tx, challengeId, nodeId) {
        for (const m of this.matches.values()) {
            if (m.challengeId === challengeId && m.nodeId === nodeId) {
                return { id: m.id };
            }
        }
        return null;
    }

    // ---- rating movement (plan P4) ----
    //
    // The memory twin of RankingService.applyMatchResult():
    // the same Elo exchange, the same XP award, the same
    // counters - but computed here, because there is no pg
    // client and no match_players table to delegate to. The
    // hidden point is deliberately NOT moved here: the memory
    // store has no skill table, and the hidden point is a
    // Postgres-side concern; the Postgres store moves it
    // through the real applyMatchResult() call.
    async applyChallengeRating(_tx, {
        matchId, winnerId, loserId, entryFeeUnits = 0,
        winnerPayoutUnits: payout = 0
    } = {}) {
        if (!matchId || !winnerId || !loserId) {
            throw new Error(
                "applyChallengeRating requires a matchId and " +
                "both player ids.");
        }
        if (winnerId === loserId) {
            throw new Error(
                "A match cannot be won and lost by the same player.");
        }
        if (this.appliedRatings.has(matchId)) {
            return { applied: false, reason: "ALREADY_APPLIED",
                matchId };
        }
        const winner = this.wallets.get(winnerId);
        const loser = this.wallets.get(loserId);
        if (!winner || !loser) {
            throw new Error(
                `applyChallengeRating: match ${matchId} references ` +
                "a user that does not exist.");
        }
        const swing = EloSystem.exchange(winner.rating, loser.rating);
        const stake = Number(entryFeeUnits) || 0;
        const winnerXp = XpSystem.awardFor({
            won: true, entryFeeUnits: stake });
        const loserXp = XpSystem.awardFor({
            won: false, entryFeeUnits: stake });
        const apply = (w, won, after, xpAward, winnings) => {
            w.rating = after;
            w.exp = Number(w.exp || 0) + xpAward;
            if (won) { w.wins += 1; } else { w.losses += 1; }
            w.matchesPlayed += 1;
            w.currentStreak = won ? w.currentStreak + 1 : 0;
            w.bestStreak = Math.max(w.bestStreak, w.currentStreak);
            w.totalWinnings += Math.max(0, Math.trunc(winnings));
            w.highestStake = Math.max(w.highestStake,
                Math.max(0, Math.trunc(stake)));
        };
        apply(winner, true, swing.winner.after, winnerXp, payout);
        apply(loser, false, swing.loser.after, loserXp, 0);
        this.appliedRatings.add(matchId);
        return { applied: true, matchId,
            winner: { userId: winnerId,
                ratingBefore: swing.winner.before,
                ratingAfter: swing.winner.after,
                ratingDelta: swing.winner.delta },
            loser: { userId: loserId,
                ratingBefore: swing.loser.before,
                ratingAfter: swing.loser.after,
                ratingDelta: swing.loser.delta } };
    }

    // Lifetime winnings for a prize with no decided match
    // behind it (bracket champion paid after a forfeit/bye
    // completion, plan §1 2026-12-15). Memory twin of
    // RankingService.recordPrizeWinnings(): winnings only.
    async recordPrizeWinnings(_tx, userId, amountUnits) {
        const amount = Math.trunc(Number(amountUnits) || 0);
        const w = this.wallets.get(userId);
        if (!w || amount <= 0) return false;
        w.totalWinnings += amount;
        return true;
    }

    // Affiliate tracking is a Postgres-side ledger (plan §7,
    // Wave 6); the memory store has no referrals table and
    // its ids are not UUIDs, so this is a deliberate no-op -
    // same shape as updateLastSeen above.
    async recordAffiliateFirstMatch() {
        return 0;
    }

    // A decided table stops being a playable table. The
    // memory match is a plain object, so this is a field
    // write; the Postgres side is a guarded UPDATE.
    async finishChallengeMatch(_tx, matchId, winnerId) {
        const m = this.matches.get(matchId);
        if (!m || m.status === "FINISHED" ||
            m.status === "CANCELLED") return;
        m.status = "FINISHED";
        m.winnerId = winnerId || null;
        m.finishedAt = new Date().toISOString();
    }

    // Completed challenges one player sat at, oldest first -
    // the rows getChallengeStats() counts from. A King reign
    // or a bracket cup is ONE row here: its intermediate
    // defences / round wins are matches, not challenges, and
    // they are counted in the users counters instead (see the
    // service header).
    async listCompletedForUser(_tx, userId) {
        const rows = [];
        for (const [cid, list] of this.players) {
            if (!list.some((p) => p.userId === userId)) continue;
            const c = this.challenges.get(cid);
            if (!c || c.status !== "COMPLETED") continue;
            rows.push({ id: c.id, winnerId: c.winner_id || null,
                completedAt: c.completed_at || null,
                createdAt: c.created_at || null });
        }
        rows.sort((a, b) =>
            new Date(a.completedAt || a.createdAt || 0) -
            new Date(b.completedAt || b.createdAt || 0));
        return rows;
    }

    // viewerId: undefined = internal (expiry sweep, every open
    // row); null = anonymous board (open challenges only);
    // a user id = that player's board (open + their private).
    async listOpen(_tx, viewerId = undefined) {
        return [...this.challenges.values()]
            .filter((c) => c.status === "OPEN")
            .filter((c) => viewerId === undefined ||
                !c.invited_user_id ||
                (viewerId !== null &&
                    (c.creator_id === viewerId ||
                        c.invited_user_id === viewerId)))
            // Rows carry created_at (snake_case, like the
            // table); createdAt is undefined on them, and a
            // sort over undefined is a silent no-op - the
            // board used to come back in insertion order.
            .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    }

    async listForUser(_tx, userId) {
        const mine = [];
        for (const [cid, list] of this.players) {
            const c = this.challenges.get(cid);
            // Seated, or the invited player who has not joined
            // yet - the invite is their inbox entry.
            if (list.some((p) => p.userId === userId) ||
                (c && c.invited_user_id === userId)) {
                mine.push(c);
            }
        }
        return mine.filter(Boolean)
            .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    }

    async countOpenForUser(_tx, userId) {
        let n = 0;
        for (const c of this.challenges.values()) {
            if (c.status !== "OPEN") continue;
            if (c.creator_id === userId) { n += 1; continue; }
            const list = this.players.get(c.id) || [];
            if (list.some((p) => p.userId === userId)) n += 1;
        }
        return n;
    }
}

// ============================================================
// POSTGRES STORE - the real one (migration 049)
// ============================================================

const challengeRow = (r) => r ? {
    id: r.id,
    creator_id: r.creator_id,
    category: r.category,
    tier: r.tier,
    entry_fee: Number(r.entry_fee),
    size: r.size,
    status: r.status,
    bracket: r.bracket,
    champion_id: r.champion_id,
    champion_streak: r.champion_streak,
    current_match_id: r.current_match_id,
    table_ready_at: r.table_ready_at,
    expires_at: r.expires_at,
    started_at: r.started_at,
    completed_at: r.completed_at,
    winner_id: r.winner_id,
    invited_user_id: r.invited_user_id || null,
    venue_id: r.venue_id || null,
    created_at: r.created_at,
    updated_at: r.updated_at
} : null;

const playerRow = (r) => r ? {
    id: r.id, challengeId: r.challenge_id, userId: r.user_id,
    seat: r.seat, status: r.status, enteredAt: r.entered_at
} : null;

export class PostgresChallengeStore {

    async withTransaction(fn) {
        const client = await pool.connect();
        try {
            await client.query("BEGIN");
            const result = await fn(client);
            await client.query("COMMIT");
            return result;
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    }

    async getPlayer(tx, userId) {
        const user = await tx.query(
            `SELECT id, rating, level, account_type FROM users
              WHERE id = $1`,
            [userId]);
        if (user.rows.length === 0) return null;
        const wallet = await tx.query(
            `SELECT available_balance, locked_balance,
                    bonus_balance, bonus_locked_balance FROM wallets
             WHERE user_id = $1`, [userId]);
        // Last-known IP / user-agent: the most recent refresh
        // token (AuthService records both on issue). No device
        // fingerprint exists anywhere in the schema; this is
        // the heuristic the anti-collusion check has to work
        // with (see the service header).
        const seen = await tx.query(
            `SELECT ip_address, user_agent FROM refresh_tokens
             WHERE user_id = $1 ORDER BY issued_at DESC LIMIT 1`,
            [userId]);
        return {
            id: user.rows[0].id,
            rating: Number(user.rows[0].rating),
            level: Number(user.rows[0].level),
            available: wallet.rows.length
                ? Number(wallet.rows[0].available_balance) : 0,
            locked: wallet.rows.length
                ? Number(wallet.rows[0].locked_balance) : 0,
            bonus: wallet.rows.length
                ? Number(wallet.rows[0].bonus_balance || 0) : 0,
            bonusLocked: wallet.rows.length
                ? Number(wallet.rows[0].bonus_locked_balance || 0)
                : 0,
            lastIp: seen.rows.length ? seen.rows[0].ip_address : null,
            lastUserAgent: seen.rows.length ? seen.rows[0].user_agent : null,
            accountType: user.rows[0].account_type || "player"
        };
    }

    async updateLastSeen() {
        // Deliberately a no-op: refresh_tokens is auth-owned.
        // The joiner's CURRENT ip / user-agent is compared
        // live in the service; only the OTHER players' stored
        // values are read, via getPlayer().
    }

    async getChallenge(tx, id) {
        const r = await tx.query(
            "SELECT * FROM challenges WHERE id = $1", [id]);
        return challengeRow(r.rows[0] || null);
    }

    async getChallengeForUpdate(tx, id) {
        const r = await tx.query(
            "SELECT * FROM challenges WHERE id = $1 FOR UPDATE", [id]);
        return challengeRow(r.rows[0] || null);
    }

    async insertChallenge(tx, data) {
        const r = await tx.query(
            `INSERT INTO challenges (
                creator_id, category, tier, entry_fee, size, status,
                bracket, champion_id, champion_streak,
                current_match_id, table_ready_at, expires_at,
                started_at, completed_at, winner_id, invited_user_id,
                venue_id
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
             RETURNING *`,
            [data.creator_id, data.category, data.tier, data.entry_fee,
                data.size, data.status, data.bracket || null,
                data.champion_id || null, data.champion_streak || 0,
                data.current_match_id || null, data.table_ready_at || null,
                data.expires_at, data.started_at || null,
                data.completed_at || null, data.winner_id || null,
                data.invited_user_id || null, data.venue_id || null]);
        return challengeRow(r.rows[0]);
    }

    async updateChallenge(tx, id, patch) {
        const sets = [];
        const values = [id];
        for (const [key, value] of Object.entries(patch)) {
            values.push(value);
            sets.push(`${key} = $${values.length}`);
        }
        sets.push("updated_at = NOW()");
        const r = await tx.query(
            `UPDATE challenges SET ${sets.join(", ")} WHERE id = $1
             RETURNING *`, values);
        return challengeRow(r.rows[0] || null);
    }

    async getPlayers(tx, challengeId) {
        const r = await tx.query(
            `SELECT * FROM challenge_players WHERE challenge_id = $1
             ORDER BY seat ASC`, [challengeId]);
        return r.rows.map(playerRow);
    }

    async insertPlayer(tx, challengeId, userId, seat) {
        const r = await tx.query(
            `INSERT INTO challenge_players
                (challenge_id, user_id, seat)
             VALUES ($1, $2, $3) RETURNING *`,
            [challengeId, userId, seat]);
        return playerRow(r.rows[0]);
    }

    async setPlayerStatus(tx, challengeId, userId, status, enteredAt = null) {
        const r = await tx.query(
            `UPDATE challenge_players SET status = $3,
                entered_at = COALESCE($4, entered_at)
             WHERE challenge_id = $1 AND user_id = $2 RETURNING *`,
            [challengeId, userId, status, enteredAt]);
        return playerRow(r.rows[0] || null);
    }

    async removePlayer(tx, challengeId, userId) {
        await tx.query(
            `DELETE FROM challenge_players
             WHERE challenge_id = $1 AND user_id = $2`,
            [challengeId, userId]);
    }

    async getEscrows(tx, challengeId) {
        const r = await tx.query(
            `SELECT * FROM escrows WHERE challenge_id = $1`,
            [challengeId]);
        return r.rows.map((e) => ({
            id: e.id, challengeId: e.challenge_id, userId: e.user_id,
            amount: Number(e.amount), status: e.status,
            cashPart: BonusWalletService.escrowParts(e).cashPart,
            bonusPart: BonusWalletService.escrowParts(e).bonusPart
        }));
    }

    async getPlatformFeeBps(tx) {
        return readPlatformFeeBps(tx);
    }

    async getLevelTierConfig(tx) {
        return readLevelTierConfig(tx);
    }

    // Accepted friendship, the FriendshipService.areFriends
    // question asked inside the challenge transaction (that
    // helper takes a db handle; here tx IS the client).
    async areFriends(tx, a, b) {
        if (!a || !b || a === b) return false;
        const r = await tx.query(
            `SELECT 1 FROM friendships
             WHERE status = 'ACCEPTED'
               AND LEAST(requester_id, addressee_id) =
                   LEAST($1::uuid, $2::uuid)
               AND GREATEST(requester_id, addressee_id) =
                   GREATEST($1::uuid, $2::uuid)
             LIMIT 1`, [a, b]);
        return r.rows.length > 0;
    }

    async hasOpenPrivateBetween(tx, a, b) {
        const r = await tx.query(
            `SELECT 1 FROM challenges
             WHERE status = 'OPEN' AND invited_user_id IS NOT NULL
               AND ((creator_id = $1 AND invited_user_id = $2)
                 OR (creator_id = $2 AND invited_user_id = $1))
             LIMIT 1`, [a, b]);
        return r.rows.length > 0;
    }

    async lockFee(tx, userId, amount, challengeId) {
        const wallet = await tx.query(
            `SELECT available_balance, locked_balance,
                    bonus_balance, bonus_locked_balance FROM wallets
             WHERE user_id = $1 FOR UPDATE`, [userId]);
        if (wallet.rows.length === 0) {
            throw Object.assign(new Error("No wallet."),
                { code: "NO_WALLET" });
        }
        const available = Number(wallet.rows[0].available_balance);
        const locked = Number(wallet.rows[0].locked_balance);
        const { bonus, bonusLocked } =
            BonusWalletService.walletBonus(wallet.rows[0]);
        const split = BonusWalletService.splitForStake(
            { cash: available, bonus }, amount);
        if (!split.ok) {
            throw Object.assign(new Error("Insufficient funds."),
                { code: "INSUFFICIENT_FUNDS" });
        }
        const newAvailable = available - split.cashPart;
        const newLocked = locked + split.cashPart;
        const newBonus = bonus - split.bonusPart;
        await tx.query(
            `UPDATE wallets SET available_balance = $1,
                locked_balance = $2, bonus_balance = $3,
                bonus_locked_balance = $4, updated_at = NOW()
             WHERE user_id = $5`,
            [newAvailable, newLocked, newBonus,
                bonusLocked + split.bonusPart, userId]);
        await tx.query(
            `INSERT INTO wallet_transactions (
                user_id, type, amount, balance_before, balance_after,
                reference_id, description
             ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [userId, LEDGER_CHALLENGE_ENTRY, split.cashPart,
                available, newAvailable, challengeId,
                "Challenge entry fee locked."]);
        if (split.bonusPart > 0) {
            await BonusWalletService.insertBonusLedger(tx, {
                userId, type: LEDGER_CHALLENGE_ENTRY,
                amount: split.bonusPart, before: bonus,
                after: newBonus, referenceId: challengeId,
                description: "Challenge bonus stake locked." });
        }
        const r = await tx.query(
            `INSERT INTO escrows (
                match_id, tournament_id, challenge_id, user_id,
                amount, cash_amount, bonus_amount, status
             ) VALUES (NULL, NULL, $1, $2, $3, $4, $5, 'LOCKED')
             RETURNING *`,
            [challengeId, userId, amount, split.cashPart,
                split.bonusPart]);
        // Affiliate tracking (plan §7, Wave 6): the entry fee
        // is the wager, recorded when it locks - creator at
        // create, joiner at join, champion's fresh fee at each
        // King defence all pass through here, so this one hook
        // covers every challenge entry. Reference is the
        // escrow id, NOT the challenge id: a King challenge
        // locks many fees under one challenge id and each
        // defence is its own wager. SAVEPOINT-guarded - a
        // tracking fault never blocks the entry. Gross entry
        // volume: a later refund (cancel/expire/void) does not
        // un-record it, exactly as the CHALLENGE_ENTRY ledger
        // row stands beside its CHALLENGE_REFUND; rake below
        // is the net-retained figure.
        await AffiliateService.recordAffiliateEventGuarded(tx, {
            inTransaction: true,
            referredUserId: userId,
            kind: "wager",
            amountUnits: amount,
            referenceId: r.rows[0].id
        });
        return { id: r.rows[0].id, challengeId, userId, amount,
            cashPart: split.cashPart, bonusPart: split.bonusPart,
            status: "LOCKED" };
    }

    async refundEscrow(tx, escrow) {
        if (escrow.status !== "LOCKED") return;
        const parts = BonusWalletService.escrowParts(escrow);
        const wallet = await tx.query(
            `SELECT available_balance, locked_balance,
                    bonus_balance, bonus_locked_balance FROM wallets
             WHERE user_id = $1 FOR UPDATE`, [escrow.userId]);
        if (wallet.rows.length === 0) return;
        const available = Number(wallet.rows[0].available_balance);
        const locked = Number(wallet.rows[0].locked_balance);
        const { bonus, bonusLocked } =
            BonusWalletService.walletBonus(wallet.rows[0]);
        await tx.query(
            `UPDATE wallets SET available_balance = $1,
                locked_balance = $2, bonus_balance = $3,
                bonus_locked_balance = $4, updated_at = NOW()
             WHERE user_id = $5`,
            [available + parts.cashPart, locked - parts.cashPart,
                bonus + parts.bonusPart,
                bonusLocked - parts.bonusPart, escrow.userId]);
        await tx.query(
            `UPDATE escrows SET status = 'REFUNDED' WHERE id = $1`,
            [escrow.id]);
        await tx.query(
            `INSERT INTO wallet_transactions (
                user_id, type, amount, balance_before, balance_after,
                reference_id, description
             ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [escrow.userId, LEDGER_CHALLENGE_REFUND, parts.cashPart,
                available, available + parts.cashPart,
                escrow.challengeId, "Challenge entry fee refunded."]);
        if (parts.bonusPart > 0) {
            await BonusWalletService.insertBonusLedger(tx, {
                userId: escrow.userId, type: LEDGER_CHALLENGE_REFUND,
                amount: parts.bonusPart, before: bonus,
                after: bonus + parts.bonusPart,
                referenceId: escrow.challengeId,
                description:
                    "Challenge bonus stake returned to bonus." });
        }
    }

    async settleToWinner(tx, challengeId, winnerId, netPayout, streakBonus) {
        const locked = await tx.query(
            `SELECT * FROM escrows WHERE challenge_id = $1
             AND status = 'LOCKED' FOR UPDATE`, [challengeId]);
        const gross = locked.rows
            .reduce((s, e) => s + Number(e.amount), 0);
        if (netPayout + streakBonus > gross) {
            throw new Error("Payout exceeds the escrowed pot.");
        }
        // Lock the winner's wallet row FIRST, before any loser's
        // wallet row is written: the losers' locked-balance drops
        // below must never run while the winner's row is still
        // unlocked (WalletLock B6 — a concurrent settlement could
        // otherwise read the winner's row between the two writes).
        const wallet = await tx.query(
            `SELECT available_balance, locked_balance,
                    bonus_balance, bonus_locked_balance FROM wallets
             WHERE user_id = $1 FOR UPDATE`, [winnerId]);
        if (wallet.rows.length === 0) {
            throw Object.assign(new Error("No wallet."),
                { code: "NO_WALLET" });
        }
        for (const e of locked.rows) {
            await tx.query(
                `UPDATE escrows SET status = 'SETTLED',
                    released_amount = amount WHERE id = $1`, [e.id]);
            // Losers' locked balances drop by their fee; the
            // money reaches the winner once, below.
            if (e.user_id !== winnerId) {
                const p = BonusWalletService.escrowParts(e);
                await tx.query(
                    `UPDATE wallets SET
                        locked_balance = locked_balance - $2,
                        bonus_locked_balance =
                            bonus_locked_balance - $3
                     WHERE user_id = $1`,
                    [e.user_id, p.cashPart, p.bonusPart]);
                await BonusWalletService.consumeBonusGrants(
                    tx, e.user_id, p.bonusPart);
            }
        }
        const available = Number(wallet.rows[0].available_balance);
        const lockedBal = Number(wallet.rows[0].locked_balance);
        const { bonus, bonusLocked } =
            BonusWalletService.walletBonus(wallet.rows[0]);
        const own = locked.rows.find((e) => e.user_id === winnerId);
        const ownParts = own
            ? BonusWalletService.escrowParts(own)
            : { cashPart: 0, bonusPart: 0 };
        const credit = BonusWalletService.settlePayout(
            ownParts, netPayout + streakBonus);
        const after = available + credit.cashCredit;
        const bonusAfter = bonus + credit.bonusCredit;
        await tx.query(
            `UPDATE wallets SET available_balance = $1,
                locked_balance = $2, bonus_balance = $3,
                bonus_locked_balance = $4, updated_at = NOW()
             WHERE user_id = $5`,
            [after, lockedBal - ownParts.cashPart, bonusAfter,
                bonusLocked - ownParts.bonusPart, winnerId]);
        await BonusWalletService.consumeBonusGrants(
            tx, winnerId, credit.consumedBonus);
        await tx.query(
            `INSERT INTO wallet_transactions (
                user_id, type, amount, balance_before, balance_after,
                reference_id, description
             ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [winnerId, LEDGER_CHALLENGE_WIN, credit.cashCredit,
                available, after, challengeId,
                "Challenge win payout."]);
        if (credit.bonusCredit > 0) {
            await BonusWalletService.insertBonusLedger(tx, {
                userId: winnerId, type: LEDGER_CHALLENGE_WIN,
                amount: credit.bonusCredit, before: bonus,
                after: bonusAfter, referenceId: challengeId,
                description:
                    "Challenge bonus stake returned to bonus." });
        }
        if (streakBonus > 0) {
            await tx.query(
                `INSERT INTO wallet_transactions (
                    user_id, type, amount, balance_before,
                    balance_after, reference_id, description
                 ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                [winnerId, LEDGER_CHALLENGE_STREAK, streakBonus, after,
                    after, challengeId, "King of the Table streak bonus."]);
        }
        // Platform fee accounting (069, Wave 6 follow-up):
        // the retained fee - gross escrowed minus payout
        // minus streak bonus - leaves the player ledger
        // here, so it lands in platform_fees in the same
        // transaction, exactly as MATCH (MatchSettlement-
        // Service) and TOURNAMENT (TournamentService) record
        // theirs. Until 069 the source_kind CHECK refused
        // CHALLENGE rows and this money left unrecorded.
        // The row is written even when the retained fee is
        // 0 (streak-2+ King bonus hands the whole fee back):
        // every paid settlement is accounted, and the zero
        // row is what reconciles against the zero affiliate
        // rake below. A gross of 0 (no pot) writes nothing,
        // matching the free-tournament / free-match shape.
        //
        // source_id is the WINNER's escrow id, not the
        // challenge id: a King challenge settles many pots
        // under one challenge id, and the UNIQUE
        // (source_kind, source_id) index would collapse
        // every defence after the first into a DO NOTHING -
        // the same collapse the affiliate references avoid
        // by keying on escrow ids (see lockFee). One settle
        // consumes one escrow per player, so the winner's
        // escrow names this settlement uniquely and joins
        // back to its challenge through escrows.challenge_id.
        // Idempotent twice over: a replayed settle finds no
        // LOCKED escrows (gross 0, payout refused above), and
        // a repeated insert conflicts and does nothing.
        //
        // fee_bps is the EFFECTIVE rate, retained / gross:
        // settleToWinner is handed amounts, not the
        // configured rate (the caller read it to compute the
        // payout), and re-reading config here could name a
        // rate that changed after the payout was computed.
        // The effective rate always describes this row - in
        // particular the streak-bonus zero case reads 0 bps,
        // not the nominal rate whose fee was handed back.
        //
        // NOT savepoint-guarded, unlike the tracking hook
        // below: this row is accounting, not attribution.
        // If it cannot be written the settlement rolls back
        // with it, so money never moves unrecorded.
        if (gross > 0 && locked.rows.length > 0) {
            const retained = gross - netPayout - streakBonus;
            const sourceId = (own ||
                [...locked.rows].sort((a, b) =>
                    String(a.id).localeCompare(String(b.id)))[0]).id;
            await tx.query(
                `
                INSERT INTO platform_fees (
                    source_kind, source_id,
                    gross_units, fee_units, fee_bps
                )
                VALUES ('CHALLENGE', $1, $2, $3, $4)
                ON CONFLICT (source_kind, source_id) DO NOTHING
                `,
                [sourceId, gross, retained,
                    Math.round(retained * 10000 / gross)]
            );
        }
        // Affiliate tracking (plan §7, Wave 6): rake_generated
        // per escrow owner, stake-proportional shares of the
        // fee the platform actually RETAINS here - gross
        // escrowed minus payout minus streak bonus. The bonus
        // is the fee handed back (streak 2+), so a streaking
        // champion's pot retains 0 and writes no rake rows;
        // shares sum to the retained fee exactly - and since
        // 069 that retained fee is the platform_fees row
        // above, so rake reconciles against it to the unit.
        // Wager is NOT repeated here (lockFee recorded it at
        // entry). Reference is each player's escrow id (see
        // lockFee): one settle consumes one escrow per
        // player, and a King re-defence settles fresh
        // escrows, so no defence collapses into an earlier
        // one. SAVEPOINT-guarded, after every money write
        // above: a tracking fault rolls back only the events.
        await AffiliateService
            .recordPoolAffiliateEventsGuarded(tx, {
                inTransaction: true,
                feeUnits: gross - netPayout - streakBonus,
                includeWager: false,
                players: locked.rows.map((e) => ({
                    userId: e.user_id,
                    stakeUnits: Number(e.amount),
                    referenceId: e.id
                }))
            });
    }

    async createMatch(tx, { challengeId, nodeId, playerIds,
        venueId = null }) {
        const match = await MatchService.createMatch(
            "CHALLENGE", 0, tx);
        await tx.query(
            `UPDATE matches SET challenge_id = $2,
                challenge_match_id = $3, venue_id = $4
             WHERE id = $1`,
            [match.id, challengeId, nodeId || null, venueId]);
        for (let i = 0; i < playerIds.length; i += 1) {
            await tx.query(
                `INSERT INTO match_players
                    (match_id, user_id, seat_number, status)
                 VALUES ($1, $2, $3, 'JOINED')`,
                [match.id, playerIds[i], i + 1]);
        }
        return { id: match.id };
    }

    async getMatchForNode(tx, challengeId, nodeId) {
        const r = await tx.query(
            `SELECT id FROM matches WHERE challenge_id = $1
             AND challenge_match_id = $2 LIMIT 1`,
            [challengeId, nodeId]);
        return r.rows.length ? { id: r.rows[0].id } : null;
    }

    // P0-1: one match row + its seats (presence included, so
    // the forfeit guards can be re-checked). lockMatch takes
    // matches -> match_players, the settlement lock order.
    async _matchRow(tx, matchId, forUpdate) {
        const r = await tx.query(
            `SELECT id, status, winner_id, challenge_id,
                    challenge_match_id, last_activity_at
             FROM matches WHERE id = $1${forUpdate ? " FOR UPDATE" : ""}`,
            [matchId]);
        if (r.rows.length === 0) return null;
        const seats = await tx.query(
            `SELECT user_id, left_at FROM match_players
             WHERE match_id = $1 ORDER BY seat_number ASC` +
            (forUpdate ? " FOR UPDATE" : ""),
            [matchId]);
        const row = r.rows[0];
        const leftAtByUser = {};
        for (const seat of seats.rows) {
            leftAtByUser[seat.user_id] = seat.left_at || null;
        }
        return {
            id: row.id, status: row.status,
            winnerId: row.winner_id || null,
            challengeId: row.challenge_id || null,
            nodeId: row.challenge_match_id || null,
            lastActivityAt: row.last_activity_at || null,
            playerIds: seats.rows.map((seat) => seat.user_id),
            leftAtByUser
        };
    }

    async getMatchById(tx, matchId) {
        return this._matchRow(tx, matchId, false);
    }

    async lockMatch(tx, matchId) {
        return this._matchRow(tx, matchId, true);
    }

    async listChallengeMatches(tx, challengeId) {
        const r = await tx.query(
            `SELECT m.id, m.status, m.winner_id, m.challenge_id,
                    m.challenge_match_id, m.last_activity_at,
                    COALESCE(array_agg(mp.user_id
                        ORDER BY mp.seat_number)
                        FILTER (WHERE mp.user_id IS NOT NULL),
                        '{}') AS player_ids
             FROM matches m
             LEFT JOIN match_players mp ON mp.match_id = m.id
             WHERE m.challenge_id = $1
             GROUP BY m.id ORDER BY m.created_at ASC`,
            [challengeId]);
        return r.rows.map((row) => ({
            id: row.id, status: row.status,
            winnerId: row.winner_id || null,
            challengeId: row.challenge_id,
            nodeId: row.challenge_match_id || null,
            lastActivityAt: row.last_activity_at || null,
            playerIds: row.player_ids || [],
            leftAtByUser: {}
        }));
    }

    async listActive(tx) {
        const r = await tx.query(
            `SELECT * FROM challenges
             WHERE status IN ('IN_PROGRESS', 'PLAYING')
             ORDER BY table_ready_at ASC NULLS FIRST LIMIT 100`);
        return r.rows.map(challengeRow);
    }

    async resetPlayerEntered(tx, challengeId, userId) {
        const r = await tx.query(
            `UPDATE challenge_players
             SET status = 'JOINED', entered_at = NULL
             WHERE challenge_id = $1 AND user_id = $2
             RETURNING *`,
            [challengeId, userId]);
        return playerRow(r.rows[0] || null);
    }

    // ---- rating movement (plan P4) ----
    //
    // Delegates to RankingService.applyMatchResult() - the
    // single mutating entry point for rating / XP / wins /
    // losses / streaks, and the hidden point with it - so a
    // challenge result and a 1v1 settlement cannot disagree
    // about what a win is worth. The caller passes the
    // challenge match id (mode CHALLENGE, entry 0): the
    // match_players rows it seats are the ones that carry
    // rating_before / rating_after, which is also what makes
    // the history read show the delta.
    //
    // Exactly once: a match whose match_players rows already
    // carry rating_after has had its rating applied, and is
    // refused here - defence in depth behind the service's
    // status / node guards.
    //
    // Failure isolation: the rating write runs behind a
    // SAVEPOINT. A Postgres error inside applyMatchResult()
    // would otherwise abort the caller's whole transaction -
    // and with it the prize settlement that called this. The
    // savepoint rolls back only the rating writes; the error
    // still propagates to the service, which logs it and lets
    // the settlement commit. A rating move lost this way is
    // lost, not retried - see the service header.
    async applyChallengeRating(tx, {
        matchId, winnerId, loserId, entryFeeUnits = 0,
        winnerPayoutUnits: payout = 0
    } = {}) {
        if (!matchId || !winnerId || !loserId) {
            throw new Error(
                "applyChallengeRating requires a matchId and " +
                "both player ids.");
        }
        const already = await tx.query(
            `SELECT 1 FROM match_players
             WHERE match_id = $1
             AND user_id = ANY($2::uuid[])
             AND rating_after IS NOT NULL
             LIMIT 1`,
            [matchId, [winnerId, loserId]]);
        if (already.rows.length > 0) {
            return { applied: false, reason: "ALREADY_APPLIED",
                matchId };
        }
        await tx.query("SAVEPOINT challenge_rating");
        try {
            const result = await RankingService.applyMatchResult(tx, {
                matchId,
                winnerUserId: winnerId,
                loserUserId: loserId,
                entryFeeUnits,
                winnerPayoutUnits: payout
            });
            await tx.query("RELEASE SAVEPOINT challenge_rating");
            return { applied: true, ...result };
        } catch (error) {
            await tx.query("ROLLBACK TO SAVEPOINT challenge_rating");
            await tx.query("RELEASE SAVEPOINT challenge_rating");
            throw error;
        }
    }

    // Lifetime winnings for a prize with no decided match
    // behind it (bracket champion paid after a forfeit/bye
    // completion, plan §1 2026-12-15). Delegates to
    // RankingService, inside the caller's transaction.
    async recordPrizeWinnings(tx, userId, amountUnits) {
        return RankingService.recordPrizeWinnings(
            tx, userId, amountUnits);
    }

    // Affiliate first_match (plan §7, Wave 6): a decided
    // challenge table is a match, but MatchSettlementService
    // never settles challenge matches, so without this a
    // challenge-only player's first_match never fired.
    // Once-ever per referred player (partial unique index),
    // reference is the challenge match row, SAVEPOINT-guarded
    // like every tracking hook. Practice tables count - a
    // first match is a first match, paid or not (the free
    // 1v1 branch records it too).
    async recordAffiliateFirstMatch(tx, {
        matchId, winnerId, loserId
    } = {}) {
        return AffiliateService
            .recordMatchAffiliateEventsGuarded(tx, {
                inTransaction: true,
                matchId: matchId || null,
                players: [
                    { userId: winnerId },
                    { userId: loserId }
                ].filter((player) => player.userId)
            });
    }

    // A decided table stops being a playable table: FINISHED
    // with its winner, so it shows in match history and the
    // stale-WAITING sweep can never cancel it. Guarded to
    // WAITING rows only - a row something else already
    // finished is left exactly as it is, and a missing row
    // updates nothing instead of throwing.
    async finishChallengeMatch(tx, matchId, winnerId) {
        await tx.query(
            `UPDATE matches SET status = 'FINISHED',
                winner_id = $2, finished_at = NOW()
             WHERE id = $1 AND status IN ('WAITING', 'PLAYING')`, 
            [matchId, winnerId || null]);
    }

    // Completed challenges one player sat at, oldest first -
    // the rows getChallengeStats() counts from. Same shape as
    // the memory store's, so the service computes once.
    async listCompletedForUser(tx, userId) {
        const r = await tx.query(
            `SELECT c.id, c.winner_id, c.completed_at, c.created_at
             FROM challenges c
             JOIN challenge_players p ON p.challenge_id = c.id
             WHERE p.user_id = $1 AND c.status = 'COMPLETED'
             ORDER BY c.completed_at ASC NULLS LAST,
                c.created_at ASC`,
            [userId]);
        return r.rows.map((row) => ({
            id: row.id,
            winnerId: row.winner_id || null,
            completedAt: row.completed_at || null,
            createdAt: row.created_at || null
        }));
    }

    // viewerId: undefined = internal (expiry sweep, every open
    // row); null = anonymous board (open challenges only);
    // a user id = that player's board (open + their private).
    async listOpen(tx, viewerId = undefined) {
        if (viewerId === undefined) {
            const r = await tx.query(
                `SELECT * FROM challenges WHERE status = 'OPEN'
                 ORDER BY created_at DESC LIMIT 100`);
            return r.rows.map(challengeRow);
        }
        const r = await tx.query(
            `SELECT * FROM challenges WHERE status = 'OPEN'
               AND (invited_user_id IS NULL
                    OR creator_id = $1 OR invited_user_id = $1)
             ORDER BY created_at DESC LIMIT 100`,
            [viewerId]);
        return r.rows.map(challengeRow);
    }

    async listForUser(tx, userId) {
        // Seated, or invited-but-not-yet-joined (the inbox
        // entry). DISTINCT: a joined invitee matches both.
        const r = await tx.query(
            `SELECT DISTINCT c.* FROM challenges c
             LEFT JOIN challenge_players p ON p.challenge_id = c.id
             WHERE p.user_id = $1 OR c.invited_user_id = $1
             ORDER BY c.created_at DESC`,
            [userId]);
        return r.rows.map(challengeRow);
    }

    async countOpenForUser(tx, userId) {
        const r = await tx.query(
            `SELECT COUNT(*)::INTEGER AS n FROM challenges c
             WHERE c.status = 'OPEN' AND (
                c.creator_id = $1 OR EXISTS (
                    SELECT 1 FROM challenge_players p
                    WHERE p.challenge_id = c.id AND p.user_id = $1
                ))`,
            [userId]);
        return r.rows[0].n;
    }
}

// ============================================================
// SERVICE
// ============================================================

/** The venue id of a challenge row: the picked one, else the one its entry buys. */
const tableOf = (challenge) => venueOfChallenge({
    venueId: challenge.venue_id,
    entryFeeUnits: challenge.entry_fee
}).id;

/**
 * What a decided match moved, for its two players' result card: what each
 * put in, the pot, and what the winner was paid out of it. The caller
 * passes the payout it just settled; nothing is worked out twice.
 */
function movedBy(challenge, seats, payoutUnits) {
    return {
        entryUnits: challenge.entry_fee,
        potUnits: challenge.entry_fee * seats,
        payoutUnits
    };
}

function publicChallenge(challenge, players, viewerId = null, matches = null) {
    if (!challenge) return null;
    const invitedUserId = challenge.invited_user_id || null;
    const seatedIds = (players || [])
        .map((p) => p.userId || p.user_id);
    const isCreator = viewerId !== null &&
        viewerId === challenge.creator_id;
    const isInvitee = viewerId !== null &&
        invitedUserId !== null && viewerId === invitedUserId;
    const isSeated = viewerId !== null && seatedIds.includes(viewerId);
    return {
        id: challenge.id,
        creatorId: challenge.creator_id,
        category: challenge.category,
        tier: challenge.tier,
        entryFeeUnits: challenge.entry_fee,
        venueId: tableOf(challenge),
        size: challenge.size,
        status: challenge.status,
        bracket: challenge.bracket || null,
        championId: challenge.champion_id || null,
        championStreak: challenge.champion_streak || 0,
        currentMatchId: challenge.current_match_id || null,
        tableReadyAt: challenge.table_ready_at || null,
        expiresAt: challenge.expires_at,
        startedAt: challenge.started_at || null,
        completedAt: challenge.completed_at || null,
        winnerId: challenge.winner_id || null,
        // Private (Wave 6): only ever exposed on reads already
        // filtered to creator / invitee / seated players, and
        // on create/join outcomes for those same people.
        invitedUserId,
        isPrivate: invitedUserId !== null,
        // Viewer-relative actions, so the board never offers
        // JOIN to a creator or CANCEL to an invitee. Null
        // viewer (internal outcomes) gets all-false.
        viewerRole: isCreator ? "CREATOR"
            : isInvitee ? "INVITEE"
            : isSeated ? "PLAYER" : null,
        canJoin: challenge.status === "OPEN" && !isSeated &&
            viewerId !== null &&
            (invitedUserId === null || isInvitee),
        canCancel: challenge.status === "OPEN" && isCreator,
        canDecline: challenge.status === "OPEN" && isInvitee &&
            !isSeated,
        // P0-1 ENTER: the viewer's own live table (bracket:
        // their node's match, never another pairing's).
        ...viewerMatchFields(challenge, viewerId, isSeated, matches),
        createdAt: challenge.created_at,
        // Public seat list only: ids + seats + status. No wallet
        // figures, no IPs - the board shows who, not what they hold.
        players: (players || []).map((p) => ({
            userId: p.userId || p.user_id,
            seat: p.seat,
            status: p.status
        })),
        slotsFilled: (players || []).length
    };
}

// The match this viewer may ENTER right now, from the
// challenge's match rows: a WAITING/PLAYING match seating
// them, in an unresolved bracket node when bracketed.
function viewerMatchFields(challenge, viewerId, isSeated, matches) {
    const none = { viewerMatchId: null, viewerMatchStatus: null,
        canEnter: false };
    if (!isSeated || !Array.isArray(matches) ||
        (challenge.status !== "IN_PROGRESS" &&
            challenge.status !== "PLAYING")) {
        return none;
    }
    const bracket = challenge.bracket || null;
    const match = matches.find((m) => {
        if (m.status !== "WAITING" && m.status !== "PLAYING") {
            return false;
        }
        if (!(m.playerIds || []).includes(viewerId)) return false;
        if (bracket && m.nodeId) {
            const node = (bracket.matches || [])
                .find((n) => n.id === m.nodeId);
            if (!node || node.resolved) return false;
        }
        return true;
    });
    if (!match) return none;
    return { viewerMatchId: match.id,
        viewerMatchStatus: match.status, canEnter: true };
}

export default class ChallengeService {

    // ---- notifications (plan P5, 2026-12-13) ----
    //
    // An optional NotificationService, injected by the route
    // (server.js wires the real one). When present, a successful
    // join notifies the challenge's creator (CHALLENGE_JOINED)
    // and a start - auto-start on fill, or the creator's manual
    // Start - notifies every seated player (CHALLENGE_STARTING).
    // When absent, nothing is notified: the service works exactly
    // as before, which is what the memory-store suites exercise.
    //
    // The notifications are created AFTER the challenge
    // transaction commits, never inside it: a notification
    // failure must never roll back a paid join or a start, and a
    // notification must never name a challenge that did not
    // commit. Each create is best-effort (try/catch, loud log)
    // and deduped by event key, so a retried join or start
    // cannot double-notify. The live announcement goes through
    // notificationNotifier, silent when no socket is bound.
    constructor(store = new PostgresChallengeStore(),
        { notifications = null } = {}) {
        this.store = store;
        this.notifications = notifications;
    }

    // The platform fee configured at settlement time
    // (decision #6). Stores without the read (older doubles)
    // settle at the decided default.
    async _feeBps(tx) {
        if (typeof this.store.getPlatformFeeBps === "function") {
            return this.store.getPlatformFeeBps(tx);
        }
        return 1000;
    }

    async _matches(tx, challengeId) {
        if (typeof this.store.listChallengeMatches !== "function") {
            return null;
        }
        return this.store.listChallengeMatches(tx, challengeId);
    }

    // One notification, created and announced, best-effort.
    // A failure here is logged and swallowed by the caller.
    async _notifyOne({ userId, kind, challengeId, actorId = null,
        dedupeKey = null }) {
        if (!this.notifications ||
            typeof this.notifications.create !== "function") {
            return;
        }
        const result = await this.notifications.create({
            userId, kind, challengeId, actorId, dedupeKey
        });
        if (result && result.ok && result.created &&
            result.notification) {
            announceNotification(userId, result.notification);
        }
    }

    // A join landed: the creator hears someone joined, and if
    // the join filled the challenge, every seated player hears
    // it is starting. A filling join sends BOTH - the join and
    // the start are two events, each notified exactly once.
    // The creator joining their own challenge is impossible
    // (they are seat 1), so the joiner is never the recipient
    // of their own CHALLENGE_JOINED.
    async _notifyJoin(outcome, joinerId) {
        if (!this.notifications || !outcome || !outcome.ok ||
            !outcome.challenge) {
            return;
        }
        const challenge = outcome.challenge;
        try {
            if (joinerId !== challenge.creatorId) {
                await this._notifyOne({
                    userId: challenge.creatorId,
                    kind: NOTIFICATION_KINDS.CHALLENGE_JOINED,
                    challengeId: challenge.id,
                    actorId: joinerId,
                    dedupeKey: joinDedupeKey(challenge.id, joinerId)
                });
            }
            if (outcome.started) {
                await this._notifyStart(challenge);
            }
        } catch (error) {
            console.error(
                "[challenges] join notification failed for " +
                `challenge ${challenge.id} - join stands: ` +
                error.message);
        }
    }

    // A private invite landed: the invitee hears it, once per
    // challenge. Best-effort after commit, like join/start.
    async _notifyInvite(outcome, creatorId) {
        if (!this.notifications || !outcome || !outcome.ok ||
            !outcome.challenge ||
            !outcome.challenge.invitedUserId) {
            return;
        }
        try {
            await this._notifyOne({
                userId: outcome.challenge.invitedUserId,
                kind: NOTIFICATION_KINDS.CHALLENGE_INVITED,
                challengeId: outcome.challenge.id,
                actorId: creatorId,
                dedupeKey: inviteDedupeKey(outcome.challenge.id,
                    outcome.challenge.invitedUserId)
            });
        } catch (error) {
            console.error(
                "[challenges] invite notification failed for " +
                `challenge ${outcome.challenge.id} - invite ` +
                "stands: " + error.message);
        }
    }

    // A start landed: every seated player hears it, once per
    // challenge - the dedupe key is per challenge, not per
    // player, and the START_FAILED / ALREADY_STARTED guards
    // mean a start is only ever notified from a successful
    // transition out of OPEN.
    async _notifyStart(challenge) {
        if (!this.notifications || !challenge) {
            return;
        }
        try {
            const players = challenge.players || [];
            for (const player of players) {
                const userId = player.userId || player.user_id;
                if (!userId) continue;
                await this._notifyOne({
                    userId,
                    kind: NOTIFICATION_KINDS.CHALLENGE_STARTING,
                    challengeId: challenge.id,
                    dedupeKey: startDedupeKey(challenge.id)
                });
            }
        } catch (error) {
            console.error(
                "[challenges] start notification failed for " +
                `challenge ${challenge.id} - start stands: ` +
                error.message);
        }
    }

    // ---- internal: refund every locked escrow of a challenge ----
    async _refundAll(tx, challenge) {
        const escrows = await this.store.getEscrows(tx, challenge.id);
        for (const escrow of escrows) {
            await this.store.refundEscrow(tx, escrow);
        }
    }

    // ---- internal: refund one player's locked challenge fee ----
    //
    // Used by a voided bracket match (PM default 17c): both
    // players of the voided match get their entry back, and
    // nobody else's escrow is touched. A player who has no
    // LOCKED escrow (already refunded, or a free Practice
    // seat) refunds nothing instead of throwing.
    async _refundPlayer(tx, challengeId, userId) {
        const escrows = await this.store.getEscrows(tx, challengeId);
        for (const escrow of escrows) {
            if (escrow.userId === userId && escrow.status === "LOCKED") {
                await this.store.refundEscrow(tx, escrow);
            }
        }
    }

    // ---- internal: players whose entry fee is still escrowed ----
    //
    // A bracket cup's pot is the fees still locked, NOT the
    // fee times the original size: a voided match refunds
    // both entries (PM default 17c), so the champion is paid
    // from what remains - otherwise the settlement would pay
    // out money that was already refunded. Each seated
    // player locked exactly one fee when they joined, so the
    // LOCKED escrow count is the survivor count. Read before
    // settleToWinner runs: settling marks every escrow
    // SETTLED, after which the count is 0.
    async _bracketSurvivors(tx, challengeId) {
        const escrows = await this.store.getEscrows(tx, challengeId);
        return escrows.filter((e) => e.status === "LOCKED").length;
    }

    // ---- internal: record one decided challenge match ----
    //
    // Called from every path that decides a match (recordResult
    // and resolveNoShow, all categories). Two halves, kept
    // separate on purpose:
    //   1. Finish the match row - authoritative, guarded
    //      UPDATE, runs for PRACTICE too: a decided table is
    //      finished whatever it was worth.
    //   2. Move the rating - RANKED challenges only
    //      (entry_fee > 0), best-effort, NEVER fatal: a
    //      failure here is logged loudly and the settlement
    //      that called this still commits. The store's
    //      savepoint (Postgres) is what makes that promise
    //      hold against a database error; this catch is what
    //      makes it hold against anything else.
    // A missing match id or a missing loser is not an error
    // here either - it means the table was never created or
    // never filled, and the money already settled without it.
    // The rating move is skipped and the gap is logged.
    async _recordDecidedMatch(tx, challenge, {
        matchId, winnerId, loserId, winnerPayoutUnits: payout = 0
    } = {}) {
        if (matchId && winnerId) {
            await this.store.finishChallengeMatch(tx, matchId, winnerId);
        }
        // Affiliate first_match (plan §7, Wave 6): best-effort
        // by construction (SAVEPOINT-guarded in the Postgres
        // store, no-op in memory), so it can sit beside the
        // authoritative finish without endangering it.
        if (typeof this.store.recordAffiliateFirstMatch ===
            "function") {
            await this.store.recordAffiliateFirstMatch(tx, {
                matchId, winnerId, loserId
            });
        }
        if (challenge.entry_fee > 0 && matchId && winnerId && loserId) {
            try {
                await this.store.applyChallengeRating(tx, {
                    matchId,
                    winnerId,
                    loserId,
                    entryFeeUnits: challenge.entry_fee,
                    winnerPayoutUnits: payout
                });
            } catch (error) {
                console.error(
                    "[challenges] rating move failed for challenge " +
                    `${challenge.id} match ${matchId} - prize ` +
                    "settlement stands: " + error.message);
            }
        } else if (challenge.entry_fee > 0) {
            console.error(
                "[challenges] rating move skipped for challenge " +
                `${challenge.id}: match ${matchId || "none"}, ` +
                `winner ${winnerId || "none"}, ` +
                `loser ${loserId || "none"}`);
        }
    }

    // ---- challenge win-rate / streak for one player ----
    //
    // Computed from completed challenge ROWS, oldest first:
    // wins are the rows the player won, losses the rows they
    // sat at and did not win. A King reign or a bracket cup
    // is ONE row - its intermediate defences / round wins are
    // matches, and those are counted in the users counters
    // (wins / losses / current_streak), which is what the
    // leaderboard and the profile show. No new table: the
    // data already exists in challenges + challenge_players.
    // The return carries no hidden point and no wallet figure
    // - it is safe to put in a history response as-is.
    async getChallengeStats(userId) {
        const rows = await this.store.withTransaction(async (tx) =>
            this.store.listCompletedForUser(tx, userId));
        const played = rows.length;
        const wins = rows.filter((r) => r.winnerId === userId).length;
        const losses = played - wins;
        let currentStreak = 0;
        for (let i = rows.length - 1; i >= 0; i -= 1) {
            if (rows[i].winnerId !== userId) break;
            currentStreak += 1;
        }
        let bestStreak = 0;
        let run = 0;
        for (const row of rows) {
            run = row.winnerId === userId ? run + 1 : 0;
            bestStreak = Math.max(bestStreak, run);
        }
        return {
            played,
            wins,
            losses,
            winRate: played > 0 ? Math.round((wins / played) * 100) : 0,
            currentStreak,
            bestStreak
        };
    }

    // ---- internal: start a full challenge (caller holds the lock) ----
    async _startLocked(tx, challenge, nowMs) {
        const players = await this.store.getPlayers(tx, challenge.id);
        const min = minPlayersToStart(challenge.category, challenge.size);
        if (players.length < min) {
            return fail(CHALLENGE_REASONS.NOT_ENOUGH_PLAYERS,
                { filled: players.length, minimum: min });
        }
        const playerIds = players.map((p) => p.userId || p.user_id);
        // The bracket is FROZEN (TournamentBracket.freeze), so a
        // match row must never be tracked by mutating a node.
        // Existence is read back from the matches table instead
        // (getMatchForNode), which also makes a retried start
        // safe: it reuses the tables a half-finished start
        // already created instead of seating the same players
        // twice.
        let bracket = challenge.bracket || null;
        let currentMatchId = challenge.current_match_id || null;

        if (challenge.category === CATEGORIES.BRACKET) {
            if (!bracket) bracket = seedBracket(playerIds, challenge.size);
            for (const node of bracket.matches.filter((m) => m.round === 1)) {
                const existing = await this.store.getMatchForNode(tx,
                    challenge.id, node.id);
                if (existing) {
                    if (!currentMatchId) currentMatchId = existing.id;
                    continue;
                }
                const match = await this.store.createMatch(tx, {
                    challengeId: challenge.id,
                    nodeId: node.id,
                    playerIds: [node.playerA, node.playerB],
                    venueId: tableOf(challenge)
                });
                if (!currentMatchId) currentMatchId = match.id;
            }
        } else {
            if (!currentMatchId) {
                const match = await this.store.createMatch(tx, {
                    challengeId: challenge.id,
                    nodeId: null,
                    playerIds,
                    venueId: tableOf(challenge)
                });
                currentMatchId = match.id;
            }
        }

        const updated = await this.store.updateChallenge(tx, challenge.id, {
            status: "IN_PROGRESS",
            bracket,
            current_match_id: currentMatchId,
            table_ready_at: new Date(nowMs).toISOString(),
            started_at: new Date(nowMs).toISOString()
        });
        return { ok: true,
            challenge: publicChallenge(updated, players),
            started: true };
    }

    // ---- create ----

    async create({ creatorId, category, entryFeeUnits,
        size = null, ipAddress = null, userAgent = null,
        invitedUserId = null, venueId = null, now = Date.now() }) {

        if (!Object.values(CATEGORIES).includes(category)) {
            return fail(CHALLENGE_REASONS.BAD_CATEGORY);
        }
        // Private (Wave 6): a targeted DUEL or free PRACTICE
        // only. A private bracket/King table has no single
        // invitee seat to hold, so it is refused by shape,
        // before any row or escrow exists (067 CHECK agrees).
        const isPrivate = invitedUserId !== null &&
            invitedUserId !== undefined;
        if (isPrivate) {
            if (typeof invitedUserId !== "string" ||
                invitedUserId === "" ||
                invitedUserId === creatorId) {
                return fail(CHALLENGE_REASONS.BAD_INVITEE);
            }
            if (category !== CATEGORIES.DUEL &&
                category !== CATEGORIES.PRACTICE) {
                return fail(CHALLENGE_REASONS.PRIVATE_CATEGORY,
                    { category });
            }
        }
        if (category === CATEGORIES.BRACKET) {
            if (!BRACKET_SIZES.includes(size)) {
                return fail(CHALLENGE_REASONS.BAD_SIZE,
                    { allowed: BRACKET_SIZES });
            }
        } else if (size !== null && size !== 2) {
            return fail(CHALLENGE_REASONS.BAD_SIZE, { allowed: [2] });
        }
        const finalSize = category === CATEGORIES.BRACKET ? size : 2;
        if (!isAllowedChallengeFee(category, entryFeeUnits)) {
            return fail(CHALLENGE_REASONS.BAD_FEE,
                { entryFeeUnits });
        }
        // None sent: an app from before venues could be picked.
        const venue = venueId === undefined ? null : venueId;
        if (venue !== null &&
                !venueFitsEntry(venue, entryFeeUnits)) {
            return fail(CHALLENGE_REASONS.BAD_VENUE,
                { entryFeeUnits });
        }

        const outcome = await this.store.withTransaction(async (tx) => {
            const creator = await this.store.getPlayer(tx, creatorId);
            if (!creator) return fail(CHALLENGE_REASONS.NOT_FOUND);
            // Partner accounts never create paid challenges
            // against real players (plan §8); free/practice
            // challenges stay open to them.
            if (entryFeeUnits > 0 &&
                creator.accountType === "influencer") {
                return fail(CHALLENGE_REASONS.PARTNER_ACCOUNT);
            }
            if (!tierLockAllows(creator.rating, entryFeeUnits)) {
                return fail(CHALLENGE_REASONS.TIER_LOCK, {
                    playerTier: tierForRating(creator.rating),
                    challengeTier: tierForEntryFeeUnits(entryFeeUnits)
                });
            }
            if (isPrivate) {
                const invitee = await this.store.getPlayer(
                    tx, invitedUserId);
                if (!invitee) {
                    return fail(CHALLENGE_REASONS.NOT_FOUND,
                        { detail: "invitee not found" });
                }
                // A private challenge is a friend challenge:
                // accepted friendship only, so the invite path
                // cannot be used to target strangers.
                if (typeof this.store.areFriends === "function" &&
                    !(await this.store.areFriends(
                        tx, creatorId, invitedUserId))) {
                    return fail(CHALLENGE_REASONS.NOT_FRIENDS);
                }
                if (typeof this.store.hasOpenPrivateBetween ===
                        "function" &&
                    await this.store.hasOpenPrivateBetween(
                        tx, creatorId, invitedUserId)) {
                    return fail(CHALLENGE_REASONS.PRIVATE_PENDING);
                }
                // The invitee-side guards join() will re-check,
                // run now so no escrow locks for a table the
                // invitee cannot enter. Practice is exempt from
                // all three, exactly as at join.
                if (entryFeeUnits > 0) {
                    if (invitee.accountType === "influencer") {
                        return fail(
                            CHALLENGE_REASONS.PARTNER_ACCOUNT);
                    }
                    if (!tierLockAllows(invitee.rating,
                            entryFeeUnits)) {
                        return fail(CHALLENGE_REASONS.TIER_LOCK, {
                            playerTier: tierForRating(
                                invitee.rating),
                            challengeTier:
                                tierForEntryFeeUnits(entryFeeUnits),
                            detail: "invitee"
                        });
                    }
                    if (typeof this.store.getLevelTierConfig ===
                            "function") {
                        const levelTierConfig = await this.store
                            .getLevelTierConfig(tx);
                        if (isLevelTierConfigActive(
                                levelTierConfig)) {
                            const verdict = matchEligibility(
                                invitee, creator, levelTierConfig);
                            if (!verdict.ok) {
                                return fail(
                                    CHALLENGE_REASONS[
                                        verdict.reason], {
                                        playerTier:
                                            verdict.playerTier,
                                        opponentTier:
                                            verdict.opponentTier,
                                        playerLevel: invitee.level,
                                        opponentLevel: creator.level,
                                        detail: "invitee"
                                    });
                            }
                        }
                    }
                }
            }
            const open = await this.store.countOpenForUser(tx, creatorId);
            if (open >= MAX_OPEN_CHALLENGES_PER_PLAYER) {
                return fail(CHALLENGE_REASONS.TOO_MANY_OPEN,
                    { open, max: MAX_OPEN_CHALLENGES_PER_PLAYER });
            }
            await this.store.updateLastSeen(tx, creatorId,
                { ipAddress, userAgent });
            const challenge = await this.store.insertChallenge(tx, {
                creator_id: creatorId,
                category,
                tier: tierForEntryFeeUnits(entryFeeUnits),
                entry_fee: entryFeeUnits,
                size: finalSize,
                status: "OPEN",
                bracket: null,
                champion_id: category === CATEGORIES.KING ? creatorId : null,
                champion_streak: 0,
                current_match_id: null,
                table_ready_at: null,
                expires_at: new Date(now + CHALLENGE_EXPIRY_MS).toISOString(),
                started_at: null,
                completed_at: null,
                winner_id: null,
                invited_user_id: isPrivate ? invitedUserId : null,
                venue_id: venue
            });
            // The creator IS seat 1: their fee is escrowed at
            // create, exactly like a join.
            if (entryFeeUnits > 0) {
                try {
                    await this.store.lockFee(tx, creatorId,
                        entryFeeUnits, challenge.id);
                } catch (error) {
                    if (error.code === "INSUFFICIENT_FUNDS") {
                        throw Object.assign(
                            new Error("Insufficient funds."),
                            { reason: CHALLENGE_REASONS.INSUFFICIENT_FUNDS });
                    }
                    throw error;
                }
            }
            await this.store.insertPlayer(tx, challenge.id, creatorId, 1);
            const players = await this.store.getPlayers(tx, challenge.id);
            return { ok: true,
                challenge: publicChallenge(challenge, players,
                    creatorId) };
        }).catch((error) => {
            if (error.reason) return fail(error.reason);
            throw error;
        });
        if (outcome && outcome.ok) {
            await this._notifyInvite(outcome, creatorId);
        }
        return outcome;
    }

    // ---- join ----

    async join({ challengeId, userId, ipAddress = null,
        userAgent = null, now = Date.now() }) {

        // The notifications go out AFTER the transaction
        // commits (see the constructor note): the outcome is
        // captured here, and _notifyJoin runs on the committed
        // result, never inside the transaction.
        const outcome = await this.store.withTransaction(async (tx) => {
            const challenge = await this.store.getChallengeForUpdate(tx, challengeId);
            if (!challenge) return fail(CHALLENGE_REASONS.NOT_FOUND);
            if (challenge.status !== "OPEN") {
                return fail(CHALLENGE_REASONS.NOT_OPEN,
                    { status: challenge.status });
            }
            const players = await this.store.getPlayers(tx, challengeId);
            if (players.some((p) => (p.userId || p.user_id) === userId)) {
                return fail(CHALLENGE_REASONS.ALREADY_JOINED);
            }
            // Private (Wave 6): seat 2 belongs to the invitee.
            // Refused before funds, tier or device checks, so a
            // non-invitee learns nothing beyond the refusal and
            // no escrow moves.
            if (challenge.invited_user_id &&
                challenge.invited_user_id !== userId) {
                return fail(CHALLENGE_REASONS.NOT_INVITED);
            }
            if (players.length >= challenge.size) {
                return fail(CHALLENGE_REASONS.FULL,
                    { filled: players.length, size: challenge.size });
            }
            const joiner = await this.store.getPlayer(tx, userId);
            if (!joiner) return fail(CHALLENGE_REASONS.NOT_FOUND);
            // Partner accounts never join paid challenges
            // against real players (plan §8).
            if (challenge.entry_fee > 0 &&
                joiner.accountType === "influencer") {
                return fail(CHALLENGE_REASONS.PARTNER_ACCOUNT);
            }
            if (!tierLockAllows(joiner.rating, challenge.entry_fee)) {
                return fail(CHALLENGE_REASONS.TIER_LOCK, {
                    playerTier: tierForRating(joiner.rating),
                    challengeTier: challenge.tier
                });
            }
            // Level tiers (#3/#5, paid only): the joiner must
            // be within +/-matchLevelWindow levels of EVERY
            // seated player (brackets: all seats) and never a
            // Bronze vs Diamond/Titanium pair. Inert while the
            // config is disabled / cutoffs null - today's
            // behaviour exactly. Checked before lockFee, so a
            // refusal moves no escrow. Practice (0) is exempt;
            // create has no opponent and is unchanged; King
            // defence / rematch re-enter through this same
            // join, so eligibility is re-checked each time and
            // a seated champion is never evicted retroactively.
            if (challenge.entry_fee > 0 &&
                typeof this.store.getLevelTierConfig ===
                    "function") {
                const levelTierConfig =
                    await this.store.getLevelTierConfig(tx);
                if (isLevelTierConfigActive(levelTierConfig)) {
                    for (const seated of players) {
                        const other = await this.store.getPlayer(
                            tx, seated.userId || seated.user_id);
                        if (!other) continue;
                        const verdict = matchEligibility(
                            joiner, other, levelTierConfig);
                        if (!verdict.ok) {
                            return fail(
                                CHALLENGE_REASONS[verdict.reason], {
                                    playerTier: verdict.playerTier,
                                    opponentTier:
                                        verdict.opponentTier,
                                    playerLevel: joiner.level,
                                    opponentLevel: other.level
                                });
                        }
                    }
                }
            }
            // Anti-collusion (paid only): same last-known IP or
            // user-agent as anyone already seated. Either side
            // unknown cannot be compared and is allowed - see
            // the header.
            if (challenge.entry_fee > 0) {
                for (const seated of players) {
                    const other = await this.store.getPlayer(tx,
                        seated.userId || seated.user_id);
                    if (!other) continue;
                    // Defence in depth: an account marked
                    // AFTER seating in a paid challenge must
                    // not end up playing a real player for
                    // money (plan §8).
                    if (other.accountType === "influencer") {
                        return fail(
                            CHALLENGE_REASONS.PARTNER_ACCOUNT);
                    }
                    const sameIp = ipAddress && other.lastIp &&
                        ipAddress === other.lastIp;
                    const sameUa = userAgent && other.lastUserAgent &&
                        userAgent === other.lastUserAgent;
                    if (sameIp || sameUa) {
                        return fail(CHALLENGE_REASONS.SAME_DEVICE, {
                            withUserId: other.id });
                    }
                }
            }
            const open = await this.store.countOpenForUser(tx, userId);
            if (open >= MAX_OPEN_CHALLENGES_PER_PLAYER) {
                return fail(CHALLENGE_REASONS.TOO_MANY_OPEN,
                    { open, max: MAX_OPEN_CHALLENGES_PER_PLAYER });
            }
            await this.store.updateLastSeen(tx, userId,
                { ipAddress, userAgent });
            if (challenge.entry_fee > 0) {
                try {
                    await this.store.lockFee(tx, userId,
                        challenge.entry_fee, challenge.id);
                } catch (error) {
                    if (error.code === "INSUFFICIENT_FUNDS") {
                        return fail(CHALLENGE_REASONS.INSUFFICIENT_FUNDS,
                            { required: challenge.entry_fee,
                                available: joiner.available });
                    }
                    throw error;
                }
            }
            // Seat = one past the highest seat taken, NOT
            // players.length + 1. King of the Table removes the
            // loser after each defence, so the table is no
            // longer dense: the champion keeps seat 2 while the
            // table holds one player, and length + 1 would hand
            // the next challenger the same seat 2 and die on
            // challenge_players_unique_seat. The memory store
            // has no such constraint, so the WS1 memory tests
            // never saw it; the first Postgres-backed second
            // defence did (13 Dec 2026, rating movement P4).
            // DUEL / BRACKET never remove a seat before start,
            // so their seats stay dense and this changes nothing
            // for them.
            const seat = players.reduce(
                (m, p) => Math.max(m, p.seat || 0), 0) + 1;
            await this.store.insertPlayer(tx, challengeId, userId,
                seat);
            const after = await this.store.getPlayers(tx, challengeId);
            // Auto-start the moment slots fill.
            if (after.length >= challenge.size) {
                try {
                    return await this._startLocked(tx, challenge, now);
                } catch (error) {
                    // The join itself is banked; the start failed
                    // (e.g. match creation). Leave the challenge
                    // OPEN and full so the creator's manual Start
                    // can retry it - never silently eat a paid join.
                    const current = await this.store.getChallenge(tx, challengeId);
                    return { ok: true,
                        challenge: publicChallenge(current, after),
                        started: false,
                        startError: CHALLENGE_REASONS.START_FAILED };
                }
            }
            const current = await this.store.getChallenge(tx, challengeId);
            return { ok: true,
                challenge: publicChallenge(current, after), started: false };
        });
        if (outcome && outcome.ok) {
            await this._notifyJoin(outcome, userId);
        }
        return outcome;
    }

    // ---- cancel (creator, before start) ----

    async cancel({ challengeId, userId }) {
        return this.store.withTransaction(async (tx) => {
            const challenge = await this.store.getChallengeForUpdate(tx, challengeId);
            if (!challenge) return fail(CHALLENGE_REASONS.NOT_FOUND);
            if (challenge.creator_id !== userId) {
                return fail(CHALLENGE_REASONS.NOT_CREATOR);
            }
            if (challenge.status !== "OPEN") {
                return fail(CHALLENGE_REASONS.NOT_OPEN,
                    { status: challenge.status });
            }
            await this._refundAll(tx, challenge);
            const updated = await this.store.updateChallenge(tx, challengeId, {
                status: "CANCELLED",
                completed_at: new Date().toISOString()
            });
            const players = await this.store.getPlayers(tx, challengeId);
            return { ok: true, challenge: publicChallenge(updated, players) };
        });
    }

    // ---- decline (invitee, before joining; Wave 6) ----
    //
    // The invitee's no: the creator's escrow refunds through
    // the same _refundAll cancel uses, and the challenge ends
    // CANCELLED. Only the invitee, only while OPEN and not yet
    // seated (a seated invitee is in a started duel, not
    // holding an invite).

    async decline({ challengeId, userId }) {
        return this.store.withTransaction(async (tx) => {
            const challenge = await this.store
                .getChallengeForUpdate(tx, challengeId);
            if (!challenge) return fail(CHALLENGE_REASONS.NOT_FOUND);
            if (!challenge.invited_user_id ||
                challenge.invited_user_id !== userId) {
                return fail(CHALLENGE_REASONS.NOT_INVITEE);
            }
            if (challenge.status !== "OPEN") {
                return fail(CHALLENGE_REASONS.NOT_OPEN,
                    { status: challenge.status });
            }
            const players = await this.store.getPlayers(tx, challengeId);
            if (players.some((pl) =>
                    (pl.userId || pl.user_id) === userId)) {
                return fail(CHALLENGE_REASONS.ALREADY_JOINED);
            }
            await this._refundAll(tx, challenge);
            const updated = await this.store.updateChallenge(
                tx, challengeId, {
                    status: "CANCELLED",
                    completed_at: new Date().toISOString()
                });
            return { ok: true, declined: true,
                challenge: publicChallenge(updated, players,
                    userId) };
        });
    }

    // ---- start (creator, once the minimum is met; the retry path
    // for a failed auto-start) ----

    async start({ challengeId, userId, now = Date.now() }) {
        // Like join: the start notification goes out after the
        // transaction commits, on the committed result.
        const outcome = await this.store.withTransaction(async (tx) => {
            const challenge = await this.store.getChallengeForUpdate(tx, challengeId);
            if (!challenge) return fail(CHALLENGE_REASONS.NOT_FOUND);
            if (challenge.creator_id !== userId) {
                return fail(CHALLENGE_REASONS.NOT_CREATOR);
            }
            if (challenge.status === "IN_PROGRESS" ||
                challenge.status === "PLAYING") {
                return fail(CHALLENGE_REASONS.ALREADY_STARTED,
                    { status: challenge.status });
            }
            if (challenge.status !== "OPEN") {
                return fail(CHALLENGE_REASONS.NOT_OPEN,
                    { status: challenge.status });
            }
            return this._startLocked(tx, challenge, now);
        });
        if (outcome && outcome.ok && outcome.challenge) {
            await this._notifyStart(outcome.challenge);
        }
        return outcome;
    }

    // ---- enter the table (P0-1 ENTER) ----
    //
    // Marks the caller present at THEIR table and returns its
    // matchId; the client then readies that match through the
    // existing paidMatch:ready path (main3d onEnterMatch).
    // Bracket: only a player in an unresolved playable node
    // has a table - a bye-waiting or eliminated player is
    // refused, never handed another pairing's match.

    async enterTable({ challengeId, userId, now = Date.now() }) {
        return this.store.withTransaction(async (tx) => {
            const challenge = await this.store.getChallengeForUpdate(tx, challengeId);
            if (!challenge) return fail(CHALLENGE_REASONS.NOT_FOUND);
            if (challenge.status !== "IN_PROGRESS" &&
                challenge.status !== "PLAYING") {
                return fail(CHALLENGE_REASONS.NOT_READY,
                    { status: challenge.status });
            }
            const players = await this.store.getPlayers(tx, challengeId);
            const me = players.find((pl) => (pl.userId || pl.user_id) === userId);
            if (!me) return fail(CHALLENGE_REASONS.NOT_PARTICIPANT);
            const matches = await this._matches(tx, challengeId);
            const fields = viewerMatchFields(challenge, userId,
                true, matches);
            if (!fields.viewerMatchId) {
                return fail(CHALLENGE_REASONS.NOT_READY,
                    { status: challenge.status,
                        detail: "no live table for this player" });
            }
            await this.store.setPlayerStatus(tx, challengeId, userId,
                "ENTERED", new Date(now).toISOString());
            const after = await this.store.getPlayers(tx, challengeId);
            // DUEL / KING / PRACTICE: the table is live once both
            // seats entered. BRACKET stays IN_PROGRESS/PLAYING
            // until the cup resolves; each node is its own table.
            const entered = after.filter((pl) => pl.status === "ENTERED").length;
            if (challenge.category !== CATEGORIES.BRACKET &&
                entered >= after.length && after.length > 0 &&
                challenge.status !== "PLAYING") {
                await this.store.updateChallenge(tx, challengeId,
                    { status: "PLAYING" });
            }
            const current = await this.store.getChallenge(tx, challengeId);
            return { ok: true, matchId: fields.viewerMatchId,
                matchStatus: fields.viewerMatchStatus,
                challenge: publicChallenge(current, after, userId,
                    matches),
                entered, seated: after.length };
        });
    }

    // Socket-ready authorization (P0-1), the challenge twin of
    // TournamentService.canPlayMatch: paidMatch:ready asks
    // this before seating anyone at a challenge table. A match
    // with no challenge_id is NOT_A_CHALLENGE_MATCH (the 1v1 /
    // tournament paths judge those); a challenge match is
    // judged here against the persisted challenge + bracket.
    async canPlayMatch(matchId, userId) {
        if (!matchId || !userId) {
            return { allowed: false, reason: "INVALID_REQUEST" };
        }
        return this.store.withTransaction(async (tx) => {
            const match = typeof this.store.getMatchById === "function"
                ? await this.store.getMatchById(tx, matchId) : null;
            if (!match || !match.challengeId) {
                return { allowed: false,
                    reason: "NOT_A_CHALLENGE_MATCH" };
            }
            if (!match.playerIds.includes(userId)) {
                return { allowed: false, reason: "NOT_YOUR_MATCH" };
            }
            if (match.status === "FINISHED" ||
                match.status === "CANCELLED") {
                return { allowed: false, reason: "MATCH_FINISHED" };
            }
            const challenge = await this.store.getChallenge(
                tx, match.challengeId);
            if (!challenge ||
                (challenge.status !== "IN_PROGRESS" &&
                    challenge.status !== "PLAYING")) {
                return { allowed: false,
                    reason: "CHALLENGE_NOT_RUNNING" };
            }
            if (challenge.bracket && match.nodeId) {
                const node = (challenge.bracket.matches || [])
                    .find((n) => n.id === match.nodeId);
                if (!node || node.resolved ||
                    (node.playerA !== userId &&
                        node.playerB !== userId)) {
                    return { allowed: false,
                        reason: "NOT_YOUR_MATCH" };
                }
            }
            return { allowed: true,
                challengeId: match.challengeId,
                nodeId: match.nodeId || null };
        });
    }

    // ---- no-show / stale-table resolution (P0-1) ----
    //
    // Node-scoped, any round: only players in an unresolved
    // playable pairing are judged, so an eliminated player, a
    // bye-waiting champion or a player whose next opponent is
    // unknown can never be forfeited by a later sweep.
    //   * one absent past table_ready + NO_SHOW_MS: the
    //     entered player wins / advances (forfeit).
    //   * both absent: both forfeit, node voided, both
    //     refunded, next opponent byes (PM default 17c).
    //   * both entered but the match never readied (WAITING)
    //     past a second window, a CANCELLED match row, or a
    //     PLAYING match with no activity for 30 minutes
    //     (stranded backstop, mirroring MatchAbandonment):
    //     void + refund - escrow never locks forever.
    //   * a live PLAYING match with recent activity is left
    //     alone; abandonment/grace settle it via the engine.

    async resolveNoShow({ challengeId, now = Date.now() }) {
        return this.store.withTransaction(async (tx) => {
            const challenge = await this.store.getChallengeForUpdate(tx, challengeId);
            if (!challenge) return fail(CHALLENGE_REASONS.NOT_FOUND);
            if (challenge.status !== "IN_PROGRESS" &&
                challenge.status !== "PLAYING") {
                return fail(CHALLENGE_REASONS.NOT_READY,
                    { status: challenge.status });
            }
            const readyAt = new Date(challenge.table_ready_at || 0).getTime();
            const players = await this.store.getPlayers(tx, challengeId);
            const statusOf = (id) => {
                const row = players.find((pl) =>
                    (pl.userId || pl.user_id) === id);
                return row ? row.status : null;
            };
            const matches = await this._matches(tx, challengeId) || [];
            const matchByNode = new Map(matches
                .filter((m) => m.nodeId)
                .map((m) => [m.nodeId, m]));
            const stalePlaying = (match) => {
                if (!match || match.status !== "PLAYING") return false;
                const activity = match.lastActivityAt
                    ? new Date(match.lastActivityAt).getTime()
                    : readyAt;
                return now >= activity + 30 * 60_000;
            };
            const voidDue = (match, bothEntered) =>
                match && (match.status === "CANCELLED" ||
                    stalePlaying(match) ||
                    (bothEntered && match.status === "WAITING" &&
                        now >= readyAt + 2 * NO_SHOW_MS));

            if (challenge.category === CATEGORIES.BRACKET) {
                const { advance, playableMatches, isComplete,
                    voidMatch, resolveDeadBranches } =
                    await import("../../src/tournament/TournamentBracket.js");
                let bracket = challenge.bracket;
                const forfeiters = [];
                const voidedNodes = [];
                let acted = false;
                for (const node of playableMatches(bracket)) {
                    const match = matchByNode.get(node.id) || null;
                    if (!match) continue;
                    if (match.status === "FINISHED") continue;
                    const enteredA = statusOf(node.playerA) === "ENTERED";
                    const enteredB = statusOf(node.playerB) === "ENTERED";
                    if (voidDue(match, enteredA && enteredB) ||
                        (match.status === "WAITING" &&
                            !enteredA && !enteredB &&
                            now >= readyAt + NO_SHOW_MS)) {
                        bracket = voidMatch(bracket, node.id);
                        voidedNodes.push(node.id);
                        acted = true;
                        if (!enteredA && !enteredB &&
                            match.status !== "CANCELLED") {
                            forfeiters.push(node.playerA, node.playerB);
                        }
                        await this._refundPlayer(tx, challenge.id,
                            node.playerA);
                        await this._refundPlayer(tx, challenge.id,
                            node.playerB);
                        await this.store.finishChallengeMatch(tx,
                            match.id, null);
                        for (const id of [node.playerA, node.playerB]) {
                            await this.store.setPlayerStatus(tx,
                                challengeId, id,
                                forfeiters.includes(id)
                                    ? "FORFEIT" : "ELIMINATED");
                        }
                        continue;
                    }
                    if (match.status === "PLAYING") continue;
                    if (now < readyAt + NO_SHOW_MS) continue;
                    if (enteredA === enteredB) continue;
                    const winner = enteredA ? node.playerA : node.playerB;
                    const forfeiter = enteredA
                        ? node.playerB : node.playerA;
                    forfeiters.push(forfeiter);
                    acted = true;
                    bracket = advance(bracket, node.id, winner);
                    await this.store.setPlayerStatus(tx, challengeId,
                        forfeiter, "FORFEIT");
                    await this._recordDecidedMatch(tx, challenge, {
                        matchId: match.id,
                        winnerId: winner,
                        loserId: forfeiter,
                        winnerPayoutUnits: 0
                    });
                }
                if (!acted) {
                    return fail(CHALLENGE_REASONS.NO_SHOW_NOT_DUE, {
                        deadline: new Date(
                            readyAt + NO_SHOW_MS).toISOString() });
                }
                bracket = resolveDeadBranches(bracket);
                const byePlayers = bracket.matches
                    .filter((m) => m.bye)
                    .map((m) => m.winner);
                // Open next-round tables whose pairings are now
                // known; their players start un-entered with a
                // fresh no-show window.
                let currentMatchId = challenge.current_match_id;
                let tableReadyAt = challenge.table_ready_at;
                for (const next of playableMatches(bracket)) {
                    const exists = await this.store.getMatchForNode(tx,
                        challenge.id, next.id);
                    if (exists) continue;
                    const match = await this.store.createMatch(tx, {
                        challengeId: challenge.id,
                        nodeId: next.id,
                        playerIds: [next.playerA, next.playerB],
                        venueId: tableOf(challenge)
                    });
                    currentMatchId = match.id;
                    tableReadyAt = new Date(now).toISOString();
                    if (typeof this.store.resetPlayerEntered ===
                            "function") {
                        await this.store.resetPlayerEntered(tx,
                            challengeId, next.playerA);
                        await this.store.resetPlayerEntered(tx,
                            challengeId, next.playerB);
                    }
                }
                if (!isComplete(bracket) &&
                    playableMatches(bracket).length === 0) {
                    await this._refundAll(tx, challenge);
                    const updated = await this.store.updateChallenge(tx,
                        challengeId, {
                            bracket,
                            current_match_id: currentMatchId,
                            status: "CANCELLED",
                            completed_at: new Date(now).toISOString()
                        });
                    const after = await this.store.getPlayers(tx, challengeId);
                    return { ok: true, forfeiters, voidedNodes,
                        byePlayers, voided: true,
                        challenge: publicChallenge(updated, after) };
                }
                const complete = isComplete(bracket);
                const updated = await this.store.updateChallenge(tx, challengeId, {
                    bracket,
                    current_match_id: currentMatchId,
                    table_ready_at: tableReadyAt,
                    status: complete ? "COMPLETED" : "PLAYING",
                    completed_at: complete
                        ? new Date(now).toISOString() : null,
                    winner_id: complete
                        ? bracket.matches.find((m) => m.nextMatchId === null)?.winner
                        : null
                });
                if (complete && updated.winner_id) {
                    const champion = updated.winner_id;
                    const survivors = await this._bracketSurvivors(tx,
                        challenge.id);
                    const feeBps = await this._feeBps(tx);
                    const championPayout = winnerPayoutUnits(
                        challenge.entry_fee, survivors, feeBps);
                    if (survivors > 0 && challenge.entry_fee > 0) {
                        await this.store.settleToWinner(tx, challenge.id,
                            champion, championPayout, 0);
                        await this.store.recordPrizeWinnings(
                            tx, champion, championPayout);
                    }
                }
                const after = await this.store.getPlayers(tx, challengeId);
                return { ok: true, forfeiters, voidedNodes, byePlayers,
                    challenge: publicChallenge(updated, after) };
            }

            // DUEL / KING / PRACTICE, one table.
            const ids = players.map((pl) => pl.userId || pl.user_id);
            const entered = ids.filter(
                (id) => statusOf(id) === "ENTERED");
            const match = matches.find((m) =>
                m.id === challenge.current_match_id) || matches[0] || null;
            if (match && match.status === "FINISHED") {
                return fail(CHALLENGE_REASONS.NOT_READY,
                    { detail: "result already recorded" });
            }
            if (voidDue(match, entered.length === ids.length) ||
                (entered.length === 0 &&
                    now >= readyAt + NO_SHOW_MS)) {
                const forfeiters = entered.length === 0 ? [...ids] : [];
                await this._refundAll(tx, challenge);
                if (match) {
                    await this.store.finishChallengeMatch(tx,
                        match.id, null);
                }
                for (const id of ids) {
                    await this.store.setPlayerStatus(tx, challengeId,
                        id, forfeiters.includes(id)
                            ? "FORFEIT" : "ELIMINATED");
                }
                const updated = await this.store.updateChallenge(tx,
                    challengeId, {
                        status: "CANCELLED",
                        completed_at: new Date(now).toISOString()
                    });
                const after = await this.store.getPlayers(tx, challengeId);
                return { ok: true, forfeiters, winner: null,
                    voided: true,
                    challenge: publicChallenge(updated, after) };
            }
            if (now < readyAt + NO_SHOW_MS ||
                entered.length !== 1) {
                return fail(CHALLENGE_REASONS.NO_SHOW_NOT_DUE, {
                    deadline: new Date(
                        readyAt + NO_SHOW_MS).toISOString() });
            }
            const winner = entered[0];
            const forfeiters = ids.filter((id) => id !== winner);
            for (const id of forfeiters) {
                await this.store.setPlayerStatus(tx, challengeId,
                    id, "FORFEIT");
            }
            if (challenge.category === CATEGORIES.KING) {
                const outcome = await this._settleKing(
                    tx, challenge, winner, now, true);
                return { ...outcome, forfeiters };
            }
            const feeBps = await this._feeBps(tx);
            if (challenge.entry_fee > 0) {
                await this.store.settleToWinner(tx, challenge.id, winner,
                    winnerPayoutUnits(challenge.entry_fee, 2, feeBps), 0);
            }
            await this._recordDecidedMatch(tx, challenge, {
                matchId: challenge.current_match_id,
                winnerId: winner,
                loserId: forfeiters[0] || null,
                winnerPayoutUnits:
                    winnerPayoutUnits(challenge.entry_fee, 2, feeBps)
            });
            await this.store.setPlayerStatus(tx, challengeId, winner, "WINNER");
            const updated = await this.store.updateChallenge(tx, challengeId, {
                status: "COMPLETED",
                winner_id: winner,
                completed_at: new Date(now).toISOString()
            });
            const after = await this.store.getPlayers(tx, challengeId);
            return { ok: true, forfeiters, winner,
                challenge: publicChallenge(updated, after) };
        });
    }

    // ---- internal: settle one King match; winner stays ----
    async _settleKing(tx, challenge, winner, now, byForfeit = false) {
        const prevChampion = challenge.champion_id;
        const streak = winner === prevChampion
            ? (challenge.champion_streak || 0) + 1 : 1;
        const feeBps = await this._feeBps(tx);
        const bonus = kingStreakBonusUnits(
            challenge.entry_fee, streak, feeBps);
        // The loser is read BEFORE the settlement, because the
        // settlement removes them from the table below - and
        // the rating hook needs both seats of this match.
        const players = await this.store.getPlayers(tx, challenge.id);
        const loser = players
            .map((p) => p.userId || p.user_id)
            .find((id) => id !== winner);
        if (challenge.entry_fee > 0) {
            await this.store.settleToWinner(tx, challenge.id, winner,
                winnerPayoutUnits(challenge.entry_fee, 2, feeBps), bonus);
        }
        const payout = kingPayoutUnits(challenge.entry_fee, streak, feeBps);
        const moved = movedBy(challenge, 2, payout);
        // The match is decided: finish the table and move the
        // rating (ranked only; a forfeit win counts like a
        // played win). Best-effort on the rating half - the
        // prize above already stands.
        await this._recordDecidedMatch(tx, challenge, {
            matchId: challenge.current_match_id,
            winnerId: winner,
            loserId: loser || null,
            winnerPayoutUnits: payout
        });
        if (loser) {
            await this.store.setPlayerStatus(tx, challenge.id, loser, "ELIMINATED");
            await this.store.removePlayer(tx, challenge.id, loser);
        }
        await this.store.setPlayerStatus(tx, challenge.id, winner, "JOINED");
        // The champion defends with a FRESH fee: re-lock it now
        // from their available balance, so the next match's pot
        // is fully escrowed before it starts. If they cannot
        // cover it, the reign ends here instead of stranding a
        // challenger.
        let canDefend = challenge.entry_fee === 0;
        if (challenge.entry_fee > 0) {
            const holder = await this.store.getPlayer(tx, winner);
            if (holder && holder.available +
                    (holder.bonus || 0) >= challenge.entry_fee) {
                try {
                    await this.store.lockFee(tx, winner,
                        challenge.entry_fee, challenge.id);
                    canDefend = true;
                } catch (error) {
                    if (error.code !== "INSUFFICIENT_FUNDS") {
                        throw error;
                    }
                }
            }
        }
        if (!canDefend) {
            const updated = await this.store.updateChallenge(tx, challenge.id, {
                status: "COMPLETED",
                winner_id: winner,
                champion_id: winner,
                champion_streak: streak,
                current_match_id: null,
                table_ready_at: null,
                completed_at: new Date(now).toISOString()
            });
            const after = await this.store.getPlayers(tx, challenge.id);
            return { ok: true, winner, streak, byForfeit, moved,
                challenge: publicChallenge(updated, after) };
        }
        const updated = await this.store.updateChallenge(tx, challenge.id, {
            status: "OPEN",
            champion_id: winner,
            champion_streak: streak,
            current_match_id: null,
            table_ready_at: null,
            started_at: null,
            expires_at: new Date(now + CHALLENGE_EXPIRY_MS).toISOString()
        });
        const after = await this.store.getPlayers(tx, challenge.id);
        return { ok: true, winner, streak, byForfeit, moved,
            challenge: publicChallenge(updated, after) };
    }

    // ---- result (internal core; engine-only, see header) ----
    //
    // engineMatchId is set ONLY by recordMatchResult (the
    // match-engine funnel): the match + seat rows are locked
    // first, the winner must be seated at THAT match, the
    // bracket node is the match row's, and the forfeit guards
    // (requireAbandonedBy / requireIdleSince, forwarded from
    // MatchSettlementService) are re-checked under those
    // locks with the same refusal wording settlePaidMatch
    // already understands. A replay of a finished match with
    // the same winner is idempotent; a different winner is a
    // RESULT_CONFLICT and moves nothing.

    async recordResult({ challengeId, winnerId, reporterId,
        bracketMatchId = null, now = Date.now(),
        engineMatchId = null, requireAbandonedBy = null,
        requireIdleSince = null }) {

        return this.store.withTransaction(async (tx) => {
            if (engineMatchId) {
                const match = typeof this.store.lockMatch === "function"
                    ? await this.store.lockMatch(tx, engineMatchId)
                    : null;
                if (!match || match.challengeId !== challengeId) {
                    return fail(CHALLENGE_REASONS.NOT_FOUND,
                        { detail: "match is not a challenge match" });
                }
                if (!match.playerIds.includes(winnerId)) {
                    return fail(CHALLENGE_REASONS.NOT_PARTICIPANT,
                        { detail: "winner is not seated at that match" });
                }
                if (match.status === "FINISHED") {
                    if (match.winnerId !== winnerId) {
                        return fail(CHALLENGE_REASONS.RESULT_CONFLICT,
                            { matchId: match.id });
                    }
                    // Reconcile, don't just replay: a finished
                    // match whose challenge is still active
                    // (settlement hook lost) settles below from
                    // the match row's recorded winner. Only a
                    // challenge that already moved on is a
                    // pure idempotent replay.
                    const row = await this.store.getChallenge(
                        tx, challengeId);
                    const node = row && row.bracket && match.nodeId
                        ? (row.bracket.matches || [])
                            .find((n) => n.id === match.nodeId)
                        : null;
                    const stranded = row &&
                        (row.status === "IN_PROGRESS" ||
                            row.status === "PLAYING") &&
                        (node ? !node.resolved
                            : row.current_match_id === match.id);
                    if (!stranded) {
                        return { ok: true, idempotent: true,
                            winner: winnerId, matchId: match.id };
                    }
                }
                if (match.status === "CANCELLED") {
                    return fail(CHALLENGE_REASONS.RESULT_CONFLICT,
                        { detail: "match was cancelled" });
                }
                if (match.nodeId) bracketMatchId = match.nodeId;
                if (requireAbandonedBy) {
                    const leftAt = match.leftAtByUser
                        ? match.leftAtByUser[requireAbandonedBy.userId]
                        : null;
                    const stillAbandoned = leftAt &&
                        new Date(leftAt).getTime() <
                            now - requireAbandonedBy.graceMs;
                    if (requireAbandonedBy.userId === winnerId ||
                        !match.playerIds.includes(
                            requireAbandonedBy.userId) ||
                        !stillAbandoned) {
                        throw new Error(
                            `Refusing to forfeit match ${match.id}: ` +
                            `player ${requireAbandonedBy.userId} is no ` +
                            "longer abandoned (reconnected or within " +
                            "the grace period).");
                    }
                }
                if (requireIdleSince) {
                    const activity = match.lastActivityAt
                        ? new Date(match.lastActivityAt).getTime()
                        : null;
                    const anyoneLeft = match.leftAtByUser &&
                        Object.values(match.leftAtByUser)
                            .some((v) => v !== null && v !== undefined);
                    if (requireIdleSince.userId === winnerId ||
                        anyoneLeft || activity === null ||
                        activity >= now - requireIdleSince.timeoutMs) {
                        throw new Error(
                            `Refusing to forfeit match ${match.id}: ` +
                            `player ${requireIdleSince.userId} is no ` +
                            "longer idle (turn advanced or the " +
                            "abandonment path owns this match).");
                    }
                }
            }
            const challenge = await this.store.getChallengeForUpdate(tx, challengeId);
            if (!challenge) return fail(CHALLENGE_REASONS.NOT_FOUND);
            if (challenge.status !== "PLAYING" &&
                challenge.status !== "IN_PROGRESS") {
                return fail(CHALLENGE_REASONS.NOT_STARTED,
                    { status: challenge.status });
            }
            const players = await this.store.getPlayers(tx, challengeId);
            const ids = players.map((p) => p.userId || p.user_id);
            if (!ids.includes(reporterId)) {
                return fail(CHALLENGE_REASONS.NOT_PARTICIPANT);
            }
            if (!ids.includes(winnerId)) {
                return fail(CHALLENGE_REASONS.NOT_PARTICIPANT,
                    { detail: "winner is not seated" });
            }

            if (challenge.category === CATEGORIES.KING) {
                return this._settleKing(tx, challenge, winnerId, now, false);
            }

            if (challenge.category === CATEGORIES.BRACKET) {
                if (!bracketMatchId) {
                    return fail(CHALLENGE_REASONS.NOT_STARTED,
                        { detail: "bracketMatchId is required" });
                }
                const { advance, playableMatches, isComplete,
                    resolveDeadBranches } =
                    await import("../../src/tournament/TournamentBracket.js");
                let bracket = challenge.bracket;
                const node = bracket.matches.find((m) => m.id === bracketMatchId);
                if (!node || node.resolved) {
                    return fail(CHALLENGE_REASONS.NOT_STARTED,
                        { detail: "unknown or resolved bracket match" });
                }
                if (node.playerA !== winnerId && node.playerB !== winnerId) {
                    return fail(CHALLENGE_REASONS.NOT_PARTICIPANT,
                        { detail: "winner is not in that bracket match" });
                }
                const loser = node.playerA === winnerId
                    ? node.playerB : node.playerA;
                bracket = advance(bracket, bracketMatchId, winnerId);
                // A voided feeder can leave the next round with a
                // lone player: they take a bye, never a table (PM
                // default 17c). The cascade runs here as well as
                // in resolveNoShow, because the result that
                // completes a feeder is what strands them.
                bracket = resolveDeadBranches(bracket);
                await this.store.setPlayerStatus(tx, challengeId, loser, "ELIMINATED");
                let currentMatchId = challenge.current_match_id;
                let tableReadyAt = challenge.table_ready_at;
                for (const next of playableMatches(bracket)) {
                    if (!next.playerA || !next.playerB) continue;
                    const exists = await this.store.getMatchForNode(tx,
                        challenge.id, next.id);
                    if (exists) continue;
                    const match = await this.store.createMatch(tx, {
                        challengeId: challenge.id,
                        nodeId: next.id,
                        playerIds: [next.playerA, next.playerB],
                        venueId: tableOf(challenge)
                    });
                    currentMatchId = match.id;
                    tableReadyAt = new Date(now).toISOString();
                    if (typeof this.store.resetPlayerEntered ===
                            "function") {
                        await this.store.resetPlayerEntered(tx,
                            challengeId, next.playerA);
                        await this.store.resetPlayerEntered(tx,
                            challengeId, next.playerB);
                    }
                }
                const complete = isComplete(bracket);
                let champion = null;
                let survivorPayout = 0;
                let survivors = 0;
                if (complete) {
                    champion = bracket.matches
                        .find((m) => m.nextMatchId === null)?.winner || winnerId;
                    // Paid from the fees still escrowed, not the
                    // original size: voided matches already
                    // refunded their entries (PM default 17c).
                    // Read BEFORE settling: settling marks every
                    // escrow SETTLED, after which the count is 0.
                    survivors = await this._bracketSurvivors(tx,
                        challenge.id);
                    survivorPayout = winnerPayoutUnits(challenge.entry_fee,
                        survivors, await this._feeBps(tx));
                    await this.store.settleToWinner(tx, challenge.id, champion,
                        survivorPayout, 0);
                    await this.store.setPlayerStatus(tx, challengeId, champion, "WINNER");
                }
                // Every decided bracket match moves rating - a
                // semi-final win as well as the final. Only the
                // champion is paid, so a non-final win carries a
                // 0 payout; the final carries the cup payout.
                const nodeMatch = await this.store.getMatchForNode(tx,
                    challenge.id, bracketMatchId);
                await this._recordDecidedMatch(tx, challenge, {
                    matchId: nodeMatch ? nodeMatch.id : null,
                    winnerId,
                    loserId: loser,
                    winnerPayoutUnits: complete ? survivorPayout : 0
                });
                const updated = await this.store.updateChallenge(tx, challengeId, {
                    bracket,
                    current_match_id: currentMatchId,
                    table_ready_at: tableReadyAt,
                    status: complete ? "COMPLETED" : "PLAYING",
                    winner_id: complete ? champion : null,
                    completed_at: complete ? new Date(now).toISOString() : null
                });
                const after = await this.store.getPlayers(tx, challengeId);
                // Before the final nothing is paid: a pot of 0.
                return { ok: true, winner: winnerId, champion,
                    moved: movedBy(challenge, survivors, survivorPayout),
                    challenge: publicChallenge(updated, after) };
            }

            // DUEL / PRACTICE, one table.
            const loser = ids.find((id) => id !== winnerId);
            const payout = winnerPayoutUnits(challenge.entry_fee, 2,
                await this._feeBps(tx));
            if (challenge.entry_fee > 0) {
                await this.store.settleToWinner(tx, challenge.id, winnerId,
                    payout, 0);
            }
            // The match is decided: finish the table and move the
            // rating (ranked only - a Practice table finishes
            // with no rating movement). Best-effort on the
            // rating half - the prize above already stands.
            await this._recordDecidedMatch(tx, challenge, {
                matchId: challenge.current_match_id,
                winnerId,
                loserId: loser || null,
                winnerPayoutUnits: payout
            });
            await this.store.setPlayerStatus(tx, challengeId, winnerId, "WINNER");
            if (loser) {
                await this.store.setPlayerStatus(tx, challengeId, loser, "ELIMINATED");
            }
            const updated = await this.store.updateChallenge(tx, challengeId, {
                status: "COMPLETED",
                winner_id: winnerId,
                completed_at: new Date(now).toISOString()
            });
            const after = await this.store.getPlayers(tx, challengeId);
            return { ok: true, winner: winnerId,
                moved: movedBy(challenge, 2, payout),
                challenge: publicChallenge(updated, after) };
        });
    }

    // ---- engine result (P0-1): the ONLY production caller
    // of recordResult. MatchSettlementService delegates here
    // for a challenge_id match; the winner is the server
    // simulation's / forfeit funnel's, never a client's.

    async recordMatchResult({ matchId, winnerId, now = Date.now(),
        requireAbandonedBy = null, requireIdleSince = null }) {
        if (!matchId || !winnerId) {
            return fail(CHALLENGE_REASONS.NOT_FOUND);
        }
        const match = await this.store.withTransaction(async (tx) =>
            typeof this.store.getMatchById === "function"
                ? this.store.getMatchById(tx, matchId) : null);
        if (!match || !match.challengeId) {
            return fail(CHALLENGE_REASONS.NOT_FOUND,
                { detail: "not a challenge match" });
        }
        if (!match.playerIds.includes(winnerId)) {
            return fail(CHALLENGE_REASONS.NOT_PARTICIPANT,
                { detail: "winner is not seated at that match" });
        }
        if (match.status === "FINISHED" &&
            match.winnerId !== winnerId) {
            return fail(CHALLENGE_REASONS.RESULT_CONFLICT, { matchId });
        }
        const outcome = await this.recordResult({
            challengeId: match.challengeId,
            winnerId,
            reporterId: winnerId,
            bracketMatchId: match.nodeId || null,
            now,
            engineMatchId: matchId,
            requireAbandonedBy,
            requireIdleSince
        });
        return { ...outcome, matchId,
            challengeId: match.challengeId };
    }

    // ---- rematch: a fresh challenge with the same terms ----

    async rematch({ challengeId, userId, now = Date.now() }) {
        const original = await this.store.withTransaction(async (tx) =>
            this.store.getChallenge(tx, challengeId));
        if (!original) return fail(CHALLENGE_REASONS.NOT_FOUND);
        if (original.status !== "COMPLETED") {
            return fail(CHALLENGE_REASONS.NOT_COMPLETED,
                { status: original.status });
        }
        const players = await this.store.withTransaction(async (tx) =>
            this.store.getPlayers(tx, challengeId));
        if (!players.some((p) => (p.userId || p.user_id) === userId)) {
            return fail(CHALLENGE_REASONS.NOT_PARTICIPANT);
        }
        // A private duel rematches privately against the same
        // opponent (roles swap: the rematcher invites). An
        // open challenge rematches open, as before.
        const opponent = players
            .map((pl) => pl.userId || pl.user_id)
            .find((id) => id !== userId);
        return this.create({
            creatorId: userId,
            category: original.category,
            entryFeeUnits: original.entry_fee,
            size: original.size,
            invitedUserId: original.invited_user_id && opponent
                ? opponent : null,
            venueId: original.venue_id || null,
            now
        });
    }

    // ---- expiry sweep (called by a reaper; also by the routes
    // before a board read, so an expired challenge never offers
    // a Join button it cannot honour) ----

    async expireSweep({ now = Date.now() } = {}) {
        const expired = [];
        const resolved = [];
        await this.store.withTransaction(async (tx) => {
            const open = await this.store.listOpen(tx);
            for (const challenge of open) {
                if (now < new Date(challenge.expires_at).getTime()) continue;
                const locked = await this.store.getChallengeForUpdate(tx, challenge.id);
                if (!locked || locked.status !== "OPEN") continue;
                await this._refundAll(tx, locked);
                await this.store.updateChallenge(tx, locked.id, {
                    status: "EXPIRED",
                    completed_at: new Date(now).toISOString()
                });
                expired.push(locked.id);
            }
        });
        // P0-1: IN_PROGRESS / PLAYING past their deadline are
        // resolved too - a filled challenge whose players
        // never enter (or whose match was cancelled / went
        // stale) must not lock escrow forever. Each challenge
        // resolves in its own transaction; one failure is
        // logged and never blocks the rest of the sweep. A
        // finished match whose challenge never settled (the
        // engine hook was lost to a restart) is reconciled
        // from the match row's recorded winner first.
        const active = typeof this.store.listActive === "function"
            ? await this.store.withTransaction(async (tx) =>
                this.store.listActive(tx))
            : [];
        for (const challenge of active) {
            try {
                const matches = await this.store.withTransaction(
                    async (tx) => this._matches(tx, challenge.id)) || [];
                const finished = matches.find((m) =>
                    m.status === "FINISHED" && m.winnerId &&
                    (challenge.category === CATEGORIES.BRACKET
                        ? !(challenge.bracket?.matches || [])
                            .find((n) => n.id === m.nodeId)?.resolved
                        : challenge.current_match_id === m.id));
                if (finished) {
                    const outcome = await this.recordMatchResult({
                        matchId: finished.id,
                        winnerId: finished.winnerId, now });
                    if (outcome.ok) {
                        resolved.push(challenge.id);
                        continue;
                    }
                }
                const readyAt = new Date(
                    challenge.table_ready_at || 0).getTime();
                const cancelled = matches.some((m) =>
                    m.status === "CANCELLED" &&
                    (challenge.category !== CATEGORIES.BRACKET ||
                        !(challenge.bracket?.matches || [])
                            .find((n) => n.id === m.nodeId)?.resolved));
                if (!cancelled && now < readyAt + NO_SHOW_MS) {
                    continue;
                }
                const outcome = await this.resolveNoShow({
                    challengeId: challenge.id, now });
                if (outcome.ok) resolved.push(challenge.id);
            } catch (error) {
                console.error(
                    "[challenges] expiry resolution failed for " +
                    `challenge ${challenge.id}: ${error.message}`);
            }
        }
        return { ok: true, expired, resolved };
    }

    // ---- reads ----

    // The board for one viewer: open challenges for everyone,
    // plus the viewer's own private ones (thrown or invited).
    // No viewer = open only; a private challenge never lists
    // for a third party.
    async getBoard(viewerId = null) {
        await this.expireSweep({});
        const rows = await this.store.withTransaction(async (tx) =>
            this.store.listOpen(tx, viewerId));
        const board = [];
        for (const row of rows) {
            const players = await this.store.withTransaction(async (tx) =>
                this.store.getPlayers(tx, row.id));
            board.push(publicChallenge(row, players, viewerId));
        }
        return { ok: true, challenges: board };
    }

    async getChallenge(challengeId, viewerId = null) {
        const row = await this.store.withTransaction(async (tx) =>
            this.store.getChallenge(tx, challengeId));
        if (!row) return fail(CHALLENGE_REASONS.NOT_FOUND);
        const players = await this.store.withTransaction(async (tx) =>
            this.store.getPlayers(tx, challengeId));
        // A private challenge does not exist for anyone but
        // its creator, invitee and seated players.
        if (row.invited_user_id && viewerId !== row.creator_id &&
            viewerId !== row.invited_user_id &&
            !players.some((pl) =>
                (pl.userId || pl.user_id) === viewerId)) {
            return fail(CHALLENGE_REASONS.NOT_FOUND);
        }
        const matches = await this.store.withTransaction(async (tx) =>
            this._matches(tx, challengeId));
        return { ok: true,
            challenge: publicChallenge(row, players, viewerId,
                matches) };
    }

    // The player's own challenge history: every challenge
    // they sat at, newest first, each row marked WON / LOST
    // once it completed, plus their challenge win-rate and
    // streaks (plan P4). The stats count completed challenge
    // ROWS - a King reign or a bracket cup is one row; the
    // per-match wins inside it are in the users counters and
    // the match history instead. No hidden point, no wallet
    // figure anywhere in this response.
    async getMine(userId) {
        const rows = await this.store.withTransaction(async (tx) =>
            this.store.listForUser(tx, userId));
        const stats = await this.getChallengeStats(userId);
        const out = [];
        for (const row of rows) {
            const players = await this.store.withTransaction(async (tx) =>
                this.store.getPlayers(tx, row.id));
            const matches = await this.store.withTransaction(
                async (tx) => this._matches(tx, row.id));
            const challenge = publicChallenge(row, players, userId,
                matches);
            challenge.result = row.status === "COMPLETED"
                ? (row.winner_id === userId ? "WON" : "LOST")
                : null;
            out.push(challenge);
        }
        return { ok: true, challenges: out, stats };
    }
}
