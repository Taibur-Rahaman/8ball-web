// ---- FIRST IMPORT, AND THE ORDER IS LOAD-BEARING TWICE ----
//
// Every database suite in server/tests/ opens with this exact
// line. scratchDatabase.js deliberately does NOT load dotenv
// itself - it reads process.env and leaves loading to the entry
// point - so a caller that skips this gets an environment with no
// DB_PASSWORD at all.
//
// 1. CONNECTIVITY. pg receives `password: undefined` and the
//    server answers
//      SASL: SCRAM-SERVER-FIRST-MESSAGE: client password must be
//      a string
//    which is what the first Windows run hit. `npm test` never
//    saw it because each suite loads dotenv before importing the
//    harness; Playwright's globalSetup is a different entry point
//    and had no equivalent.
//
// 2. SAFETY. scratchDatabase.js captures ORIGINAL_DB_NAME from
//    process.env.DB_NAME at MODULE SCOPE (line 76). Loaded after
//    that import, the configured database would be an empty
//    string and assertNotProduction() would lose one of the names
//    it refuses. Static imports are hoisted and evaluated in
//    order, so this must stay the first import in the file.
import "dotenv/config";

import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

import bcrypt from "bcryptjs";

import {
    assertNotProduction,
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    dropScratchDatabase,
    scratchPool,
    disposableChildEnv,
    cleanupScratchDatabase
} from "../../server/tests/support/scratchDatabase.js";

// ============================================================
// E2E TEST ENVIRONMENT - SCRATCH DATABASE + REAL BACKEND
// ============================================================
//
// Checkpoint 2 needs something Checkpoint 1 deliberately avoided:
// a running backend and a database. That is the entire risk of
// this checkpoint, so the lifecycle is explicit here rather than
// spread across a config file.
//
// ---- IT REUSES THE EXISTING SAFETY DISCIPLINE ----
// Every database primitive below comes from
// server/tests/support/scratchDatabase.js - the same helper the
// 29 PostgreSQL suites use. Nothing here re-implements name
// generation, creation, migration, dropping or the production
// deny-list, because a second implementation of a safety control
// is a second thing that can be wrong.
//
// ---- THE ORDERING PROBLEM, SOLVED EXPLICITLY ----
// config/database.js builds its Pool from process.env.DB_NAME
// ONCE, at import. A backend started before the scratch database
// exists would bind to whatever DB_NAME says - which on a
// developer machine is their real database.
//
// Playwright's own `webServer` cannot express "create a database,
// then start this process with its name", and the relative order
// of webServer and globalSetup is a Playwright implementation
// detail this checkpoint should not depend on. So the backend is
// spawned HERE, from globalSetup, after the database exists, with
// DB_NAME injected into its environment - exactly the way
// migrateScratchDatabase() spawns migrate.js.
//
// Vite stays as Playwright's webServer: it touches no database
// and reusing a developer's dev server is harmless.

/** The port server/config/apiConfig.js expects the API on. */
const API_PORT = 3000;

const API_HOST = "127.0.0.1";

/**
 * The seeded player.
 *
 * ---- FINGERPRINTED AS TEST DATA ----
 * `e2e_...` plus an `@test.invalid` address, matching the
 * convention every suite in this repository uses and that
 * scripts/inspect-test-residue.mjs recognises. .invalid is
 * reserved by RFC 2606 and can never be a real domain, so this
 * account is provably synthetic.
 *
 * It lives ONLY in the scratch database, which is dropped in
 * teardown - so the fingerprint is a belt-and-braces measure, not
 * the thing keeping it out of production.
 */
export const TEST_USER = Object.freeze({
    username: "e2e_lobby",
    email: "e2e_lobby@test.invalid",
    password: "e2e-not-a-real-password"
});

/** 1 USDT in smallest units, matching src/shared/money.js. */
const UNITS_PER_USDT = 1_000_000;

/**
 * The FUNDED player, for the matchmaking test.
 *
 * ---- WHY A SECOND USER AND NOT A RICHER FIRST ONE ----
 * TEST_USER must stay at zero: authenticated-lobby.spec.js
 * proves a zero-balance player cannot reach the money path, and
 * funding that account would silently delete that proof. The two
 * tests need opposite wallets, so they get separate accounts.
 *
 * ---- WHY EXACTLY 2 USDT ----
 * One SYDNEY entry fee, to the unit (the second of the sixteen
 * city venues of 2026-12-07; before them this was STARTER). It
 * covers London and Sydney and nothing above them, so the same run
 * also shows the fourteen dearer venues offering ADD rather than
 * PLAY - a property a larger balance would hide. After the join
 * the wallet is exactly
 * empty, which makes the ledger arithmetic unambiguous:
 * balance_before 2000000, balance_after 0.
 */
export const FUNDED_USER = Object.freeze({
    username: "e2e_funded",
    email: "e2e_funded@test.invalid",
    password: "e2e-not-a-real-password",
    balanceUnits: 2 * UNITS_PER_USDT
});

/**
 * The two players of the two-browser match test.
 *
 * ---- WHY NOT REUSE FUNDED_USER ----
 * Because it does not survive a full run. Every spec shares ONE
 * scratch database and ONE backend, and Playwright runs them
 * alphabetically in a single worker:
 *
 *     authenticated-lobby -> matchmaking -> smoke
 *         -> two-player-match
 *
 * matchmaking.spec.js locks the whole of FUNDED_USER's 2 USDT
 * and leaves it at available_balance = 0. Reusing that account
 * here made the two-player test fail on its first assertion with
 * "Expected 2000000, Received 0" - a real ordering defect in the
 * test, not in the application.
 *
 * So this pair belongs to this spec and to nothing else. No
 * other spec logs into them, queues them or spends them, and
 * that is the property that keeps the suite order-independent.
 *
 * ---- WHY A PAIR AND NOT ONE ACCOUNT TWICE ----
 * A 1v1 needs two DISTINCT users: MatchmakingService's candidate
 * query excludes any match the requester already sits in
 * (`NOT EXISTS ... mp.user_id = $2`), and match_players carries
 * a UNIQUE (match_id, user_id). One account cannot fill both
 * seats even in principle.
 *
 * ---- WHY 4 USDT AND NOT 2: QUEUE ISOLATION ----
 * Dedicated ACCOUNTS were not enough. The matchmaking queue is
 * keyed on (mode, entry_fee), not on identity:
 *
 *     WHERE m.mode = '1V1' AND m.status = 'WAITING'
 *       AND m.entry_fee = $1
 *       AND m.created_at > NOW() - INTERVAL '10 minutes'
 *       AND (player count) < 2
 *       AND NOT EXISTS (this user already in it)
 *
 * matchmaking.spec.js legitimately ENDS with a WAITING match at
 * 2 000 000 and one seat free. Its player is a different user,
 * so the NOT EXISTS clause did not exclude MATCH_USER_A - and
 * A was correctly seated as seat 2 of THAT match. A never
 * created its own, so it never reached "Waiting for an
 * opponent…" and the commit barrier failed. The application was
 * right; the test was sharing a queue key.
 *
 * 4 USDT puts this pair on the LISBON venue (it was CLUB, 5 USDT,
 * before 2026-12-07), which no other spec queues at. entry_fee is the queue's own production key, so
 * this is isolation by the mechanism matchmaking already uses -
 * not an invented one. LISBON is in the server allowlist
 * (server/config/stakes.js) and in STAKE_TIERS, so nothing new
 * had to be introduced anywhere.
 *
 * ---- IDENTICAL BALANCES, DELIBERATELY ----
 * Exactly one LISBON entry fee each, so both end the join at
 * exactly zero available and the ledger assertions are the same
 * two numbers for each player. Seat order comes from arrival
 * order, never from the balance, so making them equal also
 * removes any suggestion that the breaker was chosen by how
 * much money they held.
 */
export const MATCH_USER_A = Object.freeze({
    username: "e2e_match_a",
    email: "e2e_match_a@test.invalid",
    password: "e2e-not-a-real-password",
    balanceUnits: 4 * UNITS_PER_USDT
});

export const MATCH_USER_B = Object.freeze({
    username: "e2e_match_b",
    email: "e2e_match_b@test.invalid",
    password: "e2e-not-a-real-password",
    balanceUnits: 4 * UNITS_PER_USDT
});

/**
 * The two players of the gameplay-shot test.
 *
 * ---- WHY A THIRD PAIR, AND A THIRD TIER ----
 * Same reason MATCH_USER_A exists, one step further. Accounts
 * keep two specs from spending each other's money; the STAKE
 * keeps them out of each other's matchmaking queue, because the
 * queue is keyed on (mode, entry_fee) and not on identity.
 *
 * The tiers are now owned one spec each:
 *
 *     SYDNEY    2 USDT   matchmaking.spec.js
 *     LISBON    4 USDT   two-player-match.spec.js
 *     TOKYO     8 USDT   gameplay-shot.spec.js
 *
 * TOKYO is a real production stake - it is in ALLOWED_ENTRY_FEES
 * (server/config/stakes.js) and in STAKE_TIERS with its own
 * .p3d-room--tokyo card. Nothing was invented to get an isolated
 * queue.
 *
 * ---- IDENTICAL BALANCES, DELIBERATELY ----
 * Exactly one TOKYO entry fee each, so both end the join at zero
 * available and the ledger numbers are the same for both. Seat
 * order comes from arrival order, never from the balance.
 */
export const SHOT_USER_A = Object.freeze({
    username: "e2e_shot_a",
    email: "e2e_shot_a@test.invalid",
    password: "e2e-not-a-real-password",
    balanceUnits: 8 * UNITS_PER_USDT
});

export const SHOT_USER_B = Object.freeze({
    username: "e2e_shot_b",
    email: "e2e_shot_b@test.invalid",
    password: "e2e-not-a-real-password",
    balanceUnits: 8 * UNITS_PER_USDT
});

/**
 * The two players of the gameplay-synchronisation test.
 *
 * ---- THE FOURTH QUEUE KEY ----
 * One stake per spec, because the matchmaking queue is keyed on
 * (mode, entry_fee) and two specs sharing a key match INTO each
 * other:
 *
 *     SYDNEY        2 USDT   matchmaking.spec.js
 *     LISBON        4 USDT   two-player-match.spec.js
 *     TOKYO         8 USDT   gameplay-shot.spec.js
 *     LAS VEGAS    16 USDT   gameplay-sync.spec.js
 *     JAKARTA      32 USDT   gameplay-timeout and the CP309 family
 *
 * LAS VEGAS is a real production stake - in ALLOWED_ENTRY_FEES
 * (server/config/stakes.js) and in STAKE_TIERS with its own
 * .p3d-room--las-vegas card. Nothing was invented to get isolation.
 *
 * With sixteen venues since 2026-12-07 there are spare keys again:
 * 64 USDT and up are unclaimed by any money spec.
 *
 * ---- IDENTICAL BALANCES ----
 * Exactly one LAS VEGAS entry fee each, so both end the join at zero
 * available and the ledger numbers match. Seat order comes from
 * arrival order, never from the balance.
 */
export const SYNC_USER_A = Object.freeze({
    username: "e2e_sync_a",
    email: "e2e_sync_a@test.invalid",
    password: "e2e-not-a-real-password",
    balanceUnits: 16 * UNITS_PER_USDT
});

export const SYNC_USER_B = Object.freeze({
    username: "e2e_sync_b",
    email: "e2e_sync_b@test.invalid",
    password: "e2e-not-a-real-password",
    balanceUnits: 16 * UNITS_PER_USDT
});

/**
 * CP309-D: FOUR PAIRS FOR THE MOBILE VISUAL AUDIT.
 *
 * ---- THE DEFECT THESE EXIST FOR ----
 *
 * CP309-C ran four browser tests (three viewports plus a venue
 * sweep) and reused ONE pair of accounts for all of them. The
 * first test left its match PLAYING - a visual audit never
 * finishes a match - so when the second test signed the same two
 * users in again, the server did exactly what it is supposed to
 * do:
 *
 *     [rehydrate] user=... recovered into live match=5b9080eb-...
 *
 * and the client went straight back into VIEW.MATCH. The lobby
 * was therefore never visible, and signIn() failed at
 * `.p3d-lobby` for 390x844, for 430x932 and for the venue sweep.
 * That is a FIXTURE defect, not a production one: rehydration
 * into a live match is correct behaviour and is what lets a real
 * player reconnect.
 *
 * ---- WHY FOUR PAIRS AND ONLY ONE QUEUE KEY ----
 *
 * The queue is keyed on (mode, entry_fee), and the note above
 * explains why two specs must not share a key. CP309's four tests
 * DO share JAKARTA, and that is safe for a reason worth
 * stating: they run serially (workers: 1), so two CP309 matches
 * are never WAITING at the same time, and a finished test leaves
 * its match PLAYING - never WAITING - so it cannot be matched
 * into. What the four tests must NOT share is ACCOUNTS, because
 * accounts are what rehydration keys on.
 *
 * Jakarta (32 USDT) is shared by these serial tests only.
 *
 * ---- IDENTICAL BALANCES ----
 * Exactly one JAKARTA entry fee each, so both sides of every
 * pair end the join at zero available.
 */
const CP309_STAKE_UNITS = 32 * UNITS_PER_USDT;

const cp309User = (slot, side) => Object.freeze({
    username: `e2e_cp309_${slot}${side}`,
    email: `e2e_cp309_${slot}${side}@test.invalid`,
    password: "e2e-not-a-real-password",
    balanceUnits: CP309_STAKE_UNITS
});

/**
 * One pair per CP309 browser test, in the order the spec uses
 * them. Frozen so a spec cannot reassign a pair mid-run.
 */
export const CP309_PAIRS = Object.freeze([
    Object.freeze({
        slot: "1",
        label: "375x667",
        a: cp309User("1", "a"),
        b: cp309User("1", "b")
    }),
    Object.freeze({
        slot: "2",
        label: "390x844",
        a: cp309User("2", "a"),
        b: cp309User("2", "b")
    }),
    Object.freeze({
        slot: "3",
        label: "430x932",
        a: cp309User("3", "a"),
        b: cp309User("3", "b")
    }),
    Object.freeze({
        slot: "4",
        label: "venue-sweep",
        a: cp309User("4", "a"),
        b: cp309User("4", "b")
    }),
    // ---- CP328: THE CLEAN-GEOMETRY CAPTURE ----
    //
    // Its own pair for the reason stated above: the venue sweep
    // leaves slot 4 in a PLAYING match, and signing those accounts
    // in again rehydrates them straight back into it, so the lobby
    // never appears and signIn() times out 30 s later looking like
    // an unrelated failure. seedUsers() iterates this array, so
    // adding the pair is all that is required.
    Object.freeze({
        slot: "5",
        label: "cp328-clean",
        a: cp309User("5", "a"),
        b: cp309User("5", "b")
    })
]);

/** The JAKARTA entry fee, in units. */
export const CP309_STAKE = CP309_STAKE_UNITS;

/**
 * CP311: four more pairs, for the mobile INTERACTION audit.
 *
 * Same reasoning as CP309_PAIRS above, and the same JAKARTA
 * queue key: what the tests must not share is ACCOUNTS, because
 * accounts are what rehydration keys on, and CP311 runs serially
 * so two of its matches are never WAITING at once.
 *
 * Separate from CP309_PAIRS so the two specs can be run in either
 * order, or one after the other, without either inheriting a
 * still-PLAYING match from the other.
 */
const cp311User = (slot, side) => Object.freeze({
    username: `e2e_cp311_${slot}${side}`,
    email: `e2e_cp311_${slot}${side}@test.invalid`,
    password: "e2e-not-a-real-password",
    balanceUnits: CP309_STAKE_UNITS
});

export const CP311_PAIRS = Object.freeze([
    Object.freeze({
        slot: "1", label: "375x667",
        a: cp311User("1", "a"), b: cp311User("1", "b")
    }),
    Object.freeze({
        slot: "2", label: "390x844",
        a: cp311User("2", "a"), b: cp311User("2", "b")
    }),
    Object.freeze({
        slot: "3", label: "430x932",
        a: cp311User("3", "a"), b: cp311User("3", "b")
    }),
    Object.freeze({
        slot: "4", label: "shot",
        a: cp311User("4", "a"), b: cp311User("4", "b")
    })
]);

/**
 * CP313.4B: one dedicated pair for the authoritative networked
 * game-over proof.
 *
 * Its own accounts for the same reason CP309 and CP311 have
 * theirs: that spec deliberately drives a match to a TERMINAL
 * state, and a finished match must never rehydrate over another
 * spec's lobby. It is the only spec that ends a match on
 * purpose, so sharing accounts with any other would be the one
 * case where rehydration is guaranteed rather than merely
 * possible.
 *
 * Same JAKARTA queue key as CP309/CP311, which is safe
 * because this spec is a single serial test.
 */
const cp3134User = (side) => Object.freeze({
    username: `e2e_cp3134_${side}`,
    email: `e2e_cp3134_${side}@test.invalid`,
    password: "e2e-not-a-real-password",
    balanceUnits: CP309_STAKE_UNITS
});

export const CP3134_PAIR = Object.freeze({
    a: cp3134User("a"),
    b: cp3134User("b")
});

/**
 * The two players of the CP342 four-shot English isolation test.
 *
 * ---- WHY ITS OWN PAIR, ON A SHARED STAKE ----
 *
 * CP342 plays four consecutive authoritative shots through the
 * TOKYO room, because the shared helpers in support/gameplayHelpers
 * are the gameplay-shot helpers and they target
 * `.p3d-room--tokyo`. That is the same queue key gameplay-shot.spec
 * uses, and sharing it is safe for the same reason CP3134 shares
 * JAKARTA with CP309 and CP311: the two specs run serially,
 * so two of their matches are never WAITING at once.
 *
 * What must NOT be shared is the ACCOUNTS. gameplay-shot leaves
 * SHOT_USER_A/B in a PLAYING match; signing those same users in
 * again rehydrates them straight back into it, the lobby never
 * appears, and signIn() times out 30 s later looking like an
 * unrelated failure. That is the CP309-D lesson, and it is why
 * this pair exists rather than reusing SHOT_USER_A/B.
 *
 * Balance is exactly one TOKYO entry fee each, mirroring
 * SHOT_USER_A/B, so seat order comes from arrival order rather
 * than from the balance.
 */
const cp342User = (side) => Object.freeze({
    username: `e2e_cp342_${side}`,
    email: `e2e_cp342_${side}@test.invalid`,
    password: "e2e-not-a-real-password",
    balanceUnits: 8 * UNITS_PER_USDT
});

export const CP342_PAIR = Object.freeze({
    a: cp342User("a"),
    b: cp342User("b")
});

/**
 * The two players of the CP343 consecutive turn-state test.
 *
 * Same reasoning as CP342_PAIR: it plays several consecutive
 * authoritative shots through the TOKYO room, sharing that queue key
 * with gameplay-shot.spec and CP342 - safe because the specs run
 * serially - while keeping its own ACCOUNTS, because accounts are
 * what rehydration keys on and a still-PLAYING match on a shared
 * account is the CP309-D failure.
 */
const cp343User = (side) => Object.freeze({
    username: `e2e_cp343_${side}`,
    email: `e2e_cp343_${side}@test.invalid`,
    password: "e2e-not-a-real-password",
    balanceUnits: 8 * UNITS_PER_USDT
});

export const CP343_PAIR = Object.freeze({
    a: cp343User("a"),
    b: cp343User("b")
});

/**
 * The two players of the CP344 active-match reconnect test.
 *
 * Its own accounts for the usual reason, and here the reason is
 * the subject of the test rather than a precaution: CP344
 * deliberately drops player B out of a PLAYING match and brings
 * them back through rehydratePlayingMatch(). Sharing accounts
 * with another spec would make a genuine mid-match recovery
 * indistinguishable from an accidental rehydration into someone
 * else's leftover match.
 */
const cp344User = (side) => Object.freeze({
    username: `e2e_cp344_${side}`,
    email: `e2e_cp344_${side}@test.invalid`,
    password: "e2e-not-a-real-password",
    balanceUnits: 8 * UNITS_PER_USDT
});

export const CP344_PAIR = Object.freeze({
    a: cp344User("a"),
    b: cp344User("b")
});

/**
 * The two players of the CP345 ball-in-hand reconnect test.
 *
 * Own accounts, same reasoning as CP344: this spec deliberately
 * drops a player who is mid-PLACEMENT and brings them back, so a
 * leftover match on a shared account would be indistinguishable
 * from a genuine recovery.
 */
const cp345User = (side) => Object.freeze({
    username: `e2e_cp345_${side}`,
    email: `e2e_cp345_${side}@test.invalid`,
    password: "e2e-not-a-real-password",
    balanceUnits: 8 * UNITS_PER_USDT
});

export const CP345_PAIR = Object.freeze({
    a: cp345User("a"),
    b: cp345User("b")
});

/**
 * The two players of the CP346 abandonment test.
 *
 * Own accounts and, unusually, own MONEY: this is the one spec
 * that deliberately drives a real forfeit settlement to
 * completion, so its balances move. Sharing accounts with any
 * other spec would make an unexplained wallet delta impossible to
 * attribute.
 */
const cp346User = (side) => Object.freeze({
    username: `e2e_cp346_${side}`,
    email: `e2e_cp346_${side}@test.invalid`,
    password: "e2e-not-a-real-password",
    balanceUnits: 8 * UNITS_PER_USDT
});

export const CP346_PAIR = Object.freeze({
    a: cp346User("a"),
    b: cp346User("b")
});

/**
 * The two players of the CP346-C post-terminal reconnect test.
 *
 * Deliberately NOT the CP346_PAIR accounts. CP346-B settles its
 * match on purpose, so those accounts carry a FINISHED match and
 * a spent stake; a test that must start from a clean, PLAYING
 * match cannot share them.
 */
const cp346cUser = (side) => Object.freeze({
    username: `e2e_cp346c_${side}`,
    email: `e2e_cp346c_${side}@test.invalid`,
    password: "e2e-not-a-real-password",
    balanceUnits: 8 * UNITS_PER_USDT
});

export const CP346C_PAIR = Object.freeze({
    a: cp346cUser("a"),
    b: cp346cUser("b")
});

/**
 * The two players of the CP349 terminal-client-sync test.
 *
 * Its own accounts: like CP346-B and CP346-C this spec settles a
 * real match, and it additionally inspects the WINNER's live
 * client through the transition, so it must start from a clean
 * PLAYING match on accounts no other spec has terminalised.
 */
const cp349User = (side) => Object.freeze({
    username: `e2e_cp349_${side}`,
    email: `e2e_cp349_${side}@test.invalid`,
    password: "e2e-not-a-real-password",
    balanceUnits: 8 * UNITS_PER_USDT
});

export const CP349_PAIR = Object.freeze({
    a: cp349User("a"),
    b: cp349User("b")
});

/**
 * The two players of the CP350 terminal lifecycle matrix.
 *
 * Own accounts: CP350 walks one match all the way from LOCKED
 * escrows to FINISHED and then reconnects the loser, so it needs
 * a pair no other spec has already terminalised.
 */
const cp350User = (side) => Object.freeze({
    username: `e2e_cp350_${side}`,
    email: `e2e_cp350_${side}@test.invalid`,
    password: "e2e-not-a-real-password",
    balanceUnits: 8 * UNITS_PER_USDT
});

export const CP350_PAIR = Object.freeze({
    a: cp350User("a"),
    b: cp350User("b")
});

/** Shared between globalSetup and globalTeardown. */
const state = {
    scratch: null,
    server: null
};

/**
 * Refuses to continue if anything already owns the API port.
 *
 * ---- WHY THIS IS A SAFETY CONTROL, NOT A CONVENIENCE ----
 * If a developer has `npm run server` running, it is pointed at
 * their REAL database. Without this check the browser would sign
 * in against that server, and every assertion below would pass
 * while operating on real data - the exact failure this whole
 * checkpoint is supposed to make impossible.
 *
 * Binding fails loudly instead.
 */
async function assertApiPortFree() {

    const net = await import("node:net");

    await new Promise((resolve, reject) => {

        const probe = net.createServer();

        probe.once("error", (error) => {
            reject(new Error(
                `Port ${API_PORT} is already in use (${error.code}).\n` +
                "The E2E backend must be the ONLY thing on this " +
                "port: a server you started earlier is pointed at " +
                "your real database, and the browser would sign " +
                "in against it.\n" +
                "Stop `npm run server` and re-run."
            ));
        });

        probe.once("listening", () => probe.close(resolve));

        probe.listen(API_PORT, API_HOST);

    });

}

/** Waits for GET /healthz to answer, or throws. */
async function waitForBackend(timeoutMs = 30_000) {

    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {

        if (state.server && state.server.exitCode !== null) {
            throw new Error(
                "The E2E backend exited during startup with code " +
                `${state.server.exitCode}. See its output above.`
            );
        }

        try {

            const response = await fetch(
                `http://${API_HOST}:${API_PORT}/healthz`
            );

            if (response.ok) {
                return;
            }

        } catch {
            // Not listening yet.
        }

        await sleep(250);

    }

    throw new Error(
        `The E2E backend did not answer /healthz within ` +
        `${timeoutMs}ms.`
    );

}

/**
 * Inserts the players the E2E suite needs.
 *
 * ---- FUNDING IS AN INSERT, NOT AN HTTP CALL ----
 * The balance is written with the row, exactly as
 * PlaySocketIntegrationTest seeds its users. The dev money
 * endpoints (/test-credit, /test-debit, /test-lock,
 * /test-settle, /test-refund) are NOT used: routing money
 * through HTTP would add a live money-moving request to a test
 * whose whole purpose is asserting where the money went, and
 * would make the outcome depend on NODE_ENV being right in this
 * process. An INSERT has neither property.
 *
 * Both accounts exist only in the scratch database, which
 * teardown drops.
 */
async function seedUsers(scratch) {

    const pool = scratchPool(scratch);

    try {

        const rounds = Number(process.env.BCRYPT_ROUNDS) || 12;

        const insert = async (user, balanceUnits) => {

            const passwordHash = await bcrypt.hash(
                user.password, rounds);

            const inserted = await pool.query(
                `
                INSERT INTO users (username, email, password_hash)
                VALUES ($1, $2, $3)
                RETURNING id
                `,
                [user.username, user.email, passwordHash]
            );

            const userId = inserted.rows[0].id;

            // Every registered user has a wallet
            // (AuthService.js:257), and the lobby reads a
            // balance.
            await pool.query(
                `INSERT INTO wallets (user_id, available_balance)
                 VALUES ($1, $2)`,
                [userId, balanceUnits]
            );

            return userId;

        };

        // Zero, deliberately. authenticated-lobby.spec.js proves
        // a broke player cannot reach the money path, and that
        // proof dies the moment this account has funds.
        const lobbyUserId = await insert(TEST_USER, 0);

        // Exactly one SYDNEY entry fee. Spent by
        // matchmaking.spec.js, which is why the two-player test
        // does not touch this account.
        const fundedUserId = await insert(
            FUNDED_USER, FUNDED_USER.balanceUnits);

        // The two-browser pair, at one LISBON entry fee each.
        // Owned by two-player-match.spec.js alone - both the
        // accounts and the queue key - so no earlier spec can
        // spend them, or occupy their side of the queue, out
        // from under it.
        const matchUserAId = await insert(
            MATCH_USER_A, MATCH_USER_A.balanceUnits);

        const matchUserBId = await insert(
            MATCH_USER_B, MATCH_USER_B.balanceUnits);

        // The gameplay-shot pair, at one TOKYO entry fee each.
        // Owned by gameplay-shot.spec.js alone - accounts and
        // queue key both - so no other spec can spend them or
        // occupy their side of the queue.
        const shotUserAId = await insert(
            SHOT_USER_A, SHOT_USER_A.balanceUnits);

        const shotUserBId = await insert(
            SHOT_USER_B, SHOT_USER_B.balanceUnits);

        // The synchronisation pair, at one LAS VEGAS entry fee each.
        // Owned by gameplay-sync.spec.js alone - accounts and
        // queue key both.
        const syncUserAId = await insert(
            SYNC_USER_A, SYNC_USER_A.balanceUnits);

        const syncUserBId = await insert(
            SYNC_USER_B, SYNC_USER_B.balanceUnits);

        // CP309-D: one pair per CP309 browser test. Separate
        // ACCOUNTS are what stop a finished visual audit's still
        // PLAYING match from rehydrating over the next test's
        // lobby; they all share the JAKARTA queue key, which
        // is safe because CP309 runs serially. See CP309_PAIRS.
        const cp309UserIds = {};

        for (const pair of CP309_PAIRS) {

            cp309UserIds[`cp309${pair.slot}AId`] =
                await insert(pair.a, pair.a.balanceUnits);

            cp309UserIds[`cp309${pair.slot}BId`] =
                await insert(pair.b, pair.b.balanceUnits);

        }

        // CP311: the interaction audit's own accounts, separate
        // from CP309's for the same rehydration reason.
        for (const pair of CP311_PAIRS) {

            cp309UserIds[`cp311${pair.slot}AId`] =
                await insert(pair.a, pair.a.balanceUnits);

            cp309UserIds[`cp311${pair.slot}BId`] =
                await insert(pair.b, pair.b.balanceUnits);

        }

        // CP313.4B: the authoritative game-over proof's own
        // accounts. See CP3134_PAIR - this is the one spec that
        // ends a match on purpose.
        cp309UserIds.cp3134AId =
            await insert(CP3134_PAIR.a, CP3134_PAIR.a.balanceUnits);

        cp309UserIds.cp3134BId =
            await insert(CP3134_PAIR.b, CP3134_PAIR.b.balanceUnits);

        // CP342: the four-shot English isolation test's own
        // accounts. See CP342_PAIR - shares the TOKYO queue with
        // gameplay-shot.spec, never its accounts.
        cp309UserIds.cp342AId =
            await insert(CP342_PAIR.a, CP342_PAIR.a.balanceUnits);

        cp309UserIds.cp342BId =
            await insert(CP342_PAIR.b, CP342_PAIR.b.balanceUnits);

        // CP343: the consecutive turn-state test's own accounts.
        cp309UserIds.cp343AId =
            await insert(CP343_PAIR.a, CP343_PAIR.a.balanceUnits);

        cp309UserIds.cp343BId =
            await insert(CP343_PAIR.b, CP343_PAIR.b.balanceUnits);

        // CP344: the reconnect/rehydration test's own accounts.
        cp309UserIds.cp344AId =
            await insert(CP344_PAIR.a, CP344_PAIR.a.balanceUnits);

        cp309UserIds.cp344BId =
            await insert(CP344_PAIR.b, CP344_PAIR.b.balanceUnits);

        // CP345: the ball-in-hand reconnect test's own accounts.
        cp309UserIds.cp345AId =
            await insert(CP345_PAIR.a, CP345_PAIR.a.balanceUnits);

        cp309UserIds.cp345BId =
            await insert(CP345_PAIR.b, CP345_PAIR.b.balanceUnits);

        // CP346: the abandonment/settlement test's own accounts.
        cp309UserIds.cp346AId =
            await insert(CP346_PAIR.a, CP346_PAIR.a.balanceUnits);

        cp309UserIds.cp346BId =
            await insert(CP346_PAIR.b, CP346_PAIR.b.balanceUnits);

        // CP346-C: the post-terminal reconnect test's own accounts.
        cp309UserIds.cp346cAId =
            await insert(CP346C_PAIR.a, CP346C_PAIR.a.balanceUnits);

        cp309UserIds.cp346cBId =
            await insert(CP346C_PAIR.b, CP346C_PAIR.b.balanceUnits);

        // CP349: the terminal-client-sync test's own accounts.
        cp309UserIds.cp349AId =
            await insert(CP349_PAIR.a, CP349_PAIR.a.balanceUnits);

        cp309UserIds.cp349BId =
            await insert(CP349_PAIR.b, CP349_PAIR.b.balanceUnits);

        // CP350: the terminal lifecycle matrix's own accounts.
        cp309UserIds.cp350AId =
            await insert(CP350_PAIR.a, CP350_PAIR.a.balanceUnits);

        cp309UserIds.cp350BId =
            await insert(CP350_PAIR.b, CP350_PAIR.b.balanceUnits);

        return {
            lobbyUserId,
            fundedUserId,
            matchUserAId,
            matchUserBId,
            shotUserAId,
            shotUserBId,
            syncUserAId,
            syncUserBId,
            ...cp309UserIds
        };

    } finally {

        await pool.end().catch(() => {});

    }

}

/**
 * Playwright globalSetup.
 *
 * Order matters and is asserted rather than assumed:
 *   permission -> name -> NOT production -> create -> migrate
 *   -> seed -> port free -> spawn backend -> health check
 */
export default async function globalSetup() {

    const permission = await checkCreateDatabasePermission();

    if (!permission.ok) {
        throw new Error(
            "E2E REFUSED: PostgreSQL is not reachable - " +
            `${permission.reason}\n` +
            "This test signs in against a real backend and cannot " +
            "run without a database. It is NOT skipped, because a " +
            "silently skipped authentication test is worse than a " +
            "failing one."
        );
    }

    const scratch = scratchDatabaseName();

    // Throws on pool_platform, on the configured database, and on
    // anything that is not shaped like a scratch name.
    assertNotProduction(scratch);

    state.scratch = scratch;

    // ---- HOW THE SPEC LEARNS THE DATABASE NAME ----
    //
    // globalSetup runs in the Playwright main process; specs run
    // in worker processes forked from it, so module state here is
    // NOT visible to them and importing `state` would silently
    // read undefined. An environment variable set before the
    // workers fork is Playwright's documented channel for this.
    //
    // The NAME only. No host, user or password is passed - a spec
    // that needs a connection builds one through scratchPool(),
    // which re-runs assertNotProduction() on the name first.
    process.env.E2E_SCRATCH_DB = scratch;

    await createScratchDatabase(scratch);

    // CP534V: from here on, ANY failure - migration, seeding, the
    // port check, the spawn, or a backend that never comes up -
    // stops the backend if it started and drops the database
    // before the error propagates. Teardown may not run if setup
    // throws, and it used to cover only the last of those steps.
    try {

        await migrateScratchDatabase(scratch);
        await seedUsers(scratch);

        await assertApiPortFree();

        // ---- the real backend, on the scratch database ----
        //
        // DB_NAME and the connection (DB_HOST, DB_PORT, DB_USER,
        // DB_PASSWORD) are overridden - CP534T: the scratch database
        // lives on the disposable server, not the one .env names.
        // Everything else - the token secrets, bcrypt rounds - comes
        // from the developer's existing .env, so this starts the same
        // server they run, differing only in which database it opens.
        //
        // ---- CP275: WHY THE LAUNCHER AND NOT server.js ----
        //
        // This used to spawn server/server.js directly. That was
        // correct until CP222, and silently wrong afterwards.
        //
        // CP222 put a fail-closed eligibility gate in front of
        // MONEY_ACTION.MATCH_ENTRY, and COMPLIANCE_POLICY_CONFIGURED
        // is false in reviewed source, so the gate refuses every
        // matchmaking:join with COMPLIANCE_NOT_AVAILABLE. The Node
        // suites get past it by installing an approved policy through
        // EligibilityService.__setPolicyForTests - a MODULE-LEVEL
        // VARIABLE, which lives in ONE process's memory.
        //
        // A spawned server/server.js is a different process. Nothing
        // installed the policy there and nothing could: the seam is
        // deliberately not readable from an environment variable.
        // So every spec below that reaches the real matchmaking path
        // has been failing since CP222, for a reason that looks like
        // a matchmaking bug and is not one.
        //
        // scripts/browser-gameplay-qa.mjs installs the policy through
        // that same seam and THEN imports server.js, in one process,
        // in that order. It is the same server; it refuses to run
        // under NODE_ENV=production; and --scratch-db makes it
        // re-validate this database name with the same
        // assertNotProduction() used above.
        state.server = spawn(
            process.execPath,
            // ---- CP288: OPT-IN SWEEP CONTROL ----
            //
            // --no-sweeps is forwarded ONLY when the developer
            // sets E2E_NO_SWEEPS=1 for this invocation. Default
            // is unchanged: sweeps ON, exactly as production.
            //
            // It exists because the CP287 scheduling measurement
            // was invalidated by a legitimate abandonment forfeit
            // landing before round 1 - the samples described a
            // dead match. startSweeps:false is startServer's own
            // test-only option (server.js:4527-4530), already
            // used by seven Node suites.
            //
            // gameplay-timeout.spec.js EXISTS to prove the idle
            // forfeit. Never set this variable for a run that
            // includes it.
            [
                "scripts/browser-gameplay-qa.mjs",
                "--scratch-db",
                ...(process.env.E2E_NO_SWEEPS === "1"
                    ? ["--no-sweeps"] : [])
            ],
            {
                cwd: process.cwd(),
                // CP534T: the whole disposable connection, not just
                // DB_NAME. A name alone kept .env's server and role, so
                // the backend would have opened the application server.
                // The launcher re-checks it (assertProcessOnDisposableServer)
                // before importing anything that connects.
                env: {
                    ...disposableChildEnv(scratch),
                    PORT: String(API_PORT)
                },
                stdio: ["ignore", "pipe", "pipe"]
            }
        );

        state.server.stdout.on("data", (d) =>
            process.stdout.write(`[api] ${d}`));

        state.server.stderr.on("data", (d) =>
            process.stderr.write(`[api] ${d}`));

        await waitForBackend();

    } catch (error) {

        await globalTeardown();

        throw error;

    }

    console.log(
        `\n[e2e] backend on http://${API_HOST}:${API_PORT}` +
        `  database ${scratch}\n`
    );

}

/**
 * Playwright globalTeardown.
 *
 * Runs whether the tests passed, failed or crashed. Each step is
 * independently guarded so a failure to stop the server cannot
 * strand the database - the resource that actually matters.
 */
export async function globalTeardown() {

    try {

        if (state.server && state.server.exitCode === null) {
            state.server.kill("SIGTERM");
            // The server drains in-flight work on SIGTERM.
            await sleep(1000);
            if (state.server.exitCode === null) {
                state.server.kill("SIGKILL");
            }
        }

    } catch (error) {

        console.error(
            `[e2e] could not stop the backend: ${error.message}`);

    } finally {

        if (state.scratch) {

            // dropScratchDatabase re-asserts the name is not
            // production before issuing DROP.
            await cleanupScratchDatabase(state.scratch);

            state.scratch = null;

        }

    }

}
