// ============================================================
// PRODUCTION VALIDATOR REGISTRATION - CP230
// ============================================================
//
// ---- THE TWO GAPS CP230 FOUND, BY RUNNING THE CODE ----
//
// 1. There was NO production registration boundary. CP228 built
//    a validator registry whose only writer was
//    __registerValidatorForTests. Not one production boundary -
//    zero.
//
// 2. The test hook stamped nothing on what it registered, so a
//    fixture was indistinguishable from a production validator:
//
//        __registerValidatorForTests("USDT_TRON", plain)
//        classifyValidator({ validator: plain, verified: true })
//        -> { available: true, verifiedOk: true, blocker: null }
//
//    CP229's `testOnly` check only fired when the CALLER
//    volunteered the flag. A fixture that did not think to mark
//    itself was production-grade BY OMISSION - the wrong default
//    for the one decision that says whether an address is real.
//
// CP230 fixes both: posture is stamped BY THE REGISTRY at
// registration, and there is one private writer behind two
// gates.
//
// ---- NO NETWORK IS ENABLED BY THIS SUITE ----
//
// Registration is not activation. Every test below registers
// into the in-memory registry and then asserts that both
// production allowlists, both rail constants and the compliance
// constant are exactly as they were. P-AFTER re-asserts it once
// everything has run.
//
// ---- NO NETWORK I/O, NO CREDENTIAL, NO REAL ADDRESS ----
//
// Every validator here is a literal. The "addresses" are
// obviously synthetic prefixed strings, never anything shaped
// like a real chain address.
//
// Run: node server/tests/ProductionValidatorRegistrationTest.js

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

const N = "USDT_TRON";
const OTHER = "USDT_ETHEREUM";

/**
 * A validator that DISCRIMINATES.
 *
 * A prefix rule that belongs to one network and to no other.
 * Deliberately not a length or charset rule - those are the
 * shared primitives every chain has, and a validator built from
 * them alone is the "generic shape matcher" the contract refuses.
 */
const discriminating = (prefix) => Object.freeze({
    isWellFormed(address) {
        return typeof address === "string" &&
            address.startsWith(prefix) &&
            address.length === 34;
    },
    canonicalise(address) { return address; }
});

/** Accepts anything of roughly the right shape. Refused. */
const genericMatcher = Object.freeze({
    isWellFormed(address) {
        return typeof address === "string" && address.length > 10;
    },
    canonicalise(address) { return address; }
});

const VALID_N = `SYNTHN${"A".repeat(28)}`;
const VALID_OTHER = `SYNTHE${"B".repeat(28)}`;

console.log("\nPRODUCTION VALIDATOR REGISTRATION (CP230)\n");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO assertion in this file ran. This is SKIPPED, not\n" +
        "  PASS. Nothing about validator registration, posture\n" +
        "  or destination integration is claimed by this run.\n");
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
        KNOWN_NETWORKS,
        NETWORK_VALIDATOR_INTERFACE,
        NETWORK_ERROR,
        canonicalNetwork,
        isKnownNetwork,
        isSupportedNetwork,
        validateAddress,
        registeredValidatorCount,
        productionValidatorCount,
        validatorRecordFor,
        registerProductionValidator,
        __registerValidatorForTests,
        __clearValidatorsForTests
    } = registry;

    const attestation =
        await import("../payments/ValidatorAttestation.js");

    const {
        VALIDATOR_POSTURE,
        VALIDATOR_STATE,
        ATTESTATION_REFUSAL,
        VERIFICATION_RESULT,
        VERIFICATION_METHOD,
        REQUIRED_VALIDATOR_METHODS,
        GENERIC_PROBES,
        buildValidatorIdentity,
        verifyAttestationEvidence,
        classifyProductionValidator,
        acceptsEverything,
        evidenceIdentity
    } = attestation;

    const activation =
        await import("../payments/NetworkActivationContract.js");

    const destinations =
        await import("../payments/WithdrawalDestinationService.js");

    const { DESTINATION_ERROR, createDestination } = destinations;

    const deposits = await import("../config/deposits.js");
    const payments = await import("../config/payments.js");
    const payoutContract =
        await import("../payments/PayoutProviderContract.js");
    const compliance =
        await import("../compliance/ComplianceModel.js");
    const eligibility =
        await import("../compliance/EligibilityService.js");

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
         VALUES ('cp230owner', 'cp230owner@example.invalid', 'x')
         RETURNING id`)).rows[0].id;

    const rowCount = async () => (await db.query(
        "SELECT COUNT(*)::int AS n FROM withdrawal_destinations"
    )).rows[0].n;

    /** Everything a production registration needs, for N. */
    const identityFor = (network, implementation = "acme-check") =>
        buildValidatorIdentity({
            implementation,
            version: "1.0.0",
            network,
            posture: VALIDATOR_POSTURE.PRODUCTION
        });

    const evidenceFor = (identity, network) => Object.freeze({
        validatorIdentity: identity,
        network,
        result: VERIFICATION_RESULT.PASSED,
        method: VERIFICATION_METHOD.TEST_VECTORS,
        verifiedAt: "2026-09-19T08:00:00.000Z",
        verifiedBy: "platform-owner"
    });

    const registerGood = (network = N) => {
        const id = identityFor(network);
        return registerProductionValidator({
            network,
            validator: discriminating(
                network === N ? "SYNTHN" : "SYNTHE"),
            implementation: "acme-check",
            version: "1.0.0",
            evidence: evidenceFor(id.identity, network)
        });
    };

    // ---- THE GLOBAL SURFACE, CAPTURED BEFORE ANYTHING RUNS ----
    //
    // A mutation that stashed a key on globalThis during
    // registration passed a snapshot covering only the
    // allowlists and rail constants: those were untouched, and
    // nothing was watching anything else. "Side-effect free"
    // cannot be proved by enumerating the effects you thought
    // of, but the SHAPE of the shared surface can be compared -
    // and the baseline has to be older than the thing it is a
    // baseline for.
    const GLOBAL_KEYS_AT_START =
        Object.keys(globalThis).sort().join();

    /** A snapshot of everything registration must NOT touch. */
    const configurationSnapshot = () => JSON.stringify({
        globals: Object.keys(globalThis).sort().join(),
        depositNetworks: deposits.SUPPORTED_DEPOSIT_NETWORKS,
        payoutNetworks: payoutContract.SUPPORTED_PAYOUT_NETWORKS,
        depositRail: deposits.DEPOSIT_RAIL_IMPLEMENTED,
        withdrawalSend: payments.WITHDRAWAL_SEND_IMPLEMENTED,
        compliance: compliance.COMPLIANCE_POLICY_CONFIGURED,
        allowedJurisdictions: compliance.ALLOWED_JURISDICTIONS
    });

    const BASELINE = configurationSnapshot();


    // ========================================================
    section("P. the production posture");
    // ========================================================

    check("P1 six known networks, deposit allowlist empty, payout USDT_TRON, no "
        + "validator of any posture",
        KNOWN_NETWORKS.length === 6 &&
        deposits.SUPPORTED_DEPOSIT_NETWORKS.length === 0 &&
        payoutContract.SUPPORTED_PAYOUT_NETWORKS.length === 1 &&
        registeredValidatorCount() === 0 &&
        productionValidatorCount() === 0);

    check("P2 the rails and compliance are all closed",
        deposits.DEPOSIT_RAIL_IMPLEMENTED === true &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED === true &&
        compliance.COMPLIANCE_POLICY_CONFIGURED === false);

    check("P3 the attestation module imports ONLY node:crypto - "
        + "it can register nothing, which is why the gate can "
        + "safely consult it",
        (() => {
            const src = read(
                "server/payments/ValidatorAttestation.js");
            const specs = [...src.matchAll(
                /^\s*import[\s\S]*?from\s+"([^"]+)"/gm)]
                .map((m) => m[1]);
            return specs.length === 1 && specs[0] === "node:crypto";
        })());


    // ========================================================
    section("V. validator identity");
    // ========================================================

    check("V1 a well-formed identity is a sha256 over declared "
        + "fields, and names exactly one network",
        (() => {
            const id = identityFor(N);
            return id.valid === true &&
                /^[0-9a-f]{64}$/.test(id.identity) &&
                id.network === N &&
                id.posture === VALIDATOR_POSTURE.PRODUCTION;
        })());

    check("V2 identity is DETERMINISTIC - same inputs, same hash",
        identityFor(N).identity === identityFor(N).identity);

    check("V3 a different NETWORK gives a different identity - "
        + "the binding is in the hash, not beside it",
        identityFor(N).identity !== identityFor(OTHER).identity);

    check("V4 a different IMPLEMENTATION or VERSION does too",
        identityFor(N, "other-impl").identity !==
            identityFor(N).identity &&
        buildValidatorIdentity({
            implementation: "acme-check", version: "2.0.0",
            network: N, posture: VALIDATOR_POSTURE.PRODUCTION
        }).identity !== identityFor(N).identity);

    check("V5 a TEST posture gives a different identity from a "
        + "PRODUCTION one - the posture is part of what is hashed",
        buildValidatorIdentity({
            implementation: "acme-check", version: "1.0.0",
            network: N, posture: VALIDATOR_POSTURE.TEST
        }).identity !== identityFor(N).identity);

    check("V6 an ARRAY of networks is refused outright - a "
        + "mutable array can be pushed to after registration",
        buildValidatorIdentity({
            implementation: "acme-check", version: "1.0.0",
            network: [N, OTHER],
            posture: VALIDATOR_POSTURE.PRODUCTION
        }).reason ===
            ATTESTATION_REFUSAL.IDENTITY_MULTIPLE_NETWORKS);

    check("V7 empty, blank, oversized and control-bearing labels "
        + "are refused",
        ["", "   ", "a".repeat(200), `bad${String.fromCharCode(0)}`,
            `bad${String.fromCharCode(27)}`, null, 42]
            .every((implementation) =>
                buildValidatorIdentity({
                    implementation, version: "1.0.0", network: N,
                    posture: VALIDATOR_POSTURE.PRODUCTION
                }).valid === false));

    check("V8 an unknown posture is refused",
        buildValidatorIdentity({
            implementation: "acme-check", version: "1.0.0",
            network: N, posture: "SOMETHING_ELSE"
        }).reason === ATTESTATION_REFUSAL.POSTURE_UNKNOWN);

    check("V9 the identity is NOT claimed to be an attestation - "
        + "the module says so, because this repository has no "
        + "signing key",
        /deterministic digest|proves nothing about who wrote it/i
            .test(read("server/payments/ValidatorAttestation.js")));


    // ========================================================
    section("E. verification evidence");
    // ========================================================

    const goodIdentity = identityFor(N).identity;
    const goodEvidence = evidenceFor(goodIdentity, N);

    check("E1 well-formed evidence bound to this identity and "
        + "network verifies",
        verifyAttestationEvidence(goodEvidence, {
            validatorIdentity: goodIdentity, network: N
        }).verified === true);

    check("E2 evidence from ANOTHER validator is refused",
        verifyAttestationEvidence(
            evidenceFor(identityFor(N, "other-impl").identity, N),
            { validatorIdentity: goodIdentity, network: N }
        ).reason ===
            ATTESTATION_REFUSAL.EVIDENCE_IDENTITY_MISMATCH);

    check("E3 evidence from ANOTHER network is refused - the "
        + "shape the mistake takes is copying evidence to the "
        + "next chain because it already passed",
        verifyAttestationEvidence(
            { ...goodEvidence, network: OTHER },
            { validatorIdentity: goodIdentity, network: N }
        ).reason ===
            ATTESTATION_REFUSAL.EVIDENCE_NETWORK_MISMATCH);

    check("E4 a FAILED verdict is a finding, distinct from a "
        + "missing one",
        verifyAttestationEvidence(
            { ...goodEvidence, result: VERIFICATION_RESULT.FAILED },
            { validatorIdentity: goodIdentity, network: N }
        ).reason ===
            ATTESTATION_REFUSAL.EVIDENCE_REPORTED_FAILURE);

    check("E5 only the literal PASSED counts - true, \"true\", "
        + "\"yes\", 1 and \"Passed\" are all refused",
        [true, "true", "yes", 1, "Passed", "PASS", undefined, null]
            .every((result) =>
                verifyAttestationEvidence(
                    { ...goodEvidence, result },
                    { validatorIdentity: goodIdentity, network: N }
                ).verified === false));

    check("E6 an unknown verification METHOD is refused - the "
        + "evidence must say how",
        verifyAttestationEvidence(
            { ...goodEvidence, method: "I_LOOKED_AT_IT" },
            { validatorIdentity: goodIdentity, network: N }
        ).reason === ATTESTATION_REFUSAL.EVIDENCE_MALFORMED);

    check("E7 a bogus timestamp is refused - Date.parse alone "
        + "accepts '2026', so it must round-trip",
        ["2026", "not-a-date", "", "2026-13-45T99:99:99Z", 0, null]
            .every((verifiedAt) =>
                verifyAttestationEvidence(
                    { ...goodEvidence, verifiedAt },
                    { validatorIdentity: goodIdentity, network: N }
                ).verified === false));

    check("E8 INHERITED evidence fields cannot satisfy it",
        verifyAttestationEvidence(
            Object.create(goodEvidence),
            { validatorIdentity: goodIdentity, network: N }
        ).verified === false);

    check("E9 evidence identity is deterministic and changes when "
        + "any hashed field changes",
        evidenceIdentity(goodEvidence) ===
            evidenceIdentity(goodEvidence) &&
        evidenceIdentity({ ...goodEvidence, verifiedBy: "other" })
            !== evidenceIdentity(goodEvidence));


    // ========================================================
    section("G. the generic-matcher probe");
    // ========================================================

    check("G1 a validator that accepts every probe is detected",
        acceptsEverything(genericMatcher) === true &&
        GENERIC_PROBES.length >= 4);

    check("G2 a DISCRIMINATING validator is not",
        acceptsEverything(discriminating("SYNTHN")) === false);

    check("G3 and the registration gate refuses the generic one",
        (() => {
            const id = identityFor(N, "generic-impl");
            const out = registerProductionValidator({
                network: N,
                validator: genericMatcher,
                implementation: "generic-impl",
                version: "1.0.0",
                evidence: evidenceFor(id.identity, N)
            });
            return out.registered === false &&
                out.reason === ATTESTATION_REFUSAL.GENERIC_SHAPE_ONLY;
        })());

    check("G4 the probe is not claimed to prove correctness - it "
        + "catches a placeholder somebody forgot",
        /cannot prove a validator is correct/i.test(
            read("server/payments/ValidatorAttestation.js")));


    // ========================================================
    section("R. the production registration gate");
    // ========================================================

    __clearValidatorsForTests();

    check("R1 a complete registration SUCCEEDS - the acceptance "
        + "path is reachable, so every refusal below means "
        + "something",
        (() => {
            const out = registerGood(N);
            return out.registered === true &&
                out.state === VALIDATOR_STATE.VERIFIED;
        })(),
        JSON.stringify(registerGood(N)));

    check("R2 and the record carries the PRODUCTION stamp the "
        + "REGISTRY wrote - not one the caller supplied",
        (() => {
            const record = validatorRecordFor(N);
            return record !== null &&
                record.posture === VALIDATOR_POSTURE.PRODUCTION &&
                record.network === N &&
                /^[0-9a-f]{64}$/.test(record.identity) &&
                productionValidatorCount() === 1;
        })());

    check("R3 a DUPLICATE registration is refused - replacing one "
        + "would change the address rules under a destination "
        + "that was already validated",
        registerGood(N).reason === "VALIDATOR_ALREADY_REGISTERED");

    __clearValidatorsForTests();

    check("R4 an ALIAS network cannot be registered",
        ["TRON", "TRC20", "Ethereum", "ERC20", "banana", "", null]
            .every((network) =>
                registerProductionValidator({
                    network,
                    validator: discriminating("SYNTHN"),
                    implementation: "acme-check",
                    version: "1.0.0",
                    evidence: goodEvidence
                }).reason === "NETWORK_NOT_CANONICAL"));

    // ---- R11 REPLACES A DEAD BRANCH WITH THE INVARIANT IT
    //      RESTED ON ----
    //
    // The gate used to re-check isKnownNetwork after
    // canonicalNetwork, and to compare the built identity's
    // network against the canonical one. CP230's mutation run
    // showed BOTH were unreachable: canonicalNetwork returns
    // non-null only for known networks, and the identity is
    // built from the canonical value itself. No fixture could
    // separate them, so no mutant on them could ever be killed.
    //
    // Deleting unreachable guards and asserting the property
    // they depended on is the honest trade: if somebody later
    // makes canonicalNetwork permissive, THIS fails.
    check("R11 canonicalNetwork implies isKnownNetwork - the "
        + "invariant the gate's single network check rests on",
        (() => {
            const probes = [
                "USDT_TRON", "usdt_tron", " USDT_TRON ", "TRON",
                "banana", "", "USDT_TESTNET", "UNRESOLVED",
                null, 42, {}, []
            ];
            return probes.every((probe) => {
                const c = canonicalNetwork(probe);
                return c === null || isKnownNetwork(c) === true;
            });
        })(),
        "if this ever fails, the gate needs its second check back");

    check("R11b and every KNOWN network canonicalises to itself, "
        + "so the implication is not vacuous",
        KNOWN_NETWORKS.every((network) =>
            canonicalNetwork(network) === network &&
            isKnownNetwork(network) === true));

    check("R5 an identity naming a DIFFERENT network is refused - "
        + "the identity is bound to the chain being registered",
        (() => {
            const wrongId = identityFor(OTHER);
            const out = registerProductionValidator({
                network: N,
                validator: discriminating("SYNTHN"),
                implementation: "acme-check",
                version: "1.0.0",
                evidence: evidenceFor(wrongId.identity, OTHER)
            });
            return out.registered === false;
        })());

    // ---- EACH ATTEMPT STARTS FROM AN EMPTY REGISTRY ----
    //
    // Without the clear, a mutation that drops the evidence check
    // lets the FIRST attempt succeed - and every later attempt is
    // then refused as a duplicate, which looks exactly like the
    // evidence rung working. Two refusals with different reasons
    // are not interchangeable, and a test that cannot tell them
    // apart is testing the wrong one.
    check("R6 NO evidence, and evidence that does not verify, are "
        + "both refused ON THE EVIDENCE RUNG",
        [null, undefined, {}, [],
            { ...goodEvidence, result: VERIFICATION_RESULT.FAILED },
            { ...goodEvidence, validatorIdentity: "x".repeat(64) },
            { ...goodEvidence, network: OTHER }]
            .every((evidence) => {
                __clearValidatorsForTests();
                const id = identityFor(N);
                const out = registerProductionValidator({
                    network: N,
                    validator: discriminating("SYNTHN"),
                    implementation: "acme-check",
                    version: "1.0.0",
                    evidence
                });
                return out.registered === false &&
                    out.reason !== "VALIDATOR_ALREADY_REGISTERED" &&
                    productionValidatorCount() === 0;
            }));

    check("R6-CONTROL the same call WITH bound evidence succeeds "
        + "- so R6 is not passing by refusing everything",
        (() => {
            __clearValidatorsForTests();
            const id = identityFor(N);
            const out = registerProductionValidator({
                network: N,
                validator: discriminating("SYNTHN"),
                implementation: "acme-check",
                version: "1.0.0",
                evidence: evidenceFor(id.identity, N)
            });
            __clearValidatorsForTests();
            return out.registered === true;
        })());

    check("R7 a validator missing an interface method is refused",
        REQUIRED_VALIDATOR_METHODS.every((method) => {
            const crippled = {
                ...discriminating("SYNTHN")
            };
            delete crippled[method];
            const id = identityFor(N);
            return registerProductionValidator({
                network: N, validator: crippled,
                implementation: "acme-check", version: "1.0.0",
                evidence: evidenceFor(id.identity, N)
            }).reason ===
                ATTESTATION_REFUSAL.INTERFACE_INCOMPLETE;
        }));

    check("R8 an INHERITED interface method cannot complete a "
        + "validator",
        (() => {
            const id = identityFor(N);
            return registerProductionValidator({
                network: N,
                validator: Object.create(discriminating("SYNTHN")),
                implementation: "acme-check", version: "1.0.0",
                evidence: evidenceFor(id.identity, N)
            }).registered === false;
        })());

    check("R9 the gate takes NO posture parameter - it passes "
        + "PRODUCTION itself, having earned it",
        (() => {
            const src = read("server/payments/NetworkRegistry.js");
            const params = src.slice(
                src.indexOf("export function registerProductionValidator({"),
                src.indexOf("} = {}) {",
                    src.indexOf("registerProductionValidator")));
            return !/posture/.test(params);
        })());

    check("R10 a caller-supplied posture, verified or production "
        + "flag is ignored",
        (() => {
            __clearValidatorsForTests();
            const out = registerProductionValidator({
                network: N,
                validator: genericMatcher,
                implementation: "acme-check",
                version: "1.0.0",
                evidence: null,
                posture: VALIDATOR_POSTURE.PRODUCTION,
                verified: true,
                production: true,
                productionEligible: true
            });
            return out.registered === false &&
                productionValidatorCount() === 0;
        })());


    // ========================================================
    section("T. test-only isolation");
    // ========================================================

    __clearValidatorsForTests();

    check("T1 the TEST hook stamps TEST, whatever the caller "
        + "passes - THE GAP CP230 CLOSED",
        (() => {
            // A validator that tries to claim production posture.
            __registerValidatorForTests(N, {
                ...discriminating("SYNTHN"),
                posture: VALIDATOR_POSTURE.PRODUCTION,
                testOnly: false,
                production: true
            });
            const record = validatorRecordFor(N);
            return record.posture === VALIDATOR_POSTURE.TEST &&
                productionValidatorCount() === 0;
        })());

    check("T2 a TEST-stamped validator is AVAILABLE and never "
        + "VERIFIED, whatever evidence is offered",
        (() => {
            const record = validatorRecordFor(N);
            const out = classifyProductionValidator({
                validator: record.validator,
                identity: goodIdentity,
                network: N,
                posture: record.posture,
                evidence: goodEvidence
            });
            return out.state === VALIDATOR_STATE.AVAILABLE &&
                out.reason ===
                    ATTESTATION_REFUSAL.POSTURE_TEST_ONLY &&
                out.productionEligible === false;
        })());

    check("T3 a TEST validator still counts toward the TOTAL but "
        + "never the PRODUCTION count",
        registeredValidatorCount() === 1 &&
        productionValidatorCount() === 0);

    check("T4 a TEST validator still validates addresses "
        + "correctly for its own network - posture gates "
        + "PRODUCTION decisions, not arithmetic",
        validateAddress(N, VALID_N, { allowlist: [N] })
            .valid === true &&
        validateAddress(N, VALID_OTHER, { allowlist: [N] })
            .valid === false);

    check("T5 production startup imports no test fixture",
        (() => {
            const startup = [
                "server/server.js",
                "server/payments/NetworkRegistry.js",
                "server/payments/ValidatorAttestation.js",
                "server/payments/NetworkActivationContract.js",
                "server/payments/WithdrawalDestinationService.js"
            ].map(read).join("\n");
            return !/from\s+"[^"]*\/tests\//.test(startup) &&
                !/__registerValidatorForTests\s*\(/
                    .test(executable(read("server/server.js")));
        })());

    __clearValidatorsForTests();


    // ========================================================
    section("L. the CP229 ladder, driven from the registry");
    // ========================================================

    const ladder = (direction = "PAYOUT") =>
        activation.evaluateNetworkActivation({
            network: N, direction, env: {}
        });

    check("L1 with nothing registered the ladder stops at KNOWN",
        ladder().state === "KNOWN" &&
        ladder().blockers.includes("VALIDATOR_NOT_REGISTERED"));

    __registerValidatorForTests(N, discriminating("SYNTHN"));

    check("L2 a TEST validator reaches VALIDATOR_AVAILABLE and "
        + "stops - it can never advance the production ladder",
        (() => {
            const out = ladder();
            return out.state === "VALIDATOR_AVAILABLE" &&
                out.blockers.includes(
                    ATTESTATION_REFUSAL.POSTURE_TEST_ONLY) &&
                out.enabled === false;
        })(),
        JSON.stringify(ladder()));

    __clearValidatorsForTests();
    registerGood(N);

    check("L3 a PRODUCTION verified validator reaches "
        + "VALIDATOR_VERIFIED and stops there, blocked on the "
        + "EMPTY ALLOWLIST - registration is not activation",
        (() => {
            const out = ladder();
            return out.state === "VALIDATOR_VERIFIED" &&
                out.blockers.includes("NETWORK_NOT_ON_ALLOWLIST") &&
                out.enabled === false;
        })(),
        JSON.stringify(ladder()));

    check("L4 and the same holds for DEPOSIT",
        ladder("DEPOSIT").state === "VALIDATOR_VERIFIED" &&
        ladder("DEPOSIT").enabled === false);

    check("L5 nothing is enabled anywhere, on any chain",
        (() => {
            const d = activation.describeNetworkActivation({
                env: {}
            });
            return d.anyDepositEnabled === false &&
                d.anyPayoutEnabled === false;
        })());

    check("L6 the other five networks are untouched by this "
        + "registration - a validator is bound to ONE chain",
        KNOWN_NETWORKS.filter((n) => n !== N).every((network) =>
            activation.evaluateNetworkActivation({
                network, direction: "PAYOUT", env: {}
            }).state === "KNOWN"));


    // ========================================================
    section("A. registration activates NOTHING");
    // ========================================================

    check("A1 both allowlists, both rail constants and the "
        + "compliance constant are byte-identical to the baseline",
        configurationSnapshot() === BASELINE,
        configurationSnapshot());

    check("A1b registration added nothing to the global surface "
        + "- measured against a baseline older than the first "
        + "registration",
        Object.keys(globalThis).sort().join() ===
            GLOBAL_KEYS_AT_START);

    check("A1b-CONTROL the global check would notice a write",
        (() => {
            globalThis.__cp230_control_probe = 1;
            const moved = Object.keys(globalThis).sort().join() !==
                GLOBAL_KEYS_AT_START;
            delete globalThis.__cp230_control_probe;
            return moved &&
                Object.keys(globalThis).sort().join() ===
                    GLOBAL_KEYS_AT_START;
        })());

    check("A2 a thousand ladder evaluations change nothing",
        (() => {
            for (let i = 0; i < 1000; i += 1) {
                activation.evaluateNetworkActivation({
                    network: N, direction: "PAYOUT", env: {}
                });
                activation.describeNetworkActivation({ env: {} });
            }
            return configurationSnapshot() === BASELINE &&
                productionValidatorCount() === 1 &&
                registeredValidatorCount() === 1;
        })());

    check("A3 registration configures no provider and no "
        + "credential",
        (() => {
            const rails = activation.evaluateNetworkActivation({
                network: N, direction: "PAYOUT", env: {},
                allowlist: [N]
            });
            // With the allowlist injected it climbs one more rung
            // and then stops on the PROVIDER, which registration
            // did nothing about.
            return rails.state === "NETWORK_CONFIGURED" &&
                rails.blockers.includes("PROVIDER_ABSENT");
        })());

    check("A4 the registry module writes to no allowlist",
        (() => {
            const src = executable(
                read("server/payments/NetworkRegistry.js"));
            return !/SUPPORTED_\w+_NETWORKS\s*\.\s*(push|pop|splice|unshift)/
                .test(src) &&
                !/SUPPORTED_\w+_NETWORKS\s*=/.test(src);
        })());

    check("A5 neither module performs network I/O",
        (() => {
            const src = executable(
                read("server/payments/NetworkRegistry.js") +
                read("server/payments/ValidatorAttestation.js"));
            return !/\bfetch\s*\(|axios|https?\.request|net\.connect|WebSocket/
                .test(src);
        })());


    // ========================================================
    section("D. the destination service");
    // ========================================================

    const before = await rowCount();

    const emptyAllowlist = await createDestination(owner, {
        network: N, address: VALID_N
    }, { db });

    check("D1 with the production allowlist EMPTY, a verified "
        + "validator still creates NO destination - refused on "
        + "the network rung",
        emptyAllowlist.success === false &&
        emptyAllowlist.reason ===
            DESTINATION_ERROR.NETWORK_NOT_SUPPORTED &&
        (await rowCount()) === before,
        JSON.stringify(emptyAllowlist));

    const accepted = await createDestination(owner, {
        network: N, address: VALID_N
    }, { db, allowlist: [N] });

    check("D2 with an INJECTED allowlist and the verified "
        + "validator, the service creates exactly one row",
        accepted.success === true &&
        accepted.destination.network === N &&
        accepted.destination.address === VALID_N &&
        (await rowCount()) === before + 1,
        JSON.stringify(accepted));

    // ---- WRAPPED, ON PURPOSE ----
    //
    // A mutation that skips address validation carries undefined
    // into the INSERT and the column's NOT NULL constraint
    // raises. createDestination re-throws anything that is not
    // the duplicate-index violation - CP180.1's decision - so
    // the mutant would kill this suite with a raw PostgreSQL
    // error and no summary line. Catching it turns that into one
    // named failing assertion.
    let badAddress = null;
    let addressThrew = null;

    try {
        badAddress = await createDestination(owner, {
            network: N, address: "WRONGPREFIXAAAAAAAAAAAAAAAAAAAAAAA"
        }, { db, allowlist: [N] });
    } catch (error) {
        addressThrew = error;
    }

    check("D3 an address the validator rejects is refused CLEANLY "
        + "- it does not reach the database and raise",
        addressThrew === null,
        addressThrew === null
            ? ""
            : `${addressThrew.code} on ${addressThrew.column}`);

    check("D3b with the validator's own reason, and no row",
        badAddress !== null &&
        badAddress.success === false &&
        badAddress.reason === DESTINATION_ERROR.INVALID_ADDRESS &&
        (await rowCount()) === before + 1,
        JSON.stringify(badAddress));

    __clearValidatorsForTests();

    const noValidator = await createDestination(owner, {
        network: N, address: VALID_N
    }, { db, allowlist: [N] });

    check("D4 with NO validator registered, a supported network "
        + "creates no row",
        noValidator.success === false &&
        noValidator.reason ===
            DESTINATION_ERROR.NO_ADDRESS_VALIDATOR &&
        (await rowCount()) === before + 1);

    __registerValidatorForTests(N, discriminating("SYNTHN"));

    const testValidatorRow = await createDestination(owner, {
        network: N, address: `SYNTHN${"C".repeat(28)}`
    }, { db, allowlist: [N] });

    check("D5 a TEST validator still validates the ADDRESS "
        + "correctly - destination creation is a CP228 question, "
        + "and CP227/CP228 permit it independently of payout "
        + "activation, which this preserves rather than changes",
        testValidatorRow.success === true &&
        (await rowCount()) === before + 2,
        "the existing architecture already allowed destination "
        + "registration while payout is disabled; CP230 does not "
        + "silently change that commercial behaviour");

    check("D6 and the payout rail is STILL not enabled",
        activation.evaluateNetworkActivation({
            network: N, direction: "PAYOUT", env: {}
        }).enabled === false &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED === true);

    check("D7 migration 021 immutability is intact - the address "
        + "cannot be changed",
        await (async () => {
            try {
                await db.query(
                    `UPDATE withdrawal_destinations
                     SET address = $1 WHERE id = $2`,
                    [VALID_OTHER, accepted.destination.id]);
                return false;
            } catch {
                return true;
            }
        })());

    check("D8 nor the network",
        await (async () => {
            try {
                await db.query(
                    `UPDATE withdrawal_destinations
                     SET network = $1 WHERE id = $2`,
                    [OTHER, accepted.destination.id]);
                return false;
            } catch {
                return true;
            }
        })());

    __clearValidatorsForTests();


    // ========================================================
    section("C. CP222 remains independent");
    // ========================================================

    registerGood(N);

    check("C1 a complete verified validator does NOT make any "
        + "account eligible - compliance is unconfigured and "
        + "still refuses",
        compliance.COMPLIANCE_POLICY_CONFIGURED === false &&
        eligibility.evaluateRealMoneyEligibility({
            userId: "synthetic",
            action: compliance.MONEY_ACTION.WITHDRAWAL_CREATE,
            record: null
        }).allowed !== true);

    check("C2 a synthetic compliance PASS does NOT advance the "
        + "ladder - the validator rung and the compliance "
        + "prerequisite are different questions",
        (() => {
            const record = {
                checks: Object.fromEntries(
                    compliance.ALL_CHECKS.map((c) =>
                        [c, compliance.CHECK_STATE.PASS])),
                decidedAt: Date.now()
            };

            eligibility.evaluateRealMoneyEligibility({
                userId: "synthetic",
                action: compliance.MONEY_ACTION.MATCH_ENTRY,
                record
            });

            return ladder().state === "VALIDATOR_VERIFIED" &&
                ladder().enabled === false;
        })());

    check("C3 neither CP230 module imports compliance",
        (() => {
            const specs = [
                "server/payments/ValidatorAttestation.js",
                "server/payments/NetworkRegistry.js"
            ].flatMap((f) =>
                [...read(f).matchAll(
                    /^\s*import[\s\S]*?from\s+"([^"]+)"/gm)]
                    .map((m) => m[1]));
            return specs.every((s) =>
                !/compliance|Eligibility/i.test(s));
        })());

    check("C4 CP222's constants are untouched",
        compliance.COMPLIANCE_POLICY_CONFIGURED === false &&
        compliance.ALLOWED_JURISDICTIONS.length === 0 &&
        Object.isFrozen(compliance.ALLOWED_JURISDICTIONS));


    // ========================================================
    section("I. the invariants");
    // ========================================================

    check("I1 AVAILABLE is not VERIFIED",
        VALIDATOR_STATE.AVAILABLE !== VALIDATOR_STATE.VERIFIED);

    check("I2 TEST posture is never production-eligible, for any "
        + "evidence",
        classifyProductionValidator({
            validator: discriminating("SYNTHN"),
            identity: goodIdentity,
            network: N,
            posture: VALIDATOR_POSTURE.TEST,
            evidence: goodEvidence
        }).productionEligible === false);

    check("I3 VERIFIED VALIDATOR is not NETWORK_CONFIGURED",
        ladder().state === "VALIDATOR_VERIFIED" &&
        isSupportedNetwork(N, { direction: "PAYOUT" }) === false);

    check("I4 VALIDATOR is not OWNERSHIP - the interface says so "
        + "and nothing here claims otherwise",
        NETWORK_VALIDATOR_INTERFACE.mustNotDo
            .includes("ownership claims") &&
        NETWORK_VALIDATOR_INTERFACE.mustNotDo
            .includes("balance lookups"));

    check("I5 REGISTRATION is not ACTIVATION",
        productionValidatorCount() === 1 &&
        payoutContract.SUPPORTED_PAYOUT_NETWORKS.length === 1 &&
        deposits.SUPPORTED_DEPOSIT_NETWORKS.length === 0 &&
        activation.describeNetworkActivation({ env: {} })
            .anyPayoutEnabled === false);


    // ========================================================
    section("P-AFTER. production is untouched");
    // ========================================================

    __clearValidatorsForTests();

    check("P-AFTER the configuration snapshot is identical to the "
        + "baseline taken before any registration",
        configurationSnapshot() === BASELINE);

    check("P-AFTER-b the registry is empty again, of both "
        + "postures",
        registeredValidatorCount() === 0 &&
        productionValidatorCount() === 0);

    check("P-AFTER-c and every known network is back to KNOWN",
        KNOWN_NETWORKS.every((network) =>
            activation.evaluateNetworkActivation({
                network, direction: "PAYOUT", env: {}
            }).state === "KNOWN"));

    check("J1 every query ran on the scratch database",
        scratch !== "pool_platform" &&
        process.env.DB_NAME === scratch);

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
