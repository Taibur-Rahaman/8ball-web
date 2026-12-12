// ============================================================
// TOURNAMENT FIXTURES (P1F-26 / N1)
// ============================================================
//
// Builds real tournaments on the LIVE SCRATCH database for the
// tournament suites' live sections. Two rules make this file safe
// to import from a suite that has severed the application pool:
//
//   1. It imports NOTHING from the application. The tournament
//      service is passed in by the caller (`service`), and so is
//      the database (`db`). No path from this file can reach
//      server/config/database.js, so it cannot bind a process to
//      the configured database - the one failure mode recorded in
//      server/tests/TOURNAMENT_E2E_RUNBOOK.md.
//
//   2. Only users and wallets are written by SQL. Tournaments,
//      registrations, escrows and ledger rows are created by the
//      REAL service under test, exactly as TournamentMatchE2ETest
//      and TournamentPostgresIntegrationTest already do. No escrow,
//      bracket, match or ledger row is ever fabricated here.
//
// A fixture that cannot be built THROWS. It never returns a
// partial result and never turns into a skip: a broken fixture is
// a failure, not an absence of evidence.
//
// Usernames carry a fixed prefix and every address ends in
// @test.invalid, the shape scripts/inspect-test-residue.mjs
// recognises.

import crypto from "node:crypto";

/** The stake TournamentPostgresIntegrationTest already proves legal. */
export const FIXTURE_ENTRY_FEE = 2_000_000;

/** Comfortably above one entry fee. */
export const FIXTURE_START_BALANCE = 10_000_000;

/** A legal bracket size (ALLOWED_SIZES is 4, 8, 16). */
export const FIXTURE_SEATS = 4;

function requireDb(db, who) {
    if (!db || typeof db.query !== "function") {
        throw new Error(`${who}: an explicit scratch db is required`);
    }
}

function requireService(service, who) {
    if (!service ||
        typeof service.create !== "function" ||
        typeof service.register !== "function") {
        throw new Error(
            `${who}: the tournament service must be passed in`);
    }
}

/**
 * One user and one funded wallet.
 *
 * users.username is varchar(30); the address is kept within the
 * same bound. Both are checked rather than assumed.
 */
export async function makeUser({
    db,
    label = "user",
    balance = FIXTURE_START_BALANCE
} = {}) {

    requireDb(db, "makeUser");

    if (!Number.isInteger(balance) || balance < 0) {
        throw new Error(`makeUser: invalid balance ${balance}`);
    }

    const unique = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
    const short = String(label).replace(/[^a-z0-9]/gi, "").slice(0, 4);
    const tag = `tfx_${short}_${unique}`;
    const email = `${tag}@test.invalid`;

    if (tag.length > 30 || email.length > 30) {
        throw new Error(
            `makeUser: fixture tag too long: "${tag}" / "${email}"`);
    }

    const created = await db.query(
        `INSERT INTO users (username, email, password_hash)
         VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
        [tag, email]);

    const id = created.rows[0].id;

    await db.query(
        `INSERT INTO wallets (user_id, available_balance)
         VALUES ($1, $2)`,
        [id, balance]);

    return { id, username: tag };

}

/**
 * A tournament built by the real service, with `registerCount`
 * players registered through the real service.
 *
 * Every service call carries `{ db }` explicitly: the suites that
 * use this have severed the application pool, so an omitted `db`
 * would reach the severed pool rather than the scratch database.
 * create() takes it as its SECOND argument.
 */
export async function seedTournament({
    db,
    service,
    maxPlayers = FIXTURE_SEATS,
    entryFeeUnits = FIXTURE_ENTRY_FEE,
    registerCount = 0,
    name = "N1 Cup"
} = {}) {

    requireDb(db, "seedTournament");
    requireService(service, "seedTournament");

    if (!Number.isInteger(registerCount) ||
        registerCount < 0 || registerCount > maxPlayers) {
        throw new Error(
            `seedTournament: invalid registerCount ${registerCount}`);
    }

    const tournament = await service.create({
        name: `${name} ${crypto.randomUUID().slice(0, 8)}`,
        entryFeeUnits,
        maxPlayers
    }, { db });

    if (!tournament || !tournament.id) {
        throw new Error(
            "seedTournament: create() returned no tournament: " +
            JSON.stringify(tournament));
    }

    const players = [];

    for (let i = 0; i < registerCount; i += 1) {

        const user = await makeUser({ db, label: `p${i + 1}` });

        const result = await service.register(
            tournament.id, user.id, { db });

        if (!result || result.success === false) {
            throw new Error(
                `seedTournament: registration ${i + 1} refused: ` +
                JSON.stringify(result));
        }

        players.push(user);

    }

    return { tournament, players };

}

/** A wallet's two balances, as numbers. */
export async function readWallet(db, userId) {

    requireDb(db, "readWallet");

    const r = await db.query(
        `SELECT available_balance, locked_balance
         FROM wallets WHERE user_id = $1`, [userId]);

    if (r.rows.length !== 1) {
        throw new Error(`readWallet: no wallet for ${userId}`);
    }

    return {
        available: Number(r.rows[0].available_balance),
        locked: Number(r.rows[0].locked_balance)
    };

}

/**
 * Ledger rows for a reference, optionally narrowed to one user and
 * one type. With neither, it counts EVERY row for the reference -
 * which is how "nothing else was written" is asserted without
 * having to name every type that must not appear.
 */
export async function countLedger(db, {
    referenceId,
    userId = null,
    type = null
} = {}) {

    requireDb(db, "countLedger");

    if (!referenceId) {
        throw new Error("countLedger: referenceId is required");
    }

    const r = await db.query(
        `SELECT COUNT(*)::int AS n FROM wallet_transactions
         WHERE reference_id = $1
         AND ($2::text IS NULL OR user_id::text = $2::text)
         AND ($3::text IS NULL OR type::text = $3::text)`,
        [referenceId, userId, type]);

    return Number(r.rows[0].n);

}
