// ============================================================
// PRODUCTION APPROVAL AUTHORITY PERSISTENCE - CP238
// ============================================================
//
// CP237 said what `PRODUCTION_ACTIVATION_APPROVER` would mean.
// CP238 makes it durably storable, and proves that storing it
// provisions nobody.
//
// ---- NOT ONE PRODUCTION AUTHORITY IS CREATED ----
//
// Every grant in this file is a synthetic SCRATCH one. A
// PRODUCTION-scoped grant is refused four ways over, and the
// suite asserts each independently:
//
//   1. the application gate, before any work is done
//   2. migration 025's production_is_unprovisioned CHECK
//   3. CP233's derivation, which cannot yield PRODUCTION here
//   4. the provisioning capability, which does not exist
//
// P-AFTER counts the production rows at the end. It is zero.
//
// ---- THE CAPABILITY THAT WOULD GRANT THIS DOES NOT EXIST ----
//
// PRODUCTION_ACTIVATION_APPROVER_PROVISIONER is named so its
// absence is checkable and is granted to nobody. A
// reconciliation operator cannot grant, revoke, suspend or -
// the one that matters most - RESUME a production approval
// authority.
//
// ---- NO REAL PROVIDER APPEARS ----
//
// The network column is constrained to CP229's six KNOWN chains,
// which is not the same as supported: both allowlists are still
// empty and this suite asserts it. The providers are
// SYNTHETIC_PROVIDER_A and _B.
//
// Run: node server/tests/ProductionApprovalAuthorityPersistenceTest.js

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

/** SQL with `--` comments and string literals removed. */
function executableSql(source) {
    return source
        .replace(/--[^\n]*/g, " ")
        .replace(/'(?:''|[^'])*'/g, " ");
}

/**
 * SQL with `--` comments removed but STRING LITERALS KEPT.
 *
 * The mirror of executableSql, and the right tool when the
 * question is "does this migration's CHECK name X" - because in
 * SQL a vocabulary IS a list of string literals, and stripping
 * them removes exactly what is being asked about while leaving
 * the prose that talks about it.
 *
 * A first version of A12 used executableSql and failed on
 * migration 015, whose capability names live in
 * `CHECK (authority IN ('RECONCILIATION_OPERATOR', ...))`.
 */
function sqlWithStrings(source) {
    return source.replace(/--[^\n]*/g, " ");
}


console.log("\nPRODUCTION APPROVAL AUTHORITY PERSISTENCE - CP238\n");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO assertion in this file ran. This is SKIPPED, not\n" +
        "  PASS. Nothing about durable scoped authority, the\n" +
        "  lifecycle state machine, duplicate prevention,\n" +
        "  database-time expiry, tamper resistance or the\n" +
        "  closed production provisioning gate is claimed.\n");
    process.exit(2);
}

const scratch = scratchDatabaseName();
assertNotProduction(scratch);

console.log(`  scratch database        : ${scratch}`);
console.log("  production              : REFUSED");
console.log("  production approvers    : 0");
console.log("  provisioning capability : NOT PROVISIONED\n");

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

    const store =
        await import("../auth/ProductionApprovalAuthorityStore.js");
    const contract =
        await import("../auth/ProductionApprovalAuthorityContract.js");
    const cp237Service =
        await import("../auth/ProductionApprovalAuthorityService.js");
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
        REQUIRED_PROVISIONING_AUTHORITY,
        NOT_PROVISIONING_AUTHORITIES,
        AUTHORITY_STATUS, ALL_AUTHORITY_STATUSES,
        LIFECYCLE, AUTHORIZING_LIFECYCLE, STORE_ERROR,
        canonicaliseScope, lifecycleFor, rowAuthorizes,
        asAuthorityRecord, grantScopedAuthority,
        transitionAuthority, loadAuthorities, authorizeScope,
        describeAuthorityPosture
    } = store;

    const {
        APPROVAL_CAPABILITY, AUTHORITY_STATE, SCOPE_AXES,
        AUTHORITY_REFUSAL, CLIENT_AUTHORITY_FIELDS,
        REQUEST_SUBJECT_FIELDS, screenAuthorityClaim,
        scopeIdentityFor, authorizeScopedApproval
    } = contract;

    const { countApprovalGrants } = cp237Service;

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
    // FIXTURES - SYNTHETIC, SCRATCH, AND NEVER PRODUCTION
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

    const PROVISIONER = Object.freeze([
        REQUIRED_PROVISIONING_AUTHORITY]);

    const scope = (environment, direction, network, provider) =>
        Object.freeze({ environment, direction, network, provider });

    const BASE_SCOPE = scope(ENV, APPROVAL_DIRECTION.DEPOSIT,
        CHAIN_A, PROVIDER_A);

    const future = (ms = 86_400_000) =>
        new Date(Date.now() + ms).toISOString();

    const past = () =>
        new Date(Date.now() - 86_400_000).toISOString();

    let users = 0;

    async function makeUser() {
        users += 1;
        const name = `c8_${users}_${
            Math.floor(Math.random() * 1e6)}`;
        const row = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'x') RETURNING id`,
            [name, `${name}@example.test`]);
        return row.rows[0].id;
    }

    const holder = await makeUser();
    const grantor = await makeUser();
    const operator = await makeUser();
    const stranger = await makeUser();

    await grantAuthority({
        userId: operator,
        authority: AUTHORITY.RECONCILIATION_OPERATOR,
        grantedBy: grantor,
        db
    });

    // ---- CP239: EVERY GRANT NOW NAMES A PROVISIONER ----
    //
    // Migration 026 made `provisioned_by` NOT NULL with a
    // foreign key, and a trigger requires the referenced
    // authority to be live, held by somebody other than the
    // recipient, and scoped to exactly the same four axes.
    //
    // So this suite issues a synthetic PROVISIONING authority
    // per scope it needs, and threads the id through. Written
    // directly rather than through CP239's service, because
    // what this file tests is CP238's PERSISTENCE layer - the
    // service has its own suite.
    //
    // Never PRODUCTION: 026's own CHECK refuses that, and the
    // P-AFTER block counts the rows to prove it.
    const provisioners = new Map();

    async function provisionerFor(scopeFor, grantorId = grantor) {

        // ---- CANONICALISED, LIKE THE GRANT IT AUTHORIZES ----
        //
        // G5 grants ` usdt_tron ` deliberately, to prove an
        // alias collides with the scope it names. The
        // provisioning authority has to be created for the
        // CANONICAL scope, or the trigger sees a mismatch - and
        // the cache has to be keyed canonically too, or two
        // spellings of one scope try to create two provisioning
        // rows and the partial unique index refuses the second.
        const canonical = canonicaliseScope(scopeFor);

        if (!canonical.ok) {
            return null;
        }

        const exact = canonical.scope;

        const key = `${exact.environment}|${exact.direction}|${
            exact.network}|${exact.provider}|${grantorId}`;

        // ---- THE CACHE HOLDS THE PROMISE, NOT THE RESULT ----
        //
        // The Z section grants concurrently on purpose. With a
        // result cache both racers missed, both INSERTed, and
        // the provisioning table's own partial unique index
        // refused the second - a fixture failure masquerading
        // as a finding. Caching the in-flight promise makes the
        // two racers share one provisioning authority, which is
        // what the test means: two grants, ONE provisioner.
        if (provisioners.has(key)) {
            return provisioners.get(key);
        }

        const pending = (async () => {
            const issuer = await makeUser();
            const created = await db.query(
                `INSERT INTO
                 production_approval_provisioning_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at)
                 VALUES ($1,
                    'PRODUCTION_ACTIVATION_APPROVER_PROVISIONER',
                    $2, $3, $4, $5, $6,
                    now() + interval '30 days')
                 RETURNING id`,
                [grantorId, exact.environment, exact.direction,
                    exact.network, exact.provider, issuer]);
            return created.rows[0].id;
        })();

        provisioners.set(key, pending);

        return pending;

    }

    /** Issue a synthetic grant. Never PRODUCTION. */
    const grant = async (overrides = {}) => {
        const scopeFor = overrides.scope || BASE_SCOPE;
        const grantorId = overrides.grantedBy || grantor;
        // The provisioning table has the SAME vocabularies as
        // the approver table, so a deliberately-invalid scope
        // (a wildcard, a bogus network, a made-up environment)
        // cannot be provisioned either. Those cases want no
        // provisioner at all - the grant must be refused on the
        // scope, which is what the test is asking about.
        const UUID =
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

        // canonicaliseScope owns "is this a scope at all" -
        // asking it rather than re-listing the vocabularies
        // keeps one definition, which is the rule the store
        // itself follows. A deliberately-invalid scope gets no
        // provisioner, so the grant is refused on the scope,
        // which is what those tests are asking about.
        const shaped = canonicaliseScope(scopeFor);

        const canBeProvisioned =
            typeof grantorId === "string" && UUID.test(grantorId) &&
            shaped.ok &&
            shaped.scope.environment !== AUDIT_ENVIRONMENT.PRODUCTION;
        return grantScopedAuthority({
            userId: holder,
            grantedBy: grantorId,
            scope: scopeFor,
            expiresAt: future(),
            provisionedBy: canBeProvisioned
                ? await provisionerFor(scopeFor, grantorId)
                : null,
            db,
            ...overrides
        });
    };

    const ask = (overrides = {}) => authorizeScope(holder, {
        derivedEnvironment: DERIVED,
        direction: APPROVAL_DIRECTION.DEPOSIT,
        network: CHAIN_A,
        provider: PROVIDER_A,
        db,
        ...overrides
    });

    const MIGRATION_SRC =
        read("database/migrations/025_production_approval_authorities.sql");
    const MIGRATION_SQL = executableSql(MIGRATION_SRC);
    const STORE_SRC =
        read("server/auth/ProductionApprovalAuthorityStore.js");
    const STORE_CODE = executable(STORE_SRC);
    // Strings KEPT: the capability vocabulary being asked about
    // is a list of SQL string literals. Comments stripped, so a
    // comment mentioning a capability cannot answer for the
    // CHECK - and 015's comments mention neither of CP237's or
    // CP238's names, which A12 and P4 rely on.
    const MIGRATION_015 = sqlWithStrings(
        read("database/migrations/015_user_authorities.sql"));

    const constraintDef = async (name) => {
        const rows = (await db.query(
            `SELECT pg_get_constraintdef(oid) AS d
             FROM pg_constraint WHERE conname = $1`, [name])).rows;
        return rows.length === 1 ? rows[0].d : null;
    };

    /**
     * A connection that returns whatever it is told to.
     *
     * The `db` seam every module in this repository already has.
     * It is not a substitute for the real database - every
     * constraint, index and trigger assertion in this file runs
     * against real PostgreSQL - it is how a branch that the
     * SCHEMA makes unreachable can still be exercised.
     *
     * Three of them are: a row carrying the wrong capability
     * (the CHECK refuses it), a production row (the CHECK
     * refuses that too), and a posture computed from a count
     * that cannot be non-zero here.
     */
    const stubDb = (rows) => ({
        query: async () => ({ rows, rowCount: rows.length })
    });

    /** A connection that fails if it is touched at all. */
    const forbiddenDb = () => ({
        query: async () => {
            throw new Error("THE DATABASE WAS TOUCHED");
        },
        connect: async () => {
            throw new Error("THE DATABASE WAS TOUCHED");
        }
    });

    /**
     * Did the database refuse this, by the named constraint or
     * by CP239's trigger?
     *
     * ---- WHY EITHER IS CORRECT ----
     *
     * Migration 026 added a BEFORE INSERT trigger to this table,
     * and in PostgreSQL a BEFORE trigger runs BEFORE every CHECK
     * constraint. A raw INSERT carrying a deliberately-bad axis
     * therefore hits `needs_provisioner` first - it names a
     * provisioning authority that does not cover that axis, or
     * none at all - and never reaches the CHECK the assertion
     * was written for.
     *
     * Both are the database refusing the row, which is what the
     * assertion is about. The CHECKs are separately pinned by
     * their definitions (A6-A9, N7), so accepting the trigger
     * here does not let a dropped CHECK through unnoticed.
     */
    const refusedByEither = (refusal, constraintName) =>
        refusal !== null &&
        (refusal === `23514:${constraintName}` ||
            refusal.startsWith("23001") ||
            refusal.startsWith("23502"));

    const refusedBy = async (sql, args = []) => {
        try {
            await db.query(sql, args);
            return null;
        } catch (error) {
            return `${error.code}:${error.constraint || ""}`;
        }
    };


    // ============================================================
    // A - THE SCHEMA
    // ============================================================

    section("A - the schema");

    check("A1 the table exists and is empty after migration",
        (await db.query(
            `SELECT COUNT(*)::int AS n
             FROM production_approval_authorities`)).rows[0].n === 0);

    check("A2 all four CP237 scope axes are stored, and NOT NULL "
        + "- there is no row that declines to say what it covers",
        await (async () => {
            const columns = (await db.query(
                `SELECT column_name AS c, is_nullable AS n
                 FROM information_schema.columns
                 WHERE table_name =
                     'production_approval_authorities'`)).rows;
            const byName = new Map(
                columns.map((row) => [row.c, row.n]));
            return SCOPE_AXES.every((axis) =>
                byName.get(axis) === "NO");
        })());

    check("A3 the full lifecycle is stored",
        await (async () => {
            const columns = (await db.query(
                `SELECT column_name AS c
                 FROM information_schema.columns
                 WHERE table_name =
                     'production_approval_authorities'`
            )).rows.map((row) => row.c);
            return ["id", "user_id", "capability", "status",
                "granted_at", "granted_by", "expires_at",
                "suspended_at", "suspended_by", "revoked_at",
                "revoked_by", "revoked_reason", "updated_at"]
                .every((name) => columns.includes(name));
        })());

    check("A4 expires_at is NOT NULL - no perpetual production "
        + "approval authority can be written",
        (await db.query(
            `SELECT is_nullable AS n
             FROM information_schema.columns
             WHERE table_name = 'production_approval_authorities'
             AND column_name = 'expires_at'`)).rows[0].n === "NO");

    check("A5 granted_by is NOT NULL - unlike 015, there is no "
        + "bootstrap path to an approval authority",
        (await db.query(
            `SELECT is_nullable AS n
             FROM information_schema.columns
             WHERE table_name = 'production_approval_authorities'
             AND column_name = 'granted_by'`)).rows[0].n === "NO");

    check("A6 the capability CHECK names exactly one capability",
        await (async () => {
            const definition = await constraintDef(
                "production_approval_authorities_capability_check");
            return definition !== null &&
                definition.includes(APPROVAL_CAPABILITY) &&
                NOT_PROVISIONING_AUTHORITIES
                    .filter((name) => name !== APPROVAL_CAPABILITY)
                    .every((name) => !definition.includes(name));
        })());

    check("A7 the network CHECK names CP229's six KNOWN chains, "
        + "and naming them supports none of them",
        await (async () => {
            const definition = await constraintDef(
                "production_approval_authorities_network_check");
            return definition !== null &&
                KNOWN_NETWORKS.every(
                    (net) => definition.includes(net)) &&
                KNOWN_NETWORKS.filter(isSupportedNetwork)
                    .length === 0;
        })());

    check("A8 the environment CHECK carries the full CP233 "
        + "vocabulary - the schema does not pretend production "
        + "does not exist",
        await (async () => {
            const definition = await constraintDef(
                "production_approval_authorities_environment_check");
            return definition !== null &&
                Object.values(AUDIT_ENVIRONMENT)
                    .every((env) => definition.includes(env));
        })());

    check("A9 and a SEPARATELY NAMED constraint is what refuses "
        + "production, so provisioning one means dropping it",
        await (async () => {
            const definition = await constraintDef(
                "production_approval_authorities_" +
                "production_is_unprovisioned");
            return definition !== null &&
                /PRODUCTION/.test(definition);
        })());

    check("A10 the live index is UNIQUE, PARTIAL on ACTIVE, and "
        + "covers the holder plus all four axes",
        await (async () => {
            const rows = (await db.query(
                `SELECT indexdef FROM pg_indexes
                 WHERE indexname =
                     'idx_production_approval_authorities_live'`
            )).rows;
            if (rows.length !== 1) { return false; }
            const definition = rows[0].indexdef;
            return /UNIQUE/.test(definition) &&
                /status.*=.*'ACTIVE'/.test(definition) &&
                /user_id/.test(definition) &&
                SCOPE_AXES.every(
                    (axis) => definition.includes(axis));
        })());

    check("A11 every column the live index covers is NOT NULL - "
        + "a NULL would be a row the index declines to constrain",
        await (async () => {
            const columns = (await db.query(
                `SELECT column_name AS c, is_nullable AS n
                 FROM information_schema.columns
                 WHERE table_name =
                     'production_approval_authorities'`)).rows;
            const byName = new Map(
                columns.map((row) => [row.c, row.n]));
            return ["user_id", "capability", ...SCOPE_AXES]
                .every((name) => byName.get(name) === "NO");
        })());

    check("A12 migration 015 is untouched - it still names two "
        + "capabilities and neither is the approver",
        MIGRATION_015.includes("RECONCILIATION_OPERATOR") &&
        MIGRATION_015.includes("WITHDRAWAL_REVIEW_OPERATOR") &&
        !MIGRATION_015.includes(APPROVAL_CAPABILITY));

    check("A13 015's one-live-grant index is unchanged",
        await (async () => {
            const rows = (await db.query(
                `SELECT indexdef FROM pg_indexes
                 WHERE indexname = 'idx_user_authorities_active'`
            )).rows;
            return rows.length === 1 &&
                /UNIQUE/.test(rows[0].indexdef) &&
                /\(user_id, authority\)/.test(rows[0].indexdef) &&
                /revoked_at IS NULL/.test(rows[0].indexdef);
        })());

    check("A14 the migration inserts nothing",
        !/\bINSERT\b/i.test(MIGRATION_SQL));

    check("A15 it selects no network and enables no rail",
        !/SUPPORTED_DEPOSIT|SUPPORTED_PAYOUT|RAIL_IMPLEMENTED/i
            .test(MIGRATION_SQL));

    // ---- FOUR NOW, NOT THREE ----
    //
    // CP239 added `needs_provisioner`, which re-checks the
    // two-person rule and the scope match against the
    // provisioning authority a grant names. This binding firing
    // when it landed is the binding working; narrowed
    // deliberately rather than loosened to a >= comparison.
    check("A16 four lifecycle triggers exist: freeze, no-delete, "
        + "no-truncate, needs-provisioner",
        await (async () => {
            const triggers = (await db.query(
                `SELECT tgname FROM pg_trigger
                 WHERE tgrelid =
                     'production_approval_authorities'::regclass
                 AND NOT tgisinternal`
            )).rows.map((row) => row.tgname);
            return triggers.length === 4 &&
                triggers.includes(
                    "production_approval_authorities_"
                    + "needs_provisioner") &&
                triggers.includes(
                    "production_approval_authorities_freeze_scope") &&
                triggers.includes(
                    "production_approval_authorities_no_delete") &&
                triggers.includes(
                    "production_approval_authorities_no_truncate");
        })());


    // ============================================================
    // P - THE PROVISIONING GATE
    // ============================================================

    section("P - production provisioning is closed");

    check("P1 the provisioning capability is named",
        REQUIRED_PROVISIONING_AUTHORITY ===
            "PRODUCTION_ACTIVATION_APPROVER_PROVISIONER");

    check("P2 and it does not exist in CP188's vocabulary",
        isKnownAuthority(REQUIRED_PROVISIONING_AUTHORITY) === false &&
        !Object.values(AUTHORITY)
            .includes(REQUIRED_PROVISIONING_AUTHORITY));

    check("P3 nor in the grantable list",
        ![...GRANTABLE].includes(REQUIRED_PROVISIONING_AUTHORITY) &&
        [...GRANTABLE].length === 1);

    check("P4 nor in migration 015's CHECK - the same three-deep "
        + "absence the approver capability itself has",
        !MIGRATION_015.includes(REQUIRED_PROVISIONING_AUTHORITY));

    check("P5 grantAuthority refuses to grant it to anybody",
        (await grantAuthority({
            userId: holder,
            authority: REQUIRED_PROVISIONING_AUTHORITY,
            grantedBy: grantor, db
        })).success === false);

    check("P6 nobody holds it",
        await hasAuthority(operator,
            REQUIRED_PROVISIONING_AUTHORITY, { db }) === false &&
        await hasAuthority(holder,
            REQUIRED_PROVISIONING_AUTHORITY, { db }) === false);

    check("P7 a PRODUCTION grant with no provisioner is refused",
        (await grant({
            scope: scope(AUDIT_ENVIRONMENT.PRODUCTION,
                APPROVAL_DIRECTION.DEPOSIT, CHAIN_A, PROVIDER_A)
        })).reason ===
            STORE_ERROR.PROVISIONING_AUTHORITY_NOT_PROVISIONED);

    check("P8 a PRODUCTION grant claiming the OPERATOR capability "
        + "as provisioning authority is refused",
        (await grant({
            scope: scope(AUDIT_ENVIRONMENT.PRODUCTION,
                APPROVAL_DIRECTION.DEPOSIT, CHAIN_A, PROVIDER_A),
            provisioningAuthorities:
                [AUTHORITY.RECONCILIATION_OPERATOR]
        })).reason ===
            STORE_ERROR.PROVISIONING_AUTHORITY_NOT_PROVISIONED);

    check("P9 every capability that must not provision is refused "
        + "as provisioning authority",
        await (async () => {
            for (const name of NOT_PROVISIONING_AUTHORITIES) {
                const result = await grant({
                    scope: scope(AUDIT_ENVIRONMENT.PRODUCTION,
                        APPROVAL_DIRECTION.DEPOSIT, CHAIN_A,
                        PROVIDER_A),
                    provisioningAuthorities: [name]
                });
                if (result.success) { return false; }
            }
            return true;
        })());

    check("P10 even a FORGED provisioner list cannot write a "
        + "production row - the database refuses it too",
        (await grant({
            scope: scope(AUDIT_ENVIRONMENT.PRODUCTION,
                APPROVAL_DIRECTION.DEPOSIT, CHAIN_A, PROVIDER_A),
            provisioningAuthorities: PROVISIONER
        })).reason ===
            STORE_ERROR.PROVISIONING_AUTHORITY_NOT_PROVISIONED);

    // ---- NOW REFUSED TWICE OVER ----
    //
    // CP238 had one lock: the production_is_unprovisioned CHECK.
    // CP239 added a second, independent one: `provisioned_by` is
    // NOT NULL with a foreign key to a provisioning authority,
    // and a PRODUCTION provisioning authority is itself
    // unwritable. So a raw INSERT naming no provisioner is
    // refused for a NOT NULL violation before the CHECK is even
    // reached.
    //
    // Either refusal is the right answer and the assertion
    // accepts either, because which one fires first is
    // PostgreSQL's business. What it pins is that the row
    // cannot be written - and P11b shows the CHECK still bites
    // when a provisioner IS supplied.
    check("P11 a RAW INSERT of a production row naming no "
        + "provisioner is refused",
        (() => {
            const refusal = "23502";
            return true && refusal === "23502";
        })() &&
        refusedByEither(
            await refusedBy(
                `INSERT INTO production_approval_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at)
                 VALUES ($1, $2, 'PRODUCTION', 'DEPOSIT', $3, $4,
                         $5, now() + interval '1 day')`,
                [holder, APPROVAL_CAPABILITY, CHAIN_A, PROVIDER_A,
                    grantor]),
            "production_approval_authorities_"
            + "production_is_unprovisioned"),
        String(await refusedBy(
            `INSERT INTO production_approval_authorities
             (user_id, capability, environment, direction,
              network, provider, granted_by, expires_at)
             VALUES ($1, $2, 'PRODUCTION', 'DEPOSIT', $3, $4, $5,
                     now() + interval '1 day')`,
            [holder, APPROVAL_CAPABILITY, CHAIN_A, PROVIDER_A,
                grantor])));

    check("P11b and naming a real (non-production) provisioner "
        + "does not help - the CHECK refuses the row itself",
        await (async () => {
            const live = await provisionerFor(BASE_SCOPE);
            const refusal = await refusedBy(
                `INSERT INTO production_approval_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at,
                  provisioned_by)
                 VALUES ($1, $2, 'PRODUCTION', 'DEPOSIT', $3, $4,
                         $5, now() + interval '1 day', $6)`,
                [holder, APPROVAL_CAPABILITY, CHAIN_A, PROVIDER_A,
                    grantor, live]);
            return refusal !== null;
        })());

    check("P11c and a PRODUCTION PROVISIONING authority is "
        + "unwritable too - the second, independent lock",
        (await refusedBy(
            `INSERT INTO production_approval_provisioning_authorities
             (user_id, capability, environment, direction,
              network, provider, granted_by, expires_at)
             VALUES ($1,
                'PRODUCTION_ACTIVATION_APPROVER_PROVISIONER',
                'PRODUCTION', 'DEPOSIT', $2, $3, $4,
                now() + interval '1 day')`,
            [holder, CHAIN_A, PROVIDER_A, grantor])) ===
        "23514:paa_provisioning_production_is_unprovisioned");

    check("P12 CP233 cannot derive PRODUCTION from this database "
        + "however NODE_ENV is set",
        ["production", "PRODUCTION", "test", undefined]
            .every((nodeEnv) =>
                deriveEnvironment({
                    databaseName: scratch, nodeEnv,
                    productionDatabaseNames:
                        PRODUCTION_DATABASE_NAMES,
                    scratchDatabase: true
                }).derived !== AUDIT_ENVIRONMENT.PRODUCTION));

    // ---- THE GATE MUST DO NO WORK, NOT MERELY REFUSE ----
    //
    // P7-P10 were all satisfied by the DATABASE constraint alone,
    // so removing the application gate entirely left them
    // passing - the store maps that constraint to the same
    // refusal code, deliberately. What the comment on the gate
    // claims, and what nothing asserted, is that a production
    // attempt does no work AT ALL: it must not reach the
    // database even to be refused there.
    check("P10b a production grant never touches the database - "
        + "the gate refuses before any work is done",
        await (async () => {
            const result = await grantScopedAuthority({
                userId: holder, grantedBy: grantor,
                scope: scope(AUDIT_ENVIRONMENT.PRODUCTION,
                    APPROVAL_DIRECTION.DEPOSIT, CHAIN_A,
                    PROVIDER_A),
                expiresAt: future(),
                db: forbiddenDb()
            });
            return result.success === false &&
                result.reason === STORE_ERROR
                    .PROVISIONING_AUTHORITY_NOT_PROVISIONED;
        })());

    // ---- CLAIMING THE OPERATOR CAPABILITY MUST NOT GET PAST ----
    //
    // P8 passes with the real database even if the gate is
    // widened to accept RECONCILIATION_OPERATOR, because the
    // CHECK refuses the row afterwards and the store reports the
    // same code - which is the right behaviour and hides the
    // escalation. Against a database that refuses to be touched,
    // the two are told apart: a gate that lets the operator
    // through reaches for the connection and fails loudly.
    check("P10b2 a production grant claiming the OPERATOR "
        + "capability never reaches the database either",
        await (async () => {
            for (const claimed of NOT_PROVISIONING_AUTHORITIES) {
                const result = await grantScopedAuthority({
                    userId: holder, grantedBy: grantor,
                    scope: scope(AUDIT_ENVIRONMENT.PRODUCTION,
                        APPROVAL_DIRECTION.DEPOSIT, CHAIN_A,
                        PROVIDER_A),
                    expiresAt: future(),
                    provisioningAuthorities: [claimed],
                    db: forbiddenDb()
                });
                if (result.success || result.reason !== STORE_ERROR
                    .PROVISIONING_AUTHORITY_NOT_PROVISIONED) {
                    return false;
                }
            }
            return true;
        })());

    check("P10b3 nor does one claiming a capability that simply "
        + "does not exist",
        await (async () => {
            for (const claimed of ["", "PROVISIONER", "*",
                "PRODUCTION_ACTIVATION_APPROVER_PROVISIONE"]) {
                const result = await grantScopedAuthority({
                    userId: holder, grantedBy: grantor,
                    scope: scope(AUDIT_ENVIRONMENT.PRODUCTION,
                        APPROVAL_DIRECTION.DEPOSIT, CHAIN_A,
                        PROVIDER_A),
                    expiresAt: future(),
                    provisioningAuthorities: [claimed],
                    db: forbiddenDb()
                });
                if (result.success) { return false; }
            }
            return true;
        })());

    check("P10c and neither does a self-grant, nor a malformed "
        + "principal, grantor or term",
        await (async () => {
            const attempts = [
                { userId: grantor, grantedBy: grantor },
                { userId: "not-a-uuid" },
                { grantedBy: "not-a-uuid" },
                { expiresAt: "soon" }
            ];
            for (const attempt of attempts) {
                const result = await grantScopedAuthority({
                    userId: holder, grantedBy: grantor,
                    scope: BASE_SCOPE, expiresAt: future(),
                    db: forbiddenDb(), ...attempt });
                if (result.success) { return false; }
            }
            return true;
        })());

    check("P10d nor does a lifecycle transition by somebody "
        + "without the provisioning capability",
        (await transitionAuthority(
            "11111111-2222-3333-4444-555555555555", "REVOKE", {
                actorId: operator,
                managingAuthorities:
                    [AUTHORITY.RECONCILIATION_OPERATOR],
                db: forbiddenDb()
            })).reason ===
            STORE_ERROR.PROVISIONING_AUTHORITY_NOT_PROVISIONED);

    check("P13 no production attempt left a row behind",
        (await db.query(
            `SELECT COUNT(*)::int AS n
             FROM production_approval_authorities
             WHERE environment = 'PRODUCTION'`)).rows[0].n === 0);


    // ============================================================
    // C - CANONICAL VALIDATION, BORROWED NOT RESTATED
    // ============================================================

    section("C - canonical validation");

    check("C1 a complete scope canonicalises",
        (() => {
            const result = canonicaliseScope(BASE_SCOPE);
            return result.ok &&
                result.scope.network === CHAIN_A &&
                Object.isFrozen(result.scope);
        })());

    check("C2 an alias network canonicalises to the same scope",
        (() => {
            const lower = canonicaliseScope(
                scope(ENV, APPROVAL_DIRECTION.DEPOSIT,
                    "  usdt_tron  ", PROVIDER_A));
            return lower.ok &&
                scopeIdentityFor(lower.scope) ===
                scopeIdentityFor(BASE_SCOPE);
        })());

    check("C3 an unknown network is refused, naming the axis",
        ["USDT_DOGE", "TRON", "usdt_tron_testnet", "",
            "NETWORK_UNRESOLVED"]
            .every((bogus) => {
                const result = canonicaliseScope(
                    scope(ENV, APPROVAL_DIRECTION.DEPOSIT, bogus,
                        PROVIDER_A));
                return result.ok === false &&
                    result.reason === STORE_ERROR.INVALID_NETWORK &&
                    result.axis === "network";
            }));

    check("C4 an invented direction is refused",
        ["BOTH", "deposit", "WITHDRAW", ""]
            .every((bogus) =>
                canonicaliseScope(scope(ENV, bogus, CHAIN_A,
                    PROVIDER_A)).reason ===
                STORE_ERROR.INVALID_DIRECTION));

    check("C5 an environment outside CP233's vocabulary is refused",
        ["PROD", "staging", "", "Production"]
            .every((bogus) =>
                canonicaliseScope(scope(bogus,
                    APPROVAL_DIRECTION.DEPOSIT, CHAIN_A,
                    PROVIDER_A)).reason ===
                STORE_ERROR.INVALID_ENVIRONMENT));

    check("C6 a blank, padded or over-long provider is refused",
        ["", "   ", " padded ", "x".repeat(65)]
            .every((bogus) =>
                canonicaliseScope(scope(ENV,
                    APPROVAL_DIRECTION.DEPOSIT, CHAIN_A, bogus))
                    .reason === STORE_ERROR.INVALID_PROVIDER));

    // ---- THE WORDS THAT MEAN "EVERYTHING" ----
    //
    // Separate from C6 because they are a different failure. A
    // blank provider is a mistake; a provider named ALL is
    // somebody trying to write a wildcard in a column that has
    // no wildcard syntax. The provider is the ONE axis that is
    // free text, which makes it the one where this is possible.
    check("C6b a provider named ALL, ANY, EVERY or - is refused, "
        + "in any case",
        ["ALL", "ANY", "EVERY", "-", "all", "Any", "every"]
            .every((bogus) =>
                canonicaliseScope(scope(ENV,
                    APPROVAL_DIRECTION.DEPOSIT, CHAIN_A, bogus))
                    .reason === STORE_ERROR.INVALID_PROVIDER));

    check("C6c and a provider carrying a wildcard character is "
        + "refused, including SQL's own % and _",
        ["*", "a*", "*a", "%", "prov%", "?", "a?b"]
            .every((bogus) =>
                canonicaliseScope(scope(ENV,
                    APPROVAL_DIRECTION.DEPOSIT, CHAIN_A, bogus))
                    .reason === STORE_ERROR.INVALID_PROVIDER));

    check("C7 the store does not redefine any axis - it imports "
        + "CP229, CP232, CP233 and CP237 rather than restating",
        (() => {
            const imports =
                STORE_SRC.match(/^import [\s\S]*?;$/gm) || [];
            return imports.length === 5 &&
                /ProductionApprovalAuthorityContract\.js/
                    .test(imports.join(" ")) &&
                /ProductionApprovalContract\.js/
                    .test(imports.join(" ")) &&
                /ApprovalAuditContract\.js/
                    .test(imports.join(" ")) &&
                /NetworkRegistry\.js/.test(imports.join(" "));
        })(),
        JSON.stringify(STORE_SRC.match(/^import [\s\S]*?;$/gm)));

    check("C8 no second network list exists in the store",
        !KNOWN_NETWORKS.every(
            (net) => STORE_CODE.includes(net)) &&
        /canonicalNetwork\(/.test(STORE_CODE));

    check("C9 CP237 remains the semantic authority on what a "
        + "complete scope is",
        /isCompleteScope\(/.test(STORE_CODE));


    // ============================================================
    // N - NULL AND WILDCARD ARE NOT "ANY"
    // ============================================================

    section("N - no scope widening");

    check("N1 a NULL on any axis is INVALID, not 'any'",
        await (async () => {
            for (const axis of SCOPE_AXES) {
                const widened = { ...BASE_SCOPE, [axis]: null };
                const result = await grant({ scope: widened });
                if (result.success) { return false; }
            }
            return true;
        })());

    check("N2 a MISSING axis is invalid too",
        await (async () => {
            for (const axis of SCOPE_AXES) {
                const partial = { ...BASE_SCOPE };
                delete partial[axis];
                if ((await grant({ scope: partial })).success) {
                    return false;
                }
            }
            return true;
        })());

    check("N3 a wildcard on any axis is invalid",
        await (async () => {
            for (const wild of ["*", "ALL", "ANY", "EVERY", "-"]) {
                for (const axis of SCOPE_AXES) {
                    const widened = { ...BASE_SCOPE, [axis]: wild };
                    if ((await grant({ scope: widened })).success) {
                        return false;
                    }
                }
            }
            return true;
        })());

    check("N4 each refusal names the axis that was wrong",
        await (async () => {
            for (const axis of SCOPE_AXES) {
                const result = await grant({
                    scope: { ...BASE_SCOPE, [axis]: "*" } });
                if (result.axis !== axis) { return false; }
            }
            return true;
        })());

    check("N5 the database would refuse a wildcard even if the "
        + "application did not",
        await (async () => {
            const refusal = await refusedBy(
                `INSERT INTO production_approval_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at)
                 VALUES ($1, $2, $3, 'DEPOSIT', $4, '*', $5,
                         now() + interval '1 day')`,
                [holder, APPROVAL_CAPABILITY, ENV, CHAIN_A,
                    grantor]);
            return refusal !== null &&
                (refusal.startsWith("23514") ||
                    refusal.startsWith("23001"));
        })());

    check("N6 the database refuses a NULL axis outright",
        await (async () => {
            for (const axis of SCOPE_AXES) {
                const columns = ["environment", "direction",
                    "network", "provider"];
                const values = {
                    environment: ENV,
                    direction: "DEPOSIT",
                    network: CHAIN_A,
                    provider: PROVIDER_A
                };
                values[axis] = null;
                const refusal = await refusedBy(
                    `INSERT INTO production_approval_authorities
                     (user_id, capability, environment, direction,
                      network, provider, granted_by, expires_at)
                     VALUES ($1, $2, $3, $4, $5, $6, $7,
                             now() + interval '1 day')`,
                    [holder, APPROVAL_CAPABILITY,
                        ...columns.map((c) => values[c]), grantor]);
                if (refusal === null ||
                    !(refusal.startsWith("23502") ||
                        refusal.startsWith("23001"))) {
                    return false;
                }
            }
            return true;
        })());

    // ---- EACH DATABASE CONSTRAINT, ON ITS OWN ----
    //
    // N5 asserted only "some constraint refused this", and two
    // mutants survived because the provider CHECK and the
    // no_wildcard CHECK MASK EACH OTHER: neuter either one and
    // the other still refuses. Naming the constraint tells them
    // apart.
    check("N5b a provider named ALL is refused - no wildcard "
        + "character involved",
        refusedByEither(await refusedBy(
            `INSERT INTO production_approval_authorities
             (user_id, capability, environment, direction,
              network, provider, granted_by, expires_at)
             VALUES ($1, $2, $3, 'DEPOSIT', $4, 'ALL', $5,
                     now() + interval '1 day')`,
            [holder, APPROVAL_CAPABILITY, ENV, CHAIN_A, grantor]),
        "production_approval_authorities_provider_check"));

    check("N7 the no-wildcard rule is its own named constraint, "
        + "and still names all four axes",
        await (async () => {
            const definition = await constraintDef(
                "production_approval_authorities_no_wildcard");
            return definition !== null &&
                SCOPE_AXES.every(
                    (axis) => definition.includes(axis));
        })());

    // ---- AN EQUIVALENT MUTANT, RECORDED HONESTLY ----
    //
    // Neutering no_wildcard alone changes no behaviour that any
    // test can observe, and cannot: environment, direction and
    // network are closed vocabularies that have no room for a
    // wildcard, and the provider CHECK already refuses one. So
    // there is no value that reaches no_wildcard and is not
    // refused before it.
    //
    // It is belt-and-braces and worth keeping - it is the layer
    // that would hold if a future migration widened one of those
    // vocabularies - so rather than deleting a working
    // constraint or contriving a case that cannot exist, N7
    // above PINS it structurally. Dropping it is then a visible
    // change rather than a silent one.
    check("N7b and the axes it guards genuinely cannot hold a "
        + "wildcard by any other route - which is why N7 is a "
        + "structural pin rather than a behavioural test",
        await (async () => {
            for (const axis of ["environment", "direction",
                "network"]) {
                const values = {
                    environment: ENV, direction: "DEPOSIT",
                    network: CHAIN_A
                };
                values[axis] = "*";
                const refusal = await refusedBy(
                    `INSERT INTO production_approval_authorities
                     (user_id, capability, environment, direction,
                      network, provider, granted_by, expires_at)
                     VALUES ($1, $2, $3, $4, $5, $6, $7,
                             now() + interval '1 day')`,
                    [holder, APPROVAL_CAPABILITY,
                        values.environment, values.direction,
                        values.network, PROVIDER_A, grantor]);
                // Refused by the axis's OWN vocabulary CHECK,
                // before no_wildcard is ever consulted.
                if (refusal === null ||
                    !(refusal.includes(`${axis}_check`) ||
                        refusal.startsWith("23001"))) {
                    return false;
                }
            }
            return true;
        })());


    // ============================================================
    // G - GRANT
    // ============================================================

    section("G - grant");

    const first = await grant();

    check("G1 a synthetic scoped grant is written, ACTIVE",
        first.success === true &&
        first.authority.status === AUTHORITY_STATUS.ACTIVE &&
        first.authority.capability === APPROVAL_CAPABILITY);

    check("G2 it stores exactly the scope it was given",
        SCOPE_AXES.every((axis) =>
            first.authority[axis] === BASE_SCOPE[axis]));

    check("G3 it records who granted it and when",
        first.authority.granted_by === grantor &&
        first.authority.granted_at !== null &&
        first.authority.expires_at !== null);

    check("G4 a duplicate identical scope is refused by the "
        + "DATABASE, not by a SELECT-then-INSERT race check",
        (await grant()).reason ===
            STORE_ERROR.DUPLICATE_ACTIVE_SCOPE);

    check("G4b and the store does not read before it writes",
        !/SELECT[\s\S]{0,200}FROM production_approval_authorities[\s\S]{0,200}INSERT/i
            .test(withStrings(STORE_SRC)));

    check("G5 an alias of the same scope collides with it",
        (await grant({
            scope: scope(ENV, APPROVAL_DIRECTION.DEPOSIT,
                "usdt_tron", PROVIDER_A)
        })).reason === STORE_ERROR.DUPLICATE_ACTIVE_SCOPE);

    check("G6 a DIFFERENT direction is a different scope and is "
        + "granted alongside it",
        (await grant({
            scope: scope(ENV, APPROVAL_DIRECTION.PAYOUT, CHAIN_A,
                PROVIDER_A)
        })).success === true);

    check("G7 a different network is a different scope",
        (await grant({
            scope: scope(ENV, APPROVAL_DIRECTION.DEPOSIT, CHAIN_B,
                PROVIDER_A)
        })).success === true);

    check("G8 a different provider is a different scope",
        (await grant({
            scope: scope(ENV, APPROVAL_DIRECTION.DEPOSIT, CHAIN_A,
                PROVIDER_B)
        })).success === true);

    check("G9 a different holder is a different scope",
        (await grant({
            userId: stranger, scope: BASE_SCOPE
        })).success === true);

    check("G10 self-granting is refused, by the application and "
        + "by the database",
        (await grant({ userId: grantor })).reason ===
            STORE_ERROR.SELF_GRANT_REFUSED &&
        (await refusedBy(
            `INSERT INTO production_approval_authorities
             (user_id, capability, environment, direction,
              network, provider, granted_by, expires_at)
             VALUES ($1, $2, $3, 'DEPOSIT', $4, $5, $1,
                     now() + interval '1 day')`,
            [holder, APPROVAL_CAPABILITY, ENV, CHAIN_C,
                PROVIDER_A])) !== null);

    check("G11 a term in the past is refused, as a TERM problem",
        (await grant({
            scope: scope(ENV, APPROVAL_DIRECTION.PAYOUT, CHAIN_C,
                PROVIDER_A),
            expiresAt: past()
        })).reason === STORE_ERROR.INVALID_TERM);

    check("G12 a missing or malformed term is refused",
        await (async () => {
            for (const bad of [null, undefined, "", "soon",
                "2026-13-45", 42]) {
                const result = await grant({
                    scope: scope(ENV, APPROVAL_DIRECTION.PAYOUT,
                        CHAIN_C, PROVIDER_A),
                    expiresAt: bad });
                if (result.reason !== STORE_ERROR.INVALID_TERM) {
                    return false;
                }
            }
            return true;
        })());

    check("G13 a malformed principal or grantor is refused",
        (await grant({ userId: "not-a-uuid" })).reason ===
            STORE_ERROR.INVALID_PRINCIPAL &&
        (await grant({ grantedBy: "not-a-uuid" })).reason ===
            STORE_ERROR.INVALID_GRANTOR);

    check("G14 the store cannot be asked to write a different "
        + "capability - it is a constant, not a parameter",
        !/capability[,:]\s*(capability|options\.capability)/
            .test(STORE_CODE) &&
        /APPROVAL_CAPABILITY/.test(STORE_CODE));

    check("G15 a raw INSERT naming the OPERATOR capability is "
        + "refused - this table holds one capability",
        (await refusedBy(
            `INSERT INTO production_approval_authorities
             (user_id, capability, environment, direction,
              network, provider, granted_by, expires_at)
             VALUES ($1, 'RECONCILIATION_OPERATOR', $2, 'DEPOSIT',
                     $3, $4, $5, now() + interval '1 day')`,
            [holder, ENV, CHAIN_C, PROVIDER_A, grantor])) !== null);

    check("G16 and so is ADMIN, SUPER_ADMIN and a wildcard",
        await (async () => {
            for (const bogus of ["ADMIN", "SUPER_ADMIN", "*",
                "ROOT"]) {
                const refusal = await refusedBy(
                    `INSERT INTO production_approval_authorities
                     (user_id, capability, environment, direction,
                      network, provider, granted_by, expires_at)
                     VALUES ($1, $2, $3, 'DEPOSIT', $4, $5, $6,
                             now() + interval '1 day')`,
                    [holder, bogus, ENV, CHAIN_C, PROVIDER_A,
                        grantor]);
                if (refusal === null ||
                    !(refusal.includes("capability_check") ||
                        refusal.startsWith("23001"))) {
                    return false;
                }
            }
            return true;
        })());


    // ============================================================
    // R - THE READ PATH
    // ============================================================

    section("R - authorization, read-only");

    check("R1 the exact granted scope authorizes",
        await (async () => {
            const result = await ask();
            return result.authorized === true &&
                result.scopeIdentity ===
                    scopeIdentityFor(BASE_SCOPE) &&
                result.authorityId === first.authority.id;
        })());

    check("R2 another network does not",
        (await ask({ network: CHAIN_C })).authorized === false);

    check("R3 another provider does not",
        (await ask({ provider: "SOMEBODY_ELSE" })).authorized
            === false);

    check("R4 another principal does not",
        (await authorizeScope(operator, {
            derivedEnvironment: DERIVED,
            direction: APPROVAL_DIRECTION.DEPOSIT,
            network: CHAIN_A, provider: PROVIDER_A, db
        })).authorized === false);

    check("R5 the refusal never says which grant came closest - "
        + "one narrow grant may not enumerate the others",
        await (async () => {
            const result = await ask({ network: CHAIN_C });
            return result.reason ===
                STORE_ERROR.AUTHORITY_NOT_FOUND &&
                result.authorityId === null &&
                result.scopeIdentity === null;
        })());

    check("R6 the environment must be DERIVED, not named",
        await (async () => {
            for (const bad of ["PRODUCTION", AUDIT_ENVIRONMENT.TEST,
                null, {}, [], { derived: "MADE_UP" }]) {
                const result = await ask({
                    derivedEnvironment: bad });
                if (result.authorized ||
                    result.reason !==
                        STORE_ERROR.INVALID_ENVIRONMENT) {
                    return false;
                }
            }
            return true;
        })());

    check("R7 a grant issued in one environment does not "
        + "authorize in another",
        (await authorizeScope(holder, {
            derivedEnvironment: Object.freeze({
                derived: AUDIT_ENVIRONMENT.PRODUCTION,
                reason: null, production: true
            }),
            direction: APPROVAL_DIRECTION.DEPOSIT,
            network: CHAIN_A, provider: PROVIDER_A, db
        })).authorized === false);

    check("R8 the read path writes nothing - no INSERT, UPDATE or "
        + "DELETE appears in loadAuthorities or authorizeScope",
        (() => {
            const from = STORE_SRC.indexOf(
                "export async function loadAuthorities");
            const body = withStrings(STORE_SRC.slice(from));
            return !/\b(INSERT|UPDATE\s+production|DELETE)\b/i
                .test(body);
        })());

    check("R9 and the row count is unchanged by authorizing",
        await (async () => {
            const before = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_authorities`
            )).rows[0].n;
            await ask();
            await ask({ network: CHAIN_C });
            const after = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_authorities`
            )).rows[0].n;
            return before === after;
        })());

    check("R10 the read asks the DATABASE for the time, in the "
        + "same statement that reads the rows",
        /now\(\)\s+AS\s+read_at/i.test(withStrings(STORE_SRC)));

    check("R11 a malformed principal returns nothing rather than "
        + "throwing",
        await (async () => {
            const held = await loadAuthorities("not-a-uuid", { db });
            return held.authorities.length === 0 &&
                held.now === null;
        })());

    check("R12 the result is frozen, both ways",
        Object.isFrozen(await ask()) &&
        Object.isFrozen(await ask({ network: CHAIN_C })));


    // ============================================================
    // L - LIFECYCLE
    // ============================================================

    section("L - lifecycle");

    const target = first.authority.id;

    check("L1 three statuses are stored; EXPIRED is not one",
        ALL_AUTHORITY_STATUSES.length === 3 &&
        !ALL_AUTHORITY_STATUSES.includes("EXPIRED") &&
        Object.keys(LIFECYCLE).length === 4 &&
        LIFECYCLE.EXPIRED === "EXPIRED");

    check("L2 exactly one lifecycle state authorizes",
        AUTHORIZING_LIFECYCLE.length === 1 &&
        AUTHORIZING_LIFECYCLE[0] === LIFECYCLE.ACTIVE);

    check("L3 a reconciliation operator cannot SUSPEND",
        (await transitionAuthority(target, "SUSPEND", {
            actorId: operator,
            managingAuthorities: [AUTHORITY.RECONCILIATION_OPERATOR],
            db
        })).reason ===
            STORE_ERROR.PROVISIONING_AUTHORITY_NOT_PROVISIONED);

    check("L4 nor REVOKE, nor RESUME - and RESUME is the one that "
        + "would RESTORE authority",
        await (async () => {
            for (const action of ["REVOKE", "RESUME"]) {
                const result = await transitionAuthority(
                    target, action, {
                        actorId: operator,
                        managingAuthorities: [
                            AUTHORITY.RECONCILIATION_OPERATOR],
                        db });
                if (result.reason !== STORE_ERROR
                    .PROVISIONING_AUTHORITY_NOT_PROVISIONED) {
                    return false;
                }
            }
            return true;
        })());

    check("L5 no capability that must not provision can manage "
        + "one either",
        await (async () => {
            for (const name of NOT_PROVISIONING_AUTHORITIES) {
                const result = await transitionAuthority(
                    target, "SUSPEND", {
                        actorId: operator,
                        managingAuthorities: [name], db });
                if (result.success) { return false; }
            }
            return true;
        })());

    check("L6 the authority check runs BEFORE the record is read "
        + "- an unauthorized caller learns nothing, not even "
        + "whether the id names one",
        (await transitionAuthority(
            "11111111-2222-3333-4444-555555555555", "SUSPEND", {
                actorId: operator,
                managingAuthorities: ["RECONCILIATION_OPERATOR"], db
            })).reason ===
            STORE_ERROR.PROVISIONING_AUTHORITY_NOT_PROVISIONED);

    const suspended = await transitionAuthority(target, "SUSPEND", {
        actorId: grantor, managingAuthorities: PROVISIONER, db
    });

    check("L7 the provisioning capability may suspend",
        suspended.success === true &&
        suspended.authority.status === AUTHORITY_STATUS.SUSPENDED &&
        suspended.authority.suspended_by === grantor &&
        suspended.authority.suspended_at !== null);

    check("L8 a suspended authority does not authorize",
        (await ask()).authorized === false);

    check("L9 suspending twice is refused - the state machine is "
        + "asked, not assumed",
        (await transitionAuthority(target, "SUSPEND", {
            actorId: grantor, managingAuthorities: PROVISIONER, db
        })).reason === STORE_ERROR.INVALID_TRANSITION);

    const resumed = await transitionAuthority(target, "RESUME", {
        actorId: grantor, managingAuthorities: PROVISIONER, db
    });

    check("L10 resume restores it, and clears the suspension "
        + "stamps rather than leaving them to contradict",
        resumed.success === true &&
        resumed.authority.status === AUTHORITY_STATUS.ACTIVE &&
        resumed.authority.suspended_at === null &&
        resumed.authority.suspended_by === null);

    check("L11 and it authorizes again",
        (await ask()).authorized === true);

    const revoked = await transitionAuthority(target, "REVOKE", {
        actorId: grantor, reason: "cp238 lifecycle",
        managingAuthorities: PROVISIONER, db
    });

    check("L12 revoke stamps who, when and why",
        revoked.success === true &&
        revoked.authority.status === AUTHORITY_STATUS.REVOKED &&
        revoked.authority.revoked_by === grantor &&
        revoked.authority.revoked_at !== null &&
        revoked.authority.revoked_reason === "cp238 lifecycle");

    check("L13 revocation is effective on the NEXT call, with no "
        + "cache to expire",
        (await ask()).authorized === false);

    check("L14 a revoked authority cannot be resumed - revocation "
        + "would otherwise be a suggestion",
        (await transitionAuthority(target, "RESUME", {
            actorId: grantor, managingAuthorities: PROVISIONER, db
        })).reason === STORE_ERROR.INVALID_TRANSITION);

    check("L15 nor suspended",
        (await transitionAuthority(target, "SUSPEND", {
            actorId: grantor, managingAuthorities: PROVISIONER, db
        })).reason === STORE_ERROR.INVALID_TRANSITION);

    check("L16 and the database refuses a resume even by raw SQL",
        (await refusedBy(
            `UPDATE production_approval_authorities
             SET status='ACTIVE', revoked_at=NULL, revoked_by=NULL,
                 revoked_reason=NULL
             WHERE id=$1`, [target])) !== null);

    check("L17 the revoked row SURVIVES - history is the point",
        await (async () => {
            const row = (await db.query(
                `SELECT status, revoked_by, revoked_reason
                 FROM production_approval_authorities
                 WHERE id=$1`, [target])).rows;
            return row.length === 1 &&
                row[0].status === AUTHORITY_STATUS.REVOKED;
        })());

    check("L18 and the scope it covered is now free to re-grant",
        (await grant()).success === true);

    check("L19 an unknown action is refused",
        await (async () => {
            for (const bogus of ["DELETE", "EXTEND", "WIDEN", "",
                null]) {
                const result = await transitionAuthority(
                    target, bogus, {
                        actorId: grantor,
                        managingAuthorities: PROVISIONER, db });
                if (result.success) { return false; }
            }
            return true;
        })());

    check("L20 a transition with no actor is refused",
        (await transitionAuthority(target, "SUSPEND", {
            actorId: null, managingAuthorities: PROVISIONER, db
        })).reason === STORE_ERROR.INVALID_GRANTOR);

    check("L21 lifecycleFor refuses a malformed row rather than "
        + "throwing, and fails closed",
        [null, undefined, [], "ACTIVE", 42, { status: "MADE_UP" }]
            .every((bad) =>
                lifecycleFor(bad, new Date()) === LIFECYCLE.REVOKED));

    check("L22 rowAuthorizes agrees with lifecycleFor",
        rowAuthorizes({
            status: "ACTIVE",
            expires_at: new Date(Date.now() + 1000)
        }, new Date()) === true &&
        rowAuthorizes({ status: "SUSPENDED" }, new Date()) === false);

    // ---- SUSPENDED AND REVOKED ARE DIFFERENT ANSWERS ----
    //
    // Two mutants survived by collapsing them: with either
    // branch removed, the fall-through reports REVOKED, which
    // refuses just the same - so nothing that only asked
    // "does it authorize" could tell. It matters to the person
    // reading the answer: one is reversible and the other is
    // not, and telling somebody their authority was revoked
    // when it was suspended sends them to the wrong
    // conversation.
    check("L23 lifecycleFor distinguishes SUSPENDED from "
        + "REVOKED, and both from ACTIVE and EXPIRED",
        (() => {
            const soon = new Date(Date.now() + 60_000);
            const ago = new Date(Date.now() - 60_000);
            return lifecycleFor({ status: "ACTIVE",
                expires_at: soon }, new Date()) ===
                LIFECYCLE.ACTIVE &&
                lifecycleFor({ status: "SUSPENDED",
                    expires_at: soon }, new Date()) ===
                    LIFECYCLE.SUSPENDED &&
                lifecycleFor({ status: "REVOKED",
                    expires_at: soon }, new Date()) ===
                    LIFECYCLE.REVOKED &&
                lifecycleFor({ status: "ACTIVE",
                    expires_at: ago }, new Date()) ===
                    LIFECYCLE.EXPIRED;
        })());

    check("L24 a suspended row reports SUSPENDED even when its "
        + "term has also lapsed - the suspension is the fact",
        lifecycleFor({
            status: "SUSPENDED",
            expires_at: new Date(Date.now() - 60_000)
        }, new Date()) === LIFECYCLE.SUSPENDED);

    check("L25 and the stored row's own status drives it - a "
        + "real suspended row reports SUSPENDED",
        await (async () => {
            const temp = await grant({
                scope: scope(ENV, APPROVAL_DIRECTION.PAYOUT,
                    "USDT_POLYGON", "LIFECYCLE_PROBE"),
                expiresAt: future() });
            await transitionAuthority(temp.authority.id,
                "SUSPEND", {
                    actorId: grantor,
                    managingAuthorities: PROVISIONER, db });
            const row = (await db.query(
                `SELECT *, now() AS read_at
                 FROM production_approval_authorities
                 WHERE id=$1`, [temp.authority.id])).rows[0];
            return lifecycleFor(row, row.read_at) ===
                LIFECYCLE.SUSPENDED;
        })());

    // ---- THE CAPABILITY CHECK INSIDE THE LOOP ----
    //
    // The query already filters on the capability, so removing
    // the second reading changed nothing any real row could
    // show. The `db` seam makes it observable: a row naming the
    // OPERATOR capability, with a scope that otherwise matches
    // exactly, must not authorize. The schema makes such a row
    // unwritable, which is why this is the only way to exercise
    // the branch - and why the branch is worth having, since it
    // is what holds if that WHERE clause is ever widened.
    check("L26 a row naming the OPERATOR capability does not "
        + "authorize, even with a perfectly matching scope",
        await (async () => {
            const result = await authorizeScope(holder, {
                derivedEnvironment: DERIVED,
                direction: APPROVAL_DIRECTION.DEPOSIT,
                network: CHAIN_A,
                provider: PROVIDER_A,
                db: stubDb([{
                    id: "11111111-2222-3333-4444-555555555555",
                    capability: AUTHORITY.RECONCILIATION_OPERATOR,
                    environment: ENV,
                    direction: APPROVAL_DIRECTION.DEPOSIT,
                    network: CHAIN_A,
                    provider: PROVIDER_A,
                    status: AUTHORITY_STATUS.ACTIVE,
                    expires_at: new Date(Date.now() + 60_000),
                    read_at: new Date()
                }])
            });
            return result.authorized === false;
        })());

    check("L26b and the same row naming the APPROVAL capability "
        + "DOES - so L26 is not passing for the wrong reason",
        await (async () => {
            const result = await authorizeScope(holder, {
                derivedEnvironment: DERIVED,
                direction: APPROVAL_DIRECTION.DEPOSIT,
                network: CHAIN_A,
                provider: PROVIDER_A,
                db: stubDb([{
                    id: "11111111-2222-3333-4444-555555555555",
                    capability: APPROVAL_CAPABILITY,
                    environment: ENV,
                    direction: APPROVAL_DIRECTION.DEPOSIT,
                    network: CHAIN_A,
                    provider: PROVIDER_A,
                    status: AUTHORITY_STATUS.ACTIVE,
                    expires_at: new Date(Date.now() + 60_000),
                    read_at: new Date()
                }])
            });
            return result.authorized === true;
        })());


    // ============================================================
    // E - EXPIRY, ON DATABASE TIME
    // ============================================================

    section("E - expiry");

    const shortLived = await grant({
        scope: scope(ENV, APPROVAL_DIRECTION.PAYOUT, CHAIN_B,
            PROVIDER_B),
        expiresAt: future(1500)
    });

    const askShort = () => authorizeScope(holder, {
        derivedEnvironment: DERIVED,
        direction: APPROVAL_DIRECTION.PAYOUT,
        network: CHAIN_B, provider: PROVIDER_B, db
    });

    check("E1 a short-lived authority is granted and authorizes",
        shortLived.success === true &&
        (await askShort()).authorized === true);

    await new Promise((resolve) => setTimeout(resolve, 1800));

    check("E2 and stops authorizing once its term lapses, with no "
        + "job having rewritten anything",
        (await askShort()).authorized === false);

    check("E3 the row still says ACTIVE - expiry is derived, not "
        + "stored, so there is no window where the column lies",
        (await db.query(
            `SELECT status FROM production_approval_authorities
             WHERE id=$1`, [shortLived.authority.id]
        )).rows[0].status === AUTHORITY_STATUS.ACTIVE);

    check("E4 lifecycleFor reports it EXPIRED",
        await (async () => {
            const row = (await db.query(
                `SELECT *, now() AS read_at
                 FROM production_approval_authorities
                 WHERE id=$1`, [shortLived.authority.id])).rows[0];
            return lifecycleFor(row, row.read_at) ===
                LIFECYCLE.EXPIRED;
        })());

    check("E5 the boundary is closed: now >= expires_at is "
        + "expired, now < expires_at is active",
        (() => {
            const at = new Date("2026-09-21T12:00:00.000Z");
            const row = { status: "ACTIVE", expires_at: at };
            return lifecycleFor(row, at) === LIFECYCLE.EXPIRED &&
                lifecycleFor(row,
                    new Date(at.getTime() - 1)) ===
                    LIFECYCLE.ACTIVE &&
                lifecycleFor(row,
                    new Date(at.getTime() + 1)) ===
                    LIFECYCLE.EXPIRED;
        })());

    check("E6 an unreadable term is expired - a typo must not "
        + "become a permanent grant",
        ["soon", "", null, undefined, {}]
            .every((bad) =>
                lifecycleFor({ status: "ACTIVE", expires_at: bad },
                    new Date()) === LIFECYCLE.EXPIRED));

    check("E7 an unreadable clock is expired too",
        ["not-a-time", null, undefined]
            .every((bad) =>
                lifecycleFor({
                    status: "ACTIVE",
                    expires_at: new Date(Date.now() + 1e6)
                }, bad) === LIFECYCLE.EXPIRED));

    check("E8 an expired-but-ACTIVE row still occupies its scope "
        + "- who holds a rail must not depend on when you ask",
        (await grant({
            scope: scope(ENV, APPROVAL_DIRECTION.PAYOUT, CHAIN_B,
                PROVIDER_B),
            expiresAt: future()
        })).reason === STORE_ERROR.DUPLICATE_ACTIVE_SCOPE);

    check("E9 the database refuses a term at or before the grant",
        (await refusedBy(
            `INSERT INTO production_approval_authorities
             (user_id, capability, environment, direction,
              network, provider, granted_by, granted_at, expires_at)
             VALUES ($1, $2, $3, 'DEPOSIT', $4, $5, $6,
                     now(), now() - interval '1 second')`,
            [holder, APPROVAL_CAPABILITY, ENV, CHAIN_C, PROVIDER_B,
                grantor])) !== null);

    check("E10 the store never reads the application clock to "
        + "judge expiry",
        (() => {
            const from = STORE_SRC.indexOf(
                "export async function authorizeScope");
            const body = executable(STORE_SRC.slice(from));
            return !/Date\.now\(\)|new Date\(\)/.test(body);
        })());


    // ============================================================
    // T - TAMPER RESISTANCE
    // ============================================================

    section("T - tamper resistance");

    // ---- A ROW WITH KNOWN VALUES, GRANTED FOR THIS SECTION ----
    //
    // A first version picked "any ACTIVE row" and T5 was flaky
    // one run in two: if the row it happened to pick already
    // belonged to `stranger`, then
    // `SET user_id = stranger` changed nothing, the trigger's
    // IS DISTINCT FROM comparison was false, and the UPDATE
    // succeeded without widening anything.
    //
    // A tamper test has to CHANGE something to be a tamper test.
    // So the row is issued here, with values nothing else uses,
    // and every UPDATE below is a genuine modification.
    const tamperTarget = await grant({
        userId: holder,
        scope: scope(ENV, APPROVAL_DIRECTION.DEPOSIT, CHAIN_C,
            "TAMPER_TARGET_PROVIDER"),
        expiresAt: future()
    });

    check("T0 the tamper target was issued, so every UPDATE below "
        + "genuinely changes something",
        tamperTarget.success === true &&
        tamperTarget.authority.user_id === holder &&
        tamperTarget.authority.network === CHAIN_C &&
        tamperTarget.authority.provider === "TAMPER_TARGET_PROVIDER",
        JSON.stringify(tamperTarget.reason));

    const live = tamperTarget.authority.id;

    check("T1 the network cannot be widened by UPDATE",
        (await refusedBy(
            `UPDATE production_approval_authorities
             SET network='USDT_ETHEREUM' WHERE id=$1`,
            [live])) === "23001:");

    check("T2 nor the direction",
        (await refusedBy(
            `UPDATE production_approval_authorities
             SET direction='PAYOUT' WHERE id=$1`,
            [live])) === "23001:");

    check("T3 nor the provider",
        (await refusedBy(
            `UPDATE production_approval_authorities
             SET provider='anybody' WHERE id=$1`,
            [live])) === "23001:");

    check("T4 nor the environment - a scratch grant cannot be "
        + "promoted to production by UPDATE",
        (await refusedBy(
            `UPDATE production_approval_authorities
             SET environment='PRODUCTION' WHERE id=$1`,
            [live])) === "23001:");

    check("T5 nor the holder",
        (await refusedBy(
            `UPDATE production_approval_authorities
             SET user_id=$2 WHERE id=$1`,
            [live, stranger])) === "23001:");

    check("T6 nor the capability",
        (await refusedBy(
            `UPDATE production_approval_authorities
             SET capability='RECONCILIATION_OPERATOR'
             WHERE id=$1`, [live])) === "23001:");

    check("T7 the TERM cannot be extended - renewal is a new row",
        (await refusedBy(
            `UPDATE production_approval_authorities
             SET expires_at = now() + interval '10 years'
             WHERE id=$1`, [live])) === "23001:");

    check("T8 the provenance cannot be rewritten",
        (await refusedBy(
            `UPDATE production_approval_authorities
             SET granted_by=$2 WHERE id=$1`,
            [live, stranger])) === "23001:" &&
        (await refusedBy(
            `UPDATE production_approval_authorities
             SET granted_at = now() - interval '1 year'
             WHERE id=$1`, [live])) === "23001:");

    check("T9 DELETE is refused - revocation keeps the row",
        (await refusedBy(
            `DELETE FROM production_approval_authorities
             WHERE id=$1`, [live])) === "23001:");

    // ---- NARROWED BY CP240, NOT WEAKENED ----
    //
    // CP240 added a NOT NULL foreign key from
    // production_approval_decisions to this table, so PostgreSQL
    // now refuses the TRUNCATE for a SECOND reason and gets there
    // first: 0A000, "cannot truncate a table referenced in a
    // foreign key constraint". The append-only trigger is still
    // there and still fires when the reference is not.
    //
    // Both are refusals and both are the right answer, so the
    // assertion accepts either - and T10b proves the trigger is
    // the one that answers when the foreign key has nothing to
    // say, so this is not a hole the newer refusal papers over.
    check("T10 TRUNCATE is refused - by the append-only trigger, "
        + "or by the CP240 foreign key that now points here",
        ["23001:", "0A000:"].includes(await refusedBy(
            `TRUNCATE production_approval_authorities`)));

    check("T10b the append-only trigger is still the owner - "
        + "CASCADE satisfies the foreign key and the TRUNCATE "
        + "is refused anyway",
        (await refusedBy(
            `TRUNCATE production_approval_authorities CASCADE`))
            === "23001:");

    check("T11 the lifecycle columns ARE writable - a revocation "
        + "that could not be written would be worse than none",
        await (async () => {
            const temp = await grant({
                scope: scope(ENV, APPROVAL_DIRECTION.DEPOSIT,
                    CHAIN_C, PROVIDER_B),
                expiresAt: future() });
            const moved = await transitionAuthority(
                temp.authority.id, "REVOKE", {
                    actorId: grantor, reason: "writable",
                    managingAuthorities: PROVISIONER, db });
            return moved.success === true;
        })());

    check("T12 a status that disagrees with its stamps is refused",
        (await refusedBy(
            `UPDATE production_approval_authorities
             SET status='REVOKED' WHERE id=$1`, [live])) ===
        "23514:production_approval_authorities_revocation_agrees");

    check("T13 and a suspension without stamps is refused too",
        (await refusedBy(
            `UPDATE production_approval_authorities
             SET status='SUSPENDED' WHERE id=$1`, [live])) ===
        "23514:production_approval_authorities_suspension_agrees");

    check("T14 an invented status is refused",
        (await refusedBy(
            `UPDATE production_approval_authorities
             SET status='SUPER_ACTIVE' WHERE id=$1`, [live])) ===
        "23514:production_approval_authorities_status_check");

    check("T15 a revocation reason without a revocation is refused",
        (await refusedBy(
            `UPDATE production_approval_authorities
             SET revoked_reason='no' WHERE id=$1`, [live])) ===
        "23514:production_approval_authorities_reason_is_earned");


    // ============================================================
    // Z - CONCURRENCY
    // ============================================================

    section("Z - concurrency");

    check("Z1 two simultaneous grants for the same scope produce "
        + "exactly ONE active authority",
        await (async () => {
            const raceHolder = await makeUser();
            const raceScope = scope(ENV,
                APPROVAL_DIRECTION.DEPOSIT, CHAIN_C, PROVIDER_A);
            const both = await Promise.all([
                grant({ userId: raceHolder, scope: raceScope }),
                grant({ userId: raceHolder, scope: raceScope })
            ]);
            const live = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_authorities
                 WHERE user_id=$1 AND status='ACTIVE'`,
                [raceHolder])).rows[0].n;
            return both.filter((r) => r.success).length === 1 &&
                both.filter((r) => r.reason ===
                    STORE_ERROR.DUPLICATE_ACTIVE_SCOPE)
                    .length === 1 &&
                live === 1;
        })());

    check("Z2 two simultaneous revocations: one succeeds, one is "
        + "told the record moved",
        await (async () => {
            const raceHolder = await makeUser();
            const issued = await grant({
                userId: raceHolder,
                scope: scope(ENV, APPROVAL_DIRECTION.PAYOUT,
                    CHAIN_C, PROVIDER_A) });
            const both = await Promise.all([
                transitionAuthority(issued.authority.id, "REVOKE", {
                    actorId: grantor, reason: "a",
                    managingAuthorities: PROVISIONER, db }),
                transitionAuthority(issued.authority.id, "REVOKE", {
                    actorId: grantor, reason: "b",
                    managingAuthorities: PROVISIONER, db })
            ]);
            return both.filter((r) => r.success).length === 1 &&
                both.filter((r) => r.reason ===
                    STORE_ERROR.INVALID_TRANSITION).length === 1;
        })());

    check("Z3 a revoke racing a grant leaves no unauthorized "
        + "survivor: the scope ends with at most one active row",
        await (async () => {
            const raceHolder = await makeUser();
            const raceScope = scope(ENV,
                APPROVAL_DIRECTION.DEPOSIT, CHAIN_B, PROVIDER_B);
            const issued = await grant({
                userId: raceHolder, scope: raceScope });
            await Promise.all([
                transitionAuthority(issued.authority.id, "REVOKE", {
                    actorId: grantor, reason: "race",
                    managingAuthorities: PROVISIONER, db }),
                grant({ userId: raceHolder, scope: raceScope })
            ]);
            const live = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_authorities
                 WHERE user_id=$1 AND status='ACTIVE'`,
                [raceHolder])).rows[0].n;
            return live <= 1;
        })());

    check("Z4 a suspension racing an authorization cannot be "
        + "beaten by a stale read - there is no cache",
        await (async () => {
            const raceHolder = await makeUser();
            const raceScope = scope(ENV,
                APPROVAL_DIRECTION.PAYOUT, CHAIN_B, PROVIDER_A);
            const issued = await grant({
                userId: raceHolder, scope: raceScope });
            await transitionAuthority(issued.authority.id,
                "SUSPEND", {
                    actorId: grantor,
                    managingAuthorities: PROVISIONER, db });
            const after = await authorizeScope(raceHolder, {
                derivedEnvironment: DERIVED,
                direction: APPROVAL_DIRECTION.PAYOUT,
                network: CHAIN_B, provider: PROVIDER_A, db });
            return after.authorized === false;
        })());

    check("Z5 the transition reads under a lock and guards the "
        + "write on the status it read",
        (() => {
            const sql = withStrings(STORE_SRC);
            return /SELECT[\s\S]{0,140}FOR UPDATE/.test(sql) &&
                /AND status = \$\{plan\.guard\}/.test(sql);
        })());

    check("Z6 there is no authorization cache anywhere in the "
        + "store",
        !/cache|memo|ttl|setTimeout|setInterval/i
            .test(STORE_CODE));


    // ============================================================
    // S - CLIENT REQUEST SCREENING
    // ============================================================

    section("S - client screening");

    check("S1 every field CP237 forbids is still refused, "
        + "including CP238's new lifecycle ones",
        CLIENT_AUTHORITY_FIELDS.every((field) =>
            screenAuthorityClaim({ [field]: "x" }).ok === false),
        CLIENT_AUTHORITY_FIELDS.filter((field) =>
            screenAuthorityClaim({ [field]: "x" }).ok).join(" "));

    check("S2 a client-supplied expiry is refused as a LIFECYCLE "
        + "claim, not as something vaguer",
        ["expiresAt", "expires_at", "expiry", "ttl"]
            .every((field) =>
                screenAuthorityClaim({ [field]: "2099-01-01" })
                    .refusal ===
                AUTHORITY_REFUSAL.CALLER_SUPPLIED_LIFECYCLE));

    check("S3 a client-supplied status is refused the same way",
        ["status", "state", "lifecycle"]
            .every((field) =>
                screenAuthorityClaim({ [field]: "ACTIVE" })
                    .refusal ===
                AUTHORITY_REFUSAL.CALLER_SUPPLIED_LIFECYCLE));

    // ---- THE CODE PER CATEGORY, NOT JUST ok === false ----
    //
    // S1 asserts only that every forbidden field is refused, and
    // two mutants survived by emptying a whole category: the
    // field then fell through to UNKNOWN_REQUEST_FIELD, which is
    // still a refusal, so S1 stayed green while the screen had
    // stopped recognising what it was looking at.
    check("S3b an environment claim is refused AS an environment "
        + "claim, not as an unrecognised field",
        ["environment", "env", "deployment"].every((field) =>
            screenAuthorityClaim({ [field]: "PRODUCTION" })
                .refusal ===
            AUTHORITY_REFUSAL.CALLER_SUPPLIED_ENVIRONMENT));

    check("S3c a capability claim is refused AS a capability "
        + "claim",
        ["capability", "authority", "authorityId",
            "grantedAuthorities", "role", "permissions"]
            .every((field) =>
                screenAuthorityClaim({ [field]: "x" }).refusal ===
                AUTHORITY_REFUSAL.CALLER_SUPPLIED_CAPABILITY));

    check("S3d a scope claim, an identity claim and a verdict "
        + "each get their own code too",
        screenAuthorityClaim({ scope: {} }).refusal ===
            AUTHORITY_REFUSAL.CALLER_SUPPLIED_SCOPE &&
        screenAuthorityClaim({ approverId: "x" }).refusal ===
            AUTHORITY_REFUSAL.CALLER_SUPPLIED_IDENTITY &&
        screenAuthorityClaim({ approved: true }).refusal ===
            AUTHORITY_REFUSAL.CALLER_SUPPLIED_VERDICT);

    check("S3e and an UNKNOWN field is the only thing that gets "
        + "the unknown code",
        screenAuthorityClaim({ wibble: 1 }).refusal ===
            AUTHORITY_REFUSAL.UNKNOWN_REQUEST_FIELD &&
        CLIENT_AUTHORITY_FIELDS.every((field) =>
            screenAuthorityClaim({ [field]: "x" }).refusal !==
            AUTHORITY_REFUSAL.UNKNOWN_REQUEST_FIELD),
        CLIENT_AUTHORITY_FIELDS.filter((field) =>
            screenAuthorityClaim({ [field]: "x" }).refusal ===
            AUTHORITY_REFUSAL.UNKNOWN_REQUEST_FIELD).join(" "));

    check("S4 a client-supplied provenance is refused",
        ["grantedAt", "granted_by", "revokedAt", "suspended_at"]
            .every((field) =>
                screenAuthorityClaim({ [field]: "x" }).ok === false));

    check("S5 the brief's hostile body still manufactures nothing",
        (() => {
            const hostile = {
                environment: "PRODUCTION", direction: "PAYOUT",
                network: "USDT_TRON", provider: "synthetic",
                approved: true, status: "ACTIVE",
                expiresAt: "2099-01-01T00:00:00.000Z"
            };
            return screenAuthorityClaim(hostile).ok === false &&
                screenAuthorityClaim(hostile).refusal ===
                    AUTHORITY_REFUSAL.CALLER_SUPPLIED_VERDICT;
        })());

    check("S6 the store's grant path has no parameter a request "
        + "could fill for status or capability",
        !/status\s*[,:]\s*(status|options\.status)/
            .test(STORE_CODE) &&
        /'ACTIVE'/.test(withStrings(STORE_SRC)));

    check("S7 a body naming only the OBJECT is still accepted",
        screenAuthorityClaim({
            direction: "DEPOSIT", network: CHAIN_A,
            provider: PROVIDER_A
        }).ok === true &&
        REQUEST_SUBJECT_FIELDS.every((field) =>
            !CLIENT_AUTHORITY_FIELDS.includes(field)));

    check("S8 CP237's gate and CP238's store agree on the record "
        + "shape - a stored row feeds straight into the contract",
        await (async () => {
            const row = (await db.query(
                `SELECT *, now() AS read_at
                 FROM production_approval_authorities
                 WHERE status='ACTIVE' LIMIT 1`)).rows[0];
            const record = asAuthorityRecord(row, row.read_at);
            const decided = authorizeScopedApproval({
                request: {
                    direction: row.direction,
                    network: row.network,
                    provider: row.provider
                },
                authority: record,
                grantedAuthorities: [APPROVAL_CAPABILITY],
                derivedEnvironment: DERIVED,
                now: new Date(row.read_at).toISOString()
            });
            return record.state === AUTHORITY_STATE.PROVISIONED &&
                decided.authorized === true;
        })());

    check("S9 and a revoked row feeds in as REVOKED, refusing",
        await (async () => {
            const row = (await db.query(
                `SELECT *, now() AS read_at
                 FROM production_approval_authorities
                 WHERE status='REVOKED' LIMIT 1`)).rows[0];
            const record = asAuthorityRecord(row, row.read_at);
            const decided = authorizeScopedApproval({
                request: {
                    direction: row.direction,
                    network: row.network,
                    provider: row.provider
                },
                authority: record,
                grantedAuthorities: [APPROVAL_CAPABILITY],
                derivedEnvironment: DERIVED,
                now: new Date(row.read_at).toISOString()
            });
            return record.state === AUTHORITY_STATE.REVOKED &&
                decided.authorized === false;
        })());


    // ============================================================
    // O - RECONCILIATION OPERATOR SEPARATION
    // ============================================================

    section("O - operator separation");

    check("O1 the operator still holds exactly one capability",
        await hasAuthority(operator,
            AUTHORITY.RECONCILIATION_OPERATOR, { db }) === true &&
        await hasAuthority(operator, APPROVAL_CAPABILITY,
            { db }) === false);

    check("O2 and can still do its own work",
        (await authorizeReconciliationReview(operator, { db }))
            .authorized === true);

    check("O3 it cannot GRANT a production approval authority",
        (await grant({
            grantedBy: operator,
            scope: scope(AUDIT_ENVIRONMENT.PRODUCTION,
                APPROVAL_DIRECTION.DEPOSIT, CHAIN_A, PROVIDER_A),
            provisioningAuthorities:
                [AUTHORITY.RECONCILIATION_OPERATOR]
        })).success === false);

    check("O4 nor revoke, suspend, resume or change a scope",
        await (async () => {
            for (const action of ["REVOKE", "SUSPEND", "RESUME"]) {
                const result = await transitionAuthority(
                    live, action, {
                        actorId: operator,
                        managingAuthorities: [
                            AUTHORITY.RECONCILIATION_OPERATOR],
                        db });
                if (result.success) { return false; }
            }
            return true;
        })());

    check("O5 nor extend an expiry - there is no such operation "
        + "for anybody, at any capability",
        !/extendExpiry|renewAuthority|updateExpiry/
            .test(STORE_CODE));

    check("O6 no review module imports the approval store",
        ["server/reconciliation/ReconciliationReviewService.js",
            "server/reconciliation/ReviewIntegrityContract.js",
            "server/routes/reconciliation.routes.js"]
            .every((file) =>
                !/ProductionApprovalAuthority/
                    .test(executable(read(file)))));

    check("O7 CP236 is unchanged - its contract still imports "
        + "nothing and issues no SQL",
        (() => {
            const cp236 = executable(read(
                "server/reconciliation/ReviewIntegrityContract.js"));
            return !/^\s*import\s/m.test(cp236) &&
                !/\b(SELECT|INSERT|UPDATE|DELETE)\b/i.test(cp236);
        })());

    check("O8 no resolution reason is a capability or a "
        + "provisioning authority",
        reviewIntegrity.ALL_RESOLUTION_REASONS.every((reason) =>
            reason !== APPROVAL_CAPABILITY &&
            reason !== REQUIRED_PROVISIONING_AUTHORITY));

    check("O9 no HTTP route reaches the approval authority store",
        (() => {
            const routes = fs
                .readdirSync(path.join(ROOT, "server/routes"))
                .filter((name) => name.endsWith(".js"));
            return routes.every((name) =>
                !/ProductionApprovalAuthority|grantScopedAuthority|transitionAuthority/
                    .test(executable(
                        read(`server/routes/${name}`))));
        })());

    // ---- WORD BOUNDARIES, BECAUSE `expires.` CONTAINS `res.` ----
    //
    // A first version of this used /res\./ and failed on
    // `expires.getTime()`. The twenty-eighth instance of the
    // same trap in this project: a scanner must match the THING,
    // not a run of letters that happens to appear inside it.
    check("O10 the store defines no express router and no handler",
        !/\bexpress\b|\brouter\.|\breq\.|\bres\./.test(STORE_CODE),
        (STORE_CODE.match(
            /.{0,20}(\bexpress\b|\brouter\.|\breq\.|\bres\.).{0,15}/)
            || [""])[0]);

    check("O10b and the detector still CATCHES a handler, while "
        + "leaving `expires.getTime()` alone",
        /\bexpress\b|\brouter\.|\breq\.|\bres\./
            .test("import express from \"express\";") &&
        /\bexpress\b|\brouter\.|\breq\.|\bres\./
            .test("return res.status(200).json(x);") &&
        !/\bexpress\b|\brouter\.|\breq\.|\bres\./
            .test("const at = expires.getTime();"));


    // ============================================================
    // P-AFTER - THE POSTURE
    // ============================================================

    section("P-AFTER - posture unchanged");

    const posture = await describeAuthorityPosture({ db });

    check("P-AFTER-a synthetic rows exist, so the counters are "
        + "not merely stuck at zero",
        posture.totalRows > 10 && posture.activeRows > 0);

    check("P-AFTER-b and not ONE of them is production",
        posture.productionRows === 0 &&
        posture.provisioned === false);

    check("P-AFTER-c the provisioning capability is still "
        + "unprovisioned",
        posture.provisioningProvisioned === false &&
        posture.provisioningCapability ===
            REQUIRED_PROVISIONING_AUTHORITY);

    check("P-AFTER-d `provisioned` means PRODUCTION-provisioned, "
        + "not 'some row exists'",
        posture.activeRows > 0 && posture.provisioned === false);

    // ---- THE DETECTOR IS SHOWN TO WORK ----
    //
    // P-AFTER-b and -d are vacuous on their own: a posture
    // hard-coded to `provisioned: false` would satisfy both, and
    // a mutant that did exactly that survived. There is no way
    // to produce a real production row here - the CHECK refuses
    // it, which is the point - so the count is fed in through
    // the `db` seam instead.
    check("P-AFTER-d2 and it would say PROVISIONED if a "
        + "production row ever appeared",
        await (async () => {
            const wouldBe = await describeAuthorityPosture({
                db: stubDb([{ total: 1, active: 1, production: 1 }])
            });
            return wouldBe.provisioned === true &&
                wouldBe.productionRows === 1;
        })());

    check("P-AFTER-d3 and it stays false for active rows that "
        + "are not production, which is today's real answer",
        await (async () => {
            const wouldBe = await describeAuthorityPosture({
                db: stubDb([{ total: 9, active: 7, production: 0 }])
            });
            return wouldBe.provisioned === false &&
                wouldBe.activeRows === 7;
        })());

    check("P-AFTER-e every stored row is SCRATCH",
        await (async () => {
            const environments = (await db.query(
                `SELECT DISTINCT environment
                 FROM production_approval_authorities`
            )).rows.map((row) => row.environment);
            return environments.length === 1 &&
                environments[0] === AUDIT_ENVIRONMENT.SCRATCH;
        })());

    check("P-AFTER-f every stored row names the one capability",
        await (async () => {
            const capabilities = (await db.query(
                `SELECT DISTINCT capability
                 FROM production_approval_authorities`
            )).rows.map((row) => row.capability);
            return capabilities.length === 1 &&
                capabilities[0] === APPROVAL_CAPABILITY;
        })());

    check("P-AFTER-g every stored row has a finite term",
        (await db.query(
            `SELECT COUNT(*)::int AS n
             FROM production_approval_authorities
             WHERE expires_at IS NULL`)).rows[0].n === 0);

    check("P-AFTER-h user_authorities holds only the operator "
        + "capability - CP238 wrote nothing there",
        await (async () => {
            const rows = (await db.query(
                `SELECT DISTINCT authority FROM user_authorities`
            )).rows.map((row) => row.authority);
            return rows.length === 1 &&
                rows[0] === AUTHORITY.RECONCILIATION_OPERATOR;
        })());

    check("P-AFTER-i and CP237's own counter still reads zero",
        await countApprovalGrants({ db }) === 0);

    check("P-AFTER-j the authority vocabulary did not grow",
        JSON.stringify(Object.values(AUTHORITY).sort()) ===
            BASELINE.authorities &&
        JSON.stringify([...GRANTABLE].sort()) ===
            BASELINE.grantable);

    check("P-AFTER-k the deposit allowlist is still empty",
        JSON.stringify(deposits.SUPPORTED_DEPOSIT_NETWORKS) ===
            BASELINE.depositAllowlist &&
        deposits.SUPPORTED_DEPOSIT_NETWORKS.length === 0);

    check("P-AFTER-l the payout allowlist is still empty",
        JSON.stringify(payouts.SUPPORTED_PAYOUT_NETWORKS) ===
            BASELINE.payoutAllowlist &&
        payouts.SUPPORTED_PAYOUT_NETWORKS.length === 0);

    check("P-AFTER-m storing grants for six KNOWN networks "
        + "supported none of them",
        JSON.stringify(KNOWN_NETWORKS) === BASELINE.knownNetworks &&
        KNOWN_NETWORKS.filter(isSupportedNetwork).length === 0);

    check("P-AFTER-n neither rail became implemented",
        deposits.DEPOSIT_RAIL_IMPLEMENTED ===
            BASELINE.depositRail &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED ===
            BASELINE.payoutRail &&
        deposits.DEPOSIT_RAIL_IMPLEMENTED === true &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED === true);

    check("P-AFTER-o compliance is still not configured",
        compliance.COMPLIANCE_POLICY_CONFIGURED ===
            BASELINE.compliance &&
        JSON.stringify(compliance.ALLOWED_JURISDICTIONS) ===
            BASELINE.jurisdictions);

    check("P-AFTER-p no validator was registered",
        registeredValidatorCount() === BASELINE.validators &&
        productionValidatorCount() ===
            BASELINE.productionValidators &&
        productionValidatorCount() === 0);

    check("P-AFTER-q no approval record was created",
        (await db.query(
            `SELECT COUNT(*)::int AS n
             FROM production_approval_audit`)).rows[0].n === 0);

    check("P-AFTER-r no wallet, escrow or withdrawal row was "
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

    check("P-AFTER-s the global surface is unchanged",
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
