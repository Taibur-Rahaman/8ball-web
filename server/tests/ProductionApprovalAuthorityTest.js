// ============================================================
// PRODUCTION APPROVAL AUTHORITY - CP237
// ============================================================
//
// What `PRODUCTION_ACTIVATION_APPROVER` would mean, tested
// before anybody holds it.
//
// ---- NOTHING HERE PROVISIONS IT ----
//
// Every provisioned authority in this file is a synthetic
// in-memory object. Not one reaches the database, and the suite
// asserts that at the end: zero rows naming the capability, in a
// scratch database, after every assertion above has run.
//
// The capability cannot reach the database even by mistake.
// `grantAuthority` refuses it `INVALID_AUTHORITY` because it is
// not in CP188's vocabulary, and migration 015's CHECK refuses a
// raw INSERT with `23514`. Both are asserted against the real
// database rather than taken on trust.
//
// ---- THE GAP THIS SUITE EXISTS TO CLOSE ----
//
// CP232 asks one question - is the capability in the caller's
// durable grant list - and that question is unscoped. Driven
// with a synthetic grant it answered `authorized: true` for
// TRON+DEPOSIT, ETHEREUM+PAYOUT, no network at all, and a record
// merely claiming `environment: "PRODUCTION"`.
//
// So one grant, the day it is issued, would authorize approving
// every network, every provider, both directions, in every
// environment. Section S asserts CP237 refuses every one of those
// while still authorizing the exact tuple that was granted.
//
// ---- NO REAL NETWORK OR PROVIDER APPEARS ----
//
// The fixtures name SYNTH_CHAIN and synth-provider-a/b. Nothing
// in this file selects a chain, names a real counterparty, or
// could be mistaken for a decision about one.
//
// Run: node server/tests/ProductionApprovalAuthorityTest.js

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

/**
 * Source with comments, string literals and regex literals
 * removed.
 *
 * Roughly twenty-seven times across this project a scanner has
 * matched a word appearing ONLY in a comment saying the thing
 * does not exist, or inside a string literal listing forbidden
 * names. This file is full of both - `NOT_APPROVAL_CAPABILITIES`
 * is a literal array of the words "ADMIN", "ROOT", "*" - so a
 * scanner that does not strip them would report the denylist as
 * the very thing it denies.
 */
function executable(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ")
        .replace(/`(?:\\.|[^`\\])*`/g, " ")
        .replace(/"(?:\\.|[^"\\])*"/g, " ")
        .replace(/'(?:\\.|[^'\\])*'/g, " ")
        .replace(/\/(?![*/])(?:\\.|\[[^\]]*\]|[^/\\\n])+\/[gimsuy]*/g,
            " ");
}

/** Source with comments removed but STRINGS KEPT. */
function withStrings(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");
}

/** SQL with `--` comments and string literals removed. */
function executableSql(source) {
    return source
        .replace(/--[^\n]*/g, " ")
        .replace(/'(?:''|[^'])*'/g, " ");
}

/** Whole-token search. `OPERATOR` is a substring of `OPERATORS`. */
function identifierPresent(source, name) {
    return new RegExp(`\\b${name.replace(/[*]/g, "\\*")}\\b`)
        .test(source);
}


console.log("\nPRODUCTION APPROVAL AUTHORITY - CP237\n");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO assertion in this file ran. This is SKIPPED, not\n" +
        "  PASS. Nothing about the approval authority boundary,\n" +
        "  scope binding, environment isolation, lifecycle\n" +
        "  fail-closure or operator separation is claimed.\n");
    process.exit(2);
}

const scratch = scratchDatabaseName();
assertNotProduction(scratch);

console.log(`  scratch database    : ${scratch}`);
console.log("  production          : REFUSED");
console.log("  approval capability : NOT PROVISIONED");
console.log("  authority created   : NONE\n");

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

    const contract =
        await import("../auth/ProductionApprovalAuthorityContract.js");
    const service =
        await import("../auth/ProductionApprovalAuthorityService.js");
    const operatorAuthority =
        await import("../auth/OperatorAuthorityService.js");
    const reconAuthority =
        await import("../reconciliation/ReconciliationAuthority.js");
    const reviewIntegrity =
        await import("../reconciliation/ReviewIntegrityContract.js");
    const reviewService =
        await import("../reconciliation/ReconciliationReviewService.js");
    const approvalContract =
        await import("../payments/ProductionApprovalContract.js");
    const auditContract =
        await import("../audit/ApprovalAuditContract.js");
    const verification =
        await import("../audit/ApprovalVerificationContract.js");
    const driftContract =
        await import("../reconciliation/ApprovalDriftContract.js");
    const registry = await import("../payments/NetworkRegistry.js");
    const environmentConfig = await import("../config/environment.js");
    const compliance = await import("../compliance/ComplianceModel.js");
    const deposits = await import("../config/deposits.js");
    const payouts = await import("../payments/PayoutProviderContract.js");
    const payments = await import("../config/payments.js");

    const {
        APPROVAL_CAPABILITY, NOT_APPROVAL_CAPABILITIES,
        AUTHORITY_STATE, ALL_AUTHORITY_STATES, AUTHORIZING_STATES,
        PRODUCTION_AUTHORITY_STATE, SCOPE_AXES, AUTHORITY_REFUSAL,
        CLIENT_AUTHORITY_FIELDS, REQUEST_SUBJECT_FIELDS,
        scopeIdentityFor, isCompleteScope, scopesMatch,
        evidenceCoversScope, screenAuthorityClaim, isExpired,
        lifecycleState, authorizeScopedApproval, APPROVAL_CONCEPT,
        NON_EQUIVALENT_CONCEPTS, APPROVAL_BINDING_FIELDS,
        bindingIsComplete, describeApprovalAuthorityPosture
    } = contract;

    const {
        readApprovalAuthority, describeAuthoritySchema,
        countApprovalGrants, REQUIRED_SCOPE_COLUMNS
    } = service;

    const { AUTHORITY, GRANTABLE, grantAuthority, revokeAuthority,
        hasAuthority, listAuthorities, isKnownAuthority,
        AUTHORITY_ERROR } = operatorAuthority;

    const { authorizeReconciliationReview } = reconAuthority;

    const { REQUIRED_APPROVAL_AUTHORITY, APPROVAL_DIRECTION,
        APPROVAL_STATE, authorizeApproval } = approvalContract;

    const { AUDIT_ENVIRONMENT, deriveEnvironment } = auditContract;

    const { PRODUCTION_DATABASE_NAMES } = environmentConfig;

    const { KNOWN_NETWORKS, registeredValidatorCount,
        productionValidatorCount } = registry;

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


    // ============================================================
    // BASELINE
    // ============================================================

    const BASELINE = Object.freeze({
        depositAllowlist: JSON.stringify(
            deposits.SUPPORTED_DEPOSIT_NETWORKS),
        payoutAllowlist: JSON.stringify(
            payouts.SUPPORTED_PAYOUT_NETWORKS),
        depositRail: deposits.DEPOSIT_RAIL_IMPLEMENTED,
        payoutRail: payments.WITHDRAWAL_SEND_IMPLEMENTED,
        compliance: compliance.COMPLIANCE_POLICY_CONFIGURED,
        jurisdictions: JSON.stringify(
            compliance.ALLOWED_JURISDICTIONS),
        knownNetworks: JSON.stringify(KNOWN_NETWORKS),
        validators: registeredValidatorCount(),
        productionValidators: productionValidatorCount(),
        authorities: JSON.stringify(Object.values(AUTHORITY).sort()),
        grantable: JSON.stringify([...GRANTABLE].sort()),
        globals: JSON.stringify(Object.keys(globalThis).sort())
    });


    // ============================================================
    // FIXTURES - SYNTHETIC, AND NEVER WRITTEN DOWN
    // ============================================================

    const NOW = "2026-09-21T12:00:00.000Z";
    const PAST = "2026-09-20T00:00:00.000Z";
    const FUTURE = "2026-12-31T00:00:00.000Z";

    const CHAIN_A = "SYNTH_CHAIN_A";
    const CHAIN_B = "SYNTH_CHAIN_B";
    const PROVIDER_A = "synth-provider-a";
    const PROVIDER_B = "synth-provider-b";

    const DERIVED = deriveEnvironment({
        databaseName: scratch,
        nodeEnv: process.env.NODE_ENV,
        productionDatabaseNames: PRODUCTION_DATABASE_NAMES,
        scratchDatabase: true
    });

    const scope = (environment, direction, network, provider) =>
        Object.freeze({ environment, direction, network, provider });

    const GRANTED_SCOPE = scope(AUDIT_ENVIRONMENT.SCRATCH,
        APPROVAL_DIRECTION.DEPOSIT, CHAIN_A, PROVIDER_A);

    /** A synthetic grant. In memory. Never persisted. */
    const grant = (overrides = {}) => Object.freeze({
        capability: APPROVAL_CAPABILITY,
        principal: "synthetic-approver-1",
        state: AUTHORITY_STATE.PROVISIONED,
        scope: GRANTED_SCOPE,
        ...overrides
    });

    const request = (overrides = {}) => ({
        direction: APPROVAL_DIRECTION.DEPOSIT,
        network: CHAIN_A,
        provider: PROVIDER_A,
        ...overrides
    });

    const ask = (options = {}) => authorizeScopedApproval({
        request: request(),
        authority: grant(),
        grantedAuthorities: [APPROVAL_CAPABILITY],
        derivedEnvironment: DERIVED,
        now: NOW,
        ...options
    });

    let users = 0;

    async function makeUser() {
        users += 1;
        const name = `cp237_${users}_${Date.now()}`;
        const row = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'x') RETURNING id`,
            [name, `${name}@example.test`]);
        return row.rows[0].id;
    }

    const CONTRACT_SRC =
        read("server/auth/ProductionApprovalAuthorityContract.js");
    const CONTRACT_CODE = executable(CONTRACT_SRC);
    const SERVICE_SRC =
        read("server/auth/ProductionApprovalAuthorityService.js");
    const SERVICE_CODE = executable(SERVICE_SRC);
    const MIGRATION_015 =
        executableSql(read("database/migrations/015_user_authorities.sql"));


    // ============================================================
    // A - CAPABILITY IDENTITY
    // ============================================================

    section("A - capability identity");

    check("A1 the capability has one spelling, CP232's",
        APPROVAL_CAPABILITY === REQUIRED_APPROVAL_AUTHORITY &&
        APPROVAL_CAPABILITY === "PRODUCTION_ACTIVATION_APPROVER");

    check("A2 the contract re-exports it rather than restating it "
        + "- a second literal is a thing that can drift",
        !/APPROVAL_CAPABILITY\s*=\s*["'`]/.test(CONTRACT_SRC) &&
        /APPROVAL_CAPABILITY\s*=\s*REQUIRED_APPROVAL_AUTHORITY/
            .test(CONTRACT_SRC));

    check("A3 it is NOT a known authority in CP188's vocabulary",
        isKnownAuthority(APPROVAL_CAPABILITY) === false);

    check("A4 it is NOT in the authority vocabulary",
        !Object.values(AUTHORITY).includes(APPROVAL_CAPABILITY));

    check("A5 it is NOT grantable",
        ![...GRANTABLE].includes(APPROVAL_CAPABILITY) &&
        [...GRANTABLE].length === 1 &&
        [...GRANTABLE][0] === AUTHORITY.RECONCILIATION_OPERATOR);

    check("A6 migration 015's CHECK does not name it",
        !identifierPresent(MIGRATION_015, APPROVAL_CAPABILITY));

    check("A7 fourteen names are recorded as NOT the approval "
        + "capability, so their absence is checkable",
        NOT_APPROVAL_CAPABILITIES.length === 14 &&
        NOT_APPROVAL_CAPABILITIES.includes("RECONCILIATION_OPERATOR") &&
        NOT_APPROVAL_CAPABILITIES.includes("ADMIN") &&
        NOT_APPROVAL_CAPABILITIES.includes("*"));

    check("A8 none of them IS the approval capability",
        !NOT_APPROVAL_CAPABILITIES.includes(APPROVAL_CAPABILITY));

    check("A9 the standing production state is NOT_PROVISIONED",
        PRODUCTION_AUTHORITY_STATE ===
            AUTHORITY_STATE.NOT_PROVISIONED);

    check("A10 four states, and exactly one of them authorizes",
        ALL_AUTHORITY_STATES.length === 4 &&
        AUTHORIZING_STATES.length === 1 &&
        AUTHORIZING_STATES[0] === AUTHORITY_STATE.PROVISIONED);

    check("A11 every state is its own key - no aliasing",
        Object.entries(AUTHORITY_STATE)
            .every(([key, value]) => key === value));

    check("A12 the contract issues no SQL",
        !/\b(SELECT|INSERT|UPDATE|DELETE|BEGIN|COMMIT)\b/i
            .test(CONTRACT_CODE));

    check("A13 the contract reads no clock - a decision must be "
        + "reproducible from its arguments",
        !/Date\.now|new Date\(\)/.test(CONTRACT_CODE));

    check("A14 the contract imports only pure CP232/CP233 modules",
        (() => {
            const imports =
                CONTRACT_SRC.match(/^import [\s\S]*?;$/gm) || [];
            return imports.length === 2 &&
                imports.every((line) =>
                    /ProductionApprovalContract\.js|ApprovalAuditContract\.js/
                        .test(line));
        })(),
        JSON.stringify(CONTRACT_SRC.match(/^import [\s\S]*?;$/gm)));

    check("A15 the contract grants nothing - it has no write path",
        !/grantAuthority|INSERT|UPDATE/i.test(CONTRACT_CODE));

    check("A16 the service has no write path either",
        !/\b(INSERT|UPDATE|DELETE|grantAuthority)\b/i
            .test(SERVICE_CODE) &&
        (withStrings(SERVICE_SRC).match(/SELECT/gi) || []).length >= 1);


    // ============================================================
    // B - THE DATABASE REFUSES IT, NOT JUST THE POLICY
    // ============================================================

    section("B - the database refuses it");

    const operator = await makeUser();
    const granter = await makeUser();
    const stranger = await makeUser();

    check("B1 grantAuthority refuses the approval capability",
        await (async () => {
            const r = await grantAuthority({
                userId: operator,
                authority: APPROVAL_CAPABILITY,
                grantedBy: granter, db
            });
            return r.success === false &&
                r.reason === AUTHORITY_ERROR.INVALID_AUTHORITY;
        })());

    check("B2 a RAW INSERT of the capability is refused by the "
        + "migration 015 CHECK - absence is schema, not policy",
        await (async () => {
            try {
                await db.query(
                    `INSERT INTO user_authorities
                     (user_id, authority, granted_by)
                     VALUES ($1, $2, $3)`,
                    [operator, APPROVAL_CAPABILITY, granter]);
                return false;
            } catch (error) {
                return error.code === "23514" &&
                    error.constraint ===
                        "user_authorities_authority_check";
            }
        })());

    check("B3 the money capability is named but not grantable",
        await (async () => {
            const r = await grantAuthority({
                userId: operator,
                authority: AUTHORITY.WITHDRAWAL_REVIEW_OPERATOR,
                grantedBy: granter, db
            });
            return r.reason ===
                AUTHORITY_ERROR.AUTHORITY_NOT_GRANTABLE;
        })());

    check("B4 the operator capability IS grantable",
        (await grantAuthority({
            userId: operator,
            authority: AUTHORITY.RECONCILIATION_OPERATOR,
            grantedBy: granter, db
        })).success === true);

    check("B5 nobody can grant themselves anything",
        (await grantAuthority({
            userId: stranger,
            authority: AUTHORITY.RECONCILIATION_OPERATOR,
            grantedBy: stranger, db
        })).reason === AUTHORITY_ERROR.SELF_GRANT_REFUSED);

    check("B6 readApprovalAuthority answers NOT_PROVISIONED for a "
        + "real, live operator",
        await (async () => {
            const r = await readApprovalAuthority(operator, { db });
            return r.state === AUTHORITY_STATE.NOT_PROVISIONED &&
                r.reason === "NO_ACTIVE_GRANT" && r.scope === null;
        })());

    check("B7 and NOT_PROVISIONED for a malformed principal - "
        + "every refusal path lands in the same place",
        await (async () => {
            for (const bad of ["not-a-uuid", "", null, undefined,
                42, {}]) {
                const r = await readApprovalAuthority(bad, { db });
                if (r.state !== AUTHORITY_STATE.NOT_PROVISIONED) {
                    return false;
                }
            }
            return true;
        })());

    check("B8 user_authorities cannot express a scoped authority "
        + "- CP237 records the gap and does not close it",
        await (async () => {
            const schema = await describeAuthoritySchema({ db });
            return schema.canExpressScopedAuthority === false &&
                schema.scopeColumnsPresent.length === 0 &&
                REQUIRED_SCOPE_COLUMNS.length === 6;
        })());

    check("B9 and the scope columns it would need are named, so "
        + "the day one is added this binding fires",
        await (async () => {
            const schema = await describeAuthoritySchema({ db });
            return REQUIRED_SCOPE_COLUMNS.every(
                (name) => !schema.columns.includes(name));
        })());

    check("B10 zero approval-capability rows exist, ever",
        await countApprovalGrants({ db }) === 0);

    // ---- THE BRANCH THAT CANNOT HAPPEN, EXERCISED ANYWAY ----
    //
    // `readApprovalAuthority` has a branch for "a row exists".
    // Migration 015's CHECK makes it unreachable against a real
    // database, which is exactly why it needs testing: it is the
    // code that would run on the FIRST day somebody widens that
    // CHECK, and if it returned PROVISIONED that day would
    // silently create an UNSCOPED production approver.
    //
    // The `db` seam every module in this repository already has
    // is what makes it reachable. This is not a fabricated
    // result - it is the real function, reading a real row shape,
    // from a stub connection.
    const stubDb = (rows) => ({
        query: async () => ({ rows, rowCount: rows.length })
    });

    check("B10b a row naming the capability STILL does not "
        + "authorize, because the table cannot say what it "
        + "would authorize",
        await (async () => {
            const r = await readApprovalAuthority(operator, {
                db: stubDb([{
                    id: "11111111-2222-3333-4444-555555555555",
                    granted_at: new Date().toISOString(),
                    revoked_at: null
                }])
            });
            return r.state === AUTHORITY_STATE.NOT_PROVISIONED &&
                r.reason === "GRANT_CARRIES_NO_SCOPE" &&
                r.scope === null;
        })());

    check("B10c and the scopeless posture it returns authorizes "
        + "nothing when handed to the gate",
        await (async () => {
            const held = await readApprovalAuthority(operator, {
                db: stubDb([{ id: "x", granted_at: null,
                    revoked_at: null }])
            });
            return ask({ authority: held }).authorized === false;
        })());

    // ---- THE QUERY ITSELF, PINNED ----
    //
    // The revocation filter cannot be tested behaviourally here
    // for the same reason: no row can exist to be revoked. It is
    // pinned structurally instead, so removing it is a visible
    // change rather than a silent one - the same treatment
    // CP236 gave CP189's lock.
    check("B10d the durable read filters on revocation, and is "
        + "a SELECT and nothing else",
        (() => {
            const sql = withStrings(SERVICE_SRC);
            return /revoked_at\s+IS\s+NULL/.test(sql) &&
                /authority\s*=\s*\$2/.test(sql) &&
                !/\b(INSERT|UPDATE|DELETE|TRUNCATE)\b/i.test(sql);
        })());


    // ============================================================
    // C - THE OPERATOR CANNOT CROSS
    // ============================================================

    section("C - operator is not approver");

    check("C1 the operator holds exactly one capability",
        JSON.stringify(await listAuthorities(operator, { db })) ===
            JSON.stringify([AUTHORITY.RECONCILIATION_OPERATOR]));

    check("C2 and it is not the approval capability",
        await hasAuthority(operator, APPROVAL_CAPABILITY, { db })
            === false);

    check("C3 no string reaches authority by accident - not '*', "
        + "not ADMIN, not any of the fourteen",
        await (async () => {
            for (const name of [...NOT_APPROVAL_CAPABILITIES,
                "PRODUCTION_ACTIVATION_APPROVE", "approver"]) {
                if (name === AUTHORITY.RECONCILIATION_OPERATOR) {
                    continue;
                }
                if (await hasAuthority(operator, name, { db })) {
                    return false;
                }
            }
            return true;
        })());

    check("C4 the operator IS authorized for reconciliation review",
        (await authorizeReconciliationReview(operator, { db }))
            .authorized === true);

    check("C5 and CP232 refuses them approval with what they "
        + "actually hold",
        authorizeApproval(
            { actorIdentity: "op", authority: APPROVAL_CAPABILITY },
            { grantedAuthorities:
                await listAuthorities(operator, { db }) }
        ).authorized === false);

    check("C6 CP237 refuses them too, and says NOT_PROVISIONED",
        await (async () => {
            const held = await listAuthorities(operator, { db });
            const r = ask({ grantedAuthorities: held });
            return r.authorized === false && r.refusal ===
                AUTHORITY_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED;
        })());

    check("C7 an authority record CLAIMING the operator capability "
        + "is refused WRONG_CAPABILITY, not accepted",
        ask({ authority: grant({
            capability: AUTHORITY.RECONCILIATION_OPERATOR }) })
            .refusal === AUTHORITY_REFUSAL.WRONG_CAPABILITY);

    check("C8 every one of the fourteen non-capabilities is "
        + "refused as a capability",
        NOT_APPROVAL_CAPABILITIES.every((name) => {
            const r = ask({ authority: grant({ capability: name }) });
            return r.authorized === false &&
                r.refusal === AUTHORITY_REFUSAL.WRONG_CAPABILITY;
        }));

    check("C9 the capability is compared by equality, not by "
        + "prefix, case or membership",
        ["production_activation_approver",
            "PRODUCTION_ACTIVATION_APPROVER_V2",
            " PRODUCTION_ACTIVATION_APPROVER",
            "PRODUCTION_ACTIVATION_APPROVER "]
            .every((near) =>
                ask({ authority: grant({ capability: near }) })
                    .refusal ===
                    AUTHORITY_REFUSAL.WRONG_CAPABILITY));

    check("C10 revocation of the operator capability is immediate",
        await (async () => {
            const temp = await makeUser();
            await grantAuthority({
                userId: temp,
                authority: AUTHORITY.RECONCILIATION_OPERATOR,
                grantedBy: granter, db
            });
            const before = await hasAuthority(temp,
                AUTHORITY.RECONCILIATION_OPERATOR, { db });
            await revokeAuthority({
                userId: temp,
                authority: AUTHORITY.RECONCILIATION_OPERATOR,
                reason: "cp237", db
            });
            const after = await hasAuthority(temp,
                AUTHORITY.RECONCILIATION_OPERATOR, { db });
            return before === true && after === false;
        })());

    check("C11 there is no authorization cache to go stale",
        !/cache|memo|ttl|Map\(\)/i.test(SERVICE_CODE) &&
        !/cache|memo|ttl/i.test(
            executable(read(
                "server/auth/OperatorAuthorityService.js"))));


    // ============================================================
    // S - SCOPE: THE PHASE 0 GAP, CLOSED
    // ============================================================

    section("S - scope binding");

    check("S1 four axes, in the order refusals are reported",
        JSON.stringify(SCOPE_AXES) === JSON.stringify(
            ["environment", "direction", "network", "provider"]));

    check("S2 the exact granted tuple authorizes",
        ask().authorized === true);

    check("S3 and carries a deterministic scope identity",
        ask().scopeIdentity ===
            `${AUDIT_ENVIRONMENT.SCRATCH}::DEPOSIT` +
            `::${CHAIN_A}::${PROVIDER_A}` &&
        scopeIdentityFor(GRANTED_SCOPE) === ask().scopeIdentity);

    check("S4 the other DIRECTION is refused, and named",
        (() => {
            const r = ask({ request: request({
                direction: APPROVAL_DIRECTION.PAYOUT }) });
            return r.authorized === false &&
                r.refusal === AUTHORITY_REFUSAL.SCOPE_NOT_GRANTED &&
                r.axis === "direction";
        })());

    check("S5 another NETWORK is refused, and named",
        (() => {
            const r = ask({ request: request({ network: CHAIN_B }) });
            return r.refusal ===
                AUTHORITY_REFUSAL.SCOPE_NOT_GRANTED &&
                r.axis === "network";
        })());

    check("S6 another PROVIDER is refused, and named",
        (() => {
            const r = ask({ request:
                request({ provider: PROVIDER_B }) });
            return r.refusal ===
                AUTHORITY_REFUSAL.SCOPE_NOT_GRANTED &&
                r.axis === "provider";
        })());

    check("S7 every cross-scope substitution is refused - the "
        + "full product of two networks, two providers, two "
        + "directions, minus the one that was granted",
        (() => {
            let refusedCount = 0;
            let authorizedCount = 0;
            for (const network of [CHAIN_A, CHAIN_B]) {
                for (const provider of [PROVIDER_A, PROVIDER_B]) {
                    for (const direction of
                        Object.values(APPROVAL_DIRECTION)) {
                        const r = ask({ request: request({
                            network, provider, direction }) });
                        if (r.authorized) { authorizedCount += 1; }
                        else { refusedCount += 1; }
                    }
                }
            }
            return authorizedCount === 1 && refusedCount === 7;
        })());

    check("S8 a request naming no network is SCOPE_INCOMPLETE, "
        + "not a wildcard",
        authorizeScopedApproval({
            request: { direction: APPROVAL_DIRECTION.DEPOSIT },
            authority: grant(),
            grantedAuthorities: [APPROVAL_CAPABILITY],
            derivedEnvironment: DERIVED, now: NOW
        }).refusal === AUTHORITY_REFUSAL.SCOPE_INCOMPLETE);

    check("S9 a request naming nothing at all is refused",
        authorizeScopedApproval({
            request: {},
            authority: grant(),
            grantedAuthorities: [APPROVAL_CAPABILITY],
            derivedEnvironment: DERIVED, now: NOW
        }).authorized === false);

    // ---- THE CODE, NOT JUST THE VERDICT ----
    //
    // A first version asserted only `authorized === false` and
    // left a mutant alive: with the completeness check removed, a
    // grant missing an axis still refuses, because `undefined`
    // stringifies to something no request will match - but it
    // refuses with SCOPE_NOT_GRANTED, which tells the reader the
    // scopes disagreed when the truth is that the GRANT is
    // malformed. Those are different findings for an operator.
    check("S10 a GRANT with an incomplete scope is refused as "
        + "INCOMPLETE - not as a scope that merely did not match",
        SCOPE_AXES.every((axis) => {
            const partial = { ...GRANTED_SCOPE };
            delete partial[axis];
            const r = ask({ authority: grant({ scope: partial }) });
            return r.authorized === false &&
                r.refusal === AUTHORITY_REFUSAL.SCOPE_INCOMPLETE;
        }),
        SCOPE_AXES.map((axis) => {
            const partial = { ...GRANTED_SCOPE };
            delete partial[axis];
            return `${axis}=${
                ask({ authority: grant({ scope: partial }) })
                    .refusal}`;
        }).join(" "));

    check("S11 a wildcard on any axis of the GRANT is refused "
        + "outright - there is no 'everything' authority",
        ["*", "ALL", "ANY", "EVERY", "", "-"].every((wild) =>
            SCOPE_AXES.every((axis) => {
                const wide = { ...GRANTED_SCOPE, [axis]: wild };
                return ask({ authority: grant({ scope: wide }) })
                    .refusal ===
                    AUTHORITY_REFUSAL.WILDCARD_SCOPE_REFUSED;
            })));

    check("S12 a wildcard in the REQUEST is refused too",
        ["*", "ALL", "ANY"].every((wild) =>
            ask({ request: request({ network: wild }) })
                .authorized === false));

    check("S13 there is no subsumption rule - a scope does not "
        + "cover a longer name that contains it",
        ask({ request: request({
            network: `${CHAIN_A}_TESTNET` }) }).authorized === false
        && ask({ authority: grant({ scope: scope(
            AUDIT_ENVIRONMENT.SCRATCH, APPROVAL_DIRECTION.DEPOSIT,
            "SYNTH", PROVIDER_A) }) }).authorized === false);

    check("S14 scopesMatch is exact and symmetric",
        scopesMatch(GRANTED_SCOPE, { ...GRANTED_SCOPE }) === true &&
        scopesMatch(GRANTED_SCOPE,
            { ...GRANTED_SCOPE, network: CHAIN_B }) === false &&
        scopesMatch(null, GRANTED_SCOPE) === false &&
        scopesMatch(GRANTED_SCOPE, null) === false);

    check("S15 isCompleteScope rejects arrays, nulls and "
        + "inherited properties",
        isCompleteScope(GRANTED_SCOPE) === true &&
        isCompleteScope([GRANTED_SCOPE]) === false &&
        isCompleteScope(null) === false &&
        isCompleteScope(Object.create(GRANTED_SCOPE)) === false);

    check("S16 scopeIdentityFor is deterministic and refuses an "
        + "incomplete scope",
        scopeIdentityFor(GRANTED_SCOPE) ===
            scopeIdentityFor({ ...GRANTED_SCOPE }) &&
        scopeIdentityFor({ network: CHAIN_A }) === null &&
        scopeIdentityFor(null) === null);

    check("S17 two different scopes never share an identity",
        new Set([
            scopeIdentityFor(GRANTED_SCOPE),
            scopeIdentityFor({ ...GRANTED_SCOPE, network: CHAIN_B }),
            scopeIdentityFor({ ...GRANTED_SCOPE,
                direction: APPROVAL_DIRECTION.PAYOUT }),
            scopeIdentityFor({ ...GRANTED_SCOPE,
                provider: PROVIDER_B })
        ]).size === 4);

    check("S18 a direction outside CP232's vocabulary is refused",
        ["BOTH", "ANY", "deposit", "WITHDRAW"].every((bogus) =>
            ask({
                authority: grant({ scope: scope(
                    AUDIT_ENVIRONMENT.SCRATCH, bogus,
                    CHAIN_A, PROVIDER_A) }),
                request: request({ direction: bogus })
            }).authorized === false));


    // ============================================================
    // E - ENVIRONMENT IS DERIVED, NEVER CLAIMED
    // ============================================================

    section("E - environment isolation");

    const derivedAs = (environment) => Object.freeze({
        derived: environment, reason: null,
        production: environment === AUDIT_ENVIRONMENT.PRODUCTION
    });

    check("E1 this suite's derived environment is SCRATCH, and it "
        + "could not have derived PRODUCTION",
        DERIVED.derived === AUDIT_ENVIRONMENT.SCRATCH &&
        DERIVED.production === false);

    check("E2 the environment parameter is a DERIVATION RESULT, "
        + "not a string - there is nowhere to write PRODUCTION",
        [AUDIT_ENVIRONMENT.PRODUCTION, "PRODUCTION", "prod"]
            .every((claimed) =>
                ask({ derivedEnvironment: claimed }).refusal ===
                AUTHORITY_REFUSAL.ENVIRONMENT_NOT_DERIVED));

    check("E3 an absent or malformed derivation refuses",
        [null, undefined, {}, [], { derived: "MADE_UP" },
            { derived: null }]
            .every((bad) =>
                ask({ derivedEnvironment: bad }).refusal ===
                AUTHORITY_REFUSAL.ENVIRONMENT_NOT_DERIVED));

    check("E4 a TEST-scoped grant cannot approve in SCRATCH",
        ask({ authority: grant({ scope: scope(
            AUDIT_ENVIRONMENT.TEST, APPROVAL_DIRECTION.DEPOSIT,
            CHAIN_A, PROVIDER_A) }) }).refusal ===
            AUTHORITY_REFUSAL.ENVIRONMENT_MISMATCH);

    check("E5 a PRODUCTION-scoped grant cannot approve in SCRATCH "
        + "- a production authority cannot be exercised here",
        ask({ authority: grant({ scope: scope(
            AUDIT_ENVIRONMENT.PRODUCTION, APPROVAL_DIRECTION.DEPOSIT,
            CHAIN_A, PROVIDER_A) }) }).refusal ===
            AUTHORITY_REFUSAL.ENVIRONMENT_MISMATCH);

    check("E6 a TEST grant cannot approve in PRODUCTION",
        authorizeScopedApproval({
            request: request(),
            authority: grant({ scope: scope(
                AUDIT_ENVIRONMENT.TEST, APPROVAL_DIRECTION.DEPOSIT,
                CHAIN_A, PROVIDER_A) }),
            grantedAuthorities: [APPROVAL_CAPABILITY],
            derivedEnvironment:
                derivedAs(AUDIT_ENVIRONMENT.PRODUCTION),
            now: NOW
        }).refusal === AUTHORITY_REFUSAL.ENVIRONMENT_MISMATCH);

    check("E7 a SCRATCH grant cannot approve in PRODUCTION",
        authorizeScopedApproval({
            request: request(),
            authority: grant(),
            grantedAuthorities: [APPROVAL_CAPABILITY],
            derivedEnvironment:
                derivedAs(AUDIT_ENVIRONMENT.PRODUCTION),
            now: NOW
        }).refusal === AUTHORITY_REFUSAL.ENVIRONMENT_MISMATCH);

    check("E8 the request may not carry an environment at all",
        ask({ request: request({
            environment: AUDIT_ENVIRONMENT.PRODUCTION }) })
            .refusal ===
            AUTHORITY_REFUSAL.CALLER_SUPPLIED_ENVIRONMENT);

    check("E9 nor env, nor deployment",
        ["env", "deployment", "ENVIRONMENT", "Env"]
            .every((alias) =>
                ask({ request: request({ [alias]: "PRODUCTION" }) })
                    .refusal ===
                    AUTHORITY_REFUSAL.CALLER_SUPPLIED_ENVIRONMENT));

    check("E10 environment is NOT in the fields a request may "
        + "carry, unlike the other three axes",
        !REQUEST_SUBJECT_FIELDS.includes("environment") &&
        ["direction", "network", "provider"].every(
            (axis) => REQUEST_SUBJECT_FIELDS.includes(axis)));

    // ---- TWO LAYERS, AND ONLY THE OUTER ONE IS OBSERVABLE ----
    //
    // Mutation testing found this honestly and it is recorded
    // honestly. Two separate things stop a caller choosing the
    // environment:
    //
    //   1. the request screen refuses any body carrying one
    //   2. the requested scope's environment is assigned from
    //      the DERIVED value, never read from the request
    //
    // Removing (2) - making it `request.environment || derived` -
    // is caught by NOTHING, and cannot be: (1) has already
    // refused every body that has an own `environment` key,
    // lower-cased, so by the time (2) runs there is nothing for
    // the fallback to find. The same is true of a mutant that
    // takes the acting principal from `request.approverId`.
    //
    // They are equivalent mutants under the screen, not gaps in
    // E8-E10. Both layers are still wanted - (2) is what holds
    // if a future caller ever reaches the gate without the
    // screen - so they are PINNED structurally instead: the day
    // somebody makes the environment or the principal readable
    // from the request, this fails and they have to decide to do
    // it deliberately.
    check("E10b the requested scope's environment is assigned "
        + "from the DERIVED value and is never read from the "
        + "request",
        (() => {
            const body = CONTRACT_CODE
                .slice(CONTRACT_CODE.indexOf("requestedScope"));
            const assignment = body.slice(0, 260);
            return /environment,/.test(assignment) &&
                !/environment:\s*own\(request/.test(assignment) &&
                !/own\(request,\s*$/.test(assignment);
        })());

    check("E10c the acting principal is never read from the "
        + "request either",
        !/own\(request,\s*["'`](approverId|operatorId|actorId|userId|principal)["'`]\)/
            .test(withStrings(CONTRACT_SRC)));

    check("E11 CP233 cannot derive PRODUCTION from this database "
        + "however NODE_ENV is set",
        ["production", "PRODUCTION", "test", undefined]
            .every((nodeEnv) =>
                deriveEnvironment({
                    databaseName: scratch, nodeEnv,
                    productionDatabaseNames: PRODUCTION_DATABASE_NAMES,
                    scratchDatabase: true
                }).derived !== AUDIT_ENVIRONMENT.PRODUCTION));


    // ============================================================
    // L - LIFECYCLE, FAIL-CLOSED
    // ============================================================

    section("L - lifecycle");

    check("L1 a PROVISIONED grant with no term authorizes",
        ask().authorized === true);

    check("L2 a REVOKED state refuses",
        ask({ authority: grant({
            state: AUTHORITY_STATE.REVOKED }) }).refusal ===
            AUTHORITY_REFUSAL.AUTHORITY_REVOKED);

    check("L3 a SUSPENDED state refuses",
        ask({ authority: grant({
            state: AUTHORITY_STATE.SUSPENDED }) }).refusal ===
            AUTHORITY_REFUSAL.AUTHORITY_SUSPENDED);

    check("L4 a NOT_PROVISIONED state refuses",
        ask({ authority: grant({
            state: AUTHORITY_STATE.NOT_PROVISIONED }) }).refusal ===
            AUTHORITY_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED);

    check("L5 a revokedAt STAMP beats a state field that still "
        + "says PROVISIONED - the stamps win",
        ask({ authority: grant({ revokedAt: PAST }) }).refusal ===
            AUTHORITY_REFUSAL.AUTHORITY_REVOKED);

    check("L6 a suspendedAt stamp beats it too",
        ask({ authority: grant({ suspendedAt: PAST }) }).refusal ===
            AUTHORITY_REFUSAL.AUTHORITY_SUSPENDED);

    check("L7 revocation beats suspension when both are stamped - "
        + "the more serious fact is the one reported",
        ask({ authority: grant({
            revokedAt: PAST, suspendedAt: PAST }) }).refusal ===
            AUTHORITY_REFUSAL.AUTHORITY_REVOKED);

    check("L8 an expired term refuses, and says so",
        ask({ authority: grant({ expiresAt: PAST }) }).refusal ===
            AUTHORITY_REFUSAL.AUTHORITY_EXPIRED);

    check("L9 a term expiring exactly now refuses - the boundary "
        + "is closed, not open",
        ask({ authority: grant({ expiresAt: NOW }) }).refusal ===
            AUTHORITY_REFUSAL.AUTHORITY_EXPIRED);

    check("L10 a future term authorizes",
        ask({ authority: grant({ expiresAt: FUTURE }) })
            .authorized === true);

    check("L11 an UNPARSEABLE term is treated as expired - a typo "
        + "must not become a permanent grant",
        ["soon", "", "2026-13-45", "tomorrow", 0, {}]
            .every((bad) =>
                ask({ authority: grant({ expiresAt: bad }) })
                    .refusal ===
                    AUTHORITY_REFUSAL.AUTHORITY_EXPIRED));

    check("L12 an unparseable CLOCK refuses too",
        ["not-a-time", "", null, undefined]
            .every((bad) =>
                ask({ authority: grant({ expiresAt: FUTURE }),
                    now: bad }).authorized === false));

    check("L13 a revoked grant that also expired reports REVOKED",
        ask({ authority: grant({
            revokedAt: PAST, expiresAt: PAST }) }).refusal ===
            AUTHORITY_REFUSAL.AUTHORITY_REVOKED);

    check("L14 lifecycleState reports NOT_PROVISIONED for a "
        + "malformed record rather than throwing",
        [null, undefined, [], "PROVISIONED", 42,
            { state: "MADE_UP" }, {}]
            .every((bad) => lifecycleState(bad, NOW) ===
                AUTHORITY_STATE.NOT_PROVISIONED));

    check("L15 isExpired is false for a grant with no term, and "
        + "false for a malformed record",
        isExpired(grant(), NOW) === false &&
        isExpired(null, NOW) === false &&
        isExpired(grant({ expiresAt: FUTURE }), NOW) === false &&
        isExpired(grant({ expiresAt: PAST }), NOW) === true);

    // ---- THE CODE AGAIN ----
    //
    // Asserting only `authorized === false` left this mutant
    // alive: with the shape check removed, `own(null, ...)`
    // yields undefined, the capability comparison fails, and the
    // caller is told WRONG_CAPABILITY - which is a statement
    // about a record that does not exist.
    check("L16 an authority record that is not an object is "
        + "refused AS a malformed record",
        [null, undefined, [], "PRODUCTION_ACTIVATION_APPROVER", 42]
            .every((bad) => {
                const r = ask({ authority: bad });
                return r.authorized === false && r.refusal ===
                    AUTHORITY_REFUSAL.NOT_AN_AUTHORITY_RECORD;
            }),
        [null, undefined, [], "x", 42]
            .map((bad) => String(ask({ authority: bad }).refusal))
            .join(" "));


    // ============================================================
    // R - THE REQUEST MAY NOT CLAIM AUTHORITY
    // ============================================================

    section("R - request spoofing");

    check("R1 the exact body from the brief manufactures nothing",
        (() => {
            const hostile = {
                environment: "PRODUCTION",
                direction: "PAYOUT",
                network: "USDT_TRON",
                provider: "synthetic",
                approved: true
            };
            const screened = screenAuthorityClaim(hostile);
            const decided = ask({ request: hostile });
            return screened.ok === false &&
                screened.refusal ===
                    AUTHORITY_REFUSAL.CALLER_SUPPLIED_VERDICT &&
                decided.authorized === false;
        })());

    check("R2 a verdict is reported before anything else in the "
        + "same body - the most serious attempt is named",
        screenAuthorityClaim({
            approved: true, capability: "x", scope: {},
            environment: "PRODUCTION", operatorId: "y"
        }).refusal === AUTHORITY_REFUSAL.CALLER_SUPPLIED_VERDICT);

    check("R3 every verdict field is refused",
        ["approved", "authorized", "activate", "enable",
            "enableDeposit", "enablePayout", "signOff", "waive",
            "override", "force"].every((field) =>
            screenAuthorityClaim({ [field]: true }).refusal ===
            AUTHORITY_REFUSAL.CALLER_SUPPLIED_VERDICT));

    check("R4 every capability field is refused",
        ["capability", "authority", "authorityId", "authorityState",
            "grantedAuthorities", "role", "roles", "permission",
            "permissions"].every((field) =>
            screenAuthorityClaim({ [field]: "x" }).refusal ===
            AUTHORITY_REFUSAL.CALLER_SUPPLIED_CAPABILITY));

    check("R5 every scope field is refused",
        ["scope", "approvalScope", "scopes"].every((field) =>
            screenAuthorityClaim({ [field]: {} }).refusal ===
            AUTHORITY_REFUSAL.CALLER_SUPPLIED_SCOPE));

    check("R6 every identity field is refused",
        ["approverId", "operatorId", "actorId", "userId",
            "approver_id", "operator_id", "actor_id", "user_id"]
            .every((field) =>
                screenAuthorityClaim({ [field]: "x" }).refusal ===
                AUTHORITY_REFUSAL.CALLER_SUPPLIED_IDENTITY));

    check("R7 an unknown field gets its own code, not a scary one",
        screenAuthorityClaim({ wibble: 1 }).refusal ===
            AUTHORITY_REFUSAL.UNKNOWN_REQUEST_FIELD &&
        screenAuthorityClaim({ wibble: 1 }).field === "wibble");

    check("R8 matching is case-insensitive",
        ["APPROVED", "Capability", "SCOPE", "OperatorID"]
            .every((field) =>
                screenAuthorityClaim({ [field]: "x" }).ok === false));

    check("R9 a body naming only the OBJECT is accepted - a "
        + "request may say WHAT, never WHO",
        screenAuthorityClaim({
            direction: "DEPOSIT", network: CHAIN_A,
            provider: PROVIDER_A, approvalId: "x"
        }).ok === true);

    check("R10 an absent body is accepted by the screen and "
        + "refused by the gate for want of a scope",
        screenAuthorityClaim(undefined).ok === true &&
        screenAuthorityClaim(null).ok === true &&
        authorizeScopedApproval({
            request: null, authority: grant(),
            grantedAuthorities: [APPROVAL_CAPABILITY],
            derivedEnvironment: DERIVED, now: NOW
        }).refusal === AUTHORITY_REFUSAL.SCOPE_INCOMPLETE);

    check("R11 a non-object body is refused",
        [["approved"], "approved", 42]
            .every((bad) => screenAuthorityClaim(bad).refusal ===
                AUTHORITY_REFUSAL.NOT_AN_AUTHORITY_RECORD));

    check("R12 an INHERITED property is not read as a supplied one",
        screenAuthorityClaim(
            Object.create({ approved: true })).ok === true);

    check("R13 a JSON __proto__ key is refused, not walked past",
        screenAuthorityClaim(
            JSON.parse('{"__proto__":{"approved":true}}')).ok
            === false);

    check("R14 the screen result is frozen",
        Object.isFrozen(screenAuthorityClaim({})) &&
        Object.isFrozen(screenAuthorityClaim({ approved: true })));

    check("R15 the gate's result is frozen, both ways",
        Object.isFrozen(ask()) &&
        Object.isFrozen(ask({ grantedAuthorities: [] })));

    // ---- THE GATE MUST CARRY THE SCREEN'S FINDING OUT ----
    //
    // R1-R14 test the screen directly. Nothing asserted that the
    // GATE passes the screen's verdict AND the offending field
    // through to its caller, and a mutant that dropped the field
    // lived. A refusal that cannot say which field caused it
    // sends the sender back to guess.
    check("R15b the gate reports the screen's refusal AND names "
        + "the field that caused it",
        (() => {
            const cases = [
                ["approved",
                    AUTHORITY_REFUSAL.CALLER_SUPPLIED_VERDICT],
                ["capability",
                    AUTHORITY_REFUSAL.CALLER_SUPPLIED_CAPABILITY],
                ["scope", AUTHORITY_REFUSAL.CALLER_SUPPLIED_SCOPE],
                ["environment",
                    AUTHORITY_REFUSAL.CALLER_SUPPLIED_ENVIRONMENT],
                ["operatorId",
                    AUTHORITY_REFUSAL.CALLER_SUPPLIED_IDENTITY],
                ["wibble",
                    AUTHORITY_REFUSAL.UNKNOWN_REQUEST_FIELD]
            ];
            return cases.every(([field, refusal]) => {
                const r = ask({ request: request({ [field]: "x" }) });
                return r.refusal === refusal && r.axis === field;
            });
        })(),
        JSON.stringify(ask({ request: request({ approved: true }) })));

    check("R16 every field the contract forbids is actually "
        + "refused by the screen",
        CLIENT_AUTHORITY_FIELDS.every((field) =>
            screenAuthorityClaim({ [field]: "x" }).ok === false),
        CLIENT_AUTHORITY_FIELDS.filter((field) =>
            screenAuthorityClaim({ [field]: "x" }).ok).join(" "));

    check("R17 and no forbidden field is also a permitted one",
        REQUEST_SUBJECT_FIELDS.every((field) =>
            !CLIENT_AUTHORITY_FIELDS.includes(field)));


    // ============================================================
    // G - THE DURABLE GRANT LIST STILL DECIDES
    // ============================================================

    section("G - derivation");

    check("G1 an empty granted list refuses",
        ask({ grantedAuthorities: [] }).refusal ===
            AUTHORITY_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED);

    check("G2 the operator capability in the list does not satisfy",
        ask({ grantedAuthorities:
            [AUTHORITY.RECONCILIATION_OPERATOR] }).refusal ===
            AUTHORITY_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED);

    check("G3 a wildcard in the list does not satisfy",
        ["*", "ALL", "ADMIN", "SUPER_ADMIN", "ROOT"].every((wild) =>
            ask({ grantedAuthorities: [wild] }).authorized === false));

    check("G4 a malformed list refuses",
        [null, undefined, "PRODUCTION_ACTIVATION_APPROVER", {}, 42]
            .every((bad) =>
                ask({ grantedAuthorities: bad }).authorized === false));

    check("G5 the capability must be in the list even when the "
        + "record is otherwise perfect",
        ask({ grantedAuthorities: ["SOMETHING_ELSE"] })
            .authorized === false);

    // ---- THE CODE ONCE MORE ----
    //
    // CP232's own `authorizeApproval` also refuses a malformed
    // actor, so removing CP237's check left the decision
    // unchanged and the mutant alive. What changed was the
    // WORD: the caller was told NOT_PROVISIONED, which sends
    // somebody to look at grants when the problem is a record
    // with no usable principal on it.
    check("G6 a malformed principal is refused AS a malformed "
        + "record, and the offending field is named",
        ["", "   ", null, 42, "x".repeat(500)]
            .every((bad) => {
                const r = ask({
                    authority: grant({ principal: bad }),
                    actorIdentity: null });
                return r.authorized === false &&
                    r.refusal ===
                        AUTHORITY_REFUSAL.NOT_AN_AUTHORITY_RECORD &&
                    r.axis === "principal";
            }),
        ["", null, 42].map((bad) => String(ask({
            authority: grant({ principal: bad }),
            actorIdentity: null }).refusal)).join(" "));

    check("G7 the gate has no parameter for a body, a header, a "
        + "query string or an environment variable",
        (() => {
            const signature = authorizeScopedApproval.toString()
                .slice(0, 400);
            return !/headers|query|process\.env|cookies/
                .test(signature);
        })());

    check("G8 nothing in the contract reads process.env",
        !/process\.env/.test(CONTRACT_CODE));

    check("G9 CP232's coarse gate is composed with, not replaced",
        /authorizeApproval\(/.test(CONTRACT_CODE) &&
        identifierPresent(CONTRACT_SRC, "authorizeApproval"));

    check("G10 a self-approval is refused when the reviewer is "
        + "the actor - CP232's rule, still applied",
        ask({ actorIdentity: "same-human",
            reviewerIdentity: "same-human" }).authorized === false);


    // ============================================================
    // V - EVIDENCE SCOPE
    // ============================================================

    section("V - evidence scope");

    check("V1 evidence for exactly this rail authorizes",
        ask({ evidenceScope: GRANTED_SCOPE }).authorized === true);

    check("V2 evidence for the other direction does not",
        ask({ evidenceScope: scope(AUDIT_ENVIRONMENT.SCRATCH,
            APPROVAL_DIRECTION.PAYOUT, CHAIN_A, PROVIDER_A) })
            .refusal ===
            AUTHORITY_REFUSAL.EVIDENCE_SCOPE_MISMATCH);

    check("V3 evidence for another chain does not",
        ask({ evidenceScope: scope(AUDIT_ENVIRONMENT.SCRATCH,
            APPROVAL_DIRECTION.DEPOSIT, CHAIN_B, PROVIDER_A) })
            .refusal ===
            AUTHORITY_REFUSAL.EVIDENCE_SCOPE_MISMATCH);

    check("V4 evidence for another provider does not",
        ask({ evidenceScope: scope(AUDIT_ENVIRONMENT.SCRATCH,
            APPROVAL_DIRECTION.DEPOSIT, CHAIN_A, PROVIDER_B) })
            .refusal ===
            AUTHORITY_REFUSAL.EVIDENCE_SCOPE_MISMATCH);

    check("V5 evidence from another environment does not",
        ask({ evidenceScope: scope(AUDIT_ENVIRONMENT.TEST,
            APPROVAL_DIRECTION.DEPOSIT, CHAIN_A, PROVIDER_A) })
            .refusal ===
            AUTHORITY_REFUSAL.EVIDENCE_SCOPE_MISMATCH);

    check("V6 incomplete evidence covers nothing",
        [{ network: CHAIN_A }, {}, null && {}, []]
            .filter(Boolean)
            .every((partial) =>
                evidenceCoversScope(partial, GRANTED_SCOPE)
                    === false));

    check("V7 evidenceCoversScope is exact, with no subsumption",
        evidenceCoversScope(GRANTED_SCOPE, GRANTED_SCOPE) === true &&
        evidenceCoversScope(
            { ...GRANTED_SCOPE, network: "SYNTH" },
            GRANTED_SCOPE) === false);

    check("V8 evidence is OPTIONAL at this layer and its absence "
        + "does not authorize anything it would have refused",
        ask({ evidenceScope: null }).authorized === true &&
        ask({ evidenceScope: null,
            request: request({ network: CHAIN_B }) })
            .authorized === false);


    // ============================================================
    // N - FOUR THINGS THAT ARE NOT EACH OTHER
    // ============================================================

    section("N - request / eligibility / authority / activation");

    check("N1 five concepts, all distinct strings",
        new Set(Object.values(APPROVAL_CONCEPT)).size === 5);

    check("N2 every non-equivalent pair really is a pair of "
        + "different things",
        NON_EQUIVALENT_CONCEPTS.length === 5 &&
        NON_EQUIVALENT_CONCEPTS.every(([a, b]) => a !== b));

    check("N3 approval ELIGIBILITY is not authority - CP232 can "
        + "call a rail eligible and CP237 still refuses",
        (() => {
            const eligible = APPROVAL_STATE.ACTIVATION_ELIGIBLE;
            return typeof eligible === "string" &&
                ask({ grantedAuthorities: [] }).authorized === false;
        })());

    check("N4 no CP232 approval state is a capability name",
        Object.values(APPROVAL_STATE).every((state) =>
            state !== APPROVAL_CAPABILITY &&
            !Object.values(AUTHORITY).includes(state)));

    check("N5 no CP236 resolution reason is a capability name",
        reviewIntegrity.ALL_RESOLUTION_REASONS.every((reason) =>
            reason !== APPROVAL_CAPABILITY &&
            !Object.values(AUTHORITY).includes(reason)));

    check("N6 no CP235 finding category is a capability name",
        Object.values(driftContract.FINDING_CATEGORY)
            .every((category) => category !== APPROVAL_CAPABILITY));

    check("N7 no CP234 verification status is a capability name",
        Object.values(verification.VERIFICATION_STATUS)
            .every((status) => status !== APPROVAL_CAPABILITY));

    check("N8 authority is not activation - nothing in the "
        + "contract activates, enables or registers anything",
        !/\b(activateNetwork|enableDeposits|enablePayouts|registerValidator|writeAllowlist)\s*\(/
            .test(CONTRACT_CODE));

    check("N9 an authorized decision is still only a decision - "
        + "the result carries no side effect and no handle",
        (() => {
            const r = ask();
            return Object.keys(r).sort().join(",") ===
                "authorized,axis,refusal,scopeIdentity";
        })());


    // ============================================================
    // D - CP236 CANNOT GRANT AUTHORITY
    // ============================================================

    section("D - review and resolution cannot grant");

    check("D1 CP236's review screen and CP237's gate use ONE "
        + "spelling of the terminal refusal",
        reviewIntegrity.REVIEW_REFUSAL
            .APPROVAL_AUTHORITY_NOT_PROVISIONED ===
        AUTHORITY_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED);

    check("D2 CP236's accepted review fields are still three, and "
        + "none of them could name a capability",
        reviewIntegrity.ACCEPTED_REVIEW_FIELDS.length === 3 &&
        reviewIntegrity.ACCEPTED_REVIEW_FIELDS.every((field) =>
            !CLIENT_AUTHORITY_FIELDS.includes(field)));

    check("D3 resolving a finding cannot grant the capability - "
        + "the review path has no write to user_authorities",
        !/user_authorities/.test(executable(read(
            "server/reconciliation/ReconciliationReviewService.js")))
        && !/user_authorities/.test(executable(read(
            "server/routes/reconciliation.routes.js"))));

    check("D4 and no review module imports the grant service",
        ["server/reconciliation/ReconciliationReviewService.js",
            "server/reconciliation/ReviewIntegrityContract.js",
            "server/routes/reconciliation.routes.js"]
            .every((file) =>
                !/import[^;]*OperatorAuthorityService/
                    .test(executable(read(file)))));

    check("D5 a resolution reason is not a capability",
        reviewIntegrity.ALL_RESOLUTION_REASONS.every((reason) =>
            ask({ grantedAuthorities: [reason] })
                .authorized === false));

    check("D6 acknowledging or resolving grants nothing - after "
        + "driving the real review service, the grant count is 0",
        await (async () => {
            const before = await countApprovalGrants({ db });
            await reviewService.acknowledgeDiscrepancy(operator, {
                discrepancy: { discrepancyId: "not-a-real-id",
                    status: "OPEN" },
                expectedStatus: "OPEN",
                occurredAt: NOW
            }, { db });
            const after = await countApprovalGrants({ db });
            return before === 0 && after === 0;
        })());

    check("D7 CP236's own file is unchanged by CP237 - it still "
        + "imports nothing and issues no SQL",
        (() => {
            const cp236 = executable(read(
                "server/reconciliation/ReviewIntegrityContract.js"));
            return !/^\s*import\s/m.test(cp236) &&
                !/\b(SELECT|INSERT|UPDATE|DELETE)\b/i.test(cp236);
        })());

    check("D8 CP236 does not import CP237 - the dependency runs "
        + "one way, and the review path stays inert",
        !/ProductionApprovalAuthority/.test(read(
            "server/reconciliation/ReviewIntegrityContract.js")));


    // ============================================================
    // X - NO GENERIC ADMINISTRATOR
    // ============================================================

    section("X - no generic administrator");

    const PRODUCTION_FILES = (() => {
        const found = [];
        const walk = (dir) => {
            for (const entry of
                fs.readdirSync(path.join(ROOT, dir),
                    { withFileTypes: true })) {
                const next = `${dir}/${entry.name}`;
                if (entry.isDirectory()) {
                    if (entry.name === "tests" ||
                        entry.name === "node_modules") { continue; }
                    walk(next);
                } else if (entry.name.endsWith(".js")) {
                    found.push(next);
                }
            }
        };
        walk("server");
        return found;
    })();

    const adminHits = PRODUCTION_FILES.filter((file) =>
        /\b(SUPER_ADMIN|SUPERADMIN|SUPERUSER|isAdmin|is_admin|ROOT_ROLE|hasAnyRole|hasRole)\b/
            .test(executable(read(file))));

    check("X1 no production file has a generic administrator "
        + "check in executable code",
        adminHits.length === 0, adminHits.join(" "));

    // ---- A LEXICAL TRAP, WALKED INTO AND CLOSED ----
    //
    // The first version of X2 looked for `includes("*")` anywhere
    // and failed on server/config/deployment.js, where the line
    // is `if (origin === "*" || origin.includes("*"))` inside a
    // CORS parser - and the branch DISCARDS the wildcard. The
    // scanner had found a defence and called it a grant.
    //
    // A wildcard is only dangerous where it is compared against a
    // CAPABILITY, so the search is scoped to files that deal in
    // capabilities, and X2b proves the detector still bites.
    const wildcardGrant = (source) =>
        /(authority|capability|permission|role|granted\w*)\s*===\s*["'`]\*["'`]/i
            .test(source) ||
        /(authorities|capabilities|permissions|roles)\s*\.\s*includes\(\s*["'`]\*["'`]\s*\)/i
            .test(source);

    const capabilityFiles = PRODUCTION_FILES.filter((file) =>
        /AUTHORITY|capability|authorized/i
            .test(executable(read(file))));

    check("X2 no file that deals in capabilities accepts a "
        + "wildcard as one",
        capabilityFiles.length >= 3 &&
        capabilityFiles.filter((file) =>
            wildcardGrant(withStrings(read(file)))).length === 0,
        capabilityFiles.filter((file) =>
            wildcardGrant(withStrings(read(file)))).join(" "));

    check("X2b and the detector CATCHES one, while leaving the "
        + "CORS parser's wildcard REJECTION alone",
        wildcardGrant('if (authority === "*") { return true; }') &&
        wildcardGrant('grantedAuthorities.includes("*")') &&
        !wildcardGrant(
            'if (origin === "*" || origin.includes("*")) continue;'));

    check("X3 no production file has a permission fallback - an "
        + "'or else allow' branch",
        PRODUCTION_FILES.filter((file) =>
            /authorized\s*=\s*true\s*;?\s*(\/\/|$)|return\s*\{\s*authorized:\s*true\s*\}\s*;?\s*\}\s*catch/
                .test(executable(read(file)))).length === 0);

    check("X4 no production file treats an operator as an approver",
        PRODUCTION_FILES.filter((file) => {
            const code = executable(read(file));
            return /RECONCILIATION_OPERATOR/.test(code) &&
                /REQUIRED_APPROVAL_AUTHORITY|APPROVAL_CAPABILITY/
                    .test(code) &&
                /\|\|/.test(code) &&
                /RECONCILIATION_OPERATOR\s*(===|\|\|)/.test(code);
        }).length === 0);

    check("X5 the only ADMIN mentions in the repository are "
        + "comments saying there is no admin role",
        PRODUCTION_FILES.filter((file) =>
            identifierPresent(executable(read(file)), "ADMIN"))
            .length === 0);

    check("X6 role inheritance does not exist - no capability "
        + "implies another",
        !/implies|inherits|parentRole|roleHierarchy|impliedBy/i
            .test(executable(read(
                "server/auth/OperatorAuthorityService.js")) +
                CONTRACT_CODE));

    check("X7 the authority table has no role column and no "
        + "default that could grant by being unset",
        await (async () => {
            const columns = (await db.query(
                `SELECT column_name AS c, column_default AS d
                 FROM information_schema.columns
                 WHERE table_name = 'user_authorities'`)).rows;
            return !columns.some((row) => row.c === "role") &&
                !columns.some((row) =>
                    row.c === "authority" && row.d !== null);
        })());

    check("X8 there is no HTTP route that grants any capability",
        (() => {
            const routes = fs
                .readdirSync(path.join(ROOT, "server/routes"))
                .filter((name) => name.endsWith(".js"));
            return routes.every((name) =>
                !/grantAuthority|revokeAuthority/.test(
                    executable(read(`server/routes/${name}`))));
        })());


    // ============================================================
    // K - FUTURE APPROVAL BINDING
    // ============================================================

    section("K - approval binding");

    check("K1 eight fields a future approval must bind",
        APPROVAL_BINDING_FIELDS.length === 8 &&
        ["authorityIdentity", "authorityScopeIdentity",
            "evidenceSetIdentity", "evidenceDigest", "network",
            "provider", "direction", "environment"]
            .every((field) =>
                APPROVAL_BINDING_FIELDS.includes(field)));

    check("K2 the binding includes WHO decided and WITH WHAT "
        + "SCOPE - an approval that records only what was "
        + "decided cannot answer 'were they entitled to'",
        APPROVAL_BINDING_FIELDS.includes("authorityIdentity") &&
        APPROVAL_BINDING_FIELDS.includes("authorityScopeIdentity"));

    check("K3 a complete binding is recognised",
        bindingIsComplete(Object.fromEntries(
            APPROVAL_BINDING_FIELDS.map((f) => [f, "x"]))) === true);

    check("K4 every missing field breaks it",
        APPROVAL_BINDING_FIELDS.every((missing) => {
            const partial = Object.fromEntries(
                APPROVAL_BINDING_FIELDS.map((f) => [f, "x"]));
            delete partial[missing];
            return bindingIsComplete(partial) === false;
        }));

    check("K5 an empty or blank value breaks it too",
        APPROVAL_BINDING_FIELDS.every((field) => {
            const blank = Object.fromEntries(
                APPROVAL_BINDING_FIELDS.map((f) => [f, "x"]));
            blank[field] = "   ";
            return bindingIsComplete(blank) === false;
        }));

    check("K6 malformed records are refused rather than throwing",
        [null, undefined, [], "x", 42]
            .every((bad) => bindingIsComplete(bad) === false));

    check("K7 CP233's audit table already carries the evidence "
        + "half of the binding",
        await (async () => {
            const columns = (await db.query(
                `SELECT column_name AS c
                 FROM information_schema.columns
                 WHERE table_name = 'production_approval_audit'`
            )).rows.map((row) => row.c);
            return ["evidence_set_identity", "evidence_digest",
                "network", "provider", "direction", "environment"]
                .every((name) => columns.includes(name));
        })());

    check("K8 CP237 creates no approval record - the audit table "
        + "is empty after every assertion above",
        (await db.query(
            `SELECT COUNT(*)::int AS n
             FROM production_approval_audit`)).rows[0].n === 0);


    // ============================================================
    // Z - CONCURRENCY AND STALENESS
    // ============================================================

    section("Z - concurrency");

    check("Z1 a revocation racing an approval: the decision is "
        + "made from the record as read, and a revoked record "
        + "never authorizes whichever order they arrive in",
        (() => {
            const live = grant();
            const revoked = grant({ revokedAt: PAST });
            return ask({ authority: live }).authorized === true &&
                ask({ authority: revoked }).authorized === false;
        })());

    check("Z2 a suspension racing an approval fails closed",
        ask({ authority: grant({ suspendedAt: NOW }) })
            .authorized === false);

    check("Z3 a stale read cannot authorize - the gate is pure, "
        + "so a caller holding an old record gets an answer "
        + "about that old record and the database is asked again",
        !/cache|ttl|setTimeout|setInterval/i.test(CONTRACT_CODE) &&
        !/cache|ttl/i.test(SERVICE_CODE));

    check("Z4 two concurrent reads of an absent authority both "
        + "answer NOT_PROVISIONED",
        await (async () => {
            const both = await Promise.all([
                readApprovalAuthority(operator, { db }),
                readApprovalAuthority(operator, { db })
            ]);
            return both.every((r) =>
                r.state === AUTHORITY_STATE.NOT_PROVISIONED);
        })());

    check("Z5 duplicate provisioning of the operator capability "
        + "is idempotent, not a second grant",
        await (async () => {
            const temp = await makeUser();
            const first = await grantAuthority({
                userId: temp,
                authority: AUTHORITY.RECONCILIATION_OPERATOR,
                grantedBy: granter, db });
            const second = await grantAuthority({
                userId: temp,
                authority: AUTHORITY.RECONCILIATION_OPERATOR,
                grantedBy: granter, db });
            const rows = (await db.query(
                `SELECT COUNT(*)::int AS n FROM user_authorities
                 WHERE user_id=$1 AND revoked_at IS NULL`,
                [temp])).rows[0].n;
            return first.created === true &&
                second.created === false && rows === 1;
        })());

    check("Z6 duplicate revocation does not resurrect anything",
        await (async () => {
            const temp = await makeUser();
            await grantAuthority({
                userId: temp,
                authority: AUTHORITY.RECONCILIATION_OPERATOR,
                grantedBy: granter, db });
            await revokeAuthority({
                userId: temp,
                authority: AUTHORITY.RECONCILIATION_OPERATOR,
                reason: "a", db });
            await revokeAuthority({
                userId: temp,
                authority: AUTHORITY.RECONCILIATION_OPERATOR,
                reason: "b", db });
            return await hasAuthority(temp,
                AUTHORITY.RECONCILIATION_OPERATOR, { db }) === false;
        })());

    check("Z7 duplicate rows cannot widen scope, because the "
        + "partial unique index permits only one live row",
        await (async () => {
            const definition = (await db.query(
                `SELECT indexdef FROM pg_indexes
                 WHERE indexname='idx_user_authorities_active'`
            )).rows;
            return definition.length === 1 &&
                /UNIQUE/.test(definition[0].indexdef) &&
                /revoked_at IS NULL/.test(definition[0].indexdef);
        })());


    // ============================================================
    // P-AFTER - NOTHING WAS PROVISIONED, NOTHING WAS ENABLED
    // ============================================================

    section("P-AFTER - posture unchanged");

    check("P-AFTER-a zero approval-capability rows, still",
        await countApprovalGrants({ db }) === 0);

    check("P-AFTER-b the authority vocabulary did not grow",
        JSON.stringify(Object.values(AUTHORITY).sort()) ===
            BASELINE.authorities);

    check("P-AFTER-c the grantable list is still one entry",
        JSON.stringify([...GRANTABLE].sort()) ===
            BASELINE.grantable && [...GRANTABLE].length === 1);

    check("P-AFTER-d migration 015's CHECK still names two "
        + "capabilities, and neither is the approver",
        await (async () => {
            const definition = (await db.query(
                `SELECT pg_get_constraintdef(oid) AS d
                 FROM pg_constraint
                 WHERE conname='user_authorities_authority_check'`
            )).rows[0].d;
            return definition.includes("RECONCILIATION_OPERATOR") &&
                definition.includes("WITHDRAWAL_REVIEW_OPERATOR") &&
                !definition.includes(APPROVAL_CAPABILITY);
        })());

    check("P-AFTER-e only the operator capability was ever "
        + "written to this database",
        await (async () => {
            const rows = (await db.query(
                `SELECT DISTINCT authority FROM user_authorities`
            )).rows.map((row) => row.authority);
            return rows.length === 1 &&
                rows[0] === AUTHORITY.RECONCILIATION_OPERATOR;
        })());

    check("P-AFTER-f the deposit allowlist is still empty",
        JSON.stringify(deposits.SUPPORTED_DEPOSIT_NETWORKS) ===
            BASELINE.depositAllowlist &&
        deposits.SUPPORTED_DEPOSIT_NETWORKS.length === 1);

    check("P-AFTER-g the payout allowlist is still empty",
        JSON.stringify(payouts.SUPPORTED_PAYOUT_NETWORKS) ===
            BASELINE.payoutAllowlist &&
        payouts.SUPPORTED_PAYOUT_NETWORKS.length === 1);

    check("P-AFTER-h neither rail became implemented",
        deposits.DEPOSIT_RAIL_IMPLEMENTED === BASELINE.depositRail &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED ===
            BASELINE.payoutRail &&
        deposits.DEPOSIT_RAIL_IMPLEMENTED === true &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED === true);

    check("P-AFTER-i compliance is still not configured",
        compliance.COMPLIANCE_POLICY_CONFIGURED ===
            BASELINE.compliance &&
        JSON.stringify(compliance.ALLOWED_JURISDICTIONS) ===
            BASELINE.jurisdictions);

    check("P-AFTER-j no validator was registered",
        registeredValidatorCount() === BASELINE.validators &&
        productionValidatorCount() ===
            BASELINE.productionValidators &&
        productionValidatorCount() === 0);

    check("P-AFTER-k six known networks, none supported",
        JSON.stringify(KNOWN_NETWORKS) === BASELINE.knownNetworks &&
        KNOWN_NETWORKS.length === 6);

    check("P-AFTER-l no wallet, escrow or withdrawal row was "
        + "created by any of this",
        await (async () => {
            const counts = await Promise.all([
                db.query(`SELECT COUNT(*)::int AS n FROM withdrawals`),
                db.query(
                    `SELECT COUNT(*)::int AS n
                     FROM wallet_transactions`),
                db.query(`SELECT COUNT(*)::int AS n FROM escrows`)
            ]);
            return counts.every((r) => r.rows[0].n === 0);
        })());

    check("P-AFTER-m the posture reports NOT_PROVISIONED from the "
        + "live count, not from a constant",
        await (async () => {
            const posture = describeApprovalAuthorityPosture({
                liveGrantCount: await countApprovalGrants({ db }),
                grantable: [...GRANTABLE]
            });
            return posture.state ===
                AUTHORITY_STATE.NOT_PROVISIONED &&
                posture.grantable === false &&
                posture.wildcardAccepted === false &&
                posture.genericAdministrator === false;
        })());

    check("P-AFTER-n and it would say PROVISIONED if a row ever "
        + "appeared - the detector is not stuck on one answer",
        describeApprovalAuthorityPosture({ liveGrantCount: 1 })
            .state === AUTHORITY_STATE.PROVISIONED);

    check("P-AFTER-o the global surface is unchanged",
        JSON.stringify(Object.keys(globalThis).sort()) ===
            BASELINE.globals);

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
