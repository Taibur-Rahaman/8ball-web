// ============================================================
// WALLET LOCK ORDER - UNIT AND SOURCE-CONTRACT TESTS (P1F-116)
// ============================================================
//
// server/wallet/walletLocks.js is the single multi-wallet lock
// convention that closes the three PostgreSQL deadlocks P1F-111
// reproduced (B1-B3). Its real-database behaviour - two
// transactions sharing wallets now serialise instead of
// deadlocking - is TournamentPostgresIntegrationTest R-B1..R-B3 and
// R-4..R-8. This file needs no database:
//
//   U1-U9  the helper against a recording stub client;
//   S1-S6  the three integrations and the helper's purity, read
//          from source with comment lines stripped.
//
// The helper imports nothing, so importing it here cannot build or
// reach the application pool.
//
// Run: node server/tests/WalletLockOrderTest.js

import { readFile } from "node:fs/promises";

import {
    WALLET_LOCK_SQL,
    walletLockOrder,
    lockWalletsInOrder
} from "../wallet/walletLocks.js";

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

const read = (rel) =>
    readFile(new URL(rel, import.meta.url), "utf8").catch(() => "");

// Comment lines removed, as the other source-contract suites do.
const executable = (src) => src
    .split("\n")
    .filter((l) => {
        const t = l.trim();
        return !(t.startsWith("//") || t.startsWith("*") ||
            t.startsWith("/*") || t.startsWith("--"));
    })
    .join("\n");

// One method's body: from its declaration to the next static method.
const bodyOf = (src, declaration) => {
    const at = src.indexOf(declaration);
    if (at < 0) return "";
    const next = src.indexOf("static async ", at + declaration.length);
    return src.slice(at, next < 0 ? undefined : next);
};

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Hard-coded canonical uuids and their expected order, written out by
// hand so the test does not use a sort to check a sort. Digits sort
// before letters, and the comparison is position by position.
const U_00 = "00000000-0000-4000-8000-000000000001";
const U_09 = "09ffffff-ffff-4fff-bfff-ffffffffffff";
const U_9F = "9fffffff-0000-4000-8000-000000000000";
const U_A0 = "a0000000-0000-4000-8000-000000000000";
const U_AB = "abcdef01-2345-4678-9abc-def012345678";
const U_FF = "ffffffff-ffff-4fff-bfff-fffffffffffe";

/**
 * A stub transaction client. Records every call, counts how many are
 * in flight at once, yields between call and answer, and knows which
 * wallets "exist". connect/release/end throw if anything calls them.
 */
const stubClient = (existing = []) => {
    const known = new Set(existing);
    const state = { calls: [], inFlight: 0, maxInFlight: 0, poolUse: 0 };
    return {
        state,
        query: async (sql, params) => {
            state.inFlight += 1;
            state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
            state.calls.push({ sql, params });
            await new Promise((resolve) => setImmediate(resolve));
            state.inFlight -= 1;
            const id = params && params[0];
            return {
                rows: known.has(id)
                    ? [{ user_id: id, available_balance: "100",
                        locked_balance: "7" }]
                    : []
            };
        },
        connect: () => { state.poolUse += 1; throw new Error("no connect"); },
        release: () => { state.poolUse += 1; throw new Error("no release"); },
        end: () => { state.poolUse += 1; throw new Error("no end"); }
    };
};

const rejects = async (fn) => {
    try {
        await fn();
        return null;
    } catch (error) {
        return error;
    }
};

console.log("\nWALLET LOCK ORDER\n");

// ============================================================
section("U. lockWalletsInOrder against a stub client");
// ============================================================

{
    const c = stubClient([]);
    const out = await lockWalletsInOrder(c, []);
    check("U1 an empty list issues no query and locks nothing",
        c.state.calls.length === 0 && same(out.order, []) &&
        same(out.rows, []) && same(out.missing, []),
        JSON.stringify(out));
}

{
    const c = stubClient([U_AB, U_00]);
    const out = await lockWalletsInOrder(c, [U_AB, U_00, U_AB, U_00, U_AB]);
    check("U2 duplicate ids are locked exactly once each",
        c.state.calls.length === 2 && same(out.order, [U_00, U_AB]) &&
        same(c.state.calls.map((q) => q.params[0]), [U_00, U_AB]),
        JSON.stringify(c.state.calls.map((q) => q.params)));
}

{
    const all = [U_00, U_09, U_9F, U_A0, U_AB, U_FF];
    const c = stubClient(all);
    const out = await lockWalletsInOrder(c,
        [U_FF, U_A0, U_09, U_AB, U_00, U_9F]);
    check("U3 unsorted input is locked in ascending uuid order " +
        "(digits before letters, position by position)",
        same(c.state.calls.map((q) => q.params[0]), all) &&
        same(out.order, all) &&
        c.state.calls.every((q) => q.sql === WALLET_LOCK_SQL),
        JSON.stringify(c.state.calls.map((q) => q.params[0])));
}

{
    const c = stubClient([U_AB, U_A0]);
    const out = await lockWalletsInOrder(c,
        [U_AB.toUpperCase(), U_A0.toUpperCase(), U_AB]);
    check("U4 uppercase uuids are lowercased, ordered and de-duplicated " +
        "with their lowercase forms",
        same(out.order, [U_A0, U_AB]) &&
        same(c.state.calls.map((q) => q.params[0]), [U_A0, U_AB]) &&
        same(walletLockOrder([U_AB.toUpperCase()]), [U_AB]),
        JSON.stringify(out.order));
}

{
    const bad = [
        "not-a-uuid",
        U_AB.replace(/-/g, ""),
        `{${U_AB}}`,
        ` ${U_AB}`,
        "abcdef01-2345-4678-9abc-def01234567g",
        42,
        null
    ];
    const outcomes = [];
    for (const value of bad) {
        const c = stubClient([U_00]);
        const error = await rejects(() =>
            lockWalletsInOrder(c, [U_00, value]));
        outcomes.push({ value: String(value), threw: Boolean(error),
            queries: c.state.calls.length });
    }
    const noArray = await rejects(() =>
        lockWalletsInOrder(stubClient([]), U_00));
    check("U5 a non-canonical id (or a non-array) is refused BEFORE any " +
        "query is sent, even when valid ids come first",
        outcomes.every((o) => o.threw && o.queries === 0) &&
        Boolean(noArray),
        JSON.stringify(outcomes));
}

{
    const c = stubClient([U_00, U_FF]);
    const out = await lockWalletsInOrder(c, [U_FF, U_AB, U_00]);
    check("U6 a missing wallet is REPORTED, not thrown, and the others " +
        "are still locked in order",
        same(out.missing, [U_AB]) &&
        same(out.rows.map((r) => r.user_id), [U_00, U_FF]) &&
        c.state.calls.length === 3,
        JSON.stringify(out));
}

{
    const c = stubClient([U_00, U_09, U_9F, U_A0]);
    await lockWalletsInOrder(c, [U_A0, U_9F, U_09, U_00]);
    check("U7 the lock statements are strictly sequential: never more " +
        "than one in flight",
        c.state.maxInFlight === 1 && c.state.calls.length === 4,
        `maxInFlight=${c.state.maxInFlight}`);
}

{
    const c = stubClient([U_00, U_AB]);
    await lockWalletsInOrder(c, [U_AB, U_00]);
    const noClient = await rejects(() => lockWalletsInOrder(null, [U_00]));
    const notClient = await rejects(() =>
        lockWalletsInOrder({ connect() {} }, [U_00]));
    check("U8 only the supplied client's query() is used - never " +
        "connect, release or end - and a missing client is refused",
        c.state.poolUse === 0 && c.state.calls.length === 2 &&
        Boolean(noClient) && Boolean(notClient));
}

{
    const c = stubClient([U_00, U_AB]);
    const out = await lockWalletsInOrder(c, [U_AB, U_00]);
    check("U9 the returned rows are the locked wallets, in lock order",
        same(out.rows, [
            { user_id: U_00, available_balance: "100", locked_balance: "7" },
            { user_id: U_AB, available_balance: "100", locked_balance: "7" }
        ]) && same(out.missing, []),
        JSON.stringify(out.rows));
}

{
    const failing = {
        query: async (sql, params) => {
            if (params[0] === U_AB) {
                const error = new Error("simulated");
                error.code = "40P01";
                throw error;
            }
            return { rows: [{ user_id: params[0] }] };
        }
    };
    const error = await rejects(() =>
        lockWalletsInOrder(failing, [U_AB, U_00]));
    check("U10 a database error is not swallowed: the original error " +
        "and its SQLSTATE reach the caller",
        Boolean(error) && error.code === "40P01" &&
        error.message === "simulated");
}

// ============================================================
section("S. the integrations, from source");
// ============================================================

const helperSrc = await read("../wallet/walletLocks.js");
const tournamentSrc = await read("../services/TournamentService.js");
const settlementSrc = await read("../services/MatchSettlementService.js");
const escrowSrc = await read("../wallet/EscrowService.js");

{
    const code = executable(helperSrc);
    check("S1 the helper imports nothing, reaches no pool and opens no " +
        "connection",
        helperSrc.length > 0 &&
        !/^\s*import\s/m.test(helperSrc) &&
        !/\brequire\s*\(/.test(code) &&
        !/\bpool\b/.test(code) &&
        !/\.connect\s*\(/.test(code) &&
        !/\.release\s*\(/.test(code));

    // "FOR UPDATE" is the lock clause, not an UPDATE statement.
    const statements = code.replace(/FOR UPDATE/g, "");
    check("S2 the helper issues no BEGIN, COMMIT, ROLLBACK, UPDATE, " +
        "INSERT or DELETE - it only locks",
        !/\b(BEGIN|COMMIT|ROLLBACK|UPDATE|INSERT|DELETE)\b/
            .test(statements) &&
        /FROM wallets WHERE user_id = \$1 FOR UPDATE/.test(code) &&
        /await client\.query\(WALLET_LOCK_SQL/.test(code));
}

{
    const fin = executable(bodyOf(tournamentSrc,
        "static async finalize("));
    const conserve = fin.indexOf("isConserved(distribution)");
    const lock = fin.indexOf("lockWalletsInOrder(");
    const missing = fin.indexOf("walletSet.missing.length > 0");
    const pay = fin.indexOf("EscrowService.releaseAmount");
    check("S3 finalize() locks its whole wallet set after the " +
        "conservation check, checks for missing wallets, and only then " +
        "makes the first payout",
        conserve > -1 && lock > conserve && missing > lock &&
        pay > missing &&
        /\.\.\.prizeRecipients/.test(fin) &&
        /escrows\.map\(\(escrow\) => escrow\.user_id\)/.test(fin),
        `conserve@${conserve} lock@${lock} missing@${missing} pay@${pay}`);
}

{
    const loop = executable(bodyOf(tournamentSrc,
        "static async _refundLockedTournamentEscrows("));
    const query = loop.indexOf("SELECT id, user_id");
    const lock = loop.indexOf("lockWalletsInOrder(");
    const missing = loop.indexOf("walletSet.missing.length > 0");
    const refund = loop.indexOf("EscrowService.refundTournamentEscrow");
    check("S4 the shared refund loop reads every owner, locks all their " +
        "wallets, checks for missing ones, and only then refunds",
        query > -1 && lock > query && missing > lock && refund > missing &&
        /No wallet for escrow owner/.test(loop),
        `query@${query} lock@${lock} missing@${missing} refund@${refund}`);
}

{
    const settle = executable(bodyOf(settlementSrc,
        "static async settleMatch("));
    const loser = settle.indexOf("Could not identify losing player.");
    const lock = settle.indexOf("lockWalletsInOrder(");
    const missing = settle.indexOf("walletSet.missing.length > 0");
    const reread = settle.indexOf("FROM wallets");
    const write = settle.indexOf("UPDATE wallets");
    const tournamentBranch = settle.indexOf("if (isTournamentMatch)");
    check("S5 paid settlement locks both wallets through the helper after " +
        "the winner/loser checks, checks for missing ones, and before " +
        "its existing wallet re-read and any wallet write; the P1F-113 " +
        "tournament authorization is still in place",
        loser > -1 && lock > loser && missing > lock &&
        reread > missing && write > reread &&
        tournamentBranch > -1 && tournamentBranch < loser &&
        /A tournament match must have exactly two seats\./.test(settle) &&
        (settle.match(/Winner is not a participant in this match\./g) ||
            []).length === 2,
        `loser@${loser} lock@${lock} missing@${missing} ` +
        `reread@${reread} write@${write}`);
}

{
    check("S6 the existing constraints hold: no `new Set(` in " +
        "TournamentService, both services import the helper, and " +
        "EscrowService does not use it",
        !/new Set\(/.test(executable(tournamentSrc)) &&
        /import \{ lockWalletsInOrder \} from "\.\.\/wallet\/walletLocks\.js"/
            .test(tournamentSrc) &&
        /import \{ lockWalletsInOrder \} from "\.\.\/wallet\/walletLocks\.js"/
            .test(settlementSrc) &&
        escrowSrc.length > 0 &&
        !/lockWalletsInOrder|walletLocks/.test(escrowSrc));
}

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
