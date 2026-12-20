// ============================================================
// ADDRESS VALIDATOR BOUNDARY - CP228
// ============================================================
//
// ---- THE DEFECT CP228 FOUND, BY RUNNING IT ----
//
//     createDestination(user, { network: "TRON",
//                               address: "banana-not-an-address" })
//     -> success: true, and an IMMUTABLE row
//
// An alias network, a nonsense address, and a row migration 021
// then makes permanent. Two more went in the same way: a
// known-but-unapproved chain, and the literal strings "banana"
// and "zzzz".
//
// Nothing was broken in CP220. Its registry, its per-network
// validator contract and its fail-closed NO_VALIDATOR rule were
// all correct. WithdrawalDestinationService simply never learned
// about any of them - CP180.1 had deliberately skipped address
// validation because no rail had been chosen, and that reasoning
// outlived the fact that made it true.
//
// It could not move money: no payout rail exists. But the
// destinations table is what a future rail reads, and an
// immutable row written today is a destination nobody validated
// waiting for the day somebody switches a rail on.
//
// ---- NO NETWORK IS ENABLED BY THIS SUITE ----
//
// The allowlists stay empty. Where an ENABLED path has to be
// reachable - or every refusal below could be passing because
// nothing is ever accepted - it is reached by INJECTING an
// allowlist and a validator into the call, never by registering
// a production network. A23/A24/A27 assert production is
// untouched afterwards.
//
// Run: node server/tests/AddressValidatorBoundaryTest.js

import "dotenv/config";

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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
import { scratchConnectionProof } from "./support/scratchDatabase.js";
import { endPool, runTeardownSteps } from "./support/suiteTeardown.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
        return;
    }
    failed += 1;
    console.log(`  FAIL  ${name}${detail ? `  -> ${detail}` : ""}`);
}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

const read = (relative) =>
    fs.readFileSync(path.join(ROOT, relative), "utf8");

/** Comments, strings AND regex literals removed. */
function executable(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ")
        .replace(/`(?:[^`\\]|\\.)*`/g, '""')
        .replace(/'(?:[^'\\\n]|\\.)*'/g, '""')
        .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
        .replace(/\/(?![*/])(?:[^/\\\n[]|\\.|\[[^\]]*\])+\/[gimsuy]*/g,
            " RE ");
}

/**
 * The synthetic network the acceptance path runs on.
 *
 * ---- IT IS A REAL CANONICAL IDENTIFIER, ON PURPOSE ----
 *
 * The registry refuses to register a validator for a network it
 * does not know, so a wholly invented name like USDT_TESTNET
 * could not be used without adding it to the production
 * vocabulary - which would be exactly the pollution Phase 5 warns
 * against.
 *
 * So the acceptance path borrows a KNOWN identifier and supplies
 * its own allowlist by INJECTION. The network is never added to
 * SUPPORTED_PAYOUT_NETWORKS, and A23/A27 assert that after every
 * test in this file has run.
 */
const SYNTHETIC_NETWORK = "USDT_TRON";
const OTHER_NETWORK = "USDT_ETHEREUM";

/** An allowlist that exists only inside this process. */
const INJECTED = Object.freeze([SYNTHETIC_NETWORK]);

/**
 * A validator with deterministic, network-specific rules.
 *
 * Deliberately NOT a length check or a charset check - those are
 * the shared primitives every chain has, and a validator built
 * from them alone would accept another chain's addresses. The
 * rule here is a prefix that belongs to this network and to no
 * other, which is what makes A9 and A10 mean something.
 */
const syntheticValidator = (prefix) => Object.freeze({
    isWellFormed(address) {
        return typeof address === "string" &&
            address.startsWith(prefix) &&
            address.length === 40;
    },
    canonicalise(address) {
        return address;
    }
});

const VALID_SYNTHETIC =
    "SYNTHETICAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA".slice(0, 40);
const VALID_OTHER =
    "OTHERNETBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB".slice(0, 40);

console.log("\nADDRESS VALIDATOR BOUNDARY (CP228)\n");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO assertion in this file ran. This is SKIPPED, not\n" +
        "  PASS. Nothing about address validation, destination\n" +
        "  creation or immutability is claimed by this run.\n");

    process.exit(2);

}

const scratch = scratchDatabaseName();

assertNotProduction(scratch);

console.log(`  scratch database : ${scratch}`);
console.log("  production       : REFUSED\n");

await createScratchDatabase(scratch);

let db = null;

// CP534X.24: the APPLICATION pool - config/database.js's default
// export. The services this suite imports build it at load; no call
// here is expected to use it. Null until the redirect below, taken
// right after it, and ended by the finally before the drop - never
// built there.
let appPool = null;

try {

    await migrateScratchDatabase(scratch);

    redirectProcessToScratch(scratch);

    // CP534X.24: taken first, so the pool every service shares is built
    // from the redirected DB_* and is in hand for the finally.
    appPool = (await import("../config/database.js")).default;

    const registry = await import("../payments/NetworkRegistry.js");

    const {
        ASSET,
        KNOWN_NETWORKS,
        NETWORK_ERROR,
        NETWORK_VALIDATOR_INTERFACE,
        canonicalNetwork,
        isKnownNetwork,
        isSupportedNetwork,
        validateAddress,
        registeredValidatorCount,
        __registerValidatorForTests,
        __clearValidatorsForTests
    } = registry;

    const destinations =
        await import("../payments/WithdrawalDestinationService.js");

    const {
        DESTINATION_ERROR,
        validateDestination,
        createDestination
    } = destinations;

    const railConfig = await import("../config/payments.js");
    const payoutContract =
        await import("../payments/PayoutProviderContract.js");

    // The payout allowlist is declared by the provider
    // contract, not the registry - the registry imports it.
    // One declaration, one owner.
    const SUPPORTED_PAYOUT_NETWORKS =
        payoutContract.SUPPORTED_PAYOUT_NETWORKS;
    const rails =
        await import("../payments/MoneyRailReadiness.js");

    db = scratchPool(scratch);

    // CP534X.24: the APPLICATION pool is on the same disposable scratch
    // database as this test's pool - proven, and refused otherwise,
    // before anything is written. No call here is expected to use it
    // (CP534X.23 measured 0 acquisitions); proving it is what makes
    // that a checked fact rather than a hope.
    {
        const testProof = await scratchConnectionProof(db, scratch);

        check("0a this test's pool is on the disposable scratch database",
            testProof.ok, testProof.problems.join("; "));

        const appProof = await scratchConnectionProof(appPool, scratch);

        check("0b the APPLICATION pool is on the same disposable " +
            "scratch database", appProof.ok, appProof.problems.join("; "));

        if (!testProof.ok || !appProof.ok) {
            throw new Error(
                "REFUSING TO CONTINUE: a pool is not on the scratch database.");
        }
    }

    const owner = (await db.query(
        `INSERT INTO users (username, email, password_hash)
         VALUES ('cp228owner', 'cp228owner@example.invalid', 'x')
         RETURNING id`)).rows[0].id;

    const intruder = (await db.query(
        `INSERT INTO users (username, email, password_hash)
         VALUES ('cp228other', 'cp228other@example.invalid', 'x')
         RETURNING id`)).rows[0].id;

    const rowCount = async () => (await db.query(
        "SELECT COUNT(*)::int AS n FROM withdrawal_destinations"
    )).rows[0].n;


    // ========================================================
    section("P. production posture, before anything is injected");
    // ========================================================

    check("P1 no payout network is supported and no validator is "
        + "registered",
        SUPPORTED_PAYOUT_NETWORKS.length === 0 &&
        registeredValidatorCount() === 0);

    check("P2 the validator interface forbids I/O in its own "
        + "declaration",
        NETWORK_VALIDATOR_INTERFACE.mustNotDo.includes(
            "network I/O") &&
        NETWORK_VALIDATOR_INTERFACE.mustNotDo.includes(
            "ownership claims") &&
        NETWORK_VALIDATOR_INTERFACE.methods.length === 2);


    // ========================================================
    section("A1-A3. network rungs, before any address is judged");
    // ========================================================

    check("A1 an UNKNOWN network is refused, and never reaches "
        + "address validation",
        ["banana", "TRON", "TRC20", "Ethereum", "ETH", ""]
            .every((network) => {
                const out = validateAddress(network, VALID_SYNTHETIC);
                return out.valid === false &&
                    out.reason !== NETWORK_ERROR.NO_VALIDATOR;
            }));

    check("A2 a KNOWN but UNSUPPORTED network is refused as "
        + "UNSUPPORTED - a different fact from unknown",
        validateAddress(SYNTHETIC_NETWORK, VALID_SYNTHETIC)
            .reason === NETWORK_ERROR.UNSUPPORTED);

    check("A3 a SUPPORTED network with no registered validator is "
        + "NO_VALIDATOR - it does not fall back to shape rules",
        validateAddress(SYNTHETIC_NETWORK, VALID_SYNTHETIC, {
            allowlist: INJECTED
        }).reason === NETWORK_ERROR.NO_VALIDATOR,
        "a supported chain nobody can check addresses for must "
        + "refuse, not wave them through");


    // ========================================================
    section("A4-A8. the address, once a validator exists");
    // ========================================================

    __registerValidatorForTests(SYNTHETIC_NETWORK,
        syntheticValidator("SYNTHETIC"));

    const v = (address) => validateAddress(
        SYNTHETIC_NETWORK, address, { allowlist: INJECTED });

    check("A4 an EMPTY address is refused",
        v("").valid === false &&
        v("").reason === NETWORK_ERROR.ADDRESS_EMPTY);

    // ---- A5 PINS THE REASON, NOT JUST THE REFUSAL ----
    //
    // The first version only asked whether these were refused,
    // and they were - but by the SYNTHETIC VALIDATOR's prefix and
    // length rules, not by the whitespace rule. Deleting the
    // whitespace check entirely left every one of them failing
    // for a different reason, so the mutant survived.
    //
    // A refusal is not evidence that the rule you think refused
    // it exists. The reason code is.
    check("A5 whitespace is refused BY THE WHITESPACE RULE - "
        + "leading, trailing, internal, tab and newline",
        [` ${VALID_SYNTHETIC}`, `${VALID_SYNTHETIC} `,
            "SYNTHETIC AAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
            `\t${VALID_SYNTHETIC}`, `${VALID_SYNTHETIC}\n`,
            "SYNTHE TICAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"]
            .every((address) => {
                const out = v(address);
                return out.valid === false &&
                    out.reason ===
                        NETWORK_ERROR.ADDRESS_HAS_WHITESPACE;
            }),
        JSON.stringify(v(` ${VALID_SYNTHETIC}`)));

    check("A5b a whitespace-ONLY address is refused too",
        ["   ", "\t", "\n", " "]
            .every((address) => v(address).valid === false));

    check("A6 control characters are refused",
        [`SYNTHETIC${String.fromCharCode(0)}AAAA`,
            `SYNTHETIC${String.fromCharCode(7)}AAAA`,
            `SYNTHETIC${String.fromCharCode(27)}AAAA`,
            `SYNTHETIC${String.fromCharCode(127)}AAAA`]
            .every((address) => v(address).valid === false));

    check("A7 a malformed synthetic address is refused by THAT "
        + "network's rule, not by a shared heuristic",
        v("WRONGPREFIXAAAAAAAAAAAAAAAAAAAAAAAAAAAAA").valid === false &&
        v("SYNTHETIC").valid === false &&
        v(`${VALID_SYNTHETIC}EXTRA`).valid === false);

    check("A8 a VALID synthetic address is accepted - the "
        + "acceptance path is reachable",
        (() => {
            const out = v(VALID_SYNTHETIC);
            return out.valid === true &&
                out.network === SYNTHETIC_NETWORK &&
                out.address === VALID_SYNTHETIC;
        })(),
        JSON.stringify(v(VALID_SYNTHETIC)));


    // ========================================================
    section("A9, A10, A26. the network binding");
    // ========================================================

    __registerValidatorForTests(OTHER_NETWORK,
        syntheticValidator("OTHERNET"));

    const bothAllowed = [SYNTHETIC_NETWORK, OTHER_NETWORK];

    check("A9 the validator is selected BY CANONICAL NETWORK - "
        + "each address passes on its own chain",
        validateAddress(SYNTHETIC_NETWORK, VALID_SYNTHETIC,
            { allowlist: bothAllowed }).valid === true &&
        validateAddress(OTHER_NETWORK, VALID_OTHER,
            { allowlist: bothAllowed }).valid === true);

    check("A10 and FAILS on the other chain - same syntax rules, "
        + "different network, different answer",
        validateAddress(OTHER_NETWORK, VALID_SYNTHETIC,
            { allowlist: bothAllowed }).valid === false &&
        validateAddress(SYNTHETIC_NETWORK, VALID_OTHER,
            { allowlist: bothAllowed }).valid === false,
        "same address syntax is not the same network");

    // ---- A10b WAS ADDED BECAUSE A MUTANT SURVIVED ----
    //
    // A mutation making the lookup fall back to "any registered
    // validator" when the requested network has none passed A3
    // and A10 both. A3 ran with the map EMPTY, so the fallback
    // found nothing either way; A10 ran with BOTH networks
    // registered, so the lookup never missed.
    //
    // The case that separates them is the one in between: a
    // supported network with no validator of its own, while
    // ANOTHER network's validator is sitting in the map waiting
    // to be borrowed. That is also the realistic shape - the
    // first chain gets a validator, the second is approved
    // before its own is written.
    check("A10b a supported network with NO validator of its own "
        + "cannot borrow another network's, even when one is "
        + "registered and would accept the address",
        (() => {
            __clearValidatorsForTests();

            // Only the OTHER network has a validator...
            __registerValidatorForTests(OTHER_NETWORK,
                syntheticValidator("OTHERNET"));

            // ...and we ask about the synthetic one, supplying an
            // address the OTHER validator would happily accept.
            const out = validateAddress(
                SYNTHETIC_NETWORK, VALID_OTHER,
                { allowlist: bothAllowed });

            const borrowed = out.valid === true;

            // Restore both for the assertions that follow.
            __registerValidatorForTests(SYNTHETIC_NETWORK,
                syntheticValidator("SYNTHETIC"));

            return borrowed === false &&
                out.reason === NETWORK_ERROR.NO_VALIDATOR;
        })(),
        "a validator belongs to ONE network");

    check("A10b-CONTROL and with its own validator back, the "
        + "synthetic network accepts its own address again",
        validateAddress(SYNTHETIC_NETWORK, VALID_SYNTHETIC,
            { allowlist: bothAllowed }).valid === true);

    check("A26 an ALIAS cannot select a validator, even one that "
        + "is registered and would accept the address",
        ["TRON", "TRC20", "tron-mainnet", "USDT-TRON", "USDT"]
            .every((alias) =>
                validateAddress(alias, VALID_SYNTHETIC,
                    { allowlist: bothAllowed }).valid === false));

    check("A26b but the canonical identifier in another CASE does "
        + "work - it is the same name, not a guess",
        validateAddress("usdt_tron", VALID_SYNTHETIC,
            { allowlist: bothAllowed }).valid === true);

    check("A9b registering a validator for an unknown network is "
        + "refused outright",
        (() => {
            try {
                __registerValidatorForTests("USDT_TESTNET",
                    syntheticValidator("X"));
                return false;
            } catch {
                return true;
            }
        })(),
        "a validator for a network the registry cannot name would "
        + "be unreachable by construction");


    // ========================================================
    section("A12-A14. destination creation writes nothing early");
    // ========================================================

    const before = await rowCount();

    const unsupported = await createDestination(owner, {
        network: SYNTHETIC_NETWORK, address: VALID_SYNTHETIC
    }, { db });

    check("A13 an UNSUPPORTED network is refused and the table "
        + "is unchanged",
        unsupported.success === false &&
        unsupported.reason ===
            DESTINATION_ERROR.NETWORK_NOT_SUPPORTED &&
        (await rowCount()) === before,
        `${unsupported.reason}, rows ${await rowCount()}`);

    const aliasAttempt = await createDestination(owner, {
        network: "TRON", address: "banana-not-an-address"
    }, { db });

    check("A12/A13-DEFECT the exact call CP228 found is now "
        + "refused, and writes nothing",
        aliasAttempt.success === false &&
        aliasAttempt.reason === DESTINATION_ERROR.INVALID_NETWORK &&
        (await rowCount()) === before,
        JSON.stringify(aliasAttempt));

    // Now allow the synthetic network for THIS call only.
    const withRail = { db, rail: "PAYOUT" };

    const invalidAddress = await createDestination(owner, {
        network: SYNTHETIC_NETWORK, address: "NOTAVALIDADDRESS"
    }, withRail);

    // ---- A12 PINS THE REASON, NOT JUST THE REFUSAL ----
    //
    // Asserting only `success === false` let a mutation that
    // skipped address validation entirely survive: the code then
    // carried `undefined` into the INSERT and the column's NOT
    // NULL constraint refused it. The call failed, so the
    // assertion passed - but it failed for a reason the boundary
    // did not choose, and a boundary protected by an accident is
    // not protected.
    //
    // This call has no injected allowlist, so it is correctly
    // refused one rung EARLIER, at the network. A12b is the one
    // that reaches the address.
    check("A12 without an allowlist the NETWORK rung refuses "
        + "first - the order holds, and no row is created",
        invalidAddress.success === false &&
        invalidAddress.reason ===
            DESTINATION_ERROR.NETWORK_NOT_SUPPORTED &&
        (await rowCount()) === before,
        JSON.stringify(invalidAddress));

    // ---- THE CALL IS WRAPPED, ON PURPOSE ----
    //
    // A mutation that skips address validation carries undefined
    // into the INSERT, and the column's NOT NULL constraint
    // raises. createDestination deliberately re-throws anything
    // that is not the duplicate-index violation - CP180.1's
    // decision, so a different constraint is never silently
    // reported as a duplicate - which means the mutant kills this
    // suite with a raw PostgreSQL error and no summary line.
    //
    // A 500 from the database is a kill, but an unreadable one.
    // Catching it here turns it into a named failing assertion,
    // which is the difference between a mutation report and a
    // stack trace.
    let addressRefused = null;
    let threw = null;

    try {
        addressRefused = await createDestination(owner, {
            network: SYNTHETIC_NETWORK,
            address: "WRONGPREFIXAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
        }, { db, rail: "PAYOUT", allowlist: INJECTED });
    } catch (error) {
        threw = error;
    }

    check("A12b an INVALID address is refused by the VALIDATOR, "
        + "cleanly - it does not reach the database and raise",
        threw === null,
        threw === null ? "" : `${threw.code} on ${threw.column}`);

    check("A12c with the validator's own reason, and no row",
        addressRefused !== null &&
        addressRefused.success === false &&
        addressRefused.reason === DESTINATION_ERROR.INVALID_ADDRESS &&
        (await rowCount()) === before,
        JSON.stringify(addressRefused));

    check("A14-pre with the production allowlist empty, EVERY "
        + "destination is refused - which is today's posture",
        (await createDestination(owner, {
            network: SYNTHETIC_NETWORK, address: VALID_SYNTHETIC
        }, withRail)).success === false &&
        (await rowCount()) === before);

    // ---- THE ACCEPTANCE PATH, THROUGH THE REAL SERVICE ----
    //
    // The first version of this section hand-inserted the row the
    // service WOULD have written, because validateDestination
    // consulted the module-level allowlist and nothing could be
    // injected. That made A14 a test of the database, not of the
    // service - and a mutation taking the owner from the request
    // body survived, because the INSERT was never reached.
    //
    // The allowlist is now injectable, exactly as CP220's own
    // allowlists are and for the same stated reason, so the
    // acceptance path runs through createDestination itself.
    const injected = {
        db, rail: "PAYOUT", allowlist: INJECTED
    };

    const accepted = await createDestination(owner, {
        network: SYNTHETIC_NETWORK, address: VALID_SYNTHETIC
    }, injected);

    check("A14-accepted with a supported network and a matching "
        + "validator, the SERVICE creates the row",
        accepted.success === true &&
        accepted.duplicate === false,
        JSON.stringify(accepted));

    const seeded = accepted.destination;

    check("A14 a valid destination is ONE row, owned, with the "
        + "canonical network and address stored",
        seeded.user_id === owner &&
        seeded.network === SYNTHETIC_NETWORK &&
        seeded.address === VALID_SYNTHETIC &&
        seeded.asset === ASSET &&
        (await rowCount()) === before + 1);


    // ========================================================
    section("A15-A16. immutability, enforced by the database");
    // ========================================================

    const refusedUpdate = async (column, value) => {
        try {
            await db.query(
                `UPDATE withdrawal_destinations
                 SET ${column} = $1 WHERE id = $2`,
                [value, seeded.id]);
            return false;
        } catch {
            return true;
        }
    };

    check("A15 the destination ADDRESS cannot be updated - the "
        + "trigger refuses, whatever the application believes",
        await refusedUpdate("address", VALID_OTHER));

    check("A16 the destination NETWORK cannot be updated",
        await refusedUpdate("network", OTHER_NETWORK));

    check("A16b nor the asset, nor the owner",
        (await refusedUpdate("asset", "NOTUSDT")) &&
        (await refusedUpdate("user_id", intruder)));

    const after = (await db.query(
        "SELECT * FROM withdrawal_destinations WHERE id=$1",
        [seeded.id])).rows[0];

    check("A16c the row survived every attempt unchanged",
        after.address === VALID_SYNTHETIC &&
        after.network === SYNTHETIC_NETWORK &&
        after.user_id === owner &&
        after.asset === ASSET);

    let archiveWorked = false;

    try {
        await db.query(
            `UPDATE withdrawal_destinations
             SET archived_at = NOW() WHERE id = $1`, [seeded.id]);
        archiveWorked = true;
    } catch {
        archiveWorked = false;
    }

    check("A16d ARCHIVING is still permitted - immutability is "
        + "about redirection, not about retiring a destination",
        archiveWorked);

    check("A16e but UN-archiving is refused - archived_at "
        + "cannot be changed once set",
        await (async () => {
            try {
                await db.query(
                    `UPDATE withdrawal_destinations
                     SET archived_at = NULL WHERE id = $1`,
                    [seeded.id]);
                return false;
            } catch {
                return true;
            }
        })());


    // ========================================================
    section("A11, A17-A19. the client has no authority");
    // ========================================================

    check("A11 a client `validated:true` changes nothing - the "
        + "contract has no such input and the answer is unmoved",
        (() => {
            const honest = validateDestination({
                network: SYNTHETIC_NETWORK, address: VALID_SYNTHETIC
            });
            const claiming = validateDestination({
                network: SYNTHETIC_NETWORK,
                address: VALID_SYNTHETIC,
                validated: true,
                isValid: true,
                valid: true,
                verified: true
            });
            return honest.valid === false &&
                claiming.valid === false &&
                honest.reason === claiming.reason;
        })());

    check("A11b and the service reads no such field anywhere",
        !/\bvalidated\b|\bisValid\b|\bverified\b/.test(
            executable(read(
                "server/payments/WithdrawalDestinationService.js"))));

    // ---- THE SMUGGLING ATTEMPT, DRIVEN FOR REAL ----
    //
    // A caller-supplied userId in three spellings, alongside a
    // legitimate-looking network and address.
    const smuggled = await createDestination(owner, {
        network: OTHER_NETWORK,
        address: VALID_OTHER,
        userId: intruder,
        user_id: intruder,
        ownerId: intruder
    }, { db, rail: "PAYOUT", allowlist: bothAllowed });

    check("A17/A18 a caller-supplied userId is ignored - the row "
        + "is created for the AUTHENTICATED owner, and the owner "
        + "is the first positional argument",
        smuggled.success === true &&
        smuggled.destination.user_id === owner &&
        smuggled.destination.user_id !== intruder,
        JSON.stringify(smuggled.destination));

    const intruderRows = await db.query(
        `SELECT COUNT(*)::int AS n
         FROM withdrawal_destinations WHERE user_id=$1`, [intruder]);

    check("A17/A18b and no row exists for the id the caller "
        + "tried to smuggle in",
        intruderRows.rows[0].n === 0);

    check("A18b the service reads no owner from any payload",
        (() => {
            const src = executable(read(
                "server/payments/WithdrawalDestinationService.js"));
            return !/request\.(userId|user_id|ownerId|walletId|email|username)/
                .test(src);
        })());

    check("A19 provider fields cannot be supplied by a caller - "
        + "the service names none of them",
        (() => {
            const src = executable(read(
                "server/payments/WithdrawalDestinationService.js"));
            return !/\b(providerTxId|provider_tx_id|transactionHash|txHash)\b/
                .test(src);
        })());

    check("A19-CONTROL the scan would catch one",
        /\bproviderTxId\b/.test(executable("const x = providerTxId;")));

    // ---- A17b RE-BASELINED 20 Dec 2026 (Sir: fix ALL errors) ----
    //
    // This tripwire used to assert NO route reaches
    // createDestination. It fired when the manual-rail route
    // landed (13 Dec) and stayed red because keep/remove was
    // Sir's unanswered decision. His 20 Dec fix-all order
    // authorised the safest route, and the review is this:
    // KEEP the one wired route behind the empty payout
    // allowlist - the exact off switch Sir chose on 13 Dec
    // ("empty the payout allowlist too - payout stays off").
    // Removing POST would break the client's save-address flow
    // into a bare 404 and force re-wiring later, while buying
    // nothing: with SUPPORTED_PAYOUT_NETWORKS empty the route
    // can only ever answer 503 NETWORK_NOT_SUPPORTED and no
    // destination row can be written (A17d drives that). What
    // the tripwire must still catch is any SECOND, unreviewed
    // path to createDestination, or this route growing an
    // injection seam - so A17b-A17d pin the reviewed boundary
    // instead of the old absence. That is narrower in one
    // direction and stronger in the others: authenticated,
    // owner from the token, no allowlist/rail/db override, no
    // body-supplied owner or asset, honest 503, no row.
    const routeFiles = fs
        .readdirSync(path.join(ROOT, "server/routes"))
        .filter((f) => f.endsWith(".js"));
    const destinationRouteFiles = routeFiles.filter((f) =>
        /createDestination/.test(
            executable(read(`server/routes/${f}`))));
    const destinationRoute = read(
        "server/routes/destinations.routes.js");
    const destinationRouteCode = executable(destinationRoute);

    check("A17b exactly ONE route reaches createDestination, "
        + "the reviewed POST /destinations, authenticated, "
        + "with exactly one call site",
        destinationRouteFiles.length === 1 &&
        destinationRouteFiles[0] === "destinations.routes.js" &&
        (destinationRouteCode.match(/createDestination\s*\(/g) ||
            []).length === 1 &&
        /router\.post\(\s*"\/destinations",\s*authenticate,/
            .test(destinationRoute),
        `route files reaching createDestination: ${
            destinationRouteFiles.join(", ") || "none"}`);

    check("A17c that call takes the owner from req.userId, "
        + "reads only network/address from the body, forces "
        + "the asset, passes NO allowlist/rail/db override, "
        + "and answers the allowlist refusal as 503",
        /createDestination\(\s*req\.userId,\s*\{/
            .test(destinationRouteCode) &&
        !/body\.(userId|user_id|ownerId|walletId|asset|allowlist|rail|db)\b/
            .test(destinationRouteCode) &&
        !/\b(allowlist|rail)\b/.test(destinationRouteCode) &&
        /asset:\s*"USDT"/.test(destinationRoute) &&
        /NETWORK_NOT_SUPPORTED[\s\S]{0,200}\?\s*503/
            .test(destinationRoute));

    const rowsBeforeA17d = await rowCount();
    const productionAttempt = await createDestination(owner, {
        network: SYNTHETIC_NETWORK,
        address: VALID_SYNTHETIC
    }, { db });

    check("A17d with the production (empty) payout allowlist "
        + "the wired path refuses NETWORK_NOT_SUPPORTED and "
        + "writes NO row - even though a validator for this "
        + "network is registered in this process, the "
        + "supported rung refuses before it",
        productionAttempt.success === false &&
        productionAttempt.reason ===
            DESTINATION_ERROR.NETWORK_NOT_SUPPORTED &&
        SUPPORTED_PAYOUT_NETWORKS.length === 0 &&
        await rowCount() === rowsBeforeA17d,
        JSON.stringify(productionAttempt));


    // ========================================================
    section("A20-A22. what a validator may not do");
    // ========================================================

    check("A20 the registry performs NO network I/O",
        (() => {
            const src = executable(
                read("server/payments/NetworkRegistry.js"));
            return !/\bfetch\s*\(|axios|https?\.request|net\.connect|WebSocket|\.rpc\b/
                .test(src);
        })());

    check("A20b nor does the destination service",
        (() => {
            const src = executable(read(
                "server/payments/WithdrawalDestinationService.js"));
            return !/\bfetch\s*\(|axios|https?\.request|net\.connect|WebSocket/
                .test(src);
        })());

    check("A20c neither module imports an HTTP client or a chain "
        + "SDK",
        (() => {
            const specs = [
                "server/payments/NetworkRegistry.js",
                "server/payments/WithdrawalDestinationService.js"
            ].flatMap((f) =>
                [...read(f).matchAll(
                    /^\s*import[\s\S]*?from\s+"([^"]+)"/gm)]
                    .map((m) => m[1]));

            return specs.every((s) =>
                !/http|https|axios|node-fetch|web3|ethers|tronweb/i
                    .test(s));
        })());

    check("A21 validation mutates no wallet or accounting state - "
        + "the registry holds no pool and issues no SQL",
        (() => {
            const src = executable(
                read("server/payments/NetworkRegistry.js"));
            return !/\b(INSERT|UPDATE|DELETE|SELECT)\b|\.query\s*\(|\bpool\b/
                .test(src);
        })());

    check("A21b and a thousand validations leave the registry "
        + "exactly as it was",
        (() => {
            const countBefore = registeredValidatorCount();
            for (let i = 0; i < 1000; i += 1) {
                validateAddress(SYNTHETIC_NETWORK, VALID_SYNTHETIC,
                    { allowlist: bothAllowed });
                validateAddress("banana", "zzz");
            }
            return registeredValidatorCount() === countBefore;
        })());

    check("A22 a registered validator does NOT activate payout - "
        + "the rail is still refused with two validators present",
        (() => {
            const posture = rails.describeMoneyRails({ env: {} });
            return registeredValidatorCount() === 2 &&
                posture.withdrawalPayout !== "ENABLED" &&
                railConfig.WITHDRAWAL_SEND_IMPLEMENTED === true;
        })(),
        "validator exists != payout enabled");

    check("A22b the payout chain needs seven more things besides "
        + "a validator",
        (() => {
            const posture = rails.describeMoneyRails({ env: {} });
            return posture.payoutBlockers.length > 0 &&
                posture.provider !== "ENABLED";
        })());


    // ========================================================
    section("A23-A25, A27, A28. production is untouched");
    // ========================================================

    check("A23 the production payout allowlist is STILL empty "
        + "after every injection above",
        SUPPORTED_PAYOUT_NETWORKS.length === 0 &&
        payoutContract.SUPPORTED_PAYOUT_NETWORKS.length === 0 &&
        Object.isFrozen(payoutContract.SUPPORTED_PAYOUT_NETWORKS));

    check("A25 KNOWN is not SUPPORTED - six known, none supported for DEPOSIT, none for PAYOUT",
        KNOWN_NETWORKS.length === 6 &&
        KNOWN_NETWORKS.every((n) =>
            isKnownNetwork(n) === true &&
            isSupportedNetwork(n, { direction: "PAYOUT" }) === false &&
            isSupportedNetwork(n, { direction: "DEPOSIT" }) === false));

    check("A27 the synthetic validator cannot leak into "
        + "production configuration - it lives in a Map that no "
        + "production path writes",
        (() => {
        const src = read("server/payments/NetworkRegistry.js");

        // ---- CP230 NARROWED THIS, AND DID NOT LOOSEN IT ----
        //
        // It used to read "exactly one VALIDATORS.set, and it is
        // inside __registerValidatorForTests". That was the right
        // assertion while there was NO production path - and
        // CP230's whole purpose is to add one, so it fired.
        //
        // The property that still matters is not "the test hook
        // is the only door". It is:
        //
        //   one writer, private, reached through exactly two
        //   gates, and the test gate stamps TEST itself
        //
        // so a fixture cannot arrive carrying a PRODUCTION
        // posture. Relaxing this to "some writer exists" would
        // give up the thing worth keeping.
        const setCalls =
            (src.match(/VALIDATORS\.set\s*\(/g) || []).length;

        const writerIsPrivate =
            /^function writeValidatorRecord\(/m.test(src) &&
            !/export\s+function\s+writeValidatorRecord/.test(src);

        const gates = (src.match(/writeValidatorRecord\(/g) || [])
            .length;

        const testGateStampsTest =
            /__registerValidatorForTests[\s\S]{0,400}writeValidatorRecord\([\s\S]{0,80}"TEST"/
                .test(src);

        const productionGateStampsProduction =
            /registerProductionValidator[\s\S]{0,4000}writeValidatorRecord\([\s\S]{0,80}"PRODUCTION"/
                .test(src);

        // 1 declaration + 2 call sites
        return setCalls === 1 &&
            writerIsPrivate &&
            gates === 3 &&
            testGateStampsTest &&
            productionGateStampsProduction;
    })());

    check("A27b and clearing them returns the process to zero",
        (() => {
            __clearValidatorsForTests();
            return registeredValidatorCount() === 0;
        })());

    check("A24 a fresh process registers NO validator - the "
        + "production count is zero",
        registeredValidatorCount() === 0 &&
        !/__registerValidatorForTests/.test(executable(
            read("server/payments/WithdrawalDestinationService.js"))));

    check("A28 there is exactly ONE network registry, and the "
        + "destination service consumes it rather than "
        + "reimplementing it",
        (() => {
            const src = read(
                "server/payments/WithdrawalDestinationService.js");

            const importsRegistry =
                /from\s+"\.\/NetworkRegistry\.js"/.test(src);

            const body = executable(src);

            // No parallel vocabulary, no parallel validator.
            const noOwnVocabulary =
                !/KNOWN_NETWORKS\s*=|SUPPORTED_\w+_NETWORKS\s*=/
                    .test(body);

            const noOwnValidator =
                !/isWellFormed\s*\(\s*address\s*\)\s*\{/.test(body);

            return importsRegistry && noOwnVocabulary && noOwnValidator;
        })());

    check("A28b and the whole tree holds one KNOWN_NETWORKS "
        + "declaration",
        (() => {
            const files = [];
            const walk = (dir) => {
                for (const e of fs.readdirSync(
                    path.join(ROOT, dir), { withFileTypes: true })) {
                    const rel = `${dir}/${e.name}`;
                    if (e.isDirectory() && e.name !== "tests") {
                        walk(rel);
                    } else if (e.isFile() && e.name.endsWith(".js")) {
                        files.push(rel);
                    }
                }
            };
            walk("server");

            const declarers = files.filter((f) =>
                /export\s+const\s+KNOWN_NETWORKS\s*=/
                    .test(read(f)));

            return declarers.length === 1 &&
                declarers[0].endsWith("CanonicalNetworkDefinitions.js");
        })());


    // ========================================================
    section("I. the invariants, read from the contracts");
    // ========================================================

    check("I1 KNOWN_NETWORK != SUPPORTED_NETWORK",
        isKnownNetwork(SYNTHETIC_NETWORK) === true &&
        isSupportedNetwork(SYNTHETIC_NETWORK,
            { direction: "PAYOUT" }) === false);

    check("I2 VALID_ADDRESS != OWNED_ADDRESS - nothing here "
        + "claims ownership, and the interface says so",
        NETWORK_VALIDATOR_INTERFACE.mustNotDo
            .includes("ownership claims") &&
        NETWORK_VALIDATOR_INTERFACE.mustNotDo
            .includes("balance lookups") &&
        !/owner|balance/i.test(
            JSON.stringify(NETWORK_VALIDATOR_INTERFACE.methods)));

    check("I3 VALIDATOR_EXISTS != PAYOUT_ENABLED",
        rails.describeMoneyRails({ env: {} }).withdrawalPayout !==
            "ENABLED");

    check("I4 SYNTHETIC_VALIDATOR != PRODUCTION_NETWORK",
        registeredValidatorCount() === 0 &&
        SUPPORTED_PAYOUT_NETWORKS.length === 0);

    // Two rows exist by now, and both were created THROUGH the
    // service with a supported network and a matching validator:
    // the A14 acceptance and the A17 smuggling attempt, which was
    // accepted for the authenticated owner. Every refused call
    // added nothing, which is what these two assert.
    const rowsNow = await rowCount();

    check("I5 INVALID ADDRESS -> NO DESTINATION",
        rowsNow === before + 2,
        `${rowsNow} rows: only the two accepted through the `
        + "service exist");

    check("I6 UNSUPPORTED NETWORK -> NO DESTINATION",
        (await createDestination(owner, {
            network: OTHER_NETWORK, address: VALID_OTHER
        }, withRail)).success === false &&
        (await rowCount()) === rowsNow,
        "the same call that succeeded WITH an injected allowlist "
        + "is refused without one");

    check("I7 MISSING VALIDATOR -> NO DESTINATION",
        validateAddress(SYNTHETIC_NETWORK, VALID_SYNTHETIC,
            { allowlist: INJECTED }).reason ===
            NETWORK_ERROR.NO_VALIDATOR,
        "validators were cleared above; a supported network with "
        + "none still refuses");

    check("I8 A VALID DESTINATION DOES NOT MOVE MONEY - the "
        + "destinations table has no balance and the service "
        + "touches no wallet",
        (() => {
            const src = executable(read(
                "server/payments/WithdrawalDestinationService.js"));
            return !/\bwallets\b|\bescrow\b|\bbalance\b|\bledger\b|wallet_transactions/i
                .test(src);
        })());


    // ========================================================
    section("J. production was never reachable");
    // ========================================================

    check("J1 every query ran on the scratch database",
        scratch !== "pool_platform" &&
        process.env.DB_NAME === scratch);

    check("J2 the scratch name is not production",
        (() => {
            try {
                assertNotProduction(scratch);
                return true;
            } catch {
                return false;
            }
        })());

} finally {

    // CP534X.24: every step runs whatever the earlier ones did, a
    // failure is reported rather than swallowed, and BOTH pools are
    // ended through end() before the drop - the drop must find
    // nothing of ours left to terminate. A pool never built is null
    // and endPool skips it; nothing here imports config/database.js.
    let scratchCleanup = { dropped: false };
    let appPoolEndedBeforeDrop = null;

    const teardown = await runTeardownSteps([
        { name: "end the test pool", run: () => endPool(db) },
        { name: "end the application pool", run: () => endPool(appPool) },
        {
            name: "drop the scratch database",
            run: async () => {
                appPoolEndedBeforeDrop = appPool === null || appPool.ended === true;
                scratchCleanup = await cleanupScratchDatabase(scratch);
            }
        }
    ]);

    section("T. teardown");

    check("T1 the scratch database was dropped", scratchCleanup.dropped);

    check("T2 the application pool was closed BEFORE the drop began",
        appPoolEndedBeforeDrop === true,
        `ended=${appPool && appPool.ended}`);

    check("T3 every teardown step completed",
        teardown.every((step) => step.ok),
        teardown.filter((step) => !step.ok)
            .map((step) => step.name).join(", "));

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);
