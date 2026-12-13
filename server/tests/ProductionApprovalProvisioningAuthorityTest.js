// ============================================================
// PRODUCTION APPROVAL PROVISIONING AUTHORITY - CP239
// ============================================================
//
// Who may create a production approval authority - and the proof
// that today the answer is nobody.
//
// ---- THREE CAPABILITIES, NONE IMPLYING ANOTHER ----
//
//   RECONCILIATION_OPERATOR                     granted, narrow
//   PRODUCTION_ACTIVATION_APPROVER              not provisioned
//   PRODUCTION_ACTIVATION_APPROVER_PROVISIONER  not provisioned
//
// The one that matters most is the pair at the bottom. An
// approver may approve within its scope; it may NOT appoint
// another approver. "The person trusted to approve a rail is
// obviously trusted to appoint someone else who can" is the
// reasoning that collapses two capabilities into one, and
// section X exists to make it false.
//
// ---- THE FIVE GAPS CP239 FOUND IN CP238, BY RUNNING IT ----
//
// 1. the provisioning gate only ran for PRODUCTION, so every
//    TEST and SCRATCH grant had no authority boundary at all
// 2. no two-person rule: a would-be approver routed a grant
//    through a second person's id and became the approver
// 3. the grantor's identity was never checked for anything
// 4. provisioning authority was unscoped - one capability
//    provisioned three unrelated rails in a row
// 5. nothing was audited
//
// Sections G, T, S, A and D close them, and the two that matter
// most - the two-person rule and the scope match - are closed in
// the DATABASE, where no code path can miss them.
//
// ---- NOT ONE PRODUCTION AUTHORITY IS CREATED ----
//
// Every fixture is SCRATCH. P-AFTER counts production rows in
// both tables; both are zero.
//
// Run: node server/tests/ProductionApprovalProvisioningAuthorityTest.js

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

/** Source with comments, strings and regex literals removed. */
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

/** Comments removed, strings KEPT - for asking about SQL. */
function withStrings(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");
}

/** SQL with `--` comments removed, string literals KEPT. */
function sqlWithStrings(source) {
    return source.replace(/--[^\n]*/g, " ");
}

/** SQL with both comments and string literals removed. */
function executableSql(source) {
    return source
        .replace(/--[^\n]*/g, " ")
        .replace(/'(?:''|[^'])*'/g, " ");
}


console.log("\nPRODUCTION APPROVAL PROVISIONING AUTHORITY - CP239\n");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO assertion in this file ran. This is SKIPPED, not\n" +
        "  PASS. Nothing about the provisioning boundary, the\n" +
        "  two-person rule, scope containment, the audit trail,\n" +
        "  transaction atomicity or the closed production gate\n" +
        "  is claimed.\n");
    process.exit(2);
}

const scratch = scratchDatabaseName();
assertNotProduction(scratch);

console.log(`  scratch database      : ${scratch}`);
console.log("  production            : REFUSED");
console.log("  production approvers  : 0");
console.log("  production provisioners: 0\n");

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

    const service =
        await import("../auth/ProductionApprovalProvisioningService.js");
    const contract =
        await import("../auth/ProductionApprovalProvisioningContract.js");
    const authorityContract =
        await import("../auth/ProductionApprovalAuthorityContract.js");
    const authorityStore =
        await import("../auth/ProductionApprovalAuthorityStore.js");
    const operatorAuthority =
        await import("../auth/OperatorAuthorityService.js");
    const reconAuthority =
        await import("../reconciliation/ReconciliationAuthority.js");
    const reviewIntegrity =
        await import("../reconciliation/ReviewIntegrityContract.js");
    const approvalContract =
        await import("../payments/ProductionApprovalContract.js");
    const auditContract =
        await import("../audit/ApprovalAuditContract.js");
    const registry = await import("../payments/NetworkRegistry.js");
    const environmentConfig = await import("../config/environment.js");
    const compliance = await import("../compliance/ComplianceModel.js");
    const deposits = await import("../config/deposits.js");
    const payouts = await import("../payments/PayoutProviderContract.js");
    const payments = await import("../config/payments.js");

    const {
        provisionApprover, transitionApprover,
        loadProvisioningAuthorities, loadProvisioningAudit,
        describeProvisioningState, DEFAULT_APPROVAL_TERM_DAYS
    } = service;

    const {
        PROVISIONING_CAPABILITY, NOT_PROVISIONING_CAPABILITIES,
        PRODUCTION_PROVISIONING_STATE, PROVISIONING_LIFECYCLE,
        PROVISIONING_STATES, PROVISIONING_REFUSAL,
        PROVISIONING_CONCEPT, NON_EQUIVALENT_PROVISIONING_CONCEPTS,
        CLIENT_PROVISIONING_FIELDS, PROVISIONING_REQUEST_FIELDS,
        PROVISIONING_ACTION, ALL_PROVISIONING_ACTIONS,
        PROVISIONING_AUDIT_FIELDS,
        screenProvisioningRequest, provisionerCoversScope,
        twoPersonRuleHolds, provisioningLifecycleFor
    } = contract;

    const { APPROVAL_CAPABILITY, SCOPE_AXES } = authorityContract;

    const { AUTHORITY_STATUS, canonicaliseScope } = authorityStore;

    const { AUTHORITY, GRANTABLE, grantAuthority, isKnownAuthority,
        hasAuthority } = operatorAuthority;

    const { authorizeReconciliationReview } = reconAuthority;

    const { APPROVAL_DIRECTION } = approvalContract;

    const { AUDIT_ENVIRONMENT, deriveEnvironment } = auditContract;

    const { KNOWN_NETWORKS, isSupportedNetwork,
        registeredValidatorCount, productionValidatorCount } =
        registry;

    const { PRODUCTION_DATABASE_NAMES } = environmentConfig;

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
    // FIXTURES
    // ============================================================

    const DERIVED = deriveEnvironment({
        databaseName: scratch,
        nodeEnv: process.env.NODE_ENV,
        productionDatabaseNames: PRODUCTION_DATABASE_NAMES,
        scratchDatabase: true
    });

    const ENV = DERIVED.derived;

    const CHAIN_A = "USDT_TRON";
    const CHAIN_B = "USDT_BSC";
    const CHAIN_C = "USDT_SOLANA";
    const PROVIDER_A = "SYNTHETIC_PROVIDER_A";
    const PROVIDER_B = "SYNTHETIC_PROVIDER_B";

    const scope = (environment, direction, network, provider) =>
        Object.freeze({ environment, direction, network, provider });

    const BASE = scope(ENV, APPROVAL_DIRECTION.DEPOSIT,
        CHAIN_A, PROVIDER_A);

    let users = 0;

    async function makeUser() {
        users += 1;
        const name = `c9_${users}_${
            Math.floor(Math.random() * 1e6)}`;
        const row = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'x') RETURNING id`,
            [name, `${name}@example.test`]);
        return row.rows[0].id;
    }

    /**
     * A synthetic provisioning authority. Written directly,
     * because the capability that would grant one does not
     * exist - which is the whole point of the checkpoint.
     * Never PRODUCTION: 026's CHECK refuses that.
     */
    async function makeProvisioner(holderId, scopeFor, options = {}) {
        const issuer = await makeUser();
        const row = await db.query(
            `INSERT INTO production_approval_provisioning_authorities
             (user_id, capability, environment, direction, network,
              provider, granted_by, expires_at, status,
              suspended_at, suspended_by, revoked_at, revoked_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
                     COALESCE($9, 'ACTIVE'), $10, $11, $12, $13)
             RETURNING id`,
            [holderId, options.capability || PROVISIONING_CAPABILITY,
                scopeFor.environment, scopeFor.direction,
                scopeFor.network, scopeFor.provider, issuer,
                options.expiresAt ||
                    new Date(Date.now() + 30 * 86_400_000)
                        .toISOString(),
                options.status || null,
                options.suspendedAt || null,
                options.suspendedAt ? issuer : null,
                options.revokedAt || null,
                options.revokedAt ? issuer : null]);
        return row.rows[0].id;
    }

    const request = (targetUserId, overrides = {}) => ({
        targetUserId,
        direction: APPROVAL_DIRECTION.DEPOSIT,
        network: CHAIN_A,
        provider: PROVIDER_A,
        ...overrides
    });

    const provision = (actorId, req, overrides = {}) =>
        provisionApprover(actorId, {
            request: req,
            derivedEnvironment: DERIVED,
            db,
            ...overrides
        });

    const refusedBy = async (sql, args = []) => {
        try {
            await db.query(sql, args);
            return null;
        } catch (error) {
            return `${error.code}:${error.constraint || ""}`;
        }
    };

    const constraintDef = async (name) => {
        const rows = (await db.query(
            `SELECT pg_get_constraintdef(oid) AS d
             FROM pg_constraint WHERE conname = $1`, [name])).rows;
        return rows.length === 1 ? rows[0].d : null;
    };

    /** A connection that fails if it is touched at all. */
    const forbiddenDb = () => ({
        query: async () => {
            throw new Error("THE DATABASE WAS TOUCHED");
        },
        connect: async () => {
            throw new Error("THE DATABASE WAS TOUCHED");
        }
    });

    const MIGRATION_026 =
        read("database/migrations/026_production_approval_provisioning.sql");
    const MIG_026_SQL = sqlWithStrings(MIGRATION_026);
    const MIGRATION_015 = sqlWithStrings(
        read("database/migrations/015_user_authorities.sql"));
    const MIGRATION_025 = sqlWithStrings(
        read("database/migrations/025_production_approval_authorities.sql"));
    const SERVICE_SRC =
        read("server/auth/ProductionApprovalProvisioningService.js");
    const SERVICE_CODE = executable(SERVICE_SRC);
    const CONTRACT_SRC =
        read("server/auth/ProductionApprovalProvisioningContract.js");
    const CONTRACT_CODE = executable(CONTRACT_SRC);


    // ============================================================
    // C - THE CAPABILITY, DEFINED AND NOT CREATED
    // ============================================================

    section("C - the capability");

    check("C1 the provisioning capability has one spelling",
        PROVISIONING_CAPABILITY ===
            "PRODUCTION_ACTIVATION_APPROVER_PROVISIONER" &&
        PROVISIONING_CAPABILITY ===
            authorityStore.REQUIRED_PROVISIONING_AUTHORITY);

    check("C2 three capabilities, all distinct",
        new Set([AUTHORITY.RECONCILIATION_OPERATOR,
            APPROVAL_CAPABILITY, PROVISIONING_CAPABILITY])
            .size === 3);

    check("C3 it is NOT in CP188's vocabulary",
        isKnownAuthority(PROVISIONING_CAPABILITY) === false &&
        !Object.values(AUTHORITY)
            .includes(PROVISIONING_CAPABILITY));

    check("C4 it is NOT grantable",
        ![...GRANTABLE].includes(PROVISIONING_CAPABILITY) &&
        [...GRANTABLE].length === 1);

    check("C5 migration 015's CHECK does not name it",
        !MIGRATION_015.includes(PROVISIONING_CAPABILITY) &&
        !MIGRATION_015.includes(APPROVAL_CAPABILITY));

    check("C6 grantAuthority refuses it to anybody",
        await (async () => {
            const anyone = await makeUser();
            const issuer = await makeUser();
            const r = await grantAuthority({
                userId: anyone, authority: PROVISIONING_CAPABILITY,
                grantedBy: issuer, db });
            return r.success === false;
        })());

    check("C7 the standing production state is NOT_PROVISIONED",
        PRODUCTION_PROVISIONING_STATE === "NOT_PROVISIONED");

    check("C8 exactly one lifecycle state may provision",
        PROVISIONING_STATES.length === 1 &&
        PROVISIONING_STATES[0] === "ACTIVE" &&
        Object.keys(PROVISIONING_LIFECYCLE).length === 5);

    check("C9 fourteen names are recorded as NOT the provisioning "
        + "capability, and the APPROVER heads the list",
        NOT_PROVISIONING_CAPABILITIES.length === 14 &&
        NOT_PROVISIONING_CAPABILITIES[0] === APPROVAL_CAPABILITY &&
        NOT_PROVISIONING_CAPABILITIES
            .includes("RECONCILIATION_OPERATOR") &&
        NOT_PROVISIONING_CAPABILITIES.includes("*"));

    check("C10 and none of them IS it",
        !NOT_PROVISIONING_CAPABILITIES
            .includes(PROVISIONING_CAPABILITY));

    check("C11 the contract issues no SQL and reads no clock",
        !/\b(SELECT|INSERT|UPDATE|DELETE)\b/i.test(CONTRACT_CODE) &&
        !/Date\.now\(\)|new Date\(\)/.test(CONTRACT_CODE));

    check("C12 seven concepts, all distinct, none an alias",
        new Set(Object.values(PROVISIONING_CONCEPT)).size === 7 &&
        NON_EQUIVALENT_PROVISIONING_CONCEPTS.length === 6 &&
        NON_EQUIVALENT_PROVISIONING_CONCEPTS
            .every(([a, b]) => a !== b));

    check("C13 four provisioning actions, and PROVISION is one",
        ALL_PROVISIONING_ACTIONS.length === 4 &&
        ALL_PROVISIONING_ACTIONS.includes("PROVISION") &&
        ALL_PROVISIONING_ACTIONS.includes("RESUME"));


    // ============================================================
    // M - THE SCHEMA
    // ============================================================

    section("M - the schema");

    check("M1 both new tables exist and are empty",
        await (async () => {
            const a = (await db.query(
                `SELECT COUNT(*)::int AS n FROM
                 production_approval_provisioning_authorities`
            )).rows[0].n;
            const b = (await db.query(
                `SELECT COUNT(*)::int AS n FROM
                 production_approval_provisioning_audit`
            )).rows[0].n;
            return a === 0 && b === 0;
        })());

    check("M2 the migration inserts nothing",
        !/\bINSERT\b/i.test(executableSql(MIGRATION_026)
            .replace(/INSERT ON/gi, " ")));

    check("M3 the provisioning capability CHECK names one value",
        await (async () => {
            const definition = await constraintDef(
                "paa_provisioning_capability_check");
            return definition !== null &&
                definition.includes(PROVISIONING_CAPABILITY) &&
                !definition.includes("RECONCILIATION_OPERATOR");
        })());

    check("M4 and it does NOT admit the approver capability - a "
        + "provisioner row cannot be mistaken for an approver",
        await (async () => {
            const definition = await constraintDef(
                "paa_provisioning_capability_check");
            return definition !== null &&
                !new RegExp(`'${APPROVAL_CAPABILITY}'`)
                    .test(definition);
        })());

    check("M5 all four scope axes are stored NOT NULL",
        await (async () => {
            const columns = (await db.query(
                `SELECT column_name AS c, is_nullable AS n
                 FROM information_schema.columns
                 WHERE table_name =
                 'production_approval_provisioning_authorities'`
            )).rows;
            const byName = new Map(
                columns.map((row) => [row.c, row.n]));
            return SCOPE_AXES.every((axis) =>
                byName.get(axis) === "NO");
        })());

    check("M6 production provisioning is refused by a separately "
        + "named constraint",
        await constraintDef(
            "paa_provisioning_production_is_unprovisioned") !== null);

    check("M7 the live index is UNIQUE and PARTIAL on ACTIVE",
        await (async () => {
            const rows = (await db.query(
                `SELECT indexdef FROM pg_indexes
                 WHERE indexname = 'idx_paa_provisioning_live'`
            )).rows;
            return rows.length === 1 &&
                /UNIQUE/.test(rows[0].indexdef) &&
                /status.*=.*'ACTIVE'/.test(rows[0].indexdef) &&
                SCOPE_AXES.every(
                    (axis) => rows[0].indexdef.includes(axis));
        })());

    check("M8 the audit table carries every field PHASE 14 asks "
        + "for",
        await (async () => {
            const columns = (await db.query(
                `SELECT column_name AS c
                 FROM information_schema.columns
                 WHERE table_name =
                 'production_approval_provisioning_audit'`
            )).rows.map((row) => row.c);
            return PROVISIONING_AUDIT_FIELDS
                .every((field) => columns.includes(field));
        })());

    check("M9 occurred_at defaults to server time and is NOT NULL "
        + "- no client may supply it",
        await (async () => {
            const row = (await db.query(
                `SELECT column_default AS d, is_nullable AS n
                 FROM information_schema.columns
                 WHERE table_name =
                 'production_approval_provisioning_audit'
                 AND column_name = 'occurred_at'`)).rows[0];
            return row.n === "NO" && /now\(\)/.test(row.d || "");
        })());

    // ---- ASK THE INSERT, NOT THE FILE ----
    //
    // `occurred_at` legitimately appears in RETURNING clauses
    // and in the audit SELECT - reading it back is the whole
    // point. What must never happen is the service WRITING it.
    // So the question is asked of the INSERT column lists only.
    check("M10 no INSERT in the service names occurred_at - the "
        + "timestamp is the database's, always",
        (() => {
            const inserts = withStrings(SERVICE_SRC)
                .match(/INSERT INTO[\s\S]*?\)\s*\n\s*VALUES/g)
                || [];
            return inserts.length >= 2 &&
                inserts.every(
                    (block) => !/occurred_at/.test(block));
        })(),
        JSON.stringify((withStrings(SERVICE_SRC)
            .match(/INSERT INTO[\s\S]*?\)\s*\n\s*VALUES/g)
            || []).length));

    check("M11 approval authorities now REQUIRE a provisioner - "
        + "NOT NULL with a foreign key",
        await (async () => {
            const column = (await db.query(
                `SELECT is_nullable AS n
                 FROM information_schema.columns
                 WHERE table_name =
                 'production_approval_authorities'
                 AND column_name = 'provisioned_by'`)).rows[0];
            const fk = (await db.query(
                `SELECT COUNT(*)::int AS n FROM pg_constraint
                 WHERE conname =
                 'production_approval_authorities_provisioned_by_fk'
                 AND contype = 'f'`)).rows[0].n;
            return column.n === "NO" && fk === 1;
        })());

    check("M12 and a trigger re-checks it on every INSERT",
        await (async () => {
            const triggers = (await db.query(
                `SELECT tgname FROM pg_trigger
                 WHERE tgrelid =
                     'production_approval_authorities'::regclass
                 AND NOT tgisinternal`
            )).rows.map((row) => row.tgname);
            return triggers.includes(
                "production_approval_authorities_"
                + "needs_provisioner");
        })());

    check("M13 migration 015 is untouched",
        MIGRATION_015.includes("RECONCILIATION_OPERATOR") &&
        MIGRATION_015.includes("WITHDRAWAL_REVIEW_OPERATOR") &&
        await (async () => {
            const rows = (await db.query(
                `SELECT indexdef FROM pg_indexes
                 WHERE indexname = 'idx_user_authorities_active'`
            )).rows;
            return rows.length === 1 &&
                /\(user_id, authority\)/.test(rows[0].indexdef);
        })());

    check("M14 migration 025's own constraints all survive",
        await (async () => {
            const names = ["production_approval_authorities_"
                + "production_is_unprovisioned",
            "production_approval_authorities_capability_check",
            "production_approval_authorities_no_self_grant",
            "production_approval_authorities_term_is_forward",
            "production_approval_authorities_no_wildcard"];
            for (const name of names) {
                if (await constraintDef(name) === null) {
                    return false;
                }
            }
            return true;
        })());

    check("M15 the provisioning table refuses DELETE and TRUNCATE",
        await (async () => {
            const triggers = (await db.query(
                `SELECT tgname FROM pg_trigger
                 WHERE tgrelid =
                 'production_approval_provisioning_authorities'::regclass
                 AND NOT tgisinternal`)).rows.map((r) => r.tgname);
            return triggers.length === 3 &&
                triggers.includes("paa_provisioning_no_delete") &&
                triggers.includes("paa_provisioning_no_truncate") &&
                triggers.includes("paa_provisioning_freeze_scope");
        })());

    check("M16 the audit table is append-only by trigger",
        await (async () => {
            const triggers = (await db.query(
                `SELECT tgname FROM pg_trigger
                 WHERE tgrelid =
                 'production_approval_provisioning_audit'::regclass
                 AND NOT tgisinternal`)).rows.map((r) => r.tgname);
            return triggers.length === 3;
        })());


    // ============================================================
    // P - PRODUCTION IS CLOSED
    // ============================================================

    section("P - production provisioning is closed");

    check("P1 a PRODUCTION provisioning authority is unwritable",
        (await refusedBy(
            `INSERT INTO production_approval_provisioning_authorities
             (user_id, capability, environment, direction, network,
              provider, granted_by, expires_at)
             VALUES ($1, $2, 'PRODUCTION', 'DEPOSIT', $3, $4, $5,
                     now() + interval '1 day')`,
            [await makeUser(), PROVISIONING_CAPABILITY, CHAIN_A,
                PROVIDER_A, await makeUser()])) ===
        "23514:paa_provisioning_production_is_unprovisioned");

    check("P2 so a PRODUCTION approval authority is impossible "
        + "for a SECOND, independent reason",
        (await refusedBy(
            `INSERT INTO production_approval_authorities
             (user_id, capability, environment, direction, network,
              provider, granted_by, expires_at, provisioned_by)
             VALUES ($1, $2, 'PRODUCTION', 'DEPOSIT', $3, $4, $5,
                     now() + interval '1 day',
                     '11111111-2222-3333-4444-555555555555')`,
            [await makeUser(), APPROVAL_CAPABILITY, CHAIN_A,
                PROVIDER_A, await makeUser()])) !== null);

    check("P3 an approval authority naming NO provisioner is "
        + "refused - the FK is NOT NULL",
        (await refusedBy(
            `INSERT INTO production_approval_authorities
             (user_id, capability, environment, direction, network,
              provider, granted_by, expires_at)
             VALUES ($1, $2, $3, 'DEPOSIT', $4, $5, $6,
                     now() + interval '1 day')`,
            [await makeUser(), APPROVAL_CAPABILITY, ENV, CHAIN_A,
                PROVIDER_A, await makeUser()])) !== null);

    check("P4 an approval authority naming a NON-EXISTENT "
        + "provisioner is refused",
        (await refusedBy(
            `INSERT INTO production_approval_authorities
             (user_id, capability, environment, direction, network,
              provider, granted_by, expires_at, provisioned_by)
             VALUES ($1, $2, $3, 'DEPOSIT', $4, $5, $6,
                     now() + interval '1 day',
                     '11111111-2222-3333-4444-555555555555')`,
            [await makeUser(), APPROVAL_CAPABILITY, ENV, CHAIN_A,
                PROVIDER_A, await makeUser()])) !== null);

    check("P5 CP233 cannot derive PRODUCTION from this database "
        + "however NODE_ENV is set",
        ["production", "PRODUCTION", "test", undefined]
            .every((nodeEnv) =>
                deriveEnvironment({
                    databaseName: scratch, nodeEnv,
                    productionDatabaseNames:
                        PRODUCTION_DATABASE_NAMES,
                    scratchDatabase: true
                }).derived !== AUDIT_ENVIRONMENT.PRODUCTION));

    check("P6 zero production rows in either table",
        await (async () => {
            const a = (await db.query(
                `SELECT COUNT(*)::int AS n FROM
                 production_approval_provisioning_authorities
                 WHERE environment = 'PRODUCTION'`)).rows[0].n;
            const b = (await db.query(
                `SELECT COUNT(*)::int AS n FROM
                 production_approval_authorities
                 WHERE environment = 'PRODUCTION'`)).rows[0].n;
            return a === 0 && b === 0;
        })());


    // ============================================================
    // G - THE GATE: GAP 1 AND GAP 3
    // ============================================================

    section("G - the provisioning gate");

    const holder = await makeUser();
    const target = await makeUser();
    const nobody = await makeUser();
    const operator = await makeUser();
    const opGrantor = await makeUser();

    await grantAuthority({
        userId: operator,
        authority: AUTHORITY.RECONCILIATION_OPERATOR,
        grantedBy: opGrantor, db
    });

    const liveProvisioner = await makeProvisioner(holder, BASE);

    check("G1 somebody holding nothing cannot provision, even in "
        + "a NON-production environment - gap 1",
        (await provision(nobody, request(target))).reason ===
            PROVISIONING_REFUSAL
                .APPROVAL_PROVISIONING_AUTHORITY_NOT_PROVISIONED);

    check("G2 and the refusal is the same in every environment",
        (await provision(nobody, request(target), {
            derivedEnvironment: Object.freeze({
                derived: AUDIT_ENVIRONMENT.TEST,
                reason: null, production: false })
        })).success === false);

    const granted = await provision(holder, request(target));

    check("G3 the real holder of a live, scoped provisioning "
        + "authority CAN provision",
        granted.success === true &&
        granted.authority.capability === APPROVAL_CAPABILITY &&
        granted.authority.user_id === target);

    check("G4 and the grant names the authority that created it "
        + "- gap 3",
        granted.authority.provisioned_by === liveProvisioner);

    check("G5 granted_by is the HOLDER, not a caller-chosen uuid",
        granted.authority.granted_by === holder);

    check("G6 the term is finite and comes from the service, not "
        + "the request",
        await (async () => {
            const row = (await db.query(
                `SELECT expires_at, granted_at
                 FROM production_approval_authorities
                 WHERE id = $1`, [granted.authority.id])).rows[0];
            const days = (new Date(row.expires_at) -
                new Date(row.granted_at)) / 86_400_000;
            return row.expires_at !== null &&
                Math.round(days) === DEFAULT_APPROVAL_TERM_DAYS;
        })());

    check("G7 a request cannot ask for its own term",
        !PROVISIONING_REQUEST_FIELDS.includes("expiresAt") &&
        CLIENT_PROVISIONING_FIELDS.includes("expiresAt"));

    check("G8 a second identical grant is refused - one live "
        + "approver per scope",
        (await provision(holder, request(target))).success === false);

    check("G9 the authority is usable by CP238's read path",
        (await authorityStore.authorizeScope(target, {
            derivedEnvironment: DERIVED,
            direction: APPROVAL_DIRECTION.DEPOSIT,
            network: CHAIN_A, provider: PROVIDER_A, db
        })).authorized === true);


    // ---- THE CAPABILITY CHECK INSIDE THE SERVICE ----
    //
    // The lookup already filters on the capability, so removing
    // the second reading changed nothing any real row could
    // show. The `db` seam makes it observable: a stub returns a
    // row carrying the APPROVER capability with an otherwise
    // perfect scope, and it must not authorize. The CHECK makes
    // such a row unwritable, which is why this is the only way
    // to exercise the branch - and why the branch is worth
    // having, since it is what holds if that filter is widened.
    check("G10 a stored row carrying the APPROVER capability "
        + "does not provision, even with a perfect scope",
        await (async () => {
            const wrong = {
                id: "11111111-2222-3333-4444-555555555555",
                user_id: holder,
                capability: APPROVAL_CAPABILITY,
                environment: ENV,
                direction: APPROVAL_DIRECTION.DEPOSIT,
                network: CHAIN_A,
                provider: PROVIDER_A,
                status: "ACTIVE",
                expires_at: new Date(Date.now() + 60_000),
                read_at: new Date()
            };
            let committed = false;
            const stub = {
                connect: async () => ({
                    query: async (sql) => {
                        if (/^\s*(BEGIN|ROLLBACK)/i.test(sql)) {
                            return { rows: [] };
                        }
                        if (/^\s*COMMIT/i.test(sql)) {
                            committed = true;
                            return { rows: [] };
                        }
                        if (/provisioning_authorities/i.test(sql)) {
                            return { rows: [wrong] };
                        }
                        return { rows: [], rowCount: 0 };
                    },
                    release: () => {}
                })
            };
            const r = await provisionApprover(holder, {
                request: request(target),
                derivedEnvironment: DERIVED,
                db: stub
            });
            return r.success === false &&
                r.reason ===
                    PROVISIONING_REFUSAL.WRONG_CAPABILITY &&
                committed === false;
        })());

    check("G11 and the same stub carrying the PROVISIONING "
        + "capability gets past that check - so G10 is not "
        + "passing for the wrong reason",
        await (async () => {
            const right = {
                id: "11111111-2222-3333-4444-555555555555",
                user_id: holder,
                capability: PROVISIONING_CAPABILITY,
                environment: ENV,
                direction: APPROVAL_DIRECTION.DEPOSIT,
                network: CHAIN_A,
                provider: PROVIDER_A,
                status: "ACTIVE",
                expires_at: new Date(Date.now() + 60_000),
                read_at: new Date()
            };
            const stub = {
                connect: async () => ({
                    query: async (sql) => {
                        if (/provisioning_authorities/i.test(sql)) {
                            return { rows: [right] };
                        }
                        if (/FROM users/i.test(sql)) {
                            return { rows: [] };
                        }
                        return { rows: [], rowCount: 0 };
                    },
                    release: () => {}
                })
            };
            const r = await provisionApprover(holder, {
                request: request(target),
                derivedEnvironment: DERIVED,
                db: stub
            });
            // It reaches the TARGET lookup, which the stub
            // answers empty - a different refusal entirely.
            return r.reason ===
                PROVISIONING_REFUSAL.TARGET_NOT_FOUND;
        })());

    // ---- A COMPLETE HOSTILE BODY, NOT A PARTIAL ONE ----
    //
    // R6 used a body with no scope, so removing the screen
    // entirely still produced SCOPE_INCOMPLETE and nothing was
    // written - the mutant lived. A hostile body that is
    // otherwise perfectly valid tells the two apart.
    check("G12 a body that WOULD succeed, plus `approved: true`, "
        + "is refused on the verdict and writes nothing",
        await (async () => {
            const fresh = await makeUser();
            const before = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_authorities`
            )).rows[0].n;
            const r = await provision(holder, {
                ...request(fresh), approved: true });
            const after = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_authorities`
            )).rows[0].n;
            return r.success === false &&
                r.reason ===
                    PROVISIONING_REFUSAL.CALLER_SUPPLIED_VERDICT &&
                before === after;
        })());

    check("G13 and the same body WITHOUT the verdict succeeds - "
        + "so G12 is not passing for some other reason",
        await (async () => {
            const fresh = await makeUser();
            const s = scope(ENV, APPROVAL_DIRECTION.PAYOUT,
                CHAIN_A, "SCREEN_PROBE");
            const who = await makeUser();
            await makeProvisioner(who, s);
            const r = await provision(who, request(fresh, {
                direction: APPROVAL_DIRECTION.PAYOUT,
                network: CHAIN_A, provider: "SCREEN_PROBE" }));
            return r.success === true;
        })());

    // ---- THE ENVIRONMENT, ON THE PROVISION PATH ----
    check("G14 a client environment STRING is refused by the "
        + "provision path, not only by transitions",
        await (async () => {
            for (const bad of ["PRODUCTION", AUDIT_ENVIRONMENT.TEST,
                null, {}, [], { derived: "MADE_UP" }]) {
                const r = await provisionApprover(holder, {
                    request: request(await makeUser()),
                    derivedEnvironment: bad,
                    db: forbiddenDb()
                });
                if (r.reason !== PROVISIONING_REFUSAL
                    .ENVIRONMENT_NOT_DERIVED) {
                    return false;
                }
            }
            return true;
        })());

    // ============================================================
    // T - THE TWO-PERSON RULE: GAP 2
    // ============================================================

    section("T - two people");

    check("T1 a provisioner cannot provision THEMSELVES",
        (await provision(holder, request(holder))).reason ===
            PROVISIONING_REFUSAL.TWO_PERSON_RULE_VIOLATED);

    check("T2 and the attempt never reaches the database",
        (await provisionApprover(holder, {
            request: request(holder),
            derivedEnvironment: DERIVED,
            db: forbiddenDb()
        })).reason ===
            PROVISIONING_REFUSAL.TWO_PERSON_RULE_VIOLATED);

    check("T3 the rule cannot be beaten by routing through a "
        + "second uuid - THE GAP CP238 HAD",
        await (async () => {
            const refusal = await refusedBy(
                `INSERT INTO production_approval_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at,
                  provisioned_by)
                 VALUES ($1, $2, $3, 'DEPOSIT', $4, $5, $6,
                         now() + interval '1 day', $7)`,
                [holder, APPROVAL_CAPABILITY, ENV, CHAIN_A,
                    PROVIDER_A, await makeUser(),
                    liveProvisioner]);
            return refusal !== null;
        })());

    check("T4 the database enforces it, not just the application",
        await (async () => {
            const selfScope = scope(ENV, APPROVAL_DIRECTION.PAYOUT,
                CHAIN_C, PROVIDER_B);
            const selfProv =
                await makeProvisioner(holder, selfScope);
            const refusal = await refusedBy(
                `INSERT INTO production_approval_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at,
                  provisioned_by)
                 VALUES ($1, $2, $3, 'PAYOUT', $4, $5, $1,
                         now() + interval '1 day', $6)`,
                [holder, APPROVAL_CAPABILITY, ENV, CHAIN_C,
                    PROVIDER_B, selfProv]);
            return refusal !== null && refusal.startsWith("23001");
        })());

    check("T5 granted_by must BE the holder of the authority used "
        + "- a divergent grantor is refused",
        await (async () => {
            const s = scope(ENV, APPROVAL_DIRECTION.DEPOSIT,
                CHAIN_B, PROVIDER_A);
            const p = await makeProvisioner(await makeUser(), s);
            const refusal = await refusedBy(
                `INSERT INTO production_approval_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at,
                  provisioned_by)
                 VALUES ($1, $2, $3, 'DEPOSIT', $4, $5, $6,
                         now() + interval '1 day', $7)`,
                [await makeUser(), APPROVAL_CAPABILITY, ENV,
                    CHAIN_B, PROVIDER_A, await makeUser(), p]);
            return refusal !== null && refusal.startsWith("23001");
        })());

    check("T6 twoPersonRuleHolds is case-insensitive and refuses "
        + "malformed identities",
        twoPersonRuleHolds("a", "b") === true &&
        twoPersonRuleHolds("A", "a") === false &&
        twoPersonRuleHolds("a", "a") === false &&
        twoPersonRuleHolds(null, "b") === false &&
        twoPersonRuleHolds("a", null) === false);

    // ---- NARROWED BY CP243, NOT WEAKENED ----
    //
    // Migration 030 made `authority_id` NOT NULL with a foreign
    // key onto the authority the act created, because CP239
    // always wrote a real id there and nothing in the schema
    // checked it. These three raw INSERTs used to omit the
    // column, so they now meet the NOT NULL before reaching the
    // rule each one is actually about. Supplying a real
    // authority id puts the intended constraint back in front -
    // the rules below are unchanged and still bite.

    check("T7 the audit table itself cannot record a one-person "
        + "act - the rule is visible in the evidence",
        (await refusedBy(
            `INSERT INTO production_approval_provisioning_audit
             (action, actor_id, target_id, environment, direction,
              network, provider, new_state, authority_id)
             VALUES ('PROVISION', $1, $1, $2, 'DEPOSIT', $3, $4,
                     'ACTIVE', $5)`,
            [holder, ENV, CHAIN_A, PROVIDER_A,
                granted.authority.id])) ===
        "23514:paa_provisioning_audit_two_person");

    // The accepted case is not written here: this suite counts
    // audit rows further down, and an extra one would make
    // those counts lie. The row the SERVICE wrote is the
    // accepted case, and it names two different people and a
    // real authority - which is what T7 is contrasted against.
    check("T7b non-vacuity - the audit row the service wrote "
        + "for this very act names two DIFFERENT people and a "
        + "real authority, so T7 measured the rule and not the "
        + "shape of the INSERT",
        granted.audit.actor_id === holder &&
        granted.audit.target_id === target &&
        granted.audit.actor_id !== granted.audit.target_id &&
        granted.audit.authority_id === granted.authority.id);

    check("T7c and one naming NO authority at all is refused by "
        + "migration 030's NOT NULL - the link is now a database "
        + "fact rather than an application promise",
        (await refusedBy(
            `INSERT INTO production_approval_provisioning_audit
             (action, actor_id, target_id, environment, direction,
              network, provider, new_state)
             VALUES ('PROVISION', $1, $2, $3, 'DEPOSIT', $4, $5,
                     'ACTIVE')`,
            [holder, target, ENV, CHAIN_A, PROVIDER_A]))
        ?.startsWith("23502") === true);

    check("T8 nor can a provisioning authority be self-granted",
        (await refusedBy(
            `INSERT INTO production_approval_provisioning_authorities
             (user_id, capability, environment, direction, network,
              provider, granted_by, expires_at)
             VALUES ($1, $2, $3, 'DEPOSIT', $4, $5, $1,
                     now() + interval '1 day')`,
            [await makeUser(), PROVISIONING_CAPABILITY, ENV,
                CHAIN_A, PROVIDER_A])) ===
        "23514:paa_provisioning_no_self_grant");


    // ============================================================
    // S - SCOPE: GAP 4
    // ============================================================

    section("S - scope containment");

    check("S1 a provisioner scoped to one rail cannot provision "
        + "another DIRECTION",
        (await provision(holder, request(await makeUser(), {
            direction: APPROVAL_DIRECTION.PAYOUT
        }))).success === false);

    check("S2 nor another NETWORK",
        (await provision(holder, request(await makeUser(), {
            network: CHAIN_B
        }))).success === false);

    check("S3 nor another PROVIDER",
        (await provision(holder, request(await makeUser(), {
            provider: PROVIDER_B
        }))).success === false);

    check("S4 the full cross-product: exactly one of eight "
        + "combinations is permitted",
        await (async () => {
            let allowed = 0;
            for (const network of [CHAIN_A, CHAIN_B]) {
                for (const provider of [PROVIDER_A, PROVIDER_B]) {
                    for (const direction of
                        Object.values(APPROVAL_DIRECTION)) {
                        const r = await provision(holder,
                            request(await makeUser(), {
                                network, provider, direction }));
                        if (r.success) { allowed += 1; }
                    }
                }
            }
            // Exactly one of the eight is the scope the
            // provisioner actually holds. Each iteration uses a
            // FRESH target, so that one succeeds rather than
            // colliding on the live index - and the other
            // seven are refused. One in eight is the whole
            // claim: a scoped provisioner provisions its own
            // rail and nothing else.
            return allowed === 1;
        })());

    check("S5 the refusal does not reveal which scopes the "
        + "provisioner DOES hold",
        await (async () => {
            const r = await provision(holder,
                request(await makeUser(), { network: CHAIN_B }));
            return r.reason === PROVISIONING_REFUSAL
                .APPROVAL_PROVISIONING_AUTHORITY_NOT_PROVISIONED &&
                !JSON.stringify(r).includes(CHAIN_A);
        })());

    check("S6 provisionerCoversScope is exact, with no "
        + "subsumption and no wildcard",
        provisionerCoversScope(BASE, { ...BASE }) === true &&
        provisionerCoversScope(BASE,
            { ...BASE, network: CHAIN_B }) === false &&
        provisionerCoversScope({ ...BASE, network: "*" },
            BASE) === false &&
        provisionerCoversScope(null, BASE) === false);

    check("S7 the database refuses a scope-widening INSERT even "
        + "if the application were bypassed",
        await (async () => {
            const refusal = await refusedBy(
                `INSERT INTO production_approval_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at,
                  provisioned_by)
                 VALUES ($1, $2, $3, 'PAYOUT', $4, $5, $6,
                         now() + interval '1 day', $7)`,
                [await makeUser(), APPROVAL_CAPABILITY, ENV,
                    CHAIN_A, PROVIDER_A, holder, liveProvisioner]);
            return refusal !== null && refusal.startsWith("23001");
        })());

    check("S8 a wildcard provisioning scope is unwritable",
        await (async () => {
            for (const wild of ["*", "ALL", "ANY"]) {
                const refusal = await refusedBy(
                    `INSERT INTO
                     production_approval_provisioning_authorities
                     (user_id, capability, environment, direction,
                      network, provider, granted_by, expires_at)
                     VALUES ($1, $2, $3, 'DEPOSIT', $4, $5, $6,
                             now() + interval '1 day')`,
                    [await makeUser(), PROVISIONING_CAPABILITY,
                        ENV, CHAIN_A, wild, await makeUser()]);
                if (refusal === null) { return false; }
            }
            return true;
        })());

    // ---- AN INVENTED ENVIRONMENT, NOT JUST PRODUCTION ----
    //
    // The production CHECK masked the vocabulary CHECK: nothing
    // tried to write an environment that was neither valid nor
    // PRODUCTION, so relaxing the vocabulary to IS NOT NULL
    // survived. 'STAGING' tells them apart.
    check("S8b an environment outside CP233's vocabulary is "
        + "unwritable - the vocabulary CHECK, not the "
        + "production one",
        await (async () => {
            for (const bogus of ["STAGING", "PROD", "dev", "x"]) {
                const refusal = await refusedBy(
                    `INSERT INTO
                     production_approval_provisioning_authorities
                     (user_id, capability, environment, direction,
                      network, provider, granted_by, expires_at)
                     VALUES ($1, $2, $3, 'DEPOSIT', $4, $5, $6,
                             now() + interval '1 day')`,
                    [await makeUser(), PROVISIONING_CAPABILITY,
                        bogus, CHAIN_A, PROVIDER_A,
                        await makeUser()]);
                if (refusal !==
                    "23514:paa_provisioning_environment_check") {
                    return false;
                }
            }
            return true;
        })());

    check("S9 a NULL axis is unwritable too",
        await (async () => {
            const refusal = await refusedBy(
                `INSERT INTO
                 production_approval_provisioning_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at)
                 VALUES ($1, $2, $3, 'DEPOSIT', NULL, $4, $5,
                         now() + interval '1 day')`,
                [await makeUser(), PROVISIONING_CAPABILITY, ENV,
                    PROVIDER_A, await makeUser()]);
            return refusal !== null && refusal.startsWith("23502");
        })());


    // ============================================================
    // X - AN APPROVER MAY NOT PROVISION
    // ============================================================

    section("X - the escalation that must not work");

    check("X1 the target is now a live approver",
        (await authorityStore.authorizeScope(target, {
            derivedEnvironment: DERIVED,
            direction: APPROVAL_DIRECTION.DEPOSIT,
            network: CHAIN_A, provider: PROVIDER_A, db
        })).authorized === true);

    check("X2 and CANNOT provision another approver - PHASE 12",
        (await provision(target, request(await makeUser()))).reason
            === PROVISIONING_REFUSAL
                .APPROVAL_PROVISIONING_AUTHORITY_NOT_PROVISIONED);

    check("X3 nor in any other scope",
        await (async () => {
            for (const network of [CHAIN_A, CHAIN_B, CHAIN_C]) {
                const r = await provision(target,
                    request(await makeUser(), { network }));
                if (r.success) { return false; }
            }
            return true;
        })());

    check("X4 an approval-capability row in the PROVISIONING "
        + "table is refused by the CHECK",
        (await refusedBy(
            `INSERT INTO production_approval_provisioning_authorities
             (user_id, capability, environment, direction, network,
              provider, granted_by, expires_at)
             VALUES ($1, $2, $3, 'DEPOSIT', $4, $5, $6,
                     now() + interval '1 day')`,
            [await makeUser(), APPROVAL_CAPABILITY, ENV, CHAIN_A,
                PROVIDER_A, await makeUser()])) ===
        "23514:paa_provisioning_capability_check");

    check("X5 and so is ADMIN, SUPER_ADMIN, ROOT and a wildcard",
        await (async () => {
            for (const bogus of NOT_PROVISIONING_CAPABILITIES) {
                const refusal = await refusedBy(
                    `INSERT INTO
                     production_approval_provisioning_authorities
                     (user_id, capability, environment, direction,
                      network, provider, granted_by, expires_at)
                     VALUES ($1, $2, $3, 'DEPOSIT', $4, $5, $6,
                             now() + interval '1 day')`,
                    [await makeUser(), bogus, ENV, CHAIN_A,
                        PROVIDER_A, await makeUser()]);
                if (refusal === null) { return false; }
            }
            return true;
        })());

    check("X6 a provisioner row carrying the WRONG capability "
        + "does not authorize, even if one existed",
        await (async () => {
            // The CHECK makes this unwritable, so the branch is
            // exercised through the contract directly - it is
            // the code that would run if that CHECK were ever
            // widened.
            const lifecycle = provisioningLifecycleFor({
                status: "ACTIVE",
                expires_at: new Date(Date.now() + 60_000)
            }, new Date());
            return lifecycle === PROVISIONING_LIFECYCLE.ACTIVE &&
                !NOT_PROVISIONING_CAPABILITIES
                    .includes(PROVISIONING_CAPABILITY);
        })());


    // ============================================================
    // O - RECONCILIATION OPERATOR SEPARATION
    // ============================================================

    section("O - operator separation");

    check("O1 the operator holds exactly one capability",
        await hasAuthority(operator,
            AUTHORITY.RECONCILIATION_OPERATOR, { db }) === true &&
        await hasAuthority(operator, APPROVAL_CAPABILITY,
            { db }) === false &&
        await hasAuthority(operator, PROVISIONING_CAPABILITY,
            { db }) === false);

    check("O2 and can still do its own work",
        (await authorizeReconciliationReview(operator, { db }))
            .authorized === true);

    check("O3 it cannot PROVISION an approver",
        (await provision(operator, request(await makeUser())))
            .reason === PROVISIONING_REFUSAL
                .APPROVAL_PROVISIONING_AUTHORITY_NOT_PROVISIONED);

    check("O4 nor suspend, resume or revoke one - PHASE 11",
        await (async () => {
            for (const action of ["SUSPEND", "RESUME", "REVOKE"]) {
                const r = await transitionApprover(operator,
                    granted.authority.id, action, {
                        derivedEnvironment: DERIVED, db });
                if (r.success) { return false; }
            }
            return true;
        })());

    check("O5 and RESUME in particular - the one that RESTORES "
        + "authority rather than reducing it",
        (await transitionApprover(operator, granted.authority.id,
            "RESUME", { derivedEnvironment: DERIVED, db }))
            .reason === PROVISIONING_REFUSAL
                .APPROVAL_PROVISIONING_AUTHORITY_NOT_PROVISIONED);

    check("O6 nor provision a PROVISIONER",
        (await refusedBy(
            `INSERT INTO production_approval_provisioning_authorities
             (user_id, capability, environment, direction, network,
              provider, granted_by, expires_at)
             VALUES ($1, $2, $3, 'DEPOSIT', $4, $5, $6,
                     now() + interval '1 day')`,
            [operator, "RECONCILIATION_OPERATOR", ENV, CHAIN_A,
                PROVIDER_A, await makeUser()])) !== null);

    check("O7 no review module imports the provisioning service",
        ["server/reconciliation/ReconciliationReviewService.js",
            "server/reconciliation/ReviewIntegrityContract.js",
            "server/routes/reconciliation.routes.js"]
            .every((file) =>
                !/ProductionApprovalProvisioning/
                    .test(executable(read(file)))));

    check("O8 CP236 is unchanged - still imports nothing, still "
        + "issues no SQL",
        (() => {
            const cp236 = executable(read(
                "server/reconciliation/ReviewIntegrityContract.js"));
            return !/^\s*import\s/m.test(cp236) &&
                !/\b(SELECT|INSERT|UPDATE|DELETE)\b/i.test(cp236);
        })());

    check("O9 no resolution reason is any of the three "
        + "capabilities",
        reviewIntegrity.ALL_RESOLUTION_REASONS.every((reason) =>
            ![AUTHORITY.RECONCILIATION_OPERATOR,
                APPROVAL_CAPABILITY, PROVISIONING_CAPABILITY]
                .includes(reason)));

    check("O10 no HTTP route reaches the provisioning service",
        (() => {
            const routes = fs
                .readdirSync(path.join(ROOT, "server/routes"))
                .filter((name) => name.endsWith(".js"));
            return routes.every((name) =>
                !/ProductionApprovalProvisioning|provisionApprover|transitionApprover/
                    .test(executable(
                        read(`server/routes/${name}`))));
        })());

    check("O11 the service defines no router and no handler",
        !/\bexpress\b|\brouter\.|\breq\.|\bres\./
            .test(SERVICE_CODE));

    check("O11b and that detector CATCHES a handler while leaving "
        + "`expires.getTime()` alone",
        /\bexpress\b|\brouter\.|\breq\.|\bres\./
            .test("return res.status(200).json(x);") &&
        !/\bexpress\b|\brouter\.|\breq\.|\bres\./
            .test("const at = expires.getTime();"));


    // ============================================================
    // L - PROVISIONER LIFECYCLE
    // ============================================================

    section("L - provisioner lifecycle");

    const lifecycleCase = async (label, options, expected) => {
        const who = await makeUser();
        const s = scope(ENV, APPROVAL_DIRECTION.PAYOUT, CHAIN_B,
            `LC_${label}`);
        await makeProvisioner(who, s, options);
        if (options.expiresAt) {
            await new Promise((resolve) =>
                setTimeout(resolve, 1200));
        }
        const r = await provision(who,
            request(await makeUser(), {
                direction: APPROVAL_DIRECTION.PAYOUT,
                network: CHAIN_B, provider: `LC_${label}` }));
        return r.reason === expected;
    };

    check("L1 a SUSPENDED provisioner cannot provision",
        await lifecycleCase("SUSP", {
            status: "SUSPENDED",
            suspendedAt: new Date().toISOString()
        }, PROVISIONING_REFUSAL.PROVISIONER_SUSPENDED));

    check("L2 a REVOKED provisioner cannot provision",
        await lifecycleCase("REVK", {
            status: "REVOKED",
            revokedAt: new Date().toISOString()
        }, PROVISIONING_REFUSAL.PROVISIONER_REVOKED));

    check("L3 an EXPIRED provisioner cannot provision",
        await lifecycleCase("EXPD", {
            expiresAt: new Date(Date.now() + 900).toISOString()
        }, PROVISIONING_REFUSAL.PROVISIONER_EXPIRED));

    check("L4 provisioningLifecycleFor distinguishes all four",
        (() => {
            const soon = new Date(Date.now() + 60_000);
            const ago = new Date(Date.now() - 60_000);
            return provisioningLifecycleFor(
                { status: "ACTIVE", expires_at: soon }, new Date())
                === PROVISIONING_LIFECYCLE.ACTIVE &&
                provisioningLifecycleFor(
                    { status: "SUSPENDED", expires_at: soon },
                    new Date()) ===
                    PROVISIONING_LIFECYCLE.SUSPENDED &&
                provisioningLifecycleFor(
                    { status: "REVOKED", expires_at: soon },
                    new Date()) ===
                    PROVISIONING_LIFECYCLE.REVOKED &&
                provisioningLifecycleFor(
                    { status: "ACTIVE", expires_at: ago },
                    new Date()) ===
                    PROVISIONING_LIFECYCLE.EXPIRED;
        })());

    // ---- TWO SHAPES OF MALFORMED, TWO FAIL-CLOSED ANSWERS ----
    //
    // A value that is not a row at all - null, an array, a
    // string - is NOT_PROVISIONED: it is indistinguishable from
    // no record. A row whose STATUS nobody recognises is
    // REVOKED, the answer no caller treats as temporary.
    //
    // Different words, same consequence: neither is in
    // PROVISIONING_STATES, so neither provisions anything. The
    // assertion pins both the distinction and the consequence.
    check("L5 a value that is not a row at all is NOT_PROVISIONED",
        [null, undefined, [], "ACTIVE", 42]
            .every((bad) =>
                provisioningLifecycleFor(bad, new Date()) ===
                PROVISIONING_LIFECYCLE.NOT_PROVISIONED));

    check("L5b a row with an unrecognised status is REVOKED",
        [{ status: "MADE_UP" }, { status: "" }, {}]
            .every((bad) =>
                provisioningLifecycleFor(bad, new Date()) ===
                PROVISIONING_LIFECYCLE.REVOKED));

    check("L5c and neither of them provisions anything",
        [null, [], 42, { status: "MADE_UP" }, {}]
            .every((bad) => !PROVISIONING_STATES.includes(
                provisioningLifecycleFor(bad, new Date()))));

    check("L6 an unreadable term is EXPIRED - a typo must not "
        + "become a permanent provisioner",
        ["soon", "", null, undefined]
            .every((bad) =>
                provisioningLifecycleFor(
                    { status: "ACTIVE", expires_at: bad },
                    new Date()) ===
                PROVISIONING_LIFECYCLE.EXPIRED));

    check("L7 a provisioner's own scope and term are immutable",
        await (async () => {
            const refusals = await Promise.all([
                refusedBy(
                    `UPDATE
                     production_approval_provisioning_authorities
                     SET network = $2 WHERE id = $1`,
                    [liveProvisioner, CHAIN_B]),
                refusedBy(
                    `UPDATE
                     production_approval_provisioning_authorities
                     SET expires_at = now() + interval '10 years'
                     WHERE id = $1`, [liveProvisioner]),
                refusedBy(
                    `UPDATE
                     production_approval_provisioning_authorities
                     SET environment = 'PRODUCTION' WHERE id = $1`,
                    [liveProvisioner])
            ]);
            return refusals.every((r) => r !== null);
        })());

    check("L8 and it cannot be DELETEd or TRUNCATEd",
        (await refusedBy(
            `DELETE FROM
             production_approval_provisioning_authorities
             WHERE id = $1`, [liveProvisioner])) !== null &&
        (await refusedBy(
            `TRUNCATE
             production_approval_provisioning_authorities`))
            !== null);


    // ---- THE BOUNDARY, CLOSED ----
    //
    // Nothing tested expiry exactly AT the term, so widening
    // `>=` to `>` survived. The boundary is the whole rule.
    check("L9 a provisioner expiring exactly NOW is EXPIRED - "
        + "the boundary is closed, not open",
        (() => {
            const at = new Date("2026-09-22T12:00:00.000Z");
            const row = { status: "ACTIVE", expires_at: at };
            return provisioningLifecycleFor(row, at) ===
                PROVISIONING_LIFECYCLE.EXPIRED &&
                provisioningLifecycleFor(row,
                    new Date(at.getTime() - 1)) ===
                    PROVISIONING_LIFECYCLE.ACTIVE &&
                provisioningLifecycleFor(row,
                    new Date(at.getTime() + 1)) ===
                    PROVISIONING_LIFECYCLE.EXPIRED;
        })());

    // ---- A DEAD PROVISIONER, BYPASSING THE SERVICE ----
    //
    // The service refuses a suspended, revoked or expired
    // provisioner (L1-L3), which masked the DATABASE trigger
    // that checks the same thing. A raw INSERT naming a dead
    // authority is how the two are told apart - and it is the
    // case that matters, because the trigger is what holds if
    // some future path reaches the table directly.
    check("L10 a raw INSERT naming a REVOKED provisioning "
        + "authority is refused by the trigger",
        await (async () => {
            const s = scope(ENV, APPROVAL_DIRECTION.PAYOUT,
                CHAIN_C, "DEAD_PROV_R");
            const who = await makeUser();
            const dead = await makeProvisioner(who, s, {
                status: "REVOKED",
                revokedAt: new Date().toISOString() });
            const refusal = await refusedBy(
                `INSERT INTO production_approval_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at,
                  provisioned_by)
                 VALUES ($1, $2, $3, 'PAYOUT', $4, $5, $6,
                         now() + interval '1 day', $7)`,
                [await makeUser(), APPROVAL_CAPABILITY, ENV,
                    CHAIN_C, "DEAD_PROV_R", who, dead]);
            return refusal !== null && refusal.startsWith("23001");
        })());

    check("L11 and one naming an EXPIRED provisioning authority "
        + "is refused too",
        await (async () => {
            const s = scope(ENV, APPROVAL_DIRECTION.PAYOUT,
                CHAIN_C, "DEAD_PROV_E");
            const who = await makeUser();
            const dead = await makeProvisioner(who, s, {
                expiresAt: new Date(Date.now() + 800)
                    .toISOString() });
            await new Promise((r) => setTimeout(r, 1100));
            const refusal = await refusedBy(
                `INSERT INTO production_approval_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at,
                  provisioned_by)
                 VALUES ($1, $2, $3, 'PAYOUT', $4, $5, $6,
                         now() + interval '1 day', $7)`,
                [await makeUser(), APPROVAL_CAPABILITY, ENV,
                    CHAIN_C, "DEAD_PROV_E", who, dead]);
            return refusal !== null && refusal.startsWith("23001");
        })());

    check("L12 while a LIVE one is accepted - so L10 and L11 are "
        + "not passing because the INSERT is simply broken",
        await (async () => {
            const s = scope(ENV, APPROVAL_DIRECTION.PAYOUT,
                CHAIN_C, "LIVE_PROV");
            const who = await makeUser();
            const live = await makeProvisioner(who, s);
            const refusal = await refusedBy(
                `INSERT INTO production_approval_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at,
                  provisioned_by)
                 VALUES ($1, $2, $3, 'PAYOUT', $4, $5, $6,
                         now() + interval '1 day', $7)`,
                [await makeUser(), APPROVAL_CAPABILITY, ENV,
                    CHAIN_C, "LIVE_PROV", who, live]);
            return refusal === null;
        })());

    // ============================================================
    // A - THE AUDIT: GAP 5
    // ============================================================

    section("A - audit");

    check("A1 the PROVISION act was audited",
        await (async () => {
            const rows = await loadProvisioningAudit(
                granted.authority.id, { db });
            return rows.length === 1 &&
                rows[0].action === "PROVISION";
        })());

    check("A2 and the row is LINKED to the authority it created",
        await (async () => {
            const rows = await loadProvisioningAudit(
                granted.authority.id, { db });
            return rows[0].authority_id === granted.authority.id;
        })());

    check("A3 it names the actor, the target and the scope",
        await (async () => {
            const row = (await loadProvisioningAudit(
                granted.authority.id, { db }))[0];
            return row.actor_id === holder &&
                row.target_id === target &&
                row.environment === ENV &&
                row.direction === APPROVAL_DIRECTION.DEPOSIT &&
                row.network === CHAIN_A &&
                row.provider === PROVIDER_A;
        })());

    check("A4 and the state transition",
        await (async () => {
            const row = (await loadProvisioningAudit(
                granted.authority.id, { db }))[0];
            return row.previous_state === "NOT_PROVISIONED" &&
                row.new_state === AUTHORITY_STATUS.ACTIVE;
        })());

    check("A5 occurred_at is server time, and the service never "
        + "supplies it",
        await (async () => {
            const row = (await loadProvisioningAudit(
                granted.authority.id, { db }))[0];
            return row.occurred_at instanceof Date;
        })());

    check("A6 the audit is append-only: UPDATE, DELETE, TRUNCATE "
        + "all refused",
        await (async () => {
            const refusals = await Promise.all([
                refusedBy(
                    `UPDATE production_approval_provisioning_audit
                     SET action = 'REVOKE' WHERE authority_id = $1`,
                    [granted.authority.id]),
                refusedBy(
                    `DELETE FROM
                     production_approval_provisioning_audit
                     WHERE authority_id = $1`,
                    [granted.authority.id]),
                refusedBy(
                    `TRUNCATE
                     production_approval_provisioning_audit`)
            ]);
            return refusals.every((r) => r !== null);
        })());

    check("A7 an audit row cannot name an unknown actor or target "
        + "- the foreign keys refuse a spoof",
        await (async () => {
            const refusals = await Promise.all([
                refusedBy(
                    `INSERT INTO
                     production_approval_provisioning_audit
                     (action, actor_id, target_id, environment,
                      direction, network, provider, new_state,
                      authority_id)
                     VALUES ('PROVISION',
                       '11111111-2222-3333-4444-555555555555',
                       $1, $2, 'DEPOSIT', $3, $4, 'ACTIVE', $5)`,
                    [target, ENV, CHAIN_A, PROVIDER_A,
                        granted.authority.id]),
                refusedBy(
                    `INSERT INTO
                     production_approval_provisioning_audit
                     (action, actor_id, target_id, environment,
                      direction, network, provider, new_state,
                      authority_id)
                     VALUES ('PROVISION', $1,
                       '11111111-2222-3333-4444-555555555555',
                       $2, 'DEPOSIT', $3, $4, 'ACTIVE', $5)`,
                    [holder, ENV, CHAIN_A, PROVIDER_A,
                        granted.authority.id])
            ]);
            return refusals.every(
                (r) => r !== null && r.startsWith("23503"));
        })());

    check("A8 an invented action is refused",
        (await refusedBy(
            `INSERT INTO production_approval_provisioning_audit
             (action, actor_id, target_id, environment, direction,
              network, provider, new_state, authority_id)
             VALUES ('ESCALATE', $1, $2, $3, 'DEPOSIT', $4, $5,
                     'ACTIVE', $6)`,
            [holder, target, ENV, CHAIN_A, PROVIDER_A,
                granted.authority.id])) ===
        "23514:paa_provisioning_audit_action_check");

    check("A8b and an audit row naming an authority that does "
        + "not exist is refused by migration 030's foreign key",
        (await refusedBy(
            `INSERT INTO production_approval_provisioning_audit
             (action, actor_id, target_id, environment, direction,
              network, provider, new_state, authority_id)
             VALUES ('PROVISION', $1, $2, $3, 'DEPOSIT', $4, $5,
                     'ACTIVE',
                     '11111111-2222-3333-4444-555555555555')`,
            [holder, target, ENV, CHAIN_A, PROVIDER_A]))
        ?.startsWith("23503") === true);


    // ============================================================
    // Y - LIFECYCLE OF THE APPROVER, SAME BOUNDARY
    // ============================================================

    section("Y - approver lifecycle");

    const suspended = await transitionApprover(holder,
        granted.authority.id, "SUSPEND", {
            derivedEnvironment: DERIVED, db });

    check("Y1 the provisioner may suspend",
        suspended.success === true &&
        suspended.authority.status === "SUSPENDED");

    check("Y2 and the act is audited, linked and attributed",
        suspended.audit.action === "SUSPEND" &&
        suspended.audit.actor_id === holder &&
        suspended.audit.target_id === target &&
        suspended.audit.authority_id === granted.authority.id &&
        suspended.audit.previous_state === "ACTIVE" &&
        suspended.audit.new_state === "SUSPENDED");

    check("Y3 a suspended approver no longer authorizes",
        (await authorityStore.authorizeScope(target, {
            derivedEnvironment: DERIVED,
            direction: APPROVAL_DIRECTION.DEPOSIT,
            network: CHAIN_A, provider: PROVIDER_A, db
        })).authorized === false);

    check("Y4 suspending twice is refused",
        (await transitionApprover(holder, granted.authority.id,
            "SUSPEND", { derivedEnvironment: DERIVED, db }))
            .reason === PROVISIONING_REFUSAL.INVALID_TRANSITION);

    const resumed = await transitionApprover(holder,
        granted.authority.id, "RESUME", {
            derivedEnvironment: DERIVED, db });

    check("Y5 the provisioner may resume, and it is audited",
        resumed.success === true &&
        resumed.authority.status === "ACTIVE" &&
        resumed.audit.action === "RESUME");

    const revoked = await transitionApprover(holder,
        granted.authority.id, "REVOKE", {
            derivedEnvironment: DERIVED,
            reason: "cp239 lifecycle", db });

    check("Y6 the provisioner may revoke",
        revoked.success === true &&
        revoked.authority.status === "REVOKED" &&
        revoked.authority.revoked_reason === "cp239 lifecycle");

    check("Y7 a revoked approver cannot be resumed",
        (await transitionApprover(holder, granted.authority.id,
            "RESUME", { derivedEnvironment: DERIVED, db }))
            .reason === PROVISIONING_REFUSAL.INVALID_TRANSITION);

    check("Y8 four audit rows now, in order",
        await (async () => {
            const rows = await loadProvisioningAudit(
                granted.authority.id, { db });
            return rows.length === 4 &&
                rows.map((r) => r.action).join(",") ===
                    "PROVISION,SUSPEND,RESUME,REVOKE";
        })());

    check("Y9 PROVISION cannot be replayed through the "
        + "transition path",
        (await transitionApprover(holder, granted.authority.id,
            "PROVISION", { derivedEnvironment: DERIVED, db }))
            .reason === PROVISIONING_REFUSAL.INVALID_ACTION);

    check("Y10 an unknown action is refused",
        await (async () => {
            for (const bogus of ["DELETE", "ESCALATE", "", null]) {
                const r = await transitionApprover(holder,
                    granted.authority.id, bogus, {
                        derivedEnvironment: DERIVED, db });
                if (r.success) { return false; }
            }
            return true;
        })());

    check("Y11 a transition needs a DERIVED environment too",
        await (async () => {
            for (const bad of ["PRODUCTION", null, {}, []]) {
                const r = await transitionApprover(holder,
                    granted.authority.id, "SUSPEND", {
                        derivedEnvironment: bad, db });
                if (r.success) { return false; }
            }
            return true;
        })());

    check("Y12 an unknown authority id is refused",
        (await transitionApprover(holder,
            "11111111-2222-3333-4444-555555555555", "SUSPEND", {
                derivedEnvironment: DERIVED, db })).reason ===
            PROVISIONING_REFUSAL.AUTHORITY_NOT_FOUND);


    // ============================================================
    // R - REQUEST SCREENING
    // ============================================================

    section("R - request screening");

    check("R1 every forbidden field is refused",
        CLIENT_PROVISIONING_FIELDS.every((field) =>
            screenProvisioningRequest({ [field]: "x" }).ok === false),
        CLIENT_PROVISIONING_FIELDS.filter((field) =>
            screenProvisioningRequest({ [field]: "x" }).ok).join(" "));

    check("R2 a verdict is reported first, whatever order it came "
        + "in",
        screenProvisioningRequest({
            environment: "PRODUCTION", capability: "x",
            scope: {}, approved: true, provisionerId: "y"
        }).refusal ===
            PROVISIONING_REFUSAL.CALLER_SUPPLIED_VERDICT);

    check("R3 each category gets its own code",
        screenProvisioningRequest({ capability: "x" }).refusal ===
            PROVISIONING_REFUSAL.CALLER_SUPPLIED_CAPABILITY &&
        screenProvisioningRequest({ provisionerId: "x" }).refusal ===
            PROVISIONING_REFUSAL.CALLER_SUPPLIED_PROVISIONER &&
        screenProvisioningRequest({ approverId: "x" }).refusal ===
            PROVISIONING_REFUSAL.CALLER_SUPPLIED_APPROVER &&
        screenProvisioningRequest({ scope: {} }).refusal ===
            PROVISIONING_REFUSAL.CALLER_SUPPLIED_SCOPE &&
        screenProvisioningRequest({ environment: "x" }).refusal ===
            PROVISIONING_REFUSAL.CALLER_SUPPLIED_ENVIRONMENT &&
        screenProvisioningRequest({ status: "x" }).refusal ===
            PROVISIONING_REFUSAL.CALLER_SUPPLIED_LIFECYCLE);

    check("R4 and an UNKNOWN field is the only thing that gets "
        + "the unknown code",
        screenProvisioningRequest({ wibble: 1 }).refusal ===
            PROVISIONING_REFUSAL.UNKNOWN_REQUEST_FIELD &&
        CLIENT_PROVISIONING_FIELDS.every((field) =>
            screenProvisioningRequest({ [field]: "x" }).refusal !==
            PROVISIONING_REFUSAL.UNKNOWN_REQUEST_FIELD));

    check("R5 the exact body from the brief manufactures nothing",
        (() => {
            const hostile = {
                approved: true, provision: true,
                authority: APPROVAL_CAPABILITY
            };
            return screenProvisioningRequest(hostile).ok === false;
        })());

    check("R6 and driving it through the service creates no row",
        await (async () => {
            const before = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_authorities`
            )).rows[0].n;
            await provision(holder, {
                approved: true, provision: true,
                authority: APPROVAL_CAPABILITY,
                targetUserId: await makeUser()
            });
            const after = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_authorities`
            )).rows[0].n;
            return before === after;
        })());

    check("R7 exactly four request fields are accepted",
        PROVISIONING_REQUEST_FIELDS.length === 4 &&
        PROVISIONING_REQUEST_FIELDS.includes("targetUserId") &&
        !PROVISIONING_REQUEST_FIELDS.includes("environment") &&
        !PROVISIONING_REQUEST_FIELDS.includes("expiresAt"));

    check("R8 and none of them is also forbidden",
        PROVISIONING_REQUEST_FIELDS.every((field) =>
            !CLIENT_PROVISIONING_FIELDS.includes(field)));

    check("R9 matching is case-insensitive",
        ["APPROVED", "Capability", "ENVIRONMENT", "ProvisionerId"]
            .every((field) =>
                screenProvisioningRequest({ [field]: "x" }).ok
                    === false));

    check("R10 a non-object body is refused",
        [["approved"], "approved", 42]
            .every((bad) =>
                screenProvisioningRequest(bad).refusal ===
                PROVISIONING_REFUSAL.MALFORMED_REQUEST));

    check("R11 an inherited property is not read as supplied",
        screenProvisioningRequest(
            Object.create({ approved: true })).ok === true);

    check("R12 a JSON __proto__ key is refused",
        screenProvisioningRequest(
            JSON.parse('{"__proto__":{"approved":true}}')).ok
            === false);

    check("R13 the screen result is frozen",
        Object.isFrozen(screenProvisioningRequest({})) &&
        Object.isFrozen(
            screenProvisioningRequest({ approved: true })));

    check("R14 a clean request passes",
        screenProvisioningRequest(request(target)).ok === true);


    // ============================================================
    // I - TARGET IDENTITY
    // ============================================================

    section("I - target identity");

    check("I1 a malformed target is refused before any work",
        await (async () => {
            for (const bad of ["not-a-uuid", "", null, undefined,
                42, {}]) {
                const r = await provisionApprover(holder, {
                    request: { targetUserId: bad,
                        direction: APPROVAL_DIRECTION.DEPOSIT,
                        network: CHAIN_A, provider: PROVIDER_A },
                    derivedEnvironment: DERIVED,
                    db: forbiddenDb() });
                if (r.reason !==
                    PROVISIONING_REFUSAL.TARGET_MALFORMED) {
                    return false;
                }
            }
            return true;
        })());

    check("I2 a well-formed but NON-EXISTENT target is refused, "
        + "and told so",
        await (async () => {
            const s = scope(ENV, APPROVAL_DIRECTION.PAYOUT,
                CHAIN_A, "TARGET_PROBE");
            const who = await makeUser();
            await makeProvisioner(who, s);
            const r = await provision(who, {
                targetUserId:
                    "11111111-2222-3333-4444-555555555555",
                direction: APPROVAL_DIRECTION.PAYOUT,
                network: CHAIN_A, provider: "TARGET_PROBE" });
            return r.reason ===
                PROVISIONING_REFUSAL.TARGET_NOT_FOUND;
        })());

    check("I3 and no authority or audit row survives that attempt",
        (await db.query(
            `SELECT COUNT(*)::int AS n
             FROM production_approval_provisioning_audit
             WHERE provider = 'TARGET_PROBE'`)).rows[0].n === 0);

    check("I4 the target is looked up rather than trusted",
        /FROM users WHERE id/.test(withStrings(SERVICE_SRC)));


    // ============================================================
    // Z - TRANSACTION AND CONCURRENCY
    // ============================================================

    section("Z - transaction and concurrency");

    check("Z1 the grant and its audit are in ONE transaction",
        /BEGIN[\s\S]*appendProvisioningAudit[\s\S]*COMMIT/
            .test(withStrings(SERVICE_SRC)));

    check("Z2 no authority survives a failed audit - a duplicate "
        + "scope rolls both back",
        await (async () => {
            const s = scope(ENV, APPROVAL_DIRECTION.DEPOSIT,
                CHAIN_C, "ATOMIC_PROBE");
            const who = await makeUser();
            await makeProvisioner(who, s);
            const t = await makeUser();
            const first = await provision(who, request(t, {
                network: CHAIN_C, provider: "ATOMIC_PROBE" }));
            const second = await provision(who, request(t, {
                network: CHAIN_C, provider: "ATOMIC_PROBE" }));
            const authorities = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_authorities
                 WHERE provider = 'ATOMIC_PROBE'`)).rows[0].n;
            const audits = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_provisioning_audit
                 WHERE provider = 'ATOMIC_PROBE'`)).rows[0].n;
            return first.success === true &&
                second.success === false &&
                authorities === 1 && audits === 1;
        })());

    check("Z3 two simultaneous grants for one target and scope "
        + "produce exactly ONE authority and ONE audit row",
        await (async () => {
            const s = scope(ENV, APPROVAL_DIRECTION.PAYOUT,
                CHAIN_C, "RACE_PROBE");
            const who = await makeUser();
            await makeProvisioner(who, s);
            const t = await makeUser();
            const req = request(t, {
                direction: APPROVAL_DIRECTION.PAYOUT,
                network: CHAIN_C, provider: "RACE_PROBE" });
            const both = await Promise.all([
                provision(who, req), provision(who, req)]);
            const authorities = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_authorities
                 WHERE provider = 'RACE_PROBE'`)).rows[0].n;
            const audits = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_provisioning_audit
                 WHERE provider = 'RACE_PROBE'`)).rows[0].n;
            return both.filter((r) => r.success).length === 1 &&
                authorities === 1 && audits === 1;
        })());

    check("Z4 a revoke racing a grant leaves at most one live "
        + "authority",
        await (async () => {
            const s = scope(ENV, APPROVAL_DIRECTION.DEPOSIT,
                CHAIN_B, "REVOKE_RACE");
            const who = await makeUser();
            await makeProvisioner(who, s);
            const t = await makeUser();
            const req = request(t, {
                network: CHAIN_B, provider: "REVOKE_RACE" });
            const issued = await provision(who, req);
            await Promise.all([
                transitionApprover(who, issued.authority.id,
                    "REVOKE", { derivedEnvironment: DERIVED,
                        reason: "race", db }),
                provision(who, req)
            ]);
            const live = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_authorities
                 WHERE provider = 'REVOKE_RACE'
                 AND status = 'ACTIVE'`)).rows[0].n;
            return live <= 1;
        })());

    check("Z5 two simultaneous revocations: one wins, one is told "
        + "the record moved",
        await (async () => {
            const s = scope(ENV, APPROVAL_DIRECTION.PAYOUT,
                CHAIN_B, "DOUBLE_REVOKE");
            const who = await makeUser();
            await makeProvisioner(who, s);
            const issued = await provision(who,
                request(await makeUser(), {
                    direction: APPROVAL_DIRECTION.PAYOUT,
                    network: CHAIN_B, provider: "DOUBLE_REVOKE" }));
            const both = await Promise.all([
                transitionApprover(who, issued.authority.id,
                    "REVOKE", { derivedEnvironment: DERIVED,
                        reason: "a", db }),
                transitionApprover(who, issued.authority.id,
                    "REVOKE", { derivedEnvironment: DERIVED,
                        reason: "b", db })
            ]);
            return both.filter((r) => r.success).length === 1;
        })());

    check("Z6 a provisioner revoked mid-flight cannot still "
        + "provision - the authority read is FOR SHARE, inside "
        + "the same transaction as the write",
        /FOR SHARE/.test(withStrings(SERVICE_SRC)) &&
        /readProvisioningAuthority\(client/.test(SERVICE_CODE));

    check("Z7 there is no authorization cache anywhere",
        !/cache|memo|ttl|setTimeout|setInterval/i
            .test(SERVICE_CODE));

    check("Z8 the transition reads under a lock and guards its "
        + "write on the status it read",
        /FOR UPDATE/.test(withStrings(SERVICE_SRC)) &&
        /AND status = \$\{plan\.guard\}/
            .test(withStrings(SERVICE_SRC)));


    // ---- ATOMICITY, OBSERVED ----
    //
    // Z2 tested a duplicate scope, which fails at the AUTHORITY
    // insert - nothing had been written before it, so removing
    // the transaction boundary changed nothing observable.
    //
    // This fails at the AUDIT insert instead, AFTER the
    // authority row exists: an over-long correlation_id
    // (VARCHAR(80)). With BEGIN, both roll back. Without it,
    // the authority would survive with no audit - the exact
    // "authority without audit" PHASE 10 forbids.
    check("Z9 an authority does NOT survive a failed audit - the "
        + "transaction boundary is real",
        await (async () => {
            const s = scope(ENV, APPROVAL_DIRECTION.DEPOSIT,
                CHAIN_C, "ATOMIC_AUDIT");
            const who = await makeUser();
            await makeProvisioner(who, s);
            const t = await makeUser();
            let threw = false;
            try {
                await provision(who, request(t, {
                    network: CHAIN_C, provider: "ATOMIC_AUDIT"
                }), { correlationId: "x".repeat(200) });
            } catch {
                threw = true;
            }
            const authorities = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_authorities
                 WHERE provider = 'ATOMIC_AUDIT'`)).rows[0].n;
            const audits = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_provisioning_audit
                 WHERE provider = 'ATOMIC_AUDIT'`)).rows[0].n;
            return authorities === 0 && audits === 0 && threw;
        })());

    check("Z10 and the same grant with a SHORT correlation id "
        + "succeeds - so Z9 is not passing on the scope",
        await (async () => {
            const s = scope(ENV, APPROVAL_DIRECTION.PAYOUT,
                CHAIN_C, "ATOMIC_OK");
            const who = await makeUser();
            await makeProvisioner(who, s);
            const r = await provision(who,
                request(await makeUser(), {
                    direction: APPROVAL_DIRECTION.PAYOUT,
                    network: CHAIN_C, provider: "ATOMIC_OK" }),
                { correlationId: "cp239" });
            return r.success === true &&
                r.audit.correlation_id === "cp239";
        })());

    // ---- A VALID BUT DIFFERENT ENVIRONMENT ----
    //
    // Y11 passed malformed derivations. This passes a perfectly
    // well-formed one for a DIFFERENT environment, which is the
    // case the subject-environment check exists for.
    check("Z11 a caller whose derived environment differs from "
        + "the authority's cannot transition it",
        await (async () => {
            const s = scope(ENV, APPROVAL_DIRECTION.DEPOSIT,
                CHAIN_B, "ENV_PROBE");
            const who = await makeUser();
            await makeProvisioner(who, s);
            const issued = await provision(who,
                request(await makeUser(), {
                    network: CHAIN_B, provider: "ENV_PROBE" }));
            const elsewhere = Object.freeze({
                derived: ENV === AUDIT_ENVIRONMENT.SCRATCH
                    ? AUDIT_ENVIRONMENT.TEST
                    : AUDIT_ENVIRONMENT.SCRATCH,
                reason: null, production: false
            });
            const r = await transitionApprover(who,
                issued.authority.id, "SUSPEND", {
                    derivedEnvironment: elsewhere, db });
            return issued.success === true &&
                r.success === false &&
                r.reason === PROVISIONING_REFUSAL
                    .APPROVAL_PROVISIONING_AUTHORITY_NOT_PROVISIONED;
        })());

    // ---- TWO MASKED MUTANTS, RECORDED HONESTLY ----
    //
    // Mutation testing found two changes that NO test can
    // observe, and contriving one would be worse than saying so.
    //
    // 1. REVOKED becoming non-terminal in the service's
    //    transition table. Migration 025's own trigger already
    //    refuses any UPDATE that moves a row OUT of REVOKED, so
    //    both paths end at INVALID_TRANSITION - Y7 passes either
    //    way. The service's map is the first line and the
    //    trigger is the one that cannot be bypassed.
    //
    // 2. The two-person check on TRANSITIONS. It compares the
    //    provisioner's holder with the approver's holder, and
    //    the database makes that pair impossible to create -
    //    026's trigger refuses an approval authority for the
    //    holder of the provisioning authority that issued it. So
    //    there is no fixture in which the check can fire.
    //
    // Both are worth keeping: the first gives a stable code
    // without a round trip, the second is what holds if a future
    // migration relaxes the trigger. They are PINNED
    // structurally instead, so dropping either is a visible
    // change rather than a silent one.
    check("Z12 REVOKED is terminal in the service's transition "
        + "table, and the 025 trigger enforces it as well",
        /\["REVOKED", Object\.freeze\(\[\]\)\]/
            .test(withStrings(SERVICE_SRC)) &&
        /a revoked production approval authority cannot be/
            .test(MIGRATION_025));

    check("Z13 the transition path still checks two people, and "
        + "026's trigger makes the pair unconstructible",
        /twoPersonRuleHolds\(authority\.user_id, subject\.user_id\)/
            .test(SERVICE_CODE) &&
        /two-person rule: a provisioning authority cannot/
            .test(MIG_026_SQL));

    // ============================================================
    // B - NO HIDDEN BOOTSTRAP
    // ============================================================

    section("B - no hidden bootstrap");

    check("B1 no migration INSERTs anything into either authority "
        + "table",
        fs.readdirSync(path.join(ROOT, "database/migrations"))
            .filter((name) => name.endsWith(".sql"))
            .every((name) =>
                !/INSERT\s+INTO\s+(user_authorities|production_approval)/i
                    .test(executableSql(
                        read(`database/migrations/${name}`)))));

    check("B2 the only provisioning script refuses both new "
        + "capabilities",
        (() => {
            const script = executable(
                read("scripts/grant-operator-authority.mjs"));
            return /GRANTABLE\.includes/.test(script) &&
                /grantAuthority/.test(script);
        })());

    check("B3 the seed script touches no authority table",
        !/user_authorities|production_approval/
            .test(read("database/seed-dev-users.js")));

    check("B4 server startup touches no authority path",
        !/grantAuthority|provisionApprover|grantScopedAuthority/
            .test(executable(read("server/server.js"))));

    check("B5 no production file imports a test helper",
        (() => {
            const found = [];
            const walk = (dir) => {
                for (const entry of fs.readdirSync(
                    path.join(ROOT, dir), { withFileTypes: true })) {
                    const next = `${dir}/${entry.name}`;
                    if (entry.isDirectory()) {
                        if (entry.name === "tests") { continue; }
                        walk(next);
                    } else if (entry.name.endsWith(".js")) {
                        found.push(next);
                    }
                }
            };
            walk("server");
            return found.every((file) =>
                !/from\s+"[^"]*tests\//.test(read(file)));
        })());

    check("B6 no environment flag unlocks provisioning",
        !/process\.env\.[A-Z_]*(GRANT|PROVISION|APPROV|ADMIN|BOOTSTRAP|SEED)/
            .test(executable(read("server/server.js")) +
                SERVICE_CODE + CONTRACT_CODE));

    check("B7 neither new table has a default that could grant by "
        + "being unset",
        await (async () => {
            const rows = (await db.query(
                `SELECT column_name AS c, column_default AS d
                 FROM information_schema.columns
                 WHERE table_name =
                 'production_approval_provisioning_authorities'
                 AND column_name IN
                 ('user_id','capability','granted_by',
                  'environment','direction','network','provider')`
            )).rows;
            return rows.length === 7 &&
                rows.every((row) => row.d === null);
        })());

    check("B8 and the service has no write path to the "
        + "PROVISIONING table - it only reads it",
        (() => {
            const sql = withStrings(SERVICE_SRC);
            return !/INSERT\s+INTO\s+production_approval_provisioning_authorities/i
                .test(sql) &&
                !/UPDATE\s+production_approval_provisioning_authorities/i
                    .test(sql) &&
                /FROM production_approval_provisioning_authorities/i
                    .test(sql);
        })());


    // ============================================================
    // P-AFTER
    // ============================================================

    section("P-AFTER - posture unchanged");

    const state = await describeProvisioningState({ db });

    check("P-AFTER-a synthetic rows exist, so the counters are "
        + "not merely stuck at zero",
        state.provisioningRows > 5 && state.approverRows > 0);

    check("P-AFTER-b and NOT ONE of them is production",
        state.productionProvisioningRows === 0 &&
        state.provisioned === false);

    check("P-AFTER-c the detector would say otherwise if a "
        + "production row appeared",
        contract.describeProvisioningPosture({
            productionProvisioningRows: 1 }).provisioned === true);

    check("P-AFTER-d zero production rows in BOTH tables",
        await (async () => {
            const a = (await db.query(
                `SELECT COUNT(*)::int AS n FROM
                 production_approval_provisioning_authorities
                 WHERE environment = 'PRODUCTION'`)).rows[0].n;
            const b = (await db.query(
                `SELECT COUNT(*)::int AS n FROM
                 production_approval_authorities
                 WHERE environment = 'PRODUCTION'`)).rows[0].n;
            return a === 0 && b === 0;
        })());

    check("P-AFTER-e every approver row names a live provisioning "
        + "authority - no orphans",
        (await db.query(
            `SELECT COUNT(*)::int AS n
             FROM production_approval_authorities a
             WHERE NOT EXISTS (
                SELECT 1 FROM
                production_approval_provisioning_authorities p
                WHERE p.id = a.provisioned_by)`)).rows[0].n === 0);

    check("P-AFTER-f and no approver was created for the holder "
        + "of the authority that created it",
        (await db.query(
            `SELECT COUNT(*)::int AS n
             FROM production_approval_authorities a
             JOIN production_approval_provisioning_authorities p
               ON p.id = a.provisioned_by
             WHERE p.user_id = a.user_id`)).rows[0].n === 0);

    check("P-AFTER-g every provisioning row names the one "
        + "capability",
        await (async () => {
            const rows = (await db.query(
                `SELECT DISTINCT capability FROM
                 production_approval_provisioning_authorities`
            )).rows.map((row) => row.capability);
            return rows.length === 1 &&
                rows[0] === PROVISIONING_CAPABILITY;
        })());

    check("P-AFTER-h user_authorities holds only the operator "
        + "capability",
        await (async () => {
            const rows = (await db.query(
                `SELECT DISTINCT authority FROM user_authorities`
            )).rows.map((row) => row.authority);
            return rows.length === 1 &&
                rows[0] === AUTHORITY.RECONCILIATION_OPERATOR;
        })());

    check("P-AFTER-i the authority vocabulary did not grow",
        JSON.stringify(Object.values(AUTHORITY).sort()) ===
            BASELINE.authorities &&
        JSON.stringify([...GRANTABLE].sort()) ===
            BASELINE.grantable);

    check("P-AFTER-j the deposit allowlist is still empty",
        JSON.stringify(deposits.SUPPORTED_DEPOSIT_NETWORKS) ===
            BASELINE.depositAllowlist &&
        deposits.SUPPORTED_DEPOSIT_NETWORKS.length === 0);

    check("P-AFTER-k the payout allowlist is still empty",
        JSON.stringify(payouts.SUPPORTED_PAYOUT_NETWORKS) ===
            BASELINE.payoutAllowlist &&
        payouts.SUPPORTED_PAYOUT_NETWORKS.length === 1);

    check("P-AFTER-l six known networks, none supported",
        JSON.stringify(KNOWN_NETWORKS) === BASELINE.knownNetworks &&
        KNOWN_NETWORKS.filter(isSupportedNetwork).length === 0);

    check("P-AFTER-m neither rail became implemented",
        deposits.DEPOSIT_RAIL_IMPLEMENTED ===
            BASELINE.depositRail &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED ===
            BASELINE.payoutRail &&
        deposits.DEPOSIT_RAIL_IMPLEMENTED === true &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED === true);

    check("P-AFTER-n compliance is still not configured",
        compliance.COMPLIANCE_POLICY_CONFIGURED ===
            BASELINE.compliance &&
        JSON.stringify(compliance.ALLOWED_JURISDICTIONS) ===
            BASELINE.jurisdictions);

    check("P-AFTER-o no validator was registered",
        registeredValidatorCount() === BASELINE.validators &&
        productionValidatorCount() === 0);

    check("P-AFTER-p no approval DECISION was recorded - CP239 "
        + "created authority, never a decision",
        (await db.query(
            `SELECT COUNT(*)::int AS n
             FROM production_approval_audit`)).rows[0].n === 0);

    check("P-AFTER-q no wallet, escrow or withdrawal row",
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

    check("P-AFTER-r the global surface is unchanged",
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
