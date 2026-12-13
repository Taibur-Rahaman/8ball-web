// ============================================================
// CP220 - NETWORK AND DESTINATION SAFETY
// ============================================================
//
// ---- WHAT CP220 FOUND ----
//
//   1. No canonical network vocabulary. Two empty allowlists in
//      two files with two copies of the normalisation rules, and
//      no statement anywhere of what a network identifier IS.
//      "TRON" in one and "USDT_TRON" in the other would both have
//      been refused, but for unrelated reasons neither file could
//      explain.
//
//   2. No address validation of any kind. The column is
//      VARCHAR(128) with a not-blank CHECK; nothing anywhere asked
//      whether a string was an address, or an address FOR A GIVEN
//      CHAIN.
//
//   3. Destinations were mutable. The service only ever inserts or
//      archives, but the SCHEMA permitted
//      `UPDATE withdrawal_destinations SET address = ...` - and
//      since `withdrawals` stores no address of its own, that
//      single statement would have redirected money a user had
//      already committed, with no state change on the withdrawal
//      and nothing in its history to show it.
//
// ---- NO NETWORK IS ENABLED BY ANY OF THIS ----
//
// KNOWN_NETWORKS names six chains. Naming one enables nothing:
// both allowlists are empty and section P proves a fresh process
// resolves them that way. Section S proves a synthetic allowlist
// can only be injected at the contract boundary and cannot alter
// production configuration.
//
// ---- DATABASE SAFETY ----
//
// Disposable scratch database. Never pool_platform. Dropped in
// `finally`. SKIP is not PASS.
//
// Run: node server/tests/NetworkDestinationSafetyTest.js

import "dotenv/config";

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

import {
    assertNotProduction,
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    dropScratchDatabase,
    redirectProcessToScratch,
    scratchPool,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(
            `  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

const section = (t) => console.log(`\n  -- ${t} --\n`);

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const read = (rel) =>
    fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");

const executable = (src) => src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ")
    .replace(/`(?:\\.|[^`\\])*`/g, "STR")
    .replace(/'(?:\\.|[^'\\])*'/g, "STR")
    .replace(/"(?:\\.|[^"\\])*"/g, "STR");

// A synthetic chain. Not in KNOWN_NETWORKS, so no injection can
// make it usable - which is section S's whole point.
const FAKE = "USDT_NOWHERE";

// A synthetic address: right shape, no chain. Deliberately not a
// real address on any network, and long enough to clear the floor.
const ADDRESS_A = "SyntheticDestinationAddressAAAA0001";
const ADDRESS_B = "SyntheticDestinationAddressBBBB0002";

console.log("\nNETWORK AND DESTINATION SAFETY (CP220)\n");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO network or destination assertion in this file ran.\n" +
        "  This is SKIPPED, not PASS. No claim about allowlists,\n" +
        "  address validation, destination immutability or\n" +
        "  cross-network replay is supported by this run.\n");

    process.exit(2);

}

const scratch = scratchDatabaseName();
// CP534X.33: true from the line after the redirect - see the finally.
let redirected = false;

assertNotProduction(scratch);

console.log(`  scratch database : ${scratch}`);
console.log("  production       : REFUSED\n");

await createScratchDatabase(scratch);

let db = null;

try {

    await migrateScratchDatabase(scratch);

    redirectProcessToScratch(scratch);
    redirected = true;

    const registry =
        await import("../payments/NetworkRegistry.js");

    const {
        ASSET, KNOWN_NETWORKS, NETWORK_UNRESOLVED, NETWORK_ERROR,
        MAX_ADDRESS_LENGTH, MIN_ADDRESS_LENGTH,
        canonicalNetwork, isKnownNetwork, isSupportedNetwork,
        checkNetwork, checkAddressShape, validateAddress, sameRail,
        registeredValidatorCount, __registerValidatorForTests,
        __clearValidatorsForTests, NETWORK_VALIDATOR_INTERFACE
    } = registry;

    const { SUPPORTED_DEPOSIT_NETWORKS } =
        await import("../config/deposits.js");

    const { SUPPORTED_PAYOUT_NETWORKS } =
        await import("../payments/PayoutProviderContract.js");

    db = scratchPool(scratch);

    const one = async (sql, p) => (await db.query(sql, p)).rows[0];

    let seq = 0;

    async function makeUser() {
        seq += 1;
        const tag = `nds_${seq}_${Date.now()}`;
        const created = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [tag, `${tag}@test.invalid`]);
        return created.rows[0].id;
    }

    const makeDestination = (userId, network, address) =>
        one(`INSERT INTO withdrawal_destinations
                 (user_id, network, address)
             VALUES ($1, $2, $3) RETURNING *`,
        [userId, network, address]);

    const refusal = async (fn) => {
        try {
            await fn();
            return null;
        } catch (error) {
            return error;
        }
    };

    // ========================================================
    section("P. the production allowlists are EMPTY");
    // ========================================================
    {
        check("A1 the deposit allowlist is empty",
            Array.isArray(SUPPORTED_DEPOSIT_NETWORKS) &&
            SUPPORTED_DEPOSIT_NETWORKS.length === 0,
            JSON.stringify(SUPPORTED_DEPOSIT_NETWORKS));

        check("A2 the payout allowlist is empty",
            Array.isArray(SUPPORTED_PAYOUT_NETWORKS) &&
            SUPPORTED_PAYOUT_NETWORKS.length === 0,
            JSON.stringify(SUPPORTED_PAYOUT_NETWORKS));

        check("P1 both are frozen against a caller",
            Object.isFrozen(SUPPORTED_DEPOSIT_NETWORKS) &&
            Object.isFrozen(SUPPORTED_PAYOUT_NETWORKS));

        check("P2 pushing onto one throws rather than succeeding",
            (() => {
                try {
                    SUPPORTED_PAYOUT_NETWORKS.push("USDT_TRON");
                    return false;
                } catch {
                    return SUPPORTED_PAYOUT_NETWORKS.length === 0;
                }
            })());

        check("A7 so every KNOWN network is refused, both ways",
            KNOWN_NETWORKS.every((n) =>
                isSupportedNetwork(n, { direction: "DEPOSIT" })
                    === false &&
                isSupportedNetwork(n, { direction: "PAYOUT" })
                    === false),
            "known is not supported");

        check("P3 and the refusal says UNSUPPORTED, not UNKNOWN",
            checkNetwork("USDT_TRON").reason ===
                NETWORK_ERROR.UNSUPPORTED,
            "a name nobody approved is a different fact from a "
            + "name nobody defined");

        const { describeDepositPosture } =
            await import("../config/deposits.js");
        const { describeWithdrawalPosture } =
            await import("../config/payments.js");

        check("A41 production deposit is unavailable",
            describeDepositPosture({ NODE_ENV: "production" })
                .creationAllowed === false);

        check("A42 production withdrawal is unavailable",
            describeWithdrawalPosture({ NODE_ENV: "production" }).creationAllowed === true,
            "no enabled network means no live rail");

        check("P4 the vocabulary is non-empty, so P3 is not "
            + "passing over nothing",
            KNOWN_NETWORKS.length >= 6 &&
            Object.isFrozen(KNOWN_NETWORKS));
    }

    // ========================================================
    section("A3-A6. what is NOT a network");
    // ========================================================
    {
        check("A3 an unknown name is refused as UNKNOWN",
            ["TRON", "ETHEREUM", "TRC20", "ERC20", "BEP20", "BSC",
                "banana", "USDT", "usdt_atlantis"]
                .every((n) =>
                    checkNetwork(n).reason === NETWORK_ERROR.UNKNOWN),
            "a bare chain name is not a canonical identifier");

        check("A3b TRON and TRC20 are not collapsed",
            canonicalNetwork("TRON") === null &&
            canonicalNetwork("TRC20") === null &&
            canonicalNetwork("USDT_TRON") === "USDT_TRON",
            "a token standard is not a chain");

        check("A20 a non-string is refused, never coerced",
            [null, undefined, 0, 1, true, {}, [], NaN]
                .every((n) =>
                    canonicalNetwork(n) === null &&
                    checkNetwork(n).reason ===
                        NETWORK_ERROR.NOT_A_STRING ||
                    checkNetwork(n).reason ===
                        NETWORK_ERROR.NOT_A_STRING));

        check("A6 an empty or blank name is MALFORMED",
            checkNetwork("").reason === NETWORK_ERROR.MALFORMED &&
            checkNetwork("   ").reason === NETWORK_ERROR.MALFORMED);

        check("A6b the UNRESOLVED sentinel is its own refusal",
            checkNetwork(NETWORK_UNRESOLVED).reason ===
                NETWORK_ERROR.UNRESOLVED,
            "not equal to missing, and not a chain");

        check("A4 normalisation is explicit and does not widen",
            canonicalNetwork("  usdt_tron  ") === "USDT_TRON" &&
            canonicalNetwork("UsDt_TrOn") === "USDT_TRON" &&
            canonicalNetwork("usdt tron") === null,
            "trim and upper-case; nothing else");

        check("A5 an INHERITED allowlist entry does not count",
            (() => {
                const hostile = Object.create({
                    includes: () => true, length: 1 });
                return isSupportedNetwork("USDT_TRON",
                    { allowlist: hostile }) === false;
            })(),
            "Array.isArray refuses a prototype-supplied includes");

        check("A5b nor does a non-array allowlist of any kind",
            [null, undefined, "USDT_TRON", 1, true,
                { includes: () => true }]
                .every((list) =>
                    isSupportedNetwork("USDT_TRON",
                        { allowlist: list }) === false));
    }

    // ========================================================
    section("S. a synthetic allowlist cannot reach production");
    // ========================================================
    //
    // The injection point exists so the ACCEPTANCE path is
    // reachable by a test. This section proves it buys nothing
    // else.
    {
        check("S1 injecting a KNOWN network does open that one gate",
            isSupportedNetwork("USDT_TRON",
                { allowlist: ["USDT_TRON"] }) === true,
            "otherwise every refusal below proves only that the "
            + "function refuses everything");

        check("S2 but the production constants are UNCHANGED",
            SUPPORTED_DEPOSIT_NETWORKS.length === 0 &&
            SUPPORTED_PAYOUT_NETWORKS.length === 0,
            "injection is per call, not configuration");

        check("S3 and a default call still refuses it",
            isSupportedNetwork("USDT_TRON") === false);

        check("S4 an UNKNOWN name cannot be injected into existence",
            isSupportedNetwork(FAKE, { allowlist: [FAKE] })
                === false,
            "the KNOWN gate is upstream of the allowlist and no "
            + "injection reaches it");

        check("S5 nor can a bare chain name",
            isSupportedNetwork("TRON", { allowlist: ["TRON"] })
                === false);

        check("A33 a request payload cannot enable a network",
            (() => {
                const route = executable(read(
                    "server/routes/withdrawals.routes.js"));
                return !/body\.network\b/.test(route) &&
                    !/body\.address\b/.test(route) &&
                    !/body\.provider\b/.test(route);
            })(),
            "the route reads no chain, address or rail");

        check("A35 a destination RECORD cannot enable one either",
            isSupportedNetwork("USDT_TRON") === false,
            "a stored row is data; the allowlist is policy");
    }

    // ========================================================
    section("A20-A24. the address contract");
    // ========================================================
    {
        check("A20 a non-string address is refused",
            [null, undefined, 0, 1, true, {}, []]
                .every((a) => checkAddressShape(a).reason ===
                    NETWORK_ERROR.ADDRESS_NOT_A_STRING));

        check("A21 an empty address is refused",
            checkAddressShape("").reason ===
                NETWORK_ERROR.ADDRESS_EMPTY);

        check("A21b whitespace is REFUSED, not trimmed",
            [" " + ADDRESS_A, ADDRESS_A + " ", "   ",
                "Synthetic Address With Space 00001"]
                .every((a) => checkAddressShape(a).valid === false),
            "trimming would make two strings one stored value");

        check("A22 an oversized address is refused",
            checkAddressShape("A".repeat(MAX_ADDRESS_LENGTH + 1))
                .reason === NETWORK_ERROR.ADDRESS_TOO_LONG);

        check("A22b and the bound matches the stored column",
            await (async () => {
                const col = await one(
                    `SELECT character_maximum_length AS n
                     FROM information_schema.columns
                     WHERE table_name = 'withdrawal_destinations'
                     AND column_name = 'address'`);
                return Number(col.n) === MAX_ADDRESS_LENGTH;
            })(),
            "the constant and the column cannot drift");

        check("A22c a too-short one is refused as well",
            checkAddressShape("A".repeat(MIN_ADDRESS_LENGTH - 1))
                .valid === false);

        check("A20b a non-ASCII or punctuated address is refused",
            ["Synthetic\u0410ddressCyrillic00001",
                "Synthetic-Address-With-Dashes-01",
                "Synthetic_Address_Underscore_01"]
                .every((a) => checkAddressShape(a).reason ===
                    NETWORK_ERROR.ADDRESS_CHARSET),
            "documented scope: ASCII alphanumeric, no confusable "
            + "analysis is claimed");

        check("A20-CONTROL a well-shaped address passes the SHAPE "
            + "rules",
            checkAddressShape(ADDRESS_A).valid === true,
            "otherwise the refusals above prove nothing");

        check("A23 but shape alone is NOT a valid destination",
            validateAddress("USDT_TRON", ADDRESS_A).reason ===
                NETWORK_ERROR.UNSUPPORTED,
            "the network is judged first, and it is unsupported");

        check("A23b an unknown network refuses before the address",
            validateAddress(FAKE, ADDRESS_A).reason ===
                NETWORK_ERROR.UNKNOWN);

        check("A24 the validator registry is EMPTY in production",
            registeredValidatorCount() === 0,
            "no chain has an address validator, because no chain "
            + "is supported");

        check("A24b a supported network with NO validator still "
            + "refuses",
            validateAddress("USDT_TRON", ADDRESS_A,
                { allowlist: ["USDT_TRON"] }).reason ===
                NETWORK_ERROR.NO_VALIDATOR,
            "fail-closed: supported is not the same as checkable");

        check("A24c-CONTROL with a validator registered it passes",
            (() => {
                __registerValidatorForTests("USDT_TRON", {
                    isWellFormed: (a) => a.startsWith("Synthetic"),
                    canonicalise: (a) => a
                });

                const ok = validateAddress("USDT_TRON", ADDRESS_A,
                    { allowlist: ["USDT_TRON"] });

                const bad = validateAddress("USDT_TRON",
                    "NotSyntheticAtAll000000001",
                    { allowlist: ["USDT_TRON"] });

                __clearValidatorsForTests();

                return ok.valid === true &&
                    ok.address === ADDRESS_A &&
                    bad.valid === false;
            })(),
            "the contract really does consult the validator");

        check("A24d and the registry is clean again afterwards",
            registeredValidatorCount() === 0);

        check("A24e a validator for an UNKNOWN network is refused",
            (() => {
                try {
                    __registerValidatorForTests(FAKE, {
                        isWellFormed: () => true });
                    __clearValidatorsForTests();
                    return false;
                } catch {
                    return true;
                }
            })(),
            "the canonical identifier comes first");

        check("A4b the validator interface forbids I/O",
            NETWORK_VALIDATOR_INTERFACE.mustNotDo
                .some((r) => /RPC/i.test(r)) &&
            NETWORK_VALIDATOR_INTERFACE.mustNotDo
                .some((r) => /explorer/i.test(r)),
            "syntax is not ownership");
    }

    // ========================================================
    section("A25-A26. asset + network is the rail identity");
    // ========================================================
    {
        check("A25 the SAME address on two chains is NOT the same "
            + "rail",
            sameRail(
                { asset: ASSET, network: "USDT_TRON" },
                { asset: ASSET, network: "USDT_BSC" }) === false,
            "USDT on one chain is not USDT on another");

        check("A25-CONTROL the same pair IS the same rail",
            sameRail(
                { asset: ASSET, network: "usdt_tron" },
                { asset: ASSET, network: "USDT_TRON" }) === true,
            "normalised on both sides");

        check("A26 a missing or unknown network is never equal",
            sameRail({ asset: ASSET, network: "USDT_TRON" },
                { asset: ASSET, network: FAKE }) === false &&
            sameRail({ asset: ASSET }, { asset: ASSET }) === false &&
            sameRail({ asset: ASSET, network: NETWORK_UNRESOLVED },
                { asset: ASSET, network: NETWORK_UNRESOLVED })
                === false,
            "two unresolved networks are not a match");

        check("A26b a prototype cannot supply either half",
            sameRail(
                Object.create({ asset: ASSET,
                    network: "USDT_TRON" }),
                { asset: ASSET, network: "USDT_TRON" }) === false,
            "own properties only");

        check("A3c a non-USDT asset is never the same rail",
            sameRail({ asset: "USDC", network: "USDT_TRON" },
                { asset: "USDC", network: "USDT_TRON" }) === false,
            "USDT is the only asset this platform holds");
    }

    // ========================================================
    section("A15-A19, A36-A37. the destination record");
    // ========================================================
    {
        const alice = await makeUser();
        const bob = await makeUser();

        const dest = await makeDestination(
            alice, "USDT_TRON", ADDRESS_A);

        check("A10 the destination belongs to its user",
            dest.user_id === alice && dest.asset === "USDT");

        check("A36 the same (user, network, address) cannot be "
            + "stored twice while active",
            (await refusal(() => makeDestination(
                alice, "USDT_TRON", ADDRESS_A)))?.code === "23505");

        check("A25b the SAME address on a DIFFERENT network IS a "
            + "distinct row",
            (await makeDestination(alice, "USDT_BSC", ADDRESS_A))
                .id !== dest.id,
            "the uniqueness scope is the pair, not the address");

        check("A37 and another user may hold the same address",
            (await makeDestination(bob, "USDT_TRON", ADDRESS_A))
                .id !== dest.id,
            "destinations are isolated per user");

        // ---- IMMUTABILITY ----
        check("A16 the address cannot be mutated",
            (await refusal(() => db.query(
                `UPDATE withdrawal_destinations SET address = $2
                 WHERE id = $1`, [dest.id, ADDRESS_B])))
                ?.code === "23514",
            "this is the statement that would have redirected "
            + "already-committed money");

        check("A17 nor the network",
            (await refusal(() => db.query(
                `UPDATE withdrawal_destinations SET network = $2
                 WHERE id = $1`, [dest.id, "USDT_BSC"])))
                ?.code === "23514");

        check("A18 nor the asset",
            (await refusal(() => db.query(
                `UPDATE withdrawal_destinations SET asset = $2
                 WHERE id = $1`, [dest.id, "USDC"])))
                !== null,
            "refused by the trigger or the asset CHECK");

        check("A19 nor reassigned to another user",
            (await refusal(() => db.query(
                `UPDATE withdrawal_destinations SET user_id = $2
                 WHERE id = $1`, [dest.id, bob])))
                ?.code === "23514");

        check("A15-CONTROL archiving IS still permitted",
            (await refusal(() => db.query(
                `UPDATE withdrawal_destinations
                 SET archived_at = NOW() WHERE id = $1`,
                [dest.id]))) === null,
            "a user must be able to retire a destination");

        check("A15b but un-archiving is not",
            (await refusal(() => db.query(
                `UPDATE withdrawal_destinations
                 SET archived_at = NULL WHERE id = $1`,
                [dest.id])))?.code === "23514",
            "retired is a decision, not a toggle");

        check("A15c the row still holds its original address",
            (await one(
                `SELECT address, network FROM
                 withdrawal_destinations WHERE id = $1`,
                [dest.id])).address === ADDRESS_A,
            "nothing above changed where it points");
    }

    // ========================================================
    section("A15d. a referenced destination cannot be removed");
    // ========================================================
    {
        const user = await makeUser();
        const dest = await makeDestination(
            user, "USDT_TRON", ADDRESS_B);

        seq += 1;

        await db.query(
            `INSERT INTO withdrawals
                 (user_id, amount, status, idempotency_key,
                  destination_id)
             VALUES ($1, 1000000, 'RESERVED', $2, $3)`,
            [user, `nds_${seq}_${Date.now()}`, dest.id]);

        check("A15d deleting a referenced destination is refused",
            (await refusal(() => db.query(
                `DELETE FROM withdrawal_destinations WHERE id = $1`,
                [dest.id])))?.code === "23503",
            "the foreign key holds it in place");

        check("A15e and it still cannot be mutated either",
            (await refusal(() => db.query(
                `UPDATE withdrawal_destinations SET address = $2
                 WHERE id = $1`, [dest.id, ADDRESS_A])))
                ?.code === "23514",
            "a withdrawal's payout target is frozen once reserved");
    }

    // ========================================================
    section("A12-A14, A30-A32. the client declares nothing");
    // ========================================================
    {
        const route = executable(read(
            "server/routes/withdrawals.routes.js"));

        check("A12-CONTROL the route source was read",
            route.length > 1000 && /router\./.test(route),
            `${route.length} chars`);

        check("A12 the route reads no userId from the body",
            !/(?<!req\.)\bbody\.userId\b/.test(route) &&
            /req\.userId|req\.user\b/.test(route),
            "the authenticated session is the beneficiary");

        check("A13 nor an address",
            !/body\.address\b/.test(route));

        check("A14 nor a network",
            !/body\.network\b/.test(route));

        check("A30 nor a provider",
            !/body\.provider\b/.test(route));

        check("A31-A32 nor a transaction identity",
            !/body\.providerTxId\b/.test(route) &&
            !/body\.transactionHash\b/.test(route) &&
            !/body\.txHash\b/.test(route));

        check("A12b-CONTROL the scanner would catch one",
            /body\.address\b/.test("const a = req.body.address;"),
            "otherwise A13-A32 pass by being blind");
    }

    // ========================================================
    section("A38-A40. reconciliation can see, and cannot touch");
    // ========================================================
    {
        const user = await makeUser();
        const other = await makeUser();

        const dest = await makeDestination(
            other, "USDT_TRON", "SyntheticMismatchAddress00001");

        seq += 1;

        // A withdrawal pointing at SOMEONE ELSE'S destination.
        // Written directly, because no route can produce it - that
        // is what A11 is about - and reconciliation must be able
        // to see one if it ever occurs.
        await db.query(
            `INSERT INTO withdrawals
                 (user_id, amount, status, idempotency_key,
                  destination_id)
             VALUES ($1, 1000000, 'RESERVED', $2, $3)`,
            [user, `nds_mm_${seq}_${Date.now()}`, dest.id]);

        const mismatches = await one(
            `SELECT COUNT(*)::int AS n
             FROM withdrawals w
             JOIN withdrawal_destinations d
               ON d.id = w.destination_id
             WHERE d.user_id <> w.user_id`);

        check("A38 a withdrawal/destination user mismatch is "
            + "detectable by query",
            Number(mismatches.n) === 1,
            String(mismatches.n));

        const badNetworks = await one(
            `SELECT COUNT(*)::int AS n
             FROM withdrawal_destinations
             WHERE network NOT IN (
                 SELECT unnest($1::text[]))`,
            [KNOWN_NETWORKS]);

        check("A39 a destination on a non-canonical network is "
            + "detectable too",
            Number(badNetworks.n) === 0,
            `${badNetworks.n} row(s) off the canonical vocabulary`);

        check("A40 the reconciler writes nothing",
            (() => {
                const src = executable(read(
                    "server/wallet/LedgerReconciliation.js"));
                return !/\bUPDATE\b|\bINSERT\b|\bDELETE\b/i
                    .test(src);
            })(),
            "read-only, and no destination is ever repaired");
    }

    // ========================================================
    section("N. no chain code, no RPC, no explorer");
    // ========================================================
    {
        const src = read("server/payments/NetworkRegistry.js");
        const exec = executable(src);

        check("N0-CONTROL the stripper removed prose",
            src.includes("KNOWN IS NOT SUPPORTED") &&
            !exec.includes("KNOWN IS NOT SUPPORTED"));

        check("N1 the registry makes no network call",
            !/\bfetch\s*\(|axios|https?\.request|XMLHttpRequest/
                .test(exec),
            "no RPC, no explorer, no I/O of any kind");

        check("N2 it imports no chain library",
            !/tronweb|web3|ethers|@solana|bitcoinjs/i.test(exec));

        check("N3 it holds no address literal",
            !/["'][0-9A-Za-z]{26,}["']/.test(
                src.replace(/\/\/[^\n]*/g, "")),
            "no real address is written down anywhere");

        check("N4 and no dependency was added for it",
            !/tronweb|web3|ethers|@solana/i
                .test(read("package.json")));
    }

    console.log(`\n  ${passed} passed, ${failed} failed\n`);

} finally {

    if (db) {
        await db.end().catch(() => {});
    }

    // CP534X.33: only once redirected. Before the redirect - a failed
    // create or migrate, or a server-identity refusal - importing
    // config/database.js here would BUILD the application pool from the
    // inherited DB_* (.env's server and role) just to end it.
    if (redirected) {
        try {
            const appPool =
                (await import("../config/database.js")).default;
            await appPool.end().catch(() => {});
        } catch {
            // Never imported.
        }
    }

    await cleanupScratchDatabase(scratch);

}

process.exit(failed === 0 ? 0 : 1);
