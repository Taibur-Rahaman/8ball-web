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
// ---- RESULT REPORTING (v1 TRUST MODEL, READ THIS) ----
// recordResult() accepts a winner named by a PARTICIPANT.
// That is weaker than server-authoritative settlement from a
// played match, and it is the honest v1 limit: the match
// engine does not yet report challenge results back here, so
// there is no server-observed winner to settle from. A loser
// who never reports leaves the challenge IN_PROGRESS until
// the no-show / expiry paths resolve it; a disputed result
// has no resolution in v1. The follow-up is a settlement hook
// from the match engine (MatchSettlementService) naming the
// challenge winner - listed NOT DONE in ws1-challenges-summary.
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
import MatchService from "./MatchService.js";

export const LEDGER_CHALLENGE_ENTRY = "CHALLENGE_ENTRY";
export const LEDGER_CHALLENGE_REFUND = "CHALLENGE_REFUND";
export const LEDGER_CHALLENGE_WIN = "CHALLENGE_WIN";
export const LEDGER_CHALLENGE_STREAK = "CHALLENGE_STREAK";

export const CHALLENGE_REASONS = Object.freeze({
    NOT_FOUND: "NOT_FOUND",
    BAD_CATEGORY: "BAD_CATEGORY",
    BAD_SIZE: "BAD_SIZE",
    BAD_FEE: "BAD_FEE",
    TIER_LOCK: "TIER_LOCK",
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
    NO_SHOW_NOT_DUE: "NO_SHOW_NOT_DUE"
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
        this.matches = new Map();
        this._seq = 0;
    }

    seedPlayer(userId, {
        available = 0,
        rating = 1000,
        lastIp = null,
        lastUserAgent = null
    } = {}) {
        this.wallets.set(userId, {
            available, locked: 0, rating, lastIp, lastUserAgent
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
            matches: [...this.matches]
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
            throw error;
        }
    }

    async getPlayer(_tx, userId) {
        const w = this.wallets.get(userId);
        if (!w) return null;
        return { id: userId, rating: w.rating, available: w.available,
            locked: w.locked, lastIp: w.lastIp, lastUserAgent: w.lastUserAgent };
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
        const row = { id: this._id("ch"), ...data };
        this.challenges.set(row.id, row);
        this.players.set(row.id, []);
        return row;
    }

    async updateChallenge(_tx, id, patch) {
        const row = this.challenges.get(id);
        if (!row) return null;
        Object.assign(row, patch);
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

    async lockFee(_tx, userId, amount, challengeId) {
        const w = this.wallets.get(userId);
        if (!w) throw Object.assign(new Error("No wallet."), { code: "NO_WALLET" });
        if (w.available < amount) {
            throw Object.assign(new Error("Insufficient funds."),
                { code: "INSUFFICIENT_FUNDS" });
        }
        const before = w.available;
        w.available -= amount;
        w.locked += amount;
        this.ledger.push({ userId, type: LEDGER_CHALLENGE_ENTRY,
            amount, balanceBefore: before, balanceAfter: w.available,
            referenceId: challengeId });
        const escrow = { id: this._id("esc"), challengeId, userId,
            amount, status: "LOCKED" };
        this.escrows.push(escrow);
        return escrow;
    }

    async refundEscrow(_tx, escrow) {
        const w = this.wallets.get(escrow.userId);
        if (!w || escrow.status !== "LOCKED") return;
        const before = w.available;
        w.locked -= escrow.amount;
        w.available += escrow.amount;
        escrow.status = "REFUNDED";
        this.ledger.push({ userId: escrow.userId,
            type: LEDGER_CHALLENGE_REFUND, amount: escrow.amount,
            balanceBefore: before, balanceAfter: w.available,
            referenceId: escrow.challengeId });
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
        w.available += netPayout + streakBonus;
        // The winner's own fee was locked, not available: release
        // it from locked without touching available twice.
        const own = locked.find((e) => e.userId === winnerId);
        if (own) w.locked -= own.amount;
        // Losers' locked balances drop by their fee; the money
        // moves to the winner's available above, once, in full.
        for (const e of locked) {
            if (e.userId === winnerId) continue;
            const lw = this.wallets.get(e.userId);
            if (lw) lw.locked -= e.amount;
        }
        this.ledger.push({ userId: winnerId, type: LEDGER_CHALLENGE_WIN,
            amount: netPayout, balanceBefore: before,
            balanceAfter: w.available, referenceId: challengeId });
        if (streakBonus > 0) {
            this.ledger.push({ userId: winnerId,
                type: LEDGER_CHALLENGE_STREAK, amount: streakBonus,
                balanceBefore: w.available,
                balanceAfter: w.available, referenceId: challengeId });
        }
    }

    async createMatch(_tx, { challengeId, nodeId, playerIds }) {
        const id = this._id("match");
        this.matches.set(id, { id, challengeId, nodeId, playerIds });
        return { id };
    }

    async getMatchForNode(_tx, challengeId, nodeId) {
        for (const m of this.matches.values()) {
            if (m.challengeId === challengeId && m.nodeId === nodeId) {
                return { id: m.id };
            }
        }
        return null;
    }

    async listOpen(_tx) {
        return [...this.challenges.values()]
            .filter((c) => c.status === "OPEN")
            .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    }

    async listForUser(_tx, userId) {
        const mine = [];
        for (const [cid, list] of this.players) {
            if (list.some((p) => p.userId === userId)) {
                mine.push(this.challenges.get(cid));
            }
        }
        return mine.filter(Boolean)
            .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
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
            "SELECT id, rating FROM users WHERE id = $1", [userId]);
        if (user.rows.length === 0) return null;
        const wallet = await tx.query(
            `SELECT available_balance, locked_balance FROM wallets
             WHERE user_id = $1`, [userId]);
        // Last-known IP / user-agent: the most recent refresh
        // token (AuthService records both on issue). No device
        // fingerprint exists anywhere in the schema; this is
        // the heuristic the anti-collusion check has to work
        // with (see the service header).
        const seen = await tx.query(
            `SELECT ip_address, user_agent FROM refresh_tokens
             WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`,
            [userId]);
        return {
            id: user.rows[0].id,
            rating: Number(user.rows[0].rating),
            available: wallet.rows.length
                ? Number(wallet.rows[0].available_balance) : 0,
            locked: wallet.rows.length
                ? Number(wallet.rows[0].locked_balance) : 0,
            lastIp: seen.rows.length ? seen.rows[0].ip_address : null,
            lastUserAgent: seen.rows.length ? seen.rows[0].user_agent : null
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
                started_at, completed_at, winner_id
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
             RETURNING *`,
            [data.creator_id, data.category, data.tier, data.entry_fee,
                data.size, data.status, data.bracket || null,
                data.champion_id || null, data.champion_streak || 0,
                data.current_match_id || null, data.table_ready_at || null,
                data.expires_at, data.started_at || null,
                data.completed_at || null, data.winner_id || null]);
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
            amount: Number(e.amount), status: e.status
        }));
    }

    async lockFee(tx, userId, amount, challengeId) {
        const wallet = await tx.query(
            `SELECT available_balance, locked_balance FROM wallets
             WHERE user_id = $1 FOR UPDATE`, [userId]);
        if (wallet.rows.length === 0) {
            throw Object.assign(new Error("No wallet."),
                { code: "NO_WALLET" });
        }
        const available = Number(wallet.rows[0].available_balance);
        const locked = Number(wallet.rows[0].locked_balance);
        if (available < amount) {
            throw Object.assign(new Error("Insufficient funds."),
                { code: "INSUFFICIENT_FUNDS" });
        }
        const newAvailable = available - amount;
        const newLocked = locked + amount;
        await tx.query(
            `UPDATE wallets SET available_balance = $1,
                locked_balance = $2, updated_at = NOW()
             WHERE user_id = $3`,
            [newAvailable, newLocked, userId]);
        await tx.query(
            `INSERT INTO wallet_transactions (
                user_id, type, amount, balance_before, balance_after,
                reference_id, description
             ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [userId, LEDGER_CHALLENGE_ENTRY, amount, available,
                newAvailable, challengeId, "Challenge entry fee locked."]);
        const r = await tx.query(
            `INSERT INTO escrows (
                match_id, tournament_id, challenge_id, user_id,
                amount, status
             ) VALUES (NULL, NULL, $1, $2, $3, 'LOCKED') RETURNING *`,
            [challengeId, userId, amount]);
        return { id: r.rows[0].id, challengeId, userId, amount,
            status: "LOCKED" };
    }

    async refundEscrow(tx, escrow) {
        if (escrow.status !== "LOCKED") return;
        const wallet = await tx.query(
            `SELECT available_balance, locked_balance FROM wallets
             WHERE user_id = $1 FOR UPDATE`, [escrow.userId]);
        if (wallet.rows.length === 0) return;
        const available = Number(wallet.rows[0].available_balance);
        const locked = Number(wallet.rows[0].locked_balance);
        await tx.query(
            `UPDATE wallets SET available_balance = $1,
                locked_balance = $2, updated_at = NOW()
             WHERE user_id = $3`,
            [available + escrow.amount, locked - escrow.amount,
                escrow.userId]);
        await tx.query(
            `UPDATE escrows SET status = 'REFUNDED' WHERE id = $1`,
            [escrow.id]);
        await tx.query(
            `INSERT INTO wallet_transactions (
                user_id, type, amount, balance_before, balance_after,
                reference_id, description
             ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [escrow.userId, LEDGER_CHALLENGE_REFUND, escrow.amount,
                available, available + escrow.amount,
                escrow.challengeId, "Challenge entry fee refunded."]);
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
            `SELECT available_balance, locked_balance FROM wallets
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
                await tx.query(
                    `UPDATE wallets SET locked_balance =
                        locked_balance - $2 WHERE user_id = $1`,
                    [e.user_id, Number(e.amount)]);
            }
        }
        const available = Number(wallet.rows[0].available_balance);
        const lockedBal = Number(wallet.rows[0].locked_balance);
        const own = locked.rows.find((e) => e.user_id === winnerId);
        const ownFee = own ? Number(own.amount) : 0;
        const after = available + netPayout + streakBonus;
        await tx.query(
            `UPDATE wallets SET available_balance = $1,
                locked_balance = $2, updated_at = NOW()
             WHERE user_id = $3`,
            [after, lockedBal - ownFee, winnerId]);
        await tx.query(
            `INSERT INTO wallet_transactions (
                user_id, type, amount, balance_before, balance_after,
                reference_id, description
             ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [winnerId, LEDGER_CHALLENGE_WIN, netPayout, available,
                after, challengeId, "Challenge win payout."]);
        if (streakBonus > 0) {
            await tx.query(
                `INSERT INTO wallet_transactions (
                    user_id, type, amount, balance_before,
                    balance_after, reference_id, description
                 ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                [winnerId, LEDGER_CHALLENGE_STREAK, streakBonus, after,
                    after, challengeId, "King of the Table streak bonus."]);
        }
    }

    async createMatch(tx, { challengeId, nodeId, playerIds }) {
        const match = await MatchService.createMatch(
            "CHALLENGE", 0, tx);
        await tx.query(
            `UPDATE matches SET challenge_id = $2,
                challenge_match_id = $3 WHERE id = $1`,
            [match.id, challengeId, nodeId || null]);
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

    async listOpen(tx) {
        const r = await tx.query(
            `SELECT * FROM challenges WHERE status = 'OPEN'
             ORDER BY created_at DESC LIMIT 100`);
        return r.rows.map(challengeRow);
    }

    async listForUser(tx, userId) {
        const r = await tx.query(
            `SELECT c.* FROM challenges c
             JOIN challenge_players p ON p.challenge_id = c.id
             WHERE p.user_id = $1 ORDER BY c.created_at DESC`,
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

function publicChallenge(challenge, players) {
    if (!challenge) return null;
    return {
        id: challenge.id,
        creatorId: challenge.creator_id,
        category: challenge.category,
        tier: challenge.tier,
        entryFeeUnits: challenge.entry_fee,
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

export default class ChallengeService {

    constructor(store = new PostgresChallengeStore()) {
        this.store = store;
    }

    // ---- internal: refund every locked escrow of a challenge ----
    async _refundAll(tx, challenge) {
        const escrows = await this.store.getEscrows(tx, challenge.id);
        for (const escrow of escrows) {
            await this.store.refundEscrow(tx, escrow);
        }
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
                    playerIds: [node.playerA, node.playerB]
                });
                if (!currentMatchId) currentMatchId = match.id;
            }
        } else {
            if (!currentMatchId) {
                const match = await this.store.createMatch(tx, {
                    challengeId: challenge.id,
                    nodeId: null,
                    playerIds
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
        size = null, ipAddress = null, userAgent = null, now = Date.now() }) {

        if (!Object.values(CATEGORIES).includes(category)) {
            return fail(CHALLENGE_REASONS.BAD_CATEGORY);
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

        return this.store.withTransaction(async (tx) => {
            const creator = await this.store.getPlayer(tx, creatorId);
            if (!creator) return fail(CHALLENGE_REASONS.NOT_FOUND);
            if (!tierLockAllows(creator.rating, entryFeeUnits)) {
                return fail(CHALLENGE_REASONS.TIER_LOCK, {
                    playerTier: tierForRating(creator.rating),
                    challengeTier: tierForEntryFeeUnits(entryFeeUnits)
                });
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
                winner_id: null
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
            return { ok: true, challenge: publicChallenge(challenge, players) };
        }).catch((error) => {
            if (error.reason) return fail(error.reason);
            throw error;
        });
    }

    // ---- join ----

    async join({ challengeId, userId, ipAddress = null,
        userAgent = null, now = Date.now() }) {

        return this.store.withTransaction(async (tx) => {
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
            if (players.length >= challenge.size) {
                return fail(CHALLENGE_REASONS.FULL,
                    { filled: players.length, size: challenge.size });
            }
            const joiner = await this.store.getPlayer(tx, userId);
            if (!joiner) return fail(CHALLENGE_REASONS.NOT_FOUND);
            if (!tierLockAllows(joiner.rating, challenge.entry_fee)) {
                return fail(CHALLENGE_REASONS.TIER_LOCK, {
                    playerTier: tierForRating(joiner.rating),
                    challengeTier: challenge.tier
                });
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
            await this.store.insertPlayer(tx, challengeId, userId,
                players.length + 1);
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

    // ---- start (creator, once the minimum is met; the retry path
    // for a failed auto-start) ----

    async start({ challengeId, userId, now = Date.now() }) {
        return this.store.withTransaction(async (tx) => {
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
    }

    // ---- enter the table ----

    async enterTable({ challengeId, userId, now = Date.now() }) {
        return this.store.withTransaction(async (tx) => {
            const challenge = await this.store.getChallengeForUpdate(tx, challengeId);
            if (!challenge) return fail(CHALLENGE_REASONS.NOT_FOUND);
            if (challenge.status !== "IN_PROGRESS") {
                return fail(CHALLENGE_REASONS.NOT_READY,
                    { status: challenge.status });
            }
            const players = await this.store.getPlayers(tx, challengeId);
            const me = players.find((p) => (p.userId || p.user_id) === userId);
            if (!me) return fail(CHALLENGE_REASONS.NOT_PARTICIPANT);
            await this.store.setPlayerStatus(tx, challengeId, userId,
                "ENTERED", new Date(now).toISOString());
            const after = await this.store.getPlayers(tx, challengeId);
            // DUEL / KING / PRACTICE: the table is live once both
            // seats entered. BRACKET: each round-1 table is live
            // once its two players entered; the challenge stays
            // IN_PROGRESS until the bracket resolves.
            const entered = after.filter((p) => p.status === "ENTERED").length;
            let status = challenge.status;
            if (challenge.category !== CATEGORIES.BRACKET &&
                entered >= after.length && after.length > 0) {
                status = "PLAYING";
                await this.store.updateChallenge(tx, challengeId,
                    { status });
            }
            const current = await this.store.getChallenge(tx, challengeId);
            return { ok: true,
                challenge: publicChallenge(current, after),
                entered, seated: after.length };
        });
    }

    // ---- no-show ----

    async resolveNoShow({ challengeId, now = Date.now() }) {
        return this.store.withTransaction(async (tx) => {
            const challenge = await this.store.getChallengeForUpdate(tx, challengeId);
            if (!challenge) return fail(CHALLENGE_REASONS.NOT_FOUND);
            if (challenge.status !== "IN_PROGRESS") {
                return fail(CHALLENGE_REASONS.NOT_READY,
                    { status: challenge.status });
            }
            const readyAt = new Date(challenge.table_ready_at || 0).getTime();
            if (now < readyAt + NO_SHOW_MS) {
                return fail(CHALLENGE_REASONS.NO_SHOW_NOT_DUE, {
                    deadline: new Date(readyAt + NO_SHOW_MS).toISOString() });
            }
            const players = await this.store.getPlayers(tx, challengeId);
            const ids = players.map((p) => p.userId || p.user_id);
            const enteredIds = players
                .filter((p) => p.status === "ENTERED")
                .map((p) => p.userId || p.user_id);
            const { forfeiters, entered } = noShowOutcome(ids, enteredIds);

            for (const id of forfeiters) {
                await this.store.setPlayerStatus(tx, challengeId, id, "FORFEIT");
            }

            // BRACKET: each forfeiter loses their round-1 match;
            // the entered opponent advances. Both absent in a
            // pairing: the higher seed (smaller seed number)
            // advances - deterministic, documented, never a void
            // that strands seven other players' fees.
            if (challenge.category === CATEGORIES.BRACKET) {
                const { advance, playableMatches, isComplete } =
                    await import("../../src/tournament/TournamentBracket.js");
                let bracket = challenge.bracket;
                for (const node of bracket.matches.filter((m) => m.round === 1)) {
                    const aForfeit = forfeiters.includes(node.playerA);
                    const bForfeit = forfeiters.includes(node.playerB);
                    if (!aForfeit && !bForfeit) continue;
                    let winner = null;
                    if (aForfeit && !bForfeit) winner = node.playerB;
                    else if (bForfeit && !aForfeit) winner = node.playerA;
                    else winner = node.seedA < node.seedB
                        ? node.playerA : node.playerB;
                    bracket = advance(bracket, node.id, winner);
                }
                // Open the next-round tables whose pairings are now known.
                let currentMatchId = challenge.current_match_id;
                for (const next of playableMatches(bracket)) {
                    if (!next.playerA || !next.playerB) continue;
                    const exists = await this.store.getMatchForNode(tx,
                        challenge.id, next.id);
                    if (exists) continue;
                    const match = await this.store.createMatch(tx, {
                        challengeId: challenge.id,
                        nodeId: next.id,
                        playerIds: [next.playerA, next.playerB]
                    });
                    if (!currentMatchId) currentMatchId = match.id;
                }
                const updated = await this.store.updateChallenge(tx, challengeId, {
                    bracket,
                    current_match_id: currentMatchId,
                    status: isComplete(bracket) ? "COMPLETED" : "PLAYING",
                    completed_at: isComplete(bracket)
                        ? new Date(now).toISOString() : null,
                    winner_id: isComplete(bracket)
                        ? bracket.matches.find((m) => m.nextMatchId === null)?.winner
                        : null
                });
                if (isComplete(bracket)) {
                    const champion = updated.winner_id;
                    if (champion) {
                        await this.store.settleToWinner(tx, challenge.id,
                            champion,
                            winnerPayoutUnits(challenge.entry_fee, challenge.size), 0);
                    }
                }
                const after = await this.store.getPlayers(tx, challengeId);
                return { ok: true, forfeiters,
                    challenge: publicChallenge(updated, after) };
            }

            // DUEL / KING / PRACTICE, one table.
            if (entered.length === 1) {
                const winner = entered[0];
                if (challenge.category === CATEGORIES.KING) {
                    return this._settleKing(tx, challenge, winner, now, true);
                }
                if (challenge.entry_fee > 0) {
                    await this.store.settleToWinner(tx, challenge.id, winner,
                        winnerPayoutUnits(challenge.entry_fee, 2), 0);
                }
                await this.store.setPlayerStatus(tx, challengeId, winner, "WINNER");
                const updated = await this.store.updateChallenge(tx, challengeId, {
                    status: "COMPLETED",
                    winner_id: winner,
                    completed_at: new Date(now).toISOString()
                });
                const after = await this.store.getPlayers(tx, challengeId);
                return { ok: true, forfeiters, winner,
                    challenge: publicChallenge(updated, after) };
            }

            // Nobody entered: void, everybody refunded.
            await this._refundAll(tx, challenge);
            const updated = await this.store.updateChallenge(tx, challengeId, {
                status: "CANCELLED",
                completed_at: new Date(now).toISOString()
            });
            const after = await this.store.getPlayers(tx, challengeId);
            return { ok: true, forfeiters, winner: null, voided: true,
                challenge: publicChallenge(updated, after) };
        });
    }

    // ---- internal: settle one King match; winner stays ----
    async _settleKing(tx, challenge, winner, now, byForfeit = false) {
        const prevChampion = challenge.champion_id;
        const streak = winner === prevChampion
            ? (challenge.champion_streak || 0) + 1 : 1;
        const bonus = kingStreakBonusUnits(challenge.entry_fee, streak);
        if (challenge.entry_fee > 0) {
            await this.store.settleToWinner(tx, challenge.id, winner,
                winnerPayoutUnits(challenge.entry_fee, 2), bonus);
        }
        const players = await this.store.getPlayers(tx, challenge.id);
        const loser = players
            .map((p) => p.userId || p.user_id)
            .find((id) => id !== winner);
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
            if (holder && holder.available >= challenge.entry_fee) {
                await this.store.lockFee(tx, winner,
                    challenge.entry_fee, challenge.id);
                canDefend = true;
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
            return { ok: true, winner, streak, byForfeit,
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
        return { ok: true, winner, streak, byForfeit,
            challenge: publicChallenge(updated, after) };
    }

    // ---- result (participant-reported; see the header) ----

    async recordResult({ challengeId, winnerId, reporterId,
        bracketMatchId = null, now = Date.now() }) {

        return this.store.withTransaction(async (tx) => {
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
                const { advance, playableMatches, isComplete } =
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
                await this.store.setPlayerStatus(tx, challengeId, loser, "ELIMINATED");
                let currentMatchId = challenge.current_match_id;
                for (const next of playableMatches(bracket)) {
                    if (!next.playerA || !next.playerB) continue;
                    const exists = await this.store.getMatchForNode(tx,
                        challenge.id, next.id);
                    if (exists) continue;
                    const match = await this.store.createMatch(tx, {
                        challengeId: challenge.id,
                        nodeId: next.id,
                        playerIds: [next.playerA, next.playerB]
                    });
                    if (!currentMatchId) currentMatchId = match.id;
                }
                const complete = isComplete(bracket);
                let champion = null;
                if (complete) {
                    champion = bracket.matches
                        .find((m) => m.nextMatchId === null)?.winner || winnerId;
                    await this.store.settleToWinner(tx, challenge.id, champion,
                        winnerPayoutUnits(challenge.entry_fee, challenge.size), 0);
                    await this.store.setPlayerStatus(tx, challengeId, champion, "WINNER");
                }
                const updated = await this.store.updateChallenge(tx, challengeId, {
                    bracket,
                    current_match_id: currentMatchId,
                    status: complete ? "COMPLETED" : "PLAYING",
                    winner_id: complete ? champion : null,
                    completed_at: complete ? new Date(now).toISOString() : null
                });
                const after = await this.store.getPlayers(tx, challengeId);
                return { ok: true, winner: winnerId, champion,
                    challenge: publicChallenge(updated, after) };
            }

            // DUEL / PRACTICE, one table.
            if (challenge.entry_fee > 0) {
                await this.store.settleToWinner(tx, challenge.id, winnerId,
                    winnerPayoutUnits(challenge.entry_fee, 2), 0);
            }
            await this.store.setPlayerStatus(tx, challengeId, winnerId, "WINNER");
            const loser = ids.find((id) => id !== winnerId);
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
                challenge: publicChallenge(updated, after) };
        });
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
        return this.create({
            creatorId: userId,
            category: original.category,
            entryFeeUnits: original.entry_fee,
            size: original.size,
            now
        });
    }

    // ---- expiry sweep (called by a reaper; also by the routes
    // before a board read, so an expired challenge never offers
    // a Join button it cannot honour) ----

    async expireSweep({ now = Date.now() } = {}) {
        const expired = [];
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
        return { ok: true, expired };
    }

    // ---- reads ----

    async getBoard() {
        await this.expireSweep({});
        const rows = await this.store.withTransaction(async (tx) =>
            this.store.listOpen(tx));
        const board = [];
        for (const row of rows) {
            const players = await this.store.withTransaction(async (tx) =>
                this.store.getPlayers(tx, row.id));
            board.push(publicChallenge(row, players));
        }
        return { ok: true, challenges: board };
    }

    async getChallenge(challengeId) {
        const row = await this.store.withTransaction(async (tx) =>
            this.store.getChallenge(tx, challengeId));
        if (!row) return fail(CHALLENGE_REASONS.NOT_FOUND);
        const players = await this.store.withTransaction(async (tx) =>
            this.store.getPlayers(tx, challengeId));
        return { ok: true, challenge: publicChallenge(row, players) };
    }

    async getMine(userId) {
        const rows = await this.store.withTransaction(async (tx) =>
            this.store.listForUser(tx, userId));
        const out = [];
        for (const row of rows) {
            const players = await this.store.withTransaction(async (tx) =>
                this.store.getPlayers(tx, row.id));
            out.push(publicChallenge(row, players));
        }
        return { ok: true, challenges: out };
    }
}
