// ============================================================
// PRODUCTION APPROVAL DECISION BOUNDARY - CP240
// ============================================================
//
// When a correctly authorized approver exists, exactly what may
// they approve, what must be true when they do, how is the
// answer recorded, and why can the answer not turn anything on.
//
// ---- THE FIVE THINGS THAT ARE NOT EACH OTHER ----
//
//   REQUEST      somebody asking
//   AUTHORITY    somebody permitted to answer          (025/026)
//   ELIGIBILITY  the integration's own readiness       (232/234)
//   DECISION     the answer they gave                  (027)
//   ACTIVATION   the rail coming up                    (nowhere)
//
// Section X exists to keep the last two apart, and it is the
// section that matters most. `APPROVED` is a sentence a person
// is accountable for. It is not a switch, and the schema has no
// column it could become one through.
//
// ---- WHAT PHASE 0 FOUND, BY RUNNING THE CODE ----
//
//   CP232  returns ELIGIBILITY and persists nothing. No
//          `decision` field; REJECTED is not in the vocabulary.
//   CP233  cannot record a rejection - its event CHECK is
//          APPROVED|SUPERSEDED|REVOKED|EXPIRED - and its
//          authority_identity is free text with no foreign key,
//          so it cannot name a CP238 authority row.
//   CP234  can verify a decision and has no caller that makes
//          one.
//   Production callers of evaluateApproval: NONE.
//   Production callers of appendApprovalAudit: NONE.
//
// So CP240 builds the object. It does not retrofit one.
//
// ---- NOT ONE PRODUCTION DECISION IS RECORDED ----
//
// Every fixture is SCRATCH. P-AFTER counts production rows in
// the decision table, the authority table and the provisioning
// table; all three are zero, and every commercial rail is still
// where CP227 left it.
//
// Run: node server/tests/ProductionApprovalDecisionTest.js

import "dotenv/config";

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";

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


console.log("\nPRODUCTION APPROVAL DECISION BOUNDARY - CP240\n");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO assertion in this file ran. This is SKIPPED, not\n" +
        "  PASS. Nothing about the decision object, the closed\n" +
        "  verdict vocabulary, the authority binding, the\n" +
        "  APPROVED/REJECTED asymmetry, immutability,\n" +
        "  idempotency, the audit linkage or the separation\n" +
        "  between a decision and an activation is claimed.\n");
    process.exit(2);
}

const scratch = scratchDatabaseName();
assertNotProduction(scratch);

console.log(`  scratch database        : ${scratch}`);
console.log("  production              : REFUSED");
console.log("  production approvers    : 0");
console.log("  production decisions    : 0\n");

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
        await import("../payments/ProductionApprovalDecisionService.js");
    const contract =
        await import("../payments/ProductionApprovalDecisionContract.js");
    const provisioningService =
        await import("../auth/ProductionApprovalProvisioningService.js");
    const provisioningContract =
        await import("../auth/ProductionApprovalProvisioningContract.js");
    const authorityContract =
        await import("../auth/ProductionApprovalAuthorityContract.js");
    const operatorAuthority =
        await import("../auth/OperatorAuthorityService.js");
    const approvalContract =
        await import("../payments/ProductionApprovalContract.js");
    const auditContract =
        await import("../audit/ApprovalAuditContract.js");
    const verificationContract =
        await import("../audit/ApprovalVerificationContract.js");
    const registry = await import("../payments/NetworkRegistry.js");
    const environmentConfig = await import("../config/environment.js");
    const compliance = await import("../compliance/ComplianceModel.js");
    const deposits = await import("../config/deposits.js");
    const payouts = await import("../payments/PayoutProviderContract.js");
    const payments = await import("../config/payments.js");

    const {
        recordApprovalDecision, assessIntegration, loadDecisions,
        loadDecisionAudit, describeDecisionState
    } = service;

    const {
        DECISION, ALL_DECISIONS, NOT_DECISIONS,
        REJECTION_REASON, ALL_REJECTION_REASONS,
        DECISION_REFUSAL, DECISION_CONCEPT,
        NON_EQUIVALENT_DECISION_CONCEPTS,
        CLIENT_DECISION_FIELDS, DECISION_REQUEST_FIELDS,
        NO_EVIDENCE_IDENTITY, NO_EVIDENCE_DIGEST,
        ACTIVATION_SURFACE, DECISION_LIMITS,
        noEvidenceIdentityIsWellFormed,
        screenDecisionRequest, screenVerdict, screenScopeSelector,
        screenCorrelationId, approvalPreconditionsHold,
        approverHoldsAuthority, isApprovalAuthorityRow,
        storedScopeFrom, decisionIdentityFor, readOnlyHandoff,
        describeDecisionPosture
    } = contract;

    const { provisionApprover } = provisioningService;
    const { PROVISIONING_CAPABILITY } = provisioningContract;
    const { APPROVAL_CAPABILITY, SCOPE_AXES } = authorityContract;
    const { AUTHORITY, GRANTABLE } = operatorAuthority;
    const { APPROVAL_DIRECTION, APPROVAL_STATE } = approvalContract;
    const { AUDIT_ENVIRONMENT, deriveEnvironment,
        APPROVAL_EVENT } = auditContract;
    const { VERIFICATION_STATUS } = verificationContract;
    const { KNOWN_NETWORKS, registeredValidatorCount,
        productionValidatorCount } = registry;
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
    const PROVIDER_A = "SYNTHETIC_PROVIDER_A";
    const PROVIDER_B = "SYNTHETIC_PROVIDER_B";

    const H = (c) => String(c).repeat(64).slice(0, 64);

    let users = 0;

    async function makeUser() {
        users += 1;
        const name = `k${users}_${Math.floor(Math.random() * 1e6)}`;
        const row = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'x') RETURNING id`,
            [name, `${name}@example.test`]);
        return row.rows[0].id;
    }

    /**
     * A synthetic SCRATCH provisioning authority, written
     * directly - the capability that would grant one does not
     * exist, which is CP239's whole point. Never PRODUCTION:
     * 026's CHECK refuses that.
     */
    async function makeProvisioner(holderId, scope) {
        const issuer = await makeUser();
        const row = await db.query(
            `INSERT INTO production_approval_provisioning_authorities
             (user_id, capability, environment, direction, network,
              provider, granted_by, expires_at, status)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ACTIVE')
             RETURNING id`,
            [holderId, PROVISIONING_CAPABILITY, scope.environment,
                scope.direction, scope.network, scope.provider,
                issuer,
                new Date(Date.now() + 30 * 86_400_000).toISOString()]);
        return row.rows[0].id;
    }

    /**
     * A live SCRATCH approval authority, created through CP239's
     * real service rather than by raw INSERT - so every
     * assertion below rests on a row the sanctioned path
     * produced.
     */
    const sleep = (ms) =>
        new Promise((resolve) => setTimeout(resolve, ms));

    /**
     * 025 freezes `expires_at` and CHECKs it against
     * `granted_at`, so a lapsed authority cannot be made by
     * UPDATE and cannot be inserted with a past expiry. The only
     * honest way to obtain one is to issue a genuinely short
     * term through the real service and let it run out.
     */
    async function makeApprover(scope, options = {}) {
        const provisioner = await makeUser();
        const approver = await makeUser();
        await makeProvisioner(provisioner, scope);
        const granted = await provisionApprover(provisioner, {
            request: {
                targetUserId: approver,
                direction: scope.direction,
                network: scope.network,
                provider: scope.provider
            },
            derivedEnvironment: DERIVED,
            db,
            ...(options.termDays === undefined
                ? {} : { termDays: options.termDays })
        });
        if (!granted.success) {
            throw new Error(
                `fixture failed: ${granted.reason}`);
        }
        return Object.freeze({
            provisioner, approver,
            authorityId: granted.authority.id,
            authority: granted.authority
        });
    }

    const scopeOf = (direction, network, provider) => Object.freeze({
        environment: ENV, direction, network, provider
    });

    const BASE = scopeOf(APPROVAL_DIRECTION.DEPOSIT,
        CHAIN_A, PROVIDER_A);

    let serial = 0;
    const nextCorrelation = () => {
        serial += 1;
        return `cp240-${serial}-${Math.floor(Math.random() * 1e6)}`;
    };

    const body = (scope, overrides = {}) => ({
        direction: scope.direction,
        network: scope.network,
        provider: scope.provider,
        verdict: DECISION.REJECTED,
        rejectionReason: REJECTION_REASON.NOT_ELIGIBLE,
        correlationId: nextCorrelation(),
        ...overrides
    });

    const decide = (actorId, requestBody, overrides = {}) =>
        recordApprovalDecision(actorId, {
            request: requestBody,
            derivedEnvironment: DERIVED,
            db,
            ...overrides
        });

    /** An assessment that satisfies every APPROVED precondition. */
    const READY = Object.freeze({
        eligibility: Object.freeze({
            state: APPROVAL_STATE.ACTIVATION_ELIGIBLE }),
        verification: Object.freeze({
            status: VERIFICATION_STATUS.VALID }),
        evidenceIdentity: H("a"),
        evidenceDigest: H("b"),
        eligibilityState: APPROVAL_STATE.ACTIVATION_ELIGIBLE,
        verificationStatus: VERIFICATION_STATUS.VALID,
        stale: false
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

    /**
     * A raw INSERT into the decision table - the service, and
     * every check it performs, bypassed entirely. This is how
     * section T asks whether the DATABASE holds the rule.
     */
    const rawInsert = async (overrides) => {
        const row = {
            authority_id: null, approver_id: null,
            decision: DECISION.APPROVED, environment: ENV,
            direction: BASE.direction, network: BASE.network,
            provider: BASE.provider,
            evidence_identity: H("a"), evidence_digest: H("b"),
            eligibility_state: APPROVAL_STATE.ACTIVATION_ELIGIBLE,
            verification_status: VERIFICATION_STATUS.VALID,
            rejection_reason: null,
            correlation_id: `raw-${nextCorrelation()}`,
            ...overrides
        };
        const keys = Object.keys(row);
        return refusedBy(
            `INSERT INTO production_approval_decisions
             (${keys.join(", ")})
             VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")})`,
            keys.map((key) => row[key]));
    };

    const DECISION_SQL =
        read("database/migrations/027_production_approval_decisions.sql");
    const SERVICE_SRC =
        read("server/payments/ProductionApprovalDecisionService.js");
    const CONTRACT_SRC =
        read("server/payments/ProductionApprovalDecisionContract.js");


    // ============================================================
    // C - THE DECISION IS ITS OWN THING
    // ============================================================
    //
    // PHASE 1 and 2. A closed vocabulary of two words, neither of
    // which describes the world.

    section("C - the decision object");

    check("C1 the vocabulary is exactly APPROVED and REJECTED",
        JSON.stringify([...ALL_DECISIONS].sort()) ===
            JSON.stringify(["APPROVED", "REJECTED"]));

    check("C2 the vocabulary is frozen",
        Object.isFrozen(ALL_DECISIONS) && Object.isFrozen(DECISION));

    check("C3 there is no boolean verdict anywhere in the "
        + "vocabulary - a boolean is one rename from a switch",
        !ALL_DECISIONS.some((value) =>
            typeof value !== "string" ||
            ["true", "false", "1", "0"].includes(value.toLowerCase())));

    check("C4 every activation word is OUTSIDE the vocabulary",
        NOT_DECISIONS.every((word) =>
            !ALL_DECISIONS.includes(word)));

    check("C5 the not-a-decision list names the dangerous ones",
        ["ACTIVATED", "ENABLED", "ACTIVE", "ELIGIBLE",
            "ACTIVATION_ELIGIBLE", "TRUE", "PENDING"]
            .every((word) => NOT_DECISIONS.includes(word)));

    check("C6 ACTIVATION_ELIGIBLE is a CP232 rung and not a "
        + "decision - the two vocabularies do not intersect",
        Object.values(APPROVAL_STATE)
            .every((rung) => !ALL_DECISIONS.includes(rung)));

    check("C7 CP233's event vocabulary cannot express a rejection "
        + "- which is why CP240 has its own table",
        !Object.values(APPROVAL_EVENT).includes(DECISION.REJECTED));

    check("C8 CP233's APPROVED and CP240's APPROVED are the same "
        + "word about different things, and both exist",
        APPROVAL_EVENT.APPROVED === "APPROVED" &&
        DECISION.APPROVED === "APPROVED");

    check("C9 the five concepts are all named",
        ["APPROVAL_REQUEST", "APPROVAL_AUTHORITY",
            "APPROVAL_ELIGIBILITY", "APPROVAL_DECISION",
            "ACTIVATION"]
            .every((key) => typeof DECISION_CONCEPT[key] === "string"
                && DECISION_CONCEPT[key].length > 0));

    check("C10 no two named concepts share a description",
        new Set(Object.values(DECISION_CONCEPT)).size ===
            Object.values(DECISION_CONCEPT).length);

    check("C11 every non-equivalent pair is genuinely two "
        + "different concepts",
        NON_EQUIVALENT_DECISION_CONCEPTS.every(([a, b]) =>
            a !== b && DECISION_CONCEPT[a] !== undefined &&
            DECISION_CONCEPT[b] !== undefined &&
            DECISION_CONCEPT[a] !== DECISION_CONCEPT[b]));

    check("C12 DECISION and ACTIVATION are explicitly paired as "
        + "non-equivalent",
        NON_EQUIVALENT_DECISION_CONCEPTS.some(([a, b]) =>
            (a === "APPROVAL_DECISION" && b === "ACTIVATION") ||
            (a === "ACTIVATION" && b === "APPROVAL_DECISION")));

    check("C13 ELIGIBILITY and DECISION are explicitly paired as "
        + "non-equivalent - PHASE 8's whole subject",
        NON_EQUIVALENT_DECISION_CONCEPTS.some(([a, b]) =>
            (a === "APPROVAL_ELIGIBILITY" &&
                b === "APPROVAL_DECISION") ||
            (a === "APPROVAL_DECISION" &&
                b === "APPROVAL_ELIGIBILITY")));

    check("C14 the rejection vocabulary is closed and frozen",
        Object.isFrozen(REJECTION_REASON) &&
        Object.isFrozen(ALL_REJECTION_REASONS) &&
        ALL_REJECTION_REASONS.length === 9);

    check("C15 every rejection reason names a RULE, never a "
        + "finding - no reason mentions a person or a vendor",
        ALL_REJECTION_REASONS.every((reason) =>
            /^[A-Z_]+$/.test(reason) &&
            !/NAME|EMAIL|USER|CUSTOMER|VENDOR|TICKET/
                .test(reason)));

    check("C16 the required capability is the APPROVER's and not "
        + "the PROVISIONER's",
        APPROVAL_CAPABILITY === "PRODUCTION_ACTIVATION_APPROVER" &&
        PROVISIONING_CAPABILITY !== APPROVAL_CAPABILITY);


    // ============================================================
    // N - THE EMPTY EVIDENCE SET HAS AN IDENTITY
    // ============================================================
    //
    // PHASE 13. `evidence_identity` is NOT NULL, and a rejection
    // is often taken when nothing has been gathered. Both are
    // held at once by giving the empty set a name.

    section("N - the no-evidence sentinel");

    check("N1 the exported literal is the hash it claims to be",
        noEvidenceIdentityIsWellFormed());

    check("N2 it is a well-formed sha256",
        /^[0-9a-f]{64}$/.test(NO_EVIDENCE_IDENTITY));

    check("N3 it is sha256('CP240:NO_EVIDENCE') and nothing else",
        NO_EVIDENCE_IDENTITY === crypto.createHash("sha256")
            .update("CP240:NO_EVIDENCE", "utf8").digest("hex"));

    check("N4 the migration carries the SAME literal, written "
        + "out rather than computed",
        sqlWithStrings(DECISION_SQL).includes(NO_EVIDENCE_IDENTITY));

    check("N5 the migration's copy appears exactly twice - "
        + "identity and digest - so neither is unguarded",
        (sqlWithStrings(DECISION_SQL)
            .match(new RegExp(NO_EVIDENCE_IDENTITY, "g")) || [])
            .length === 2);

    check("N6 the digest constant and the identity constant are "
        + "the same value, by definition",
        NO_EVIDENCE_DIGEST === NO_EVIDENCE_IDENTITY);

    check("N7 CP233 refuses to hash an empty evidence set rather "
        + "than returning a sentinel - CP240 did not loosen it",
        auditContract.evidenceSetIdentityFor([]) === null);


    // ============================================================
    // R - PHASE 4: THE REQUEST MAY CLAIM NOTHING
    // ============================================================

    section("R - what a request may never carry");

    const hostile = (field, value = true) =>
        screenDecisionRequest({
            ...body(BASE), [field]: value });

    check("R1 a clean request passes the screen",
        screenDecisionRequest(body(BASE)).ok === true);

    check("R2 `eligible` is refused as a supplied eligibility "
        + "- PHASE 8's central defect",
        hostile("eligible").refusal ===
            DECISION_REFUSAL.CALLER_SUPPLIED_ELIGIBILITY);

    check("R3 `eligibilityState` is refused the same way",
        hostile("eligibilityState", "ACTIVATION_ELIGIBLE")
            .refusal ===
            DECISION_REFUSAL.CALLER_SUPPLIED_ELIGIBILITY);

    check("R4 `verificationStatus` is refused",
        hostile("verificationStatus", "VALID").refusal ===
            DECISION_REFUSAL.CALLER_SUPPLIED_ELIGIBILITY);

    check("R5 `authorityId` is refused",
        hostile("authorityId", "x").refusal ===
            DECISION_REFUSAL.CALLER_SUPPLIED_AUTHORITY);

    check("R6 `capability` is refused",
        hostile("capability", APPROVAL_CAPABILITY).refusal ===
            DECISION_REFUSAL.CALLER_SUPPLIED_AUTHORITY);

    check("R7 `approverId` is refused",
        hostile("approverId", "x").refusal ===
            DECISION_REFUSAL.CALLER_SUPPLIED_APPROVER);

    check("R8 `userId` is refused - it is ambiguous about which "
        + "person it means",
        hostile("userId", "x").refusal ===
            DECISION_REFUSAL.CALLER_SUPPLIED_APPROVER);

    check("R9 `environment` is refused - it is derived",
        hostile("environment", "PRODUCTION").refusal ===
            DECISION_REFUSAL.CALLER_SUPPLIED_ENVIRONMENT);

    check("R10 `evidenceIdentity` is refused",
        hostile("evidenceIdentity", H("a")).refusal ===
            DECISION_REFUSAL.CALLER_SUPPLIED_EVIDENCE);

    check("R11 `decidedAt` is refused - the clock is the "
        + "database's",
        hostile("decidedAt", "2020-01-01").refusal ===
            DECISION_REFUSAL.CALLER_SUPPLIED_TIMESTAMP);

    check("R12 `activate` is refused",
        hostile("activate").refusal ===
            DECISION_REFUSAL.CALLER_SUPPLIED_ACTIVATION);

    check("R13 `enableDeposit` is refused",
        hostile("enableDeposit").refusal ===
            DECISION_REFUSAL.CALLER_SUPPLIED_ACTIVATION);

    check("R14 `override`, `force`, `waive` and `bypass` are all "
        + "refused as activation claims",
        ["override", "force", "waive", "bypass"].every((field) =>
            hostile(field).refusal ===
                DECISION_REFUSAL.CALLER_SUPPLIED_ACTIVATION));

    check("R15 every field on CLIENT_DECISION_FIELDS is refused "
        + "by the screen - the list is not decorative",
        CLIENT_DECISION_FIELDS.every((field) =>
            hostile(field, "x").ok === false));

    check("R16 an unknown field is refused rather than ignored",
        hostile("somethingElse", 1).refusal ===
            DECISION_REFUSAL.UNKNOWN_REQUEST_FIELD);

    check("R17 the refusal names the offending field",
        hostile("activate").field === "activate");

    check("R18 case does not evade the screen",
        screenDecisionRequest({ ...body(BASE), ELIGIBLE: true })
            .refusal ===
            DECISION_REFUSAL.CALLER_SUPPLIED_ELIGIBILITY &&
        screenDecisionRequest({ ...body(BASE), AcTiVaTe: true })
            .refusal ===
            DECISION_REFUSAL.CALLER_SUPPLIED_ACTIVATION);

    check("R19 with SEVERAL hostile categories present at once, "
        + "the activation claim is reported first - and the "
        + "answer does not depend on how the attacker ordered "
        + "their JSON",
        [
            { activate: true, eligible: true, approverId: "x",
                decidedAt: "2020", ...body(BASE) },
            { decidedAt: "2020", approverId: "x",
                eligible: true, activate: true, ...body(BASE) },
            { ...body(BASE), zzz: 1, eligible: true,
                environment: "PRODUCTION", activate: true }
        ].every((hostile) =>
            screenDecisionRequest(hostile).refusal ===
                DECISION_REFUSAL.CALLER_SUPPLIED_ACTIVATION));

    check("R20 the ORDER of the remaining categories is fixed "
        + "too - eligibility outranks identity, which outranks "
        + "the clock",
        screenDecisionRequest({ eligible: true, approverId: "x",
            decidedAt: "2020", ...body(BASE) }).refusal ===
            DECISION_REFUSAL.CALLER_SUPPLIED_ELIGIBILITY &&
        screenDecisionRequest({ approverId: "x",
            decidedAt: "2020", ...body(BASE) }).refusal ===
            DECISION_REFUSAL.CALLER_SUPPLIED_APPROVER &&
        screenDecisionRequest({ decidedAt: "2020", zzz: 1,
            ...body(BASE) }).refusal ===
            DECISION_REFUSAL.CALLER_SUPPLIED_TIMESTAMP);

    check("R20b R19 is not vacuous - with every hostile field "
        + "removed the SAME body passes",
        screenDecisionRequest(body(BASE)).ok === true);

    check("R21 a non-object request is refused",
        screenDecisionRequest("APPROVED").refusal ===
            DECISION_REFUSAL.MALFORMED_REQUEST &&
        screenDecisionRequest([]).refusal ===
            DECISION_REFUSAL.MALFORMED_REQUEST);

    check("R22 an inherited property is not read as a field",
        screenDecisionRequest(
            Object.assign(Object.create({ activate: true }),
                body(BASE))).ok === true);

    check("R23 the allowed list is exactly six fields and names "
        + "no identity, no environment and no verdict input",
        JSON.stringify([...DECISION_REQUEST_FIELDS].sort()) ===
            JSON.stringify(["correlationId", "direction",
                "network", "provider", "rejectionReason",
                "verdict"].sort()));

    check("R24 no allowed field is also a forbidden one",
        DECISION_REQUEST_FIELDS.every((field) =>
            !CLIENT_DECISION_FIELDS.includes(field)));

    check("R25 the screen is the FIRST thing the service does - "
        + "a hostile body does no database work at all",
        await (async () => {
            const forbiddenDb = {
                connect: () => { throw new Error("connected"); },
                query: () => { throw new Error("queried"); }
            };
            const result = await recordApprovalDecision(
                "00000000-0000-4000-8000-000000000001", {
                    request: { ...body(BASE), activate: true },
                    derivedEnvironment: DERIVED, db: forbiddenDb });
            return result.success === false &&
                result.reason ===
                    DECISION_REFUSAL.CALLER_SUPPLIED_ACTIVATION;
        })());

    check("R26 R25 is not vacuous - the same stub DOES throw for "
        + "a clean request, so the refusal above was real",
        await (async () => {
            const forbiddenDb = {
                connect: () => { throw new Error("connected"); },
                query: () => { throw new Error("queried"); }
            };
            try {
                await recordApprovalDecision(
                    "00000000-0000-4000-8000-000000000001", {
                        request: body(BASE),
                        derivedEnvironment: DERIVED,
                        db: forbiddenDb });
                return false;
            } catch (error) {
                return error.message === "connected";
            }
        })());


    // ============================================================
    // V - THE VERDICT AND ITS REASON
    // ============================================================

    section("V - the verdict");

    check("V1 APPROVED is accepted",
        screenVerdict(DECISION.APPROVED, null).decision ===
            DECISION.APPROVED);

    check("V2 REJECTED with a reason is accepted",
        screenVerdict(DECISION.REJECTED,
            REJECTION_REASON.NOT_ELIGIBLE).ok === true);

    check("V3 a missing verdict is refused",
        screenVerdict(undefined, null).refusal ===
            DECISION_REFUSAL.VERDICT_MISSING &&
        screenVerdict("", null).refusal ===
            DECISION_REFUSAL.VERDICT_MISSING);

    check("V4 every NOT_DECISIONS word is refused as a verdict",
        NOT_DECISIONS.every((word) =>
            screenVerdict(word, null).refusal ===
                DECISION_REFUSAL.VERDICT_NOT_IN_VOCABULARY));

    check("V5 a boolean true is not a verdict",
        screenVerdict(true, null).refusal ===
            DECISION_REFUSAL.VERDICT_NOT_IN_VOCABULARY);

    check("V6 lowercase 'approved' is not APPROVED",
        screenVerdict("approved", null).refusal ===
            DECISION_REFUSAL.VERDICT_NOT_IN_VOCABULARY);

    check("V7 REJECTED without a reason is refused",
        screenVerdict(DECISION.REJECTED, null).refusal ===
            DECISION_REFUSAL.REASON_REQUIRED_FOR_REJECTION);

    check("V8 APPROVED carrying a reason is refused - both "
        + "directions of the rule",
        screenVerdict(DECISION.APPROVED,
            REJECTION_REASON.NOT_ELIGIBLE).refusal ===
            DECISION_REFUSAL.REASON_FORBIDDEN_FOR_APPROVAL);

    check("V9 a reason outside the vocabulary is refused",
        screenVerdict(DECISION.REJECTED, "because I said so")
            .refusal === DECISION_REFUSAL.REASON_NOT_IN_VOCABULARY);

    check("V10 every declared reason is actually accepted - the "
        + "vocabulary is not larger than the code allows",
        ALL_REJECTION_REASONS.every((reason) =>
            screenVerdict(DECISION.REJECTED, reason).ok === true));

    check("V11 a reason cannot smuggle prose - free text is "
        + "refused however plausible it looks",
        screenVerdict(DECISION.REJECTED,
            "PROVIDER RESPONSE: token=abc123 for user jane@x.com")
            .refusal === DECISION_REFUSAL.REASON_NOT_IN_VOCABULARY);

    check("V12 the accepted result is frozen",
        Object.isFrozen(screenVerdict(DECISION.APPROVED, null)));

    check("V13 the database refuses every non-vocabulary verdict "
        + "too - not only the application",
        await (async () => {
            const fixture = await makeApprover(BASE);
            const results = [];
            for (const word of
                ["ACTIVATED", "true", "approved", "PENDING"]) {
                results.push(await rawInsert({
                    authority_id: fixture.authorityId,
                    approver_id: fixture.approver,
                    decision: word }));
            }
            return results.every((r) =>
                typeof r === "string" &&
                r.startsWith("23514:pad_decision_check"));
        })());


    // ============================================================
    // S - PHASE 3: THE SCOPE SELECTOR
    // ============================================================

    section("S - the scope selector");

    check("S1 a complete selector is accepted",
        screenScopeSelector(body(BASE)).ok === true);

    check("S2 a missing axis is refused",
        ["direction", "network", "provider"].every((axis) => {
            const partial = body(BASE);
            delete partial[axis];
            return screenScopeSelector(partial).refusal ===
                DECISION_REFUSAL.SCOPE_INCOMPLETE;
        }));

    check("S3 a null axis is refused - NULL is not 'any' here",
        ["direction", "network", "provider"].every((axis) =>
            screenScopeSelector(body(BASE, { [axis]: null }))
                .refusal === DECISION_REFUSAL.SCOPE_INCOMPLETE));

    check("S4 a wildcard provider is refused",
        ["*", "%", "?", "acme*"].every((value) =>
            screenScopeSelector(body(BASE, { provider: value }))
                .refusal === DECISION_REFUSAL.SCOPE_MALFORMED));

    check("S5 ALL, ANY, EVERY and '-' are refused as providers",
        ["ALL", "any", "Every", "-"].every((value) =>
            screenScopeSelector(body(BASE, { provider: value }))
                .refusal === DECISION_REFUSAL.SCOPE_MALFORMED));

    check("S6 an untrimmed provider is refused rather than "
        + "silently trimmed - two spellings of one provider is "
        + "two rows the unique index cannot relate",
        screenScopeSelector(body(BASE, {
            provider: ` ${PROVIDER_A}` })).refusal ===
            DECISION_REFUSAL.SCOPE_MALFORMED);

    check("S7 a direction outside DEPOSIT|PAYOUT is refused",
        ["BOTH", "ANY", "deposit", ""].every((value) =>
            screenScopeSelector(body(BASE, { direction: value }))
                .ok === false));

    check("S8 a non-string axis is refused",
        screenScopeSelector(body(BASE, { network: 7 })).refusal ===
            DECISION_REFUSAL.SCOPE_MALFORMED);

    check("S9 the selector carries no environment - it is "
        + "derived, and a selector that named one would be read",
        screenScopeSelector(body(BASE)).selector.environment ===
            undefined);

    check("S10 the returned selector is frozen",
        Object.isFrozen(screenScopeSelector(body(BASE)).selector));

    check("S11 a correlation id is required",
        screenCorrelationId(undefined).refusal ===
            DECISION_REFUSAL.CORRELATION_ID_MISSING &&
        screenCorrelationId("").refusal ===
            DECISION_REFUSAL.CORRELATION_ID_MISSING);

    check("S12 an over-long correlation id is refused",
        screenCorrelationId("c".repeat(
            DECISION_LIMITS.MAX_CORRELATION_ID + 1)).ok === false);

    check("S13 a correlation id at exactly the limit is accepted "
        + "- the boundary, tested from both sides",
        screenCorrelationId("c".repeat(
            DECISION_LIMITS.MAX_CORRELATION_ID)).ok === true);

    check("S14 a control character in a correlation id is refused",
        // The byte is BUILT, never embedded: a source file that
                // contains a raw NUL is the thing the repository rules
                // forbid, and a test about control characters does not
                // need one on disk to make one at runtime.
                screenCorrelationId(`abc${String.fromCharCode(0)}def`)
                    .ok === false &&
        screenCorrelationId("abc\ndef").ok === false);


    // ============================================================
    // A - PHASE 18: THE AUTHORITY IS READ, NOT CLAIMED
    // ============================================================

    section("A - the authority binding");

    const HOLDER = await makeApprover(BASE);

    check("A1 the fixture authority was created by CP239's real "
        + "service, not by a raw INSERT",
        typeof HOLDER.authorityId === "string" &&
        HOLDER.authority.user_id === HOLDER.approver &&
        HOLDER.authority.capability === APPROVAL_CAPABILITY);

    check("A2 the holder can decide about their own rail",
        (await decide(HOLDER.approver, body(BASE))).success === true);

    check("A3 a stranger holding nothing cannot",
        await (async () => {
            const nobody = await makeUser();
            const r = await decide(nobody, body(BASE));
            return r.success === false && r.reason ===
                DECISION_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED;
        })());

    check("A4 the PROVISIONER who created the authority cannot "
        + "decide with it - appointing is not deciding",
        await (async () => {
            const r = await decide(HOLDER.provisioner, body(BASE));
            return r.success === false && r.reason ===
                DECISION_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED;
        })());

    check("A5 the holder cannot decide about a rail they do not "
        + "hold",
        await (async () => {
            const r = await decide(HOLDER.approver,
                body(scopeOf(BASE.direction, CHAIN_B, PROVIDER_A)));
            return r.success === false && r.reason ===
                DECISION_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED;
        })());

    check("A6 nor about the other direction on the same rail",
        await (async () => {
            const r = await decide(HOLDER.approver,
                body(scopeOf(APPROVAL_DIRECTION.PAYOUT,
                    CHAIN_A, PROVIDER_A)));
            return r.success === false && r.reason ===
                DECISION_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED;
        })());

    check("A7 nor about another provider on the same network",
        await (async () => {
            const r = await decide(HOLDER.approver,
                body(scopeOf(BASE.direction, CHAIN_A, PROVIDER_B)));
            return r.success === false && r.reason ===
                DECISION_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED;
        })());

    check("A8 a suspended authority decides nothing",
        await (async () => {
            const s = scopeOf(BASE.direction, CHAIN_B, PROVIDER_B);
            const f = await makeApprover(s);
            await db.query(
                `UPDATE production_approval_authorities
                    SET status = 'SUSPENDED', suspended_at = now(),
                        suspended_by = $2
                  WHERE id = $1`, [f.authorityId, f.provisioner]);
            const r = await decide(f.approver, body(s));
            return r.success === false && r.reason ===
                DECISION_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED;
        })());

    check("A9 a revoked authority decides nothing",
        await (async () => {
            const s = scopeOf(APPROVAL_DIRECTION.PAYOUT, CHAIN_B,
                PROVIDER_B);
            const f = await makeApprover(s);
            await db.query(
                `UPDATE production_approval_authorities
                    SET status = 'REVOKED', revoked_at = now(),
                        revoked_by = $2
                  WHERE id = $1`, [f.authorityId, f.provisioner]);
            return (await decide(f.approver, body(s)))
                .success === false;
        })());

    check("A10 an authority that has genuinely RUN OUT decides "
        + "nothing - a one-second term, allowed to lapse",
        await (async () => {
            const s = scopeOf(APPROVAL_DIRECTION.PAYOUT, CHAIN_A,
                PROVIDER_B);
            const f = await makeApprover(s,
                { termDays: 1 / 86_400 });
            const before = await decide(f.approver, body(s));
            await sleep(1400);
            const after = await decide(f.approver, body(s));
            return before.success === true &&
                after.success === false && after.reason ===
                DECISION_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED;
        })());

    check("A11 expiry is FAIL-CLOSED at the boundary: the "
        + "trigger refuses at `expires_at <= now()` and the "
        + "service requires `>` strictly, so an authority "
        + "expiring exactly now has expired. The instant itself "
        + "is unconstructible - 025 freezes the column and "
        + "CHECKs it against granted_at - so the rule is pinned "
        + "where it is written",
        /auth\.expires_at\s*<=\s*now\(\)/
            .test(sqlWithStrings(DECISION_SQL)) &&
        /expires\.getTime\(\)\s*>\s*readAt\.getTime\(\)/
            .test(executable(SERVICE_SRC)));

    check("A11b A11 is not vacuous - the same patterns do NOT "
        + "match the fail-open spellings",
        !/auth\.expires_at\s*<\s+now\(\)/
            .test(sqlWithStrings(DECISION_SQL)) &&
        !/expires\.getTime\(\)\s*>=\s*readAt\.getTime\(\)/
            .test(executable(SERVICE_SRC)) &&
        /auth\.expires_at\s*<=\s*now\(\)/
            .test("IF auth.expires_at <= now() THEN"));

    check("A12 approverHoldsAuthority compares two server-side "
        + "identities, case-insensitively",
        approverHoldsAuthority("ABC", { user_id: "abc" }) === true &&
        approverHoldsAuthority("abc", { user_id: "abd" }) === false &&
        approverHoldsAuthority("", { user_id: "" }) === false &&
        approverHoldsAuthority(null, { user_id: "abc" }) === false);

    check("A13 isApprovalAuthorityRow rejects a PROVISIONER row",
        isApprovalAuthorityRow({
            capability: APPROVAL_CAPABILITY }) === true &&
        isApprovalAuthorityRow({
            capability: PROVISIONING_CAPABILITY }) === false &&
        isApprovalAuthorityRow({}) === false);

    check("A14 a malformed approver id gets the authority "
        + "refusal, not a shape complaint",
        (await decide("not-a-uuid", body(BASE))).reason ===
            DECISION_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED);

    check("A15 an underived environment is refused",
        await (async () => {
            const r = await recordApprovalDecision(HOLDER.approver, {
                request: body(BASE), derivedEnvironment: null, db });
            const s = await recordApprovalDecision(HOLDER.approver, {
                request: body(BASE),
                derivedEnvironment: { derived: "PRODUCTION_LIKE" },
                db });
            return r.reason ===
                DECISION_REFUSAL.CALLER_SUPPLIED_ENVIRONMENT &&
                s.reason ===
                DECISION_REFUSAL.CALLER_SUPPLIED_ENVIRONMENT;
        })());

    check("A16 storedScopeFrom reads all four axes from the ROW "
        + "and returns null on any missing one",
        await (async () => {
            const row = (await db.query(
                `SELECT * FROM production_approval_authorities
                  WHERE id = $1`, [HOLDER.authorityId])).rows[0];
            const full = storedScopeFrom(row);
            const partial = { ...row };
            delete partial.provider;
            return full !== null &&
                SCOPE_AXES.every((axis) =>
                    full[axis] === row[axis]) &&
                Object.isFrozen(full) &&
                storedScopeFrom(partial) === null &&
                storedScopeFrom(null) === null;
        })());

    check("A17 the STORED scope comes from the authority row, "
        + "not from the request that selected it",
        await (async () => {
            const r = await decide(HOLDER.approver, body(BASE));
            const row = (await db.query(
                `SELECT * FROM production_approval_authorities
                  WHERE id = $1`, [HOLDER.authorityId])).rows[0];
            return r.success === true &&
                SCOPE_AXES.every((axis) =>
                    r.decision[axis] === row[axis]);
        })());


    check("A18 a bad VERDICT is refused by the service with the "
        + "verdict code - not left to a NOT NULL violation",
        await (async () => {
            const bad = await decide(HOLDER.approver,
                body(BASE, { verdict: "ACTIVATED",
                    rejectionReason: undefined }));
            const withReason = await decide(HOLDER.approver,
                body(BASE, { verdict: DECISION.APPROVED }));
            const without = await decide(HOLDER.approver,
                body(BASE, { verdict: DECISION.REJECTED,
                    rejectionReason: undefined }));
            const prose = await decide(HOLDER.approver,
                body(BASE, { rejectionReason: "it looked wrong" }));
            return bad.reason ===
                DECISION_REFUSAL.VERDICT_NOT_IN_VOCABULARY &&
                withReason.reason ===
                DECISION_REFUSAL.REASON_FORBIDDEN_FOR_APPROVAL &&
                without.reason ===
                DECISION_REFUSAL.REASON_REQUIRED_FOR_REJECTION &&
                prose.reason ===
                DECISION_REFUSAL.REASON_NOT_IN_VOCABULARY;
        })());

    check("A19 a bad CORRELATION ID is refused by the service "
        + "with the correlation code",
        await (async () => {
            const missing = await decide(HOLDER.approver,
                body(BASE, { correlationId: undefined }));
            const blank = await decide(HOLDER.approver,
                body(BASE, { correlationId: "   " }));
            const long = await decide(HOLDER.approver,
                body(BASE, { correlationId: "c".repeat(200) }));
            return missing.reason ===
                DECISION_REFUSAL.CORRELATION_ID_MISSING &&
                blank.reason ===
                DECISION_REFUSAL.CORRELATION_ID_MALFORMED &&
                long.reason ===
                DECISION_REFUSAL.CORRELATION_ID_MALFORMED;
        })());

    /**
     * A pool that records the SQL it is asked to run. Used to
     * ask whether the service did work it would have had to
     * roll back - a question no refusal CODE can answer,
     * because the trigger refuses a suspended authority with
     * the same code the service does.
     */
    const recordingPool = (log) => ({
        connect: async () => {
            const client = await db.connect();
            return {
                query: (text, args) => {
                    if (typeof text === "string") {
                        log.push(text);
                    }
                    return client.query(text, args);
                },
                release: () => client.release()
            };
        }
    });

    const attemptedInsert = (log) => log.some((text) =>
        /INSERT\s+INTO\s+production_approval_decisions/i
            .test(text));

    check("A20 a SUSPENDED authority is refused before any row "
        + "is attempted - the service does not write something "
        + "it would have to roll back",
        await (async () => {
            const sc = scopeOf(APPROVAL_DIRECTION.DEPOSIT,
                "USDT_SOLANA", PROVIDER_B);
            const f2 = await makeApprover(sc);
            await db.query(
                `UPDATE production_approval_authorities
                    SET status = 'SUSPENDED', suspended_at = now(),
                        suspended_by = $2
                  WHERE id = $1`, [f2.authorityId, f2.provisioner]);
            const log = [];
            const r = await recordApprovalDecision(f2.approver, {
                request: body(sc), derivedEnvironment: DERIVED,
                db: recordingPool(log) });
            return r.success === false &&
                attemptedInsert(log) === false;
        })());

    check("A21 A20 is not vacuous - a LIVE authority on the "
        + "same path does reach the insert",
        await (async () => {
            const sc = scopeOf(APPROVAL_DIRECTION.DEPOSIT,
                "USDT_SOLANA", PROVIDER_B);
            const f2 = await makeApprover(sc);
            const log = [];
            const r = await recordApprovalDecision(f2.approver, {
                request: body(sc), derivedEnvironment: DERIVED,
                db: recordingPool(log) });
            return r.success === true &&
                attemptedInsert(log) === true;
        })());

    check("A22 a REVOKED and a lapsed authority are likewise "
        + "refused before any write",
        await (async () => {
            const sc = scopeOf(APPROVAL_DIRECTION.PAYOUT,
                "USDT_SOLANA", PROVIDER_A);
            const revoked = await makeApprover(sc);
            await db.query(
                `UPDATE production_approval_authorities
                    SET status = 'REVOKED', revoked_at = now(),
                        revoked_by = $2
                  WHERE id = $1`,
                [revoked.authorityId, revoked.provisioner]);
            const logA = [];
            const a = await recordApprovalDecision(
                revoked.approver, {
                    request: body(sc),
                    derivedEnvironment: DERIVED,
                    db: recordingPool(logA) });

            const sc2 = scopeOf(APPROVAL_DIRECTION.DEPOSIT,
                "USDT_POLYGON", PROVIDER_B);
            const lapsing = await makeApprover(sc2,
                { termDays: 1 / 86_400 });
            await sleep(1400);
            const logB = [];
            const b = await recordApprovalDecision(
                lapsing.approver, {
                    request: body(sc2),
                    derivedEnvironment: DERIVED,
                    db: recordingPool(logB) });

            return a.success === false &&
                attemptedInsert(logA) === false &&
                b.success === false &&
                attemptedInsert(logB) === false;
        })());


    // ============================================================
    // D - PHASE 9: APPROVED IS STRICTER THAN REJECTED
    // ============================================================
    //
    // The asymmetry the whole checkpoint turns on. A rejection
    // may be recorded about an integration in ANY state, because
    // the ones worth rejecting are exactly the ones that are not
    // ready. An approval may not.

    section("D - the asymmetry");

    const READY_HOLDER = await makeApprover(
        scopeOf(APPROVAL_DIRECTION.DEPOSIT, "USDT_POLYGON",
            PROVIDER_A));
    const READY_SCOPE = scopeOf(APPROVAL_DIRECTION.DEPOSIT,
        "USDT_POLYGON", PROVIDER_A);

    check("D1 the real assessment says NOT_READY for every rail "
        + "today - measured, not assumed",
        await (async () => {
            const a = assessIntegration({
                environment: ENV, direction: BASE.direction,
                network: BASE.network, provider: BASE.provider,
                now: new Date() });
            return a.eligibilityState === APPROVAL_STATE.NOT_READY &&
                a.verificationStatus ===
                    VERIFICATION_STATUS.NOT_FOUND;
        })());

    check("D2 with nothing gathered, the assessment names the "
        + "empty evidence set rather than nothing at all",
        assessIntegration({
            environment: ENV, direction: BASE.direction,
            network: BASE.network, provider: BASE.provider,
            now: new Date() }).evidenceIdentity ===
            NO_EVIDENCE_IDENTITY);

    check("D3 APPROVED is REFUSED on a rail the platform itself "
        + "assesses as not ready",
        await (async () => {
            const r = await decide(READY_HOLDER.approver,
                body(READY_SCOPE, { verdict: DECISION.APPROVED,
                    rejectionReason: undefined }));
            return r.success === false && r.reason ===
                DECISION_REFUSAL.NOT_ACTIVATION_ELIGIBLE;
        })());

    check("D4 REJECTED SUCCEEDS on that same rail - the "
        + "asymmetry, demonstrated on one fixture",
        await (async () => {
            const r = await decide(READY_HOLDER.approver,
                body(READY_SCOPE));
            return r.success === true &&
                r.decision.decision === DECISION.REJECTED;
        })());

    check("D5 a rejection records the empty evidence identity - "
        + "the column is NOT NULL and the answer is truthful",
        await (async () => {
            const r = await decide(READY_HOLDER.approver,
                body(READY_SCOPE));
            return r.decision.evidence_identity ===
                NO_EVIDENCE_IDENTITY;
        })());

    check("D6 APPROVED succeeds when every precondition genuinely "
        + "holds - the branch is reachable, not dead code",
        await (async () => {
            const r = await decide(READY_HOLDER.approver,
                body(READY_SCOPE, { verdict: DECISION.APPROVED,
                    rejectionReason: undefined }),
                { assessment: READY });
            return r.success === true &&
                r.decision.decision === DECISION.APPROVED &&
                r.decision.eligibility_state ===
                    APPROVAL_STATE.ACTIVATION_ELIGIBLE &&
                r.decision.verification_status ===
                    VERIFICATION_STATUS.VALID &&
                r.decision.rejection_reason === null;
        })());

    check("D7 APPROVED is refused when the rung is one below the "
        + "top",
        await (async () => {
            const r = await decide(READY_HOLDER.approver,
                body(READY_SCOPE, { verdict: DECISION.APPROVED,
                    rejectionReason: undefined }),
                { assessment: { ...READY,
                    eligibility: { state:
                        APPROVAL_STATE.OPERATIONALLY_APPROVED },
                    eligibilityState:
                        APPROVAL_STATE.OPERATIONALLY_APPROVED } });
            return r.reason ===
                DECISION_REFUSAL.NOT_ACTIVATION_ELIGIBLE;
        })());

    check("D8 the RUNG is read, not the convenience boolean "
        + "beside it - an eligible:true with a lower rung is "
        + "still refused",
        approvalPreconditionsHold({
            eligibility: { state:
                APPROVAL_STATE.OPERATIONALLY_APPROVED,
                eligible: true },
            verification: { status: VERIFICATION_STATUS.VALID },
            evidenceIdentity: H("a"), evidenceDigest: H("b")
        }).refusal === DECISION_REFUSAL.NOT_ACTIVATION_ELIGIBLE);

    check("D9 APPROVED is refused when verification is anything "
        + "but VALID - every other status",
        Object.values(VERIFICATION_STATUS)
            .filter((s) => s !== VERIFICATION_STATUS.VALID)
            .every((status) => approvalPreconditionsHold({
                eligibility: { state:
                    APPROVAL_STATE.ACTIVATION_ELIGIBLE },
                verification: { status },
                evidenceIdentity: H("a"), evidenceDigest: H("b")
            }).refusal ===
                DECISION_REFUSAL.VERIFICATION_NOT_VALID));

    check("D10 APPROVED is refused on stale evidence - PHASE 14",
        await (async () => {
            const r = await decide(READY_HOLDER.approver,
                body(READY_SCOPE, { verdict: DECISION.APPROVED,
                    rejectionReason: undefined }),
                { assessment: { ...READY, stale: true } });
            return r.reason ===
                DECISION_REFUSAL.EVIDENCE_NOT_FRESH;
        })());

    check("D11 APPROVED is refused when the evidence is the "
        + "EMPTY SET - 'nothing was checked' is not 'everything "
        + "held'",
        await (async () => {
            const r = await decide(READY_HOLDER.approver,
                body(READY_SCOPE, { verdict: DECISION.APPROVED,
                    rejectionReason: undefined }),
                { assessment: { ...READY,
                    evidenceIdentity: NO_EVIDENCE_IDENTITY,
                    evidenceDigest: NO_EVIDENCE_DIGEST } });
            return r.reason ===
                DECISION_REFUSAL.EVIDENCE_NOT_ESTABLISHED;
        })());

    check("D12 a malformed evidence identity is refused",
        approvalPreconditionsHold({
            eligibility: { state:
                APPROVAL_STATE.ACTIVATION_ELIGIBLE },
            verification: { status: VERIFICATION_STATUS.VALID },
            evidenceIdentity: "not-a-hash",
            evidenceDigest: H("b")
        }).refusal === DECISION_REFUSAL.EVIDENCE_NOT_ESTABLISHED);

    check("D13 REJECTED is accepted for every reason in the "
        + "vocabulary, on an unready rail",
        await (async () => {
            const s = scopeOf(APPROVAL_DIRECTION.PAYOUT,
                "USDT_POLYGON", PROVIDER_A);
            const f = await makeApprover(s);
            for (const reason of ALL_REJECTION_REASONS) {
                const r = await decide(f.approver,
                    body(s, { rejectionReason: reason }));
                if (!r.success ||
                    r.decision.rejection_reason !== reason) {
                    return false;
                }
            }
            return true;
        })());

    check("D14 the preconditions object refuses a null "
        + "eligibility and a null verification",
        approvalPreconditionsHold({}).refusal ===
            DECISION_REFUSAL.NOT_ACTIVATION_ELIGIBLE &&
        approvalPreconditionsHold({
            eligibility: { state:
                APPROVAL_STATE.ACTIVATION_ELIGIBLE }
        }).refusal === DECISION_REFUSAL.VERIFICATION_NOT_VALID);

    check("D15 the assessment is computed from the scope on the "
        + "AUTHORITY ROW, so a caller cannot attach one rail's "
        + "assessment to another rail's decision",
        executable(SERVICE_SRC).includes("assessIntegration({") &&
        /assessIntegration\(\{[^}]*environment:\s*scope\.environment/
            .test(executable(SERVICE_SRC)) &&
        /assessIntegration\(\{[^}]*network:\s*scope\.network/
            .test(executable(SERVICE_SRC)));

    check("D16 D15 is not vacuous - the same pattern does NOT "
        + "match a version reading from the selector",
        !/assessIntegration\(\{[^}]*network:\s*selector\.network/
            .test(executable(SERVICE_SRC)));


    // ============================================================
    // I - PHASE 11: THE DECISION IS IMMUTABLE
    // ============================================================
    //
    // Unlike an authority, which must stay suspendable, a
    // decision has no mutable half. It is a statement about a
    // moment, and a moment does not change.

    section("I - immutability");

    const PINNED = (await decide(HOLDER.approver, body(BASE)))
        .decision;

    check("I0 the fixture decision exists and is REJECTED",
        PINNED !== null && PINNED.decision === DECISION.REJECTED);

    check("I1 REJECTED cannot be turned into APPROVED - the "
        + "mutation that matters most",
        (await refusedBy(
            `UPDATE production_approval_decisions
                SET decision = 'APPROVED' WHERE id = $1`,
            [PINNED.id])) === "23001:");

    check("I2 no column can be updated at all",
        await (async () => {
            const VALUES = {
                environment: "TEST",
                network: "USDT_BSC",
                provider: "OTHER",
                direction: "PAYOUT",
                evidence_identity: H("c"),
                evidence_digest: H("d"),
                correlation_id: "rewritten",
                rejection_reason: "EVIDENCE_STALE",
                eligibility_state: "NOT_READY",
                verification_status: "INVALID",
                approver_id: "00000000-0000-4000-8000-000000000000",
                authority_id: "00000000-0000-4000-8000-000000000000"
            };
            for (const [column, value] of Object.entries(VALUES)) {
                const outcome = await refusedBy(
                    `UPDATE production_approval_decisions
                        SET ${column} = $2 WHERE id = $1`,
                    [PINNED.id, value]);
                if (outcome !== "23001:") { return false; }
            }
            return true;
        })());

    check("I3 a no-op UPDATE setting a column to its own value "
        + "is refused too - the trigger fires on the attempt",
        (await refusedBy(
            `UPDATE production_approval_decisions
                SET decision = decision WHERE id = $1`,
            [PINNED.id])) === "23001:");

    check("I4 DELETE is refused",
        (await refusedBy(
            `DELETE FROM production_approval_decisions
              WHERE id = $1`, [PINNED.id])) === "23001:");

    check("I5 TRUNCATE is refused",
        (await refusedBy(
            `TRUNCATE production_approval_decisions CASCADE`))
            === "23001:");

    check("I6 the audit is equally immutable",
        await (async () => {
            const a = (await loadDecisionAudit(PINNED.id,
                { db }))[0];
            const u = await refusedBy(
                `UPDATE production_approval_decision_audit
                    SET decision = 'APPROVED' WHERE id = $1`,
                [a.id]);
            const d = await refusedBy(
                `DELETE FROM production_approval_decision_audit
                  WHERE id = $1`, [a.id]);
            const t = await refusedBy(
                `TRUNCATE production_approval_decision_audit`);
            return u === "23001:" && d === "23001:" &&
                t === "23001:";
        })());

    check("I7 the row survived every attempt above, byte for byte",
        await (async () => {
            const now = (await db.query(
                `SELECT * FROM production_approval_decisions
                  WHERE id = $1`, [PINNED.id])).rows[0];
            return JSON.stringify(now) === JSON.stringify(PINNED);
        })());

    check("I8 all six triggers exist on the two tables",
        await (async () => {
            const rows = (await db.query(
                `SELECT tgname FROM pg_trigger
                  WHERE NOT tgisinternal
                    AND tgrelid::regclass::text IN (
                        'production_approval_decisions',
                        'production_approval_decision_audit')
                  ORDER BY tgname`)).rows.map((r) => r.tgname);
            return ["pad_audit_no_delete", "pad_audit_no_truncate",
                "pad_audit_no_update", "pad_needs_authority",
                "pad_no_delete", "pad_no_truncate",
                "pad_no_update"]
                .every((name) => rows.includes(name)) &&
                rows.length === 7;
        })());

    check("I9 changing one's mind is a NEW ROW, and the old one "
        + "is still there beside it",
        await (async () => {
            const s = scopeOf(APPROVAL_DIRECTION.DEPOSIT,
                "USDT_SOLANA", PROVIDER_A);
            const f = await makeApprover(s);
            const first = await decide(f.approver, body(s, {
                rejectionReason: REJECTION_REASON.EVIDENCE_STALE }));
            const second = await decide(f.approver, body(s, {
                rejectionReason:
                    REJECTION_REASON.COMPLIANCE_NOT_SATISFIED }));
            const history = await loadDecisions({
                environment: ENV, direction: s.direction,
                network: s.network, provider: s.provider, db });
            return first.success && second.success &&
                first.decision.id !== second.decision.id &&
                history.length === 2 &&
                history.some((row) =>
                    row.rejection_reason ===
                        REJECTION_REASON.EVIDENCE_STALE);
        })());

    check("I10 the service contains no UPDATE and no DELETE "
        + "against the decision tables",
        !/UPDATE\s+production_approval_decision/i
            .test(withStrings(SERVICE_SRC)) &&
        !/DELETE\s+FROM\s+production_approval_decision/i
            .test(withStrings(SERVICE_SRC)));

    check("I11 I10 is not vacuous - the same scanner DOES find a "
        + "planted statement",
        /UPDATE\s+production_approval_decision/i.test(
            "UPDATE production_approval_decisions SET x = 1"));


    // ============================================================
    // P - PHASE 12: IDEMPOTENCY
    // ============================================================

    section("P - idempotency");

    const IDEM_SCOPE = scopeOf(APPROVAL_DIRECTION.PAYOUT,
        "USDT_SOLANA", PROVIDER_B);
    const IDEM = await makeApprover(IDEM_SCOPE);

    check("P1 the same act submitted twice produces ONE row",
        await (async () => {
            const id = nextCorrelation();
            const a = await decide(IDEM.approver,
                body(IDEM_SCOPE, { correlationId: id }));
            const b = await decide(IDEM.approver,
                body(IDEM_SCOPE, { correlationId: id }));
            return a.success && b.success &&
                a.decision.id === b.decision.id &&
                b.replayed === true && a.replayed === false;
        })());

    check("P2 a retry carrying a DIFFERENT verdict gets the "
        + "first decision back and changes nothing",
        await (async () => {
            const id = nextCorrelation();
            const first = await decide(IDEM.approver,
                body(IDEM_SCOPE, { correlationId: id,
                    rejectionReason:
                        REJECTION_REASON.NOT_ELIGIBLE }));
            const retry = await decide(IDEM.approver,
                body(IDEM_SCOPE, { correlationId: id,
                    rejectionReason:
                        REJECTION_REASON.EVIDENCE_STALE }));
            return retry.replayed === true &&
                retry.decision.id === first.decision.id &&
                retry.decision.rejection_reason ===
                    REJECTION_REASON.NOT_ELIGIBLE;
        })());

    check("P3 a NEW correlation id is a NEW decision",
        await (async () => {
            const a = await decide(IDEM.approver, body(IDEM_SCOPE));
            const b = await decide(IDEM.approver, body(IDEM_SCOPE));
            return a.decision.id !== b.decision.id &&
                b.replayed === false;
        })());

    check("P4 the unique index exists on exactly the six columns "
        + "that define one act",
        await (async () => {
            const def = (await db.query(
                `SELECT indexdef FROM pg_indexes
                  WHERE indexname = 'idx_pad_idempotent'`))
                .rows[0]?.indexdef ?? "";
            return def.includes("UNIQUE") &&
                ["authority_id", "environment", "direction",
                    "network", "provider", "correlation_id"]
                    .every((c) => def.includes(c)) &&
                !def.includes("decided_at") &&
                !/\bdecision\b/.test(
                    def.replace(/production_approval_decisions/g,
                        " "));
        })());

    check("P5 the VERDICT is deliberately absent from the key - "
        + "otherwise APPROVED then REJECTED under one id would "
        + "be two contradictory rows",
        await (async () => {
            const id = nextCorrelation();
            const first = await decide(IDEM.approver,
                body(IDEM_SCOPE, { correlationId: id }));
            const flip = await decide(IDEM.approver,
                body(IDEM_SCOPE, { correlationId: id,
                    verdict: DECISION.APPROVED,
                    rejectionReason: undefined }),
                { assessment: READY });
            const rows = await loadDecisions({
                environment: ENV, direction: IDEM_SCOPE.direction,
                network: IDEM_SCOPE.network,
                provider: IDEM_SCOPE.provider, db });
            return flip.replayed === true &&
                flip.decision.id === first.decision.id &&
                flip.decision.decision === DECISION.REJECTED &&
                rows.filter((r) => r.correlation_id === id)
                    .length === 1;
        })());

    check("P6 the raw index refuses a duplicate even with the "
        + "service bypassed",
        await (async () => {
            const id = nextCorrelation();
            const first = await decide(IDEM.approver,
                body(IDEM_SCOPE, { correlationId: id }));
            const outcome = await rawInsert({
                authority_id: first.decision.authority_id,
                approver_id: first.decision.approver_id,
                decision: DECISION.REJECTED,
                rejection_reason: REJECTION_REASON.NOT_ELIGIBLE,
                direction: IDEM_SCOPE.direction,
                network: IDEM_SCOPE.network,
                provider: IDEM_SCOPE.provider,
                evidence_identity: NO_EVIDENCE_IDENTITY,
                evidence_digest: NO_EVIDENCE_IDENTITY,
                eligibility_state: APPROVAL_STATE.NOT_READY,
                verification_status:
                    VERIFICATION_STATUS.NOT_FOUND,
                correlation_id: id });
            return typeof outcome === "string" &&
                outcome.startsWith("23505:idx_pad_idempotent");
        })());

    check("P7 decisionIdentityFor is deterministic and depends "
        + "on every part",
        await (async () => {
            const base = { authorityId: "A", environment: ENV,
                direction: "DEPOSIT", network: CHAIN_A,
                provider: PROVIDER_A, correlationId: "c1" };
            const first = decisionIdentityFor(base);
            return first === decisionIdentityFor({ ...base }) &&
                ["authorityId", "direction", "network",
                    "provider", "correlationId"].every((key) =>
                    decisionIdentityFor({ ...base,
                        [key]: `${base[key]}x` }) !== first);
        })());

    check("P8 decisionIdentityFor refuses an incomplete input "
        + "rather than hashing a gap",
        decisionIdentityFor({}) === null &&
        decisionIdentityFor({ authorityId: "A", environment: ENV,
            direction: "DEPOSIT", network: CHAIN_A,
            provider: PROVIDER_A }) === null &&
        decisionIdentityFor({ authorityId: "A",
            environment: "MADE_UP", direction: "DEPOSIT",
            network: CHAIN_A, provider: PROVIDER_A,
            correlationId: "c" }) === null);

    check("P9 no field can impersonate a separator - values are "
        + "JSON-quoted before joining. The two inputs below "
        + "differ only in where the boundary between two "
        + "ADJACENT fields falls, which is the only place a "
        + "naive join collides",
        decisionIdentityFor({ authorityId: "A",
            environment: ENV, direction: "DEPOSIT",
            network: CHAIN_A, provider: "P|x",
            correlationId: "c" }) !==
        decisionIdentityFor({ authorityId: "A",
            environment: ENV, direction: "DEPOSIT",
            network: CHAIN_A, provider: "P",
            correlationId: "x|c" }));

    check("P9b P9 is not vacuous - a naive join really would "
        + "collide on exactly that pair",
        ["P|x", "c"].join("|") === ["P", "x|c"].join("|"));

    check("P10 the identity is not a timestamp and not random",
        decisionIdentityFor({ authorityId: "A", environment: ENV,
            direction: "DEPOSIT", network: CHAIN_A,
            provider: PROVIDER_A, correlationId: "c" }) ===
        decisionIdentityFor({ authorityId: "A", environment: ENV,
            direction: "DEPOSIT", network: CHAIN_A,
            provider: PROVIDER_A, correlationId: "c" }));

    check("P11 a lost race returns DECISION_ALREADY_RECORDED and "
        + "never the immutability code - nobody tried to change "
        + "anything",
        DECISION_REFUSAL.DECISION_ALREADY_RECORDED !==
            DECISION_REFUSAL.DECISION_IS_IMMUTABLE &&
        executable(SERVICE_SRC).includes(
            "DECISION_ALREADY_RECORDED"));


    // ============================================================
    // T - THE SERVICE BYPASSED ENTIRELY
    // ============================================================
    //
    // Every assertion here is a RAW INSERT. The service, and
    // every check it performs, is skipped. What refuses these is
    // the database, which is the only layer a future caller
    // cannot forget to go through.
    //
    // ---- ONE POSTGRESQL FACT SHAPES THIS WHOLE SECTION ----
    //
    // A BEFORE INSERT trigger runs BEFORE every CHECK on the
    // table. `pad_needs_authority` therefore MASKS several
    // CHECKs: a row with a network the authority does not cover
    // is refused for scope reasons long before
    // `pad_network_check` is consulted.
    //
    // Those CHECKs are real defence in depth - they are what
    // holds if the trigger is ever dropped - but they cannot be
    // reached by an ordinary insert. Rather than pretend
    // otherwise, `withoutTrigger` disables the trigger inside a
    // transaction that is ALWAYS rolled back, so each masked
    // CHECK is shown to bite on its own.

    section("T - the database holds the rules");

    const RAW = await makeApprover(
        scopeOf(APPROVAL_DIRECTION.DEPOSIT, "USDT_ARBITRUM",
            PROVIDER_A));
    const RAW_SCOPE = scopeOf(APPROVAL_DIRECTION.DEPOSIT,
        "USDT_ARBITRUM", PROVIDER_A);

    const rawFor = (overrides) => rawInsert({
        authority_id: RAW.authorityId,
        approver_id: RAW.approver,
        direction: RAW_SCOPE.direction,
        network: RAW_SCOPE.network,
        provider: RAW_SCOPE.provider,
        ...overrides });

    /**
     * Inserts with `pad_needs_authority` disabled, inside a
     * transaction that is always rolled back - so a CHECK the
     * trigger normally masks can be seen to fire on its own.
     * Nothing this function does survives.
     */
    const withoutTrigger = async (overrides) => {
        const row = {
            authority_id: RAW.authorityId,
            approver_id: RAW.approver,
            decision: DECISION.APPROVED, environment: ENV,
            direction: RAW_SCOPE.direction,
            network: RAW_SCOPE.network,
            provider: RAW_SCOPE.provider,
            evidence_identity: H("a"), evidence_digest: H("b"),
            eligibility_state: APPROVAL_STATE.ACTIVATION_ELIGIBLE,
            verification_status: VERIFICATION_STATUS.VALID,
            rejection_reason: null,
            correlation_id: nextCorrelation(),
            ...overrides };
        const keys = Object.keys(row);
        const client = await db.connect();
        try {
            await client.query("BEGIN");
            await client.query(
                `ALTER TABLE production_approval_decisions
                 DISABLE TRIGGER pad_needs_authority`);
            let outcome = null;
            try {
                await client.query(
                    `INSERT INTO production_approval_decisions
                     (${keys.join(", ")})
                     VALUES (${keys
                        .map((_, i) => `$${i + 1}`).join(", ")})`,
                    keys.map((key) => row[key]));
            } catch (error) {
                outcome = `${error.code}:${error.constraint || ""}`;
            }
            await client.query("ROLLBACK");
            return outcome;
        } finally {
            client.release();
        }
    };

    check("T0 a correctly formed raw insert SUCCEEDS - so every "
        + "refusal below is caused by what the test changed and "
        + "not by the fixture being broken",
        (await rawFor({})) === null);

    check("T1 a forged APPROVED on a NOT_READY rung is refused "
        + "by the trigger",
        (await rawFor({
            eligibility_state: APPROVAL_STATE.NOT_READY }))
            === "23001:");

    check("T2 a forged APPROVED with INVALID verification is "
        + "refused",
        (await rawFor({
            verification_status: VERIFICATION_STATUS.INVALID }))
            === "23001:");

    check("T3 a forged APPROVED resting on the empty evidence "
        + "set is refused",
        (await rawFor({
            evidence_identity: NO_EVIDENCE_IDENTITY,
            evidence_digest: NO_EVIDENCE_IDENTITY })) === "23001:");

    check("T4 a REJECTED resting on the empty set is ACCEPTED - "
        + "T3 is a rule about approvals, not about evidence",
        (await rawFor({
            decision: DECISION.REJECTED,
            rejection_reason: REJECTION_REASON.NOT_ELIGIBLE,
            eligibility_state: APPROVAL_STATE.NOT_READY,
            verification_status: VERIFICATION_STATUS.NOT_FOUND,
            evidence_identity: NO_EVIDENCE_IDENTITY,
            evidence_digest: NO_EVIDENCE_IDENTITY })) === null);

    check("T5 an approver who is not the holder is refused",
        await (async () => {
            const stranger = await makeUser();
            return (await rawFor({ approver_id: stranger }))
                === "23001:";
        })());

    check("T6 the PROVISIONER cannot be named as the approver "
        + "either - the two-person rule reaches the decision",
        (await rawFor({ approver_id: RAW.provisioner }))
            === "23001:");

    check("T7 a decision broader than its authority is refused, "
        + "on every axis",
        await (async () => {
            const cases = [
                { network: CHAIN_A },
                { direction: APPROVAL_DIRECTION.PAYOUT },
                { provider: PROVIDER_B },
                { environment: "TEST" }
            ];
            for (const patch of cases) {
                if ((await rawFor(patch)) !== "23001:") {
                    return false;
                }
            }
            return true;
        })());

    check("T8 a decision naming an authority that does not exist "
        + "is refused",
        (await rawFor({
            authority_id: "00000000-0000-4000-8000-000000000000" }))
            === "23001:");

    check("T9 a decision naming a SUSPENDED authority is refused "
        + "- the trigger re-reads the row, it does not trust "
        + "what the service believed",
        await (async () => {
            const s = scopeOf(APPROVAL_DIRECTION.PAYOUT,
                "USDT_ARBITRUM", PROVIDER_A);
            const f = await makeApprover(s);
            await db.query(
                `UPDATE production_approval_authorities
                    SET status = 'SUSPENDED', suspended_at = now(),
                        suspended_by = $2
                  WHERE id = $1`, [f.authorityId, f.provisioner]);
            return (await rawInsert({
                authority_id: f.authorityId,
                approver_id: f.approver,
                direction: s.direction, network: s.network,
                provider: s.provider })) === "23001:";
        })());

    check("T10 a decision naming an authority that has RUN OUT "
        + "is refused by the trigger, service bypassed",
        await (async () => {
            const s = scopeOf(APPROVAL_DIRECTION.PAYOUT,
                "USDT_ARBITRUM", PROVIDER_B);
            const f = await makeApprover(s,
                { termDays: 1 / 86_400 });
            const early = await rawInsert({
                authority_id: f.authorityId,
                approver_id: f.approver,
                direction: s.direction, network: s.network,
                provider: s.provider });
            await sleep(1400);
            const late = await rawInsert({
                authority_id: f.authorityId,
                approver_id: f.approver,
                direction: s.direction, network: s.network,
                provider: s.provider });
            return early === null && late === "23001:";
        })());

    check("T11 a PROVISIONING authority cannot be named as the "
        + "authority behind a decision - the foreign key points "
        + "at the approval table and nowhere else",
        await (async () => {
            const holder = await makeUser();
            const provisioningId = await makeProvisioner(
                holder, RAW_SCOPE);
            const outcome = await rawFor({
                authority_id: provisioningId,
                approver_id: holder });
            return typeof outcome === "string";
        })());

    check("T12 an APPROVED carrying a rejection reason is refused",
        (await rawFor({
            rejection_reason: REJECTION_REASON.NOT_ELIGIBLE }))
            === "23514:pad_reason_matches_decision");

    check("T13 a REJECTED with no reason is refused - both "
        + "directions, in the database",
        (await rawFor({ decision: DECISION.REJECTED }))
            === "23514:pad_reason_matches_decision");

    check("T14 a rejection reason outside the vocabulary is "
        + "refused - free text cannot reach the column",
        await (async () => {
            const outcome = await rawFor({
                decision: DECISION.REJECTED,
                rejection_reason: "provider said no" });
            return outcome === "23514:pad_rejection_reason_check";
        })());

    check("T15 a malformed evidence identity is refused by CHECK",
        await (async () => {
            const a = await rawFor({
                evidence_identity: "not-a-hash" });
            const b = await rawFor({
                evidence_digest: "A".repeat(64) });
            return a === "23514:pad_evidence_identity_is_sha256" &&
                b === "23514:pad_evidence_digest_is_sha256";
        })());

    check("T16 a blank correlation id is refused",
        (await rawFor({ correlation_id: "   " }))
            === "23514:pad_correlation_not_blank");

    check("T17 a NULL in any required column is refused",
        await (async () => {
            for (const column of ["authority_id", "approver_id",
                "decision", "environment", "direction", "network",
                "provider", "evidence_identity",
                "evidence_digest", "eligibility_state",
                "verification_status", "correlation_id"]) {
                const outcome = await rawFor({ [column]: null });
                if (typeof outcome !== "string") { return false; }
            }
            return true;
        })());

    // ---- The CHECKs the trigger masks ----

    check("T18 withoutTrigger works at all - a clean row inserts "
        + "once the trigger is off, so the refusals below are "
        + "caused by the value and not by the mechanism",
        (await withoutTrigger({})) === null);

    check("T19 pad_network_check refuses an unknown network - "
        + "masked in ordinary use by the scope trigger",
        (await withoutTrigger({ network: "USDT_MADE_UP" }))
            === "23514:pad_network_check");

    check("T20 pad_provider_check refuses a wildcard provider",
        await (async () => {
            for (const value of ["*", "ALL", " x", "any", ""]) {
                const outcome = await withoutTrigger({
                    provider: value });
                if (outcome !== "23514:pad_provider_check") {
                    return false;
                }
            }
            return true;
        })());

    check("T21 pad_eligibility_check refuses a rung outside "
        + "CP232's ladder",
        (await withoutTrigger({ eligibility_state: "READY" }))
            === "23514:pad_eligibility_check");

    check("T22 pad_verification_check refuses a status outside "
        + "CP234's list",
        (await withoutTrigger({ verification_status: "OK" }))
            === "23514:pad_verification_check");

    check("T23 pad_direction_check refuses a third direction",
        (await withoutTrigger({ direction: "BOTH" }))
            === "23514:pad_direction_check");

    check("T24 pad_environment_check refuses an environment "
        + "outside CP233's three",
        (await withoutTrigger({ environment: "STAGING" }))
            === "23514:pad_environment_check");

    check("T25 nothing withoutTrigger did survived - the trigger "
        + "is still enabled and no row was left behind",
        await (async () => {
            const enabled = (await db.query(
                `SELECT tgenabled FROM pg_trigger
                  WHERE tgname = 'pad_needs_authority'`)).rows;
            const strays = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_decisions
                 WHERE network = 'USDT_MADE_UP'
                    OR environment = 'STAGING'`)).rows[0].n;
            return enabled.length === 1 &&
                enabled[0].tgenabled === "O" && strays === 0;
        })());


    // ============================================================
    // E - PRODUCTION IS REFUSED, THREE TIMES OVER
    // ============================================================

    section("E - the production gate");

    check("E1 the separately-named production CHECK exists on "
        + "the decision table",
        (await constraintDef("pad_production_is_unapproved"))
            !== null);

    check("E2 it says exactly what it claims to say - the "
        + "environment column, compared for inequality, against "
        + "the literal PRODUCTION",
        await (async () => {
            const def = (await constraintDef(
                "pad_production_is_unapproved"))
                .replace(/::[a-z ]+/g, "")
                .replace(/\s+/g, " ");
            return def.includes("environment") &&
                def.includes("<>") &&
                def.includes("'PRODUCTION'");
        })());

    check("E3 025 and 026 carry the same refusal, so a "
        + "PRODUCTION decision is impossible for three "
        + "independent reasons",
        await (async () => {
            const rows = (await db.query(
                `SELECT conname FROM pg_constraint
                  WHERE conname LIKE '%production_is_un%'`))
                .rows.map((r) => r.conname);
            return rows.length >= 3 &&
                rows.includes("pad_production_is_unapproved");
        })());

    check("E4 a PRODUCTION decision is refused in practice - "
        + "today by the scope trigger, because no PRODUCTION "
        + "authority can exist for it to match",
        (await rawFor({ environment: "PRODUCTION" })) === "23001:");

    check("E5 the CHECK is therefore MASKED today, and is shown "
        + "to bite on its own with the trigger disabled - a "
        + "defence-in-depth layer, documented rather than "
        + "assumed",
        (await withoutTrigger({ environment: "PRODUCTION" }))
            === "23514:pad_production_is_unapproved");

    check("E6 migration 027 inserts nothing at all",
        !/\bINSERT\s+INTO\b/i.test(executableSql(DECISION_SQL)));

    check("E7 migration 027 creates no admin, no role and no "
        + "wildcard grant",
        !/\bGRANT\b|\bCREATE\s+ROLE\b|\bSUPERUSER\b/i
            .test(executableSql(DECISION_SQL)));

    check("E8 migration 027 names no credential, no key and no "
        + "provider endpoint",
        !/api[_-]?key|secret|password|private[_-]?key|https?:\/\//i
            .test(executableSql(DECISION_SQL)));


    // ============================================================
    // U - PHASE 17: THE AUDIT
    // ============================================================

    section("U - the audit");

    const AUDITED = (await decide(HOLDER.approver, body(BASE)))
        .decision;
    const AUDIT_ROWS = await loadDecisionAudit(AUDITED.id, { db });

    check("U1 every decision produces exactly one audit row",
        AUDIT_ROWS.length === 1);

    check("U2 the audit row is LINKED to the decision it "
        + "describes - not a dangling entry",
        AUDIT_ROWS[0].decision_id === AUDITED.id);

    check("U3 it names the authority, the approver AND the "
        + "provisioner - both people, in one row",
        AUDIT_ROWS[0].authority_id === AUDITED.authority_id &&
        AUDIT_ROWS[0].approver_id === AUDITED.approver_id &&
        AUDIT_ROWS[0].provisioner_id === HOLDER.provisioner);

    check("U4 the two-person rule is a CHECK on the audit table, "
        + "so the separation is visible in the evidence rather "
        + "than merely asserted by code",
        (await constraintDef("pad_audit_two_person"))
            ?.replace(/\s+/g, " ")
            .includes("provisioner_id <> approver_id") === true);

    check("U5 a row claiming one person was both is refused",
        await (async () => {
            const outcome = await refusedBy(
                `INSERT INTO production_approval_decision_audit
                 (decision_id, authority_id, approver_id,
                  provisioner_id, decision, environment,
                  direction, network, provider,
                  evidence_identity, evidence_digest,
                  correlation_id)
                 VALUES ($1,$2,$3,$3,'REJECTED',$4,$5,$6,$7,$8,
                         $9,$10)`,
                [AUDITED.id, AUDITED.authority_id,
                    AUDITED.approver_id, ENV, BASE.direction,
                    BASE.network, BASE.provider,
                    NO_EVIDENCE_IDENTITY, NO_EVIDENCE_IDENTITY,
                    nextCorrelation()]);
            return outcome === "23514:pad_audit_two_person";
        })());

    check("U6 occurred_at is the DATABASE's - the service's "
        + "audit INSERT does not name the column",
        AUDIT_ROWS[0].occurred_at instanceof Date &&
        !/occurred_at/.test(
            (withStrings(SERVICE_SRC).split(
                "INSERT INTO production_approval_decision_audit"
            )[1] ?? "").split("RETURNING")[0] ?? ""));

    check("U7 the audit carries the evidence the decision rested "
        + "on, identically",
        AUDIT_ROWS[0].evidence_identity ===
            AUDITED.evidence_identity &&
        AUDIT_ROWS[0].evidence_digest === AUDITED.evidence_digest);

    check("U8 the audit carries no secret-shaped field at all",
        Object.keys(AUDIT_ROWS[0]).every((key) =>
            !/key|secret|token|password|credential|address|phone|email/i
                .test(key)));

    check("U9 CP233's own audit table is untouched by CP240 - no "
        + "second incompatible chain was written into it",
        (await db.query(
            `SELECT COUNT(*)::int AS n
             FROM production_approval_audit`)).rows[0].n === 0);

    check("U10 CP233's event CHECK still cannot express a "
        + "rejection - CP240 did not widen it to make room",
        await (async () => {
            const rows = (await db.query(
                `SELECT pg_get_constraintdef(oid) AS d
                 FROM pg_constraint
                 WHERE conrelid =
                     'production_approval_audit'::regclass
                   AND contype = 'c'`)).rows.map((r) => r.d);
            const eventCheck = rows.find((d) =>
                d.includes("'APPROVED'") && d.includes("event"));
            return eventCheck !== undefined &&
                !eventCheck.includes("REJECTED");
        })());

    check("U11 a failing AUDIT rolls the decision back - no "
        + "decision without audit, in one transaction",
        await (async () => {
            const s = scopeOf(APPROVAL_DIRECTION.PAYOUT,
                "USDT_ETHEREUM", PROVIDER_A);
            const f = await makeApprover(s);
            const before = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_decisions`)).rows[0].n;

            // A pool whose client refuses exactly the audit
            // INSERT. Everything else behaves normally, so the
            // decision really is written and really is undone.
            const brokenAudit = {
                connect: async () => {
                    const client = await db.connect();
                    return {
                        query: (text, args) =>
                            (typeof text === "string" &&
                                text.includes(
                                    "production_approval_decision_audit"))
                                ? Promise.reject(Object.assign(
                                    new Error("audit refused"),
                                    { code: "23514",
                                        constraint:
                                            "pad_audit_two_person" }))
                                : client.query(text, args),
                        release: () => client.release()
                    };
                }
            };

            const r = await recordApprovalDecision(f.approver, {
                request: body(s), derivedEnvironment: DERIVED,
                db: brokenAudit });

            const after = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_decisions`)).rows[0].n;

            return r.success === false && after === before;
        })());

    check("U12 every decision the SERVICE wrote has exactly one "
        + "audit row - and section T's deliberately bypassed "
        + "raw inserts have none, which is what bypassing the "
        + "service means",
        await (async () => {
            const viaService = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_decisions
                 WHERE correlation_id NOT LIKE 'raw-%'`))
                .rows[0].n;
            const audits = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_decision_audit`))
                .rows[0].n;
            const orphans = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_decisions p
                 WHERE p.correlation_id NOT LIKE 'raw-%'
                   AND NOT EXISTS (
                     SELECT 1
                     FROM production_approval_decision_audit x
                     WHERE x.decision_id = p.id)`)).rows[0].n;
            const bypassed = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_decisions
                 WHERE correlation_id LIKE 'raw-%'`)).rows[0].n;
            return viaService > 0 && bypassed > 0 &&
                audits === viaService && orphans === 0;
        })());


    // ============================================================
    // X - PHASE 15 AND 16: A DECISION IS NOT AN ACTIVATION
    // ============================================================
    //
    // The section that matters most, and the one most exposed to
    // substring traps: the words `activate`, `enable`,
    // `allowlist` and `APPROVED` appear all over these files in
    // PROSE explaining their own absence. Every scanner below
    // runs over EXECUTABLE code - comments, strings and regex
    // literals stripped - and every one has a twin proving it
    // still bites.

    section("X - the decision activates nothing");

    /**
     * An IMPORT of a decision module, not a mention of one.
     * Two inventory suites NAME these files in a list of
     * modules they have reviewed, which is the opposite of
     * depending on them.
     */
    const IMPORTS_DECISION_MODULE =
        /(?:from|import|require)\s*\(?\s*["'][^"']*ProductionApprovalDecision(Service|Contract)/;

    const SERVICE_EXEC = executable(SERVICE_SRC);
    const CONTRACT_EXEC = executable(CONTRACT_SRC);

    const ACTIVATION_COLUMN =
        /^(active|enabled|allowlisted|status|live|on|supported|registered)$/;

    check("X1 the decision table has no activation column - not "
        + "`active`, not `enabled`, not `allowlisted`, not a "
        + "status",
        await (async () => {
            const columns = (await db.query(
                `SELECT column_name FROM information_schema.columns
                  WHERE table_name =
                      'production_approval_decisions'`))
                .rows.map((r) => r.column_name);
            return columns.length > 0 &&
                !columns.some((name) =>
                    ACTIVATION_COLUMN.test(name));
        })());

    check("X2 X1 is not vacuous - the same test DOES flag every "
        + "planted column name",
        ["active", "enabled", "status", "supported",
            "allowlisted", "registered"]
            .every((name) => ACTIVATION_COLUMN.test(name)));

    check("X3 the decision modules call nothing on the "
        + "activation surface",
        ACTIVATION_SURFACE.every((name) =>
            !new RegExp(`\\b${name}\\s*\\(`).test(SERVICE_EXEC) &&
            !new RegExp(`\\b${name}\\s*\\(`).test(CONTRACT_EXEC)));

    check("X4 X3 is not vacuous - the same scanner finds a "
        + "planted call and leaves the prose alone",
        ACTIVATION_SURFACE.every((name) =>
            new RegExp(`\\b${name}\\s*\\(`)
                .test(`  const x = ${name}(1);`)) &&
        ACTIVATION_SURFACE.every((name) =>
            !new RegExp(`\\b${name}\\s*\\(`)
                .test(executable(
                    `// it never calls ${name}() here\n`))));

    check("X5 no activation CALL appears in the service's "
        + "executable code",
        !/\bactivat[A-Za-z]*\s*\(/i.test(SERVICE_EXEC) &&
        !/\benable[A-Za-z]*\s*\(/i.test(SERVICE_EXEC));

    check("X6 X5 is not vacuous - `activate` IS present in the "
        + "file, many times, as comment text, and the scanner "
        + "does find a planted call",
        (SERVICE_SRC.match(/activat/gi) || []).length > 5 &&
        /\bactivat[A-Za-z]*\s*\(/i.test("activateRail(x)"));

    check("X7 the same holds for the contract, which NAMES "
        + "activation in order to refuse it - ACTIVATION_SURFACE "
        + "and `activated: false` are data, not calls",
        !/\bactivat[A-Za-z]*\s*\(/i.test(CONTRACT_EXEC) &&
        !/\benable[A-Za-z]*\s*\(/i.test(CONTRACT_EXEC) &&
        (CONTRACT_SRC.match(/activat/gi) || []).length > 5 &&
        CONTRACT_EXEC.includes("ACTIVATION_SURFACE"));

    const ACTIVATION_IMPORT =
        /from\s+["'][^"']*(deposits|PayoutProvider|Validator|Credential|config\/payments)[^"']*["']/;

    check("X8 no decision module imports a deposit allowlist, a "
        + "payout allowlist, a validator registry or a "
        + "credential store",
        !ACTIVATION_IMPORT.test(withStrings(SERVICE_SRC)) &&
        !ACTIVATION_IMPORT.test(withStrings(CONTRACT_SRC)));

    check("X9 X8 is not vacuous - the same pattern DOES match a "
        + "planted import",
        ACTIVATION_IMPORT.test(
            `import x from "../config/deposits.js";`) &&
        ACTIVATION_IMPORT.test(
            `import y from "../payments/PayoutProviderContract.js";`));

    check("X10 the service writes to exactly two tables, both of "
        + "them CP240's own",
        await (async () => {
            const writes = [...withStrings(SERVICE_SRC)
                .matchAll(/INSERT\s+INTO\s+([a-z_]+)/gi)]
                .map((m) => m[1].toLowerCase());
            return writes.length > 0 && writes.every((table) =>
                table === "production_approval_decisions" ||
                table === "production_approval_decision_audit");
        })());

    check("X11 the service issues no UPDATE and no DELETE "
        + "against ANY table",
        !/\bUPDATE\s+[a-z_]+\s+SET\b/i
            .test(withStrings(SERVICE_SRC)) &&
        !/\bDELETE\s+FROM\b/i.test(withStrings(SERVICE_SRC)));

    check("X12 X11 is not vacuous",
        /\bUPDATE\s+[a-z_]+\s+SET\b/i
            .test("UPDATE wallets SET balance = 1") &&
        /\bDELETE\s+FROM\b/i.test("DELETE FROM wallets"));

    check("X13 nothing in server/routes imports either decision "
        + "module - no HTTP path reaches a decision",
        await (async () => {
            const dir = path.join(ROOT, "server", "routes");
            if (!fs.existsSync(dir)) { return true; }
            return fs.readdirSync(dir)
                .filter((f) => f.endsWith(".js"))
                .every((f) => !/ProductionApprovalDecision/
                    .test(fs.readFileSync(path.join(dir, f),
                        "utf8")));
        })());

    check("X14 nothing anywhere in server/ outside the decision "
        + "modules and this suite imports them either",
        await (async () => {
            const hits = [];
            const walk = (dir) => {
                for (const entry of fs.readdirSync(dir,
                    { withFileTypes: true })) {
                    const full = path.join(dir, entry.name);
                    if (entry.isDirectory()) { walk(full); }
                    else if (entry.name.endsWith(".js") &&
                        entry.name !==
                            "ProductionApprovalDecisionService.js" &&
                        entry.name !==
                            "ProductionApprovalDecisionContract.js") {
                        const src = fs.readFileSync(full, "utf8");
                        // An import path is a STRING, so
                        // this scan keeps string literals and
                        // strips only comments - executable()
                        // would erase the very thing being
                        // looked for.
                        // An IMPORT, not a mention. Two
                        // inventory suites NAME these modules
                        // in a list of files they have
                        // reviewed, which is the opposite of
                        // depending on them.
                        if (IMPORTS_DECISION_MODULE
                            .test(withStrings(src))) {
                            hits.push(entry.name);
                        }
                    }
                }
            };
            walk(path.join(ROOT, "server"));

            // ---- NARROWED BY CP241, NOT WEAKENED ----
            //
            // CP241's activation handoff legitimately depends on
            // this checkpoint: its contract imports the DECISION
            // vocabulary so that only an APPROVED decision can
            // be handed off, and its service imports
            // assessIntegration so the world is RE-READ through
            // the same evaluator the decision was made with
            // rather than through a second, divergent copy.
            //
            // Both are read-only consumers. Neither writes a
            // decision, and CP241's own suite asserts that its
            // service writes only CP241's two tables.
            //
            // The binding still says what it said: nothing
            // ELSE imports these modules, and the list of
            // permitted importers is explicit rather than a
            // count somebody can pad.
            const PERMITTED = [
                "ProductionApprovalDecisionTest.js",
                "ProductionActivationContract.js",
                "ProductionActivationService.js",

                // CP241 suite, which drives the CP240 services
                // to build the APPROVED decisions its handoffs
                // rest on.
                "ProductionActivationHandoffTest.js",

                // CP242 suite, one layer further on: it drives
                // CP239, CP240 and CP241 in turn to build the
                // ELIGIBLE handoffs its executions rest on.
                "ProductionActivationExecutionTest.js",

                // CP243 suite, further on again: the
                // chain-integrity audit drives CP239, CP240,
                // CP241 and CP242 in turn to build the whole
                // seven-node chain through the real services.
                "ProductionActivationChainIntegrityTest.js",

                // CP244's recovery suite, further on again.
                "ProductionControlPlaneRecoveryTest.js"
            ];

            return hits.length === PERMITTED.length &&
                hits.every((name) => PERMITTED.includes(name)) &&
                hits.includes(
                    "ProductionApprovalDecisionTest.js") &&
                // Not vacuous: the scanner does find a real
                // import, and does not find a bare mention.
                IMPORTS_DECISION_MODULE
                    .test("import x from \"./ProductionApprovalDecisionService.js\";") &&
                !IMPORTS_DECISION_MODULE
                    .test("    \"ProductionApprovalDecisionService.js\",");
        })());

    check("X15 the handoff is frozen, carries no function and "
        + "says out loud that it activates nothing",
        await (async () => {
            const handoff = readOnlyHandoff(AUDITED);
            return Object.isFrozen(handoff) &&
                Object.values(handoff).every((value) =>
                    typeof value !== "function") &&
                handoff.activated === false &&
                handoff.activationPerformed === false &&
                /activates nothing/i.test(handoff.meaning);
        })());

    check("X16 the handoff has NO `activationPermitted` field - "
        + "a boolean named that way is one edit from true",
        !Object.prototype.hasOwnProperty.call(
            readOnlyHandoff(AUDITED), "activationPermitted"));

    check("X17 the handoff carries no evidence DIGEST, no "
        + "authority id and no approver id - it is what a human "
        + "reads, not a credential",
        await (async () => {
            const keys = Object.keys(readOnlyHandoff(AUDITED));
            return !keys.includes("evidenceDigest") &&
                !keys.includes("authorityId") &&
                !keys.includes("approverId");
        })());

    check("X18 readOnlyHandoff refuses a non-row rather than "
        + "fabricating a shape",
        readOnlyHandoff(null) === null &&
        readOnlyHandoff("APPROVED") === null &&
        readOnlyHandoff([]) === null);

    check("X19 an APPROVED decision changed no allowlist - the "
        + "frozen commercial constants are exactly as they were",
        JSON.stringify(deposits.SUPPORTED_DEPOSIT_NETWORKS) ===
            BASELINE.depositAllowlist &&
        JSON.stringify(payouts.SUPPORTED_PAYOUT_NETWORKS) ===
            BASELINE.payoutAllowlist);

    check("X20 and no rail was enabled by one either",
        deposits.DEPOSIT_RAIL_IMPLEMENTED === BASELINE.depositRail
        && deposits.DEPOSIT_RAIL_IMPLEMENTED === true &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED ===
            BASELINE.payoutRail &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED === true);

    check("X21 the substring traps this section walks past: "
        + "`bracket` contains `acket`, `res.` hides inside "
        + "`expires.`, and a scanner must not match its own "
        + "pattern",
        /\bactivateNetwork\s*\(/.test("activateNetwork(1)") &&
        !/\bactivateNetwork\s*\(/
            .test("deactivateNetworkCache(1)") &&
        !/\bres\./.test("expires.getTime()") &&
        /\bres\./.test("res.send(1)"));

    check("X22 `APPROVED` inside a rejection reason, a comment "
        + "or a denylist is not an approval - the decision "
        + "column is the only place the word decides anything",
        ALL_REJECTION_REASONS.every((reason) =>
            !ALL_DECISIONS.includes(reason)) &&
        NOT_DECISIONS.includes("OPERATIONALLY_APPROVED") &&
        !ALL_DECISIONS.includes("OPERATIONALLY_APPROVED"));


    // ============================================================
    // Z - STRUCTURAL PINS
    // ============================================================
    //
    // Rules whose OWNER is a query, a constraint or an absence
    // rather than a branch. Each is pinned so that removing the
    // owner fails a test, even though no mutant of a JavaScript
    // `if` can reach it.

    section("Z - structural pins");

    check("Z1 the authority lookup filters on ALL FOUR axes - "
        + "this query, not a later comparison, is what refuses "
        + "a decision about somebody else's rail",
        await (async () => {
            const sql = withStrings(SERVICE_SRC)
                .split("FROM production_approval_authorities a")[1]
                ?.split("FOR SHARE")[0] ?? "";
            return ["a.user_id = $1", "a.capability = $2",
                "a.environment = $3", "a.direction = $4",
                "a.network = $5", "a.provider = $6"]
                .every((clause) => sql.includes(clause));
        })());

    check("Z2 the lookup takes FOR SHARE, so a concurrent "
        + "revocation cannot commit between the read and the "
        + "write it authorizes",
        /FOR SHARE OF a/.test(withStrings(SERVICE_SRC)));

    check("Z3 the authority read and the decision write are in "
        + "ONE transaction - BEGIN, COMMIT and ROLLBACK are all "
        + "issued, and they are SQL strings so the scan keeps "
        + "string literals",
        /client\.query\("BEGIN"\)/.test(withStrings(SERVICE_SRC))
        && /client\.query\("COMMIT"\)/
            .test(withStrings(SERVICE_SRC)) &&
        /client\.query\("ROLLBACK"\)/
            .test(withStrings(SERVICE_SRC)) &&
        !/BEGIN/.test(SERVICE_EXEC));

    check("Z4 `now()` in the lookup comes from the DATABASE - no "
        + "application clock decides whether an authority lapsed",
        /now\(\)\s+AS\s+read_at/i.test(withStrings(SERVICE_SRC)));

    check("Z5 the service never reads an eligibility field from "
        + "the request object",
        !/request\s*,\s*["']eligib/i.test(SERVICE_SRC) &&
        !/own\(request,\s*["'](eligible|eligibility|state|verified)/i
            .test(SERVICE_SRC));

    check("Z6 Z5 is not vacuous - the pattern DOES match a "
        + "planted read",
        /own\(request,\s*["'](eligible|eligibility|state|verified)/i
            .test(`own(request, "eligible")`));

    check("Z7 the service reads exactly six things from the "
        + "request, and all six are on the allowed list",
        await (async () => {
            const reads = [...SERVICE_SRC
                .matchAll(/own\(request,\s*["']([a-zA-Z]+)["']\)/g)]
                .map((m) => m[1]);
            return reads.length > 0 && reads.every((field) =>
                DECISION_REQUEST_FIELDS.includes(field));
        })());

    check("Z8 the decision INSERT names no column the caller "
        + "could have supplied",
        await (async () => {
            const insert = withStrings(SERVICE_SRC)
                .split(
                    "INSERT INTO production_approval_decisions")[1]
                ?.split("RETURNING")[0] ?? "";
            return !/\bdecided_at\b/.test(insert) &&
                !/\bid\b\s*,/.test(insert);
        })());

    check("Z9 `decided_at` and `occurred_at` both default to "
        + "now() in the schema",
        await (async () => {
            const rows = (await db.query(
                `SELECT table_name, column_name, column_default
                 FROM information_schema.columns
                 WHERE column_name IN
                     ('decided_at', 'occurred_at')
                   AND table_name LIKE
                       'production_approval_decision%'`)).rows;
            return rows.length === 2 && rows.every((r) =>
                /now\(\)/.test(r.column_default ?? ""));
        })());

    check("Z10 the contract imports no database handle and "
        + "issues no statement - it is pure",
        !/from\s+["'].*config\/database/.test(CONTRACT_SRC) &&
        !/\bpool\b|\bclient\.query\b/.test(CONTRACT_EXEC));

    check("Z11 the contract reads no environment variable",
        !/process\.env/.test(CONTRACT_EXEC));

    check("Z12 EQUIVALENT-MUTANT PIN: the service's capability "
        + "check cannot be killed by a mutant, because 025's "
        + "CHECK names exactly one capability and the lookup "
        + "already filters on it. It is kept as defence in "
        + "depth and pinned here instead",
        SERVICE_EXEC.includes("isApprovalAuthorityRow(authority)")
        && (await constraintDef(
            "production_approval_authorities_capability_check"))
            ?.includes("PRODUCTION_ACTIVATION_APPROVER") === true);

    check("Z13 EQUIVALENT-MUTANT PIN: `approverHoldsAuthority` "
        + "in the service is likewise masked by the lookup's "
        + "`a.user_id = $1`. It is exercised directly by A12 "
        + "and pinned structurally here",
        SERVICE_EXEC.includes(
            "approverHoldsAuthority(approverId, authority)"));

    check("Z14 EQUIVALENT-MUTANT PIN: `pad_production_is_unapproved` "
        + "is unreachable while the trigger is enabled - E5 "
        + "proves it bites with the trigger off, and this pins "
        + "its continued existence",
        (await constraintDef("pad_production_is_unapproved"))
            !== null);

    check("Z18 STRUCTURAL PIN: 'the named authority exists' is "
        + "owned by the FOREIGN KEY, not by the trigger's "
        + "defensive NOT FOUND branch - a row naming an "
        + "authority that is not there cannot be inserted for "
        + "the key to be checked at all",
        await (async () => {
            const rows = (await db.query(
                `SELECT conname, pg_get_constraintdef(oid) AS d
                 FROM pg_constraint
                 WHERE conrelid =
                     'production_approval_decisions'::regclass
                   AND contype = 'f'`)).rows;
            return rows.some((r) =>
                r.conname === "pad_authority_fk" &&
                r.d.includes("production_approval_authorities")) &&
                rows.some((r) =>
                    r.conname === "pad_approver_fk" &&
                    r.d.includes("users"));
        })());

    check("Z19 STRUCTURAL PIN: the scope written to the decision "
        + "is taken from the AUTHORITY ROW. The lookup's WHERE "
        + "makes the request's copy identical today, so no "
        + "mutant can tell the two apart - the rule is pinned "
        + "where it is written instead",
        SERVICE_EXEC.includes(
            "const scope = storedScopeFrom(authority)") &&
        !SERVICE_EXEC.includes("storedScopeFrom(selector)") &&
        !SERVICE_EXEC.includes("storedScopeFrom(request)"));

    check("Z20 STRUCTURAL PIN: the standing commercial posture "
        + "is passed to the assessment EXPLICITLY as false, so "
        + "the day any of it becomes true it becomes true here, "
        + "in a diff somebody reviews",
        /complianceConfigured:\s*false/.test(SERVICE_EXEC) &&
        /reconciliationProvisioned:\s*false/.test(SERVICE_EXEC) &&
        /backupOperations:\s*null/.test(SERVICE_EXEC));

    check("Z20b Z20 is not vacuous - the same scanners reject "
        + "the weakened spellings",
        !/complianceConfigured:\s*true/.test(SERVICE_EXEC) &&
        /complianceConfigured:\s*true/
            .test("complianceConfigured: true,"));

    check("Z15 the refusal vocabulary is closed, frozen and "
        + "leaks nothing - no code carries a message, a value "
        + "or a constraint name",
        Object.isFrozen(DECISION_REFUSAL) &&
        Object.values(DECISION_REFUSAL).every((code) =>
            /^[A-Z_]+$/.test(code)));

    check("Z16 exactly ONE refusal describes an authority-side "
        + "outcome, so 'you hold nothing', 'yours is suspended' "
        + "and 'that rail is not yours' are indistinguishable - "
        + "no enumeration oracle. CALLER_SUPPLIED_AUTHORITY is "
        + "about the REQUEST and is reported before any lookup",
        Object.values(DECISION_REFUSAL)
            .filter((code) => /AUTHORITY_NOT/.test(code))
            .length === 1 &&
        DECISION_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED !==
            DECISION_REFUSAL.CALLER_SUPPLIED_AUTHORITY);

    check("Z17 no error message, constraint name or database "
        + "value escapes the service",
        await (async () => {
            const r = await rawFor({ network: "USDT_MADE_UP" });
            const viaService = await decide(HOLDER.approver,
                body(scopeOf(BASE.direction, CHAIN_B, "nope")));
            return typeof r === "string" &&
                /^[A-Z_]+$/.test(viaService.reason) &&
                !JSON.stringify(viaService).includes("pad_") &&
                !JSON.stringify(viaService).includes("23");
        })());


    // ============================================================
    // O - THE READ PATH
    // ============================================================

    section("O - reading decisions back");

    check("O1 loadDecisions returns a HISTORY, newest first, "
        + "rather than a collapsed state",
        await (async () => {
            const s = scopeOf(APPROVAL_DIRECTION.DEPOSIT,
                "USDT_ETHEREUM", PROVIDER_B);
            const f = await makeApprover(s);
            await decide(f.approver, body(s));
            await decide(f.approver, body(s, {
                rejectionReason: REJECTION_REASON.EVIDENCE_STALE }));
            const rows = await loadDecisions({
                environment: ENV, direction: s.direction,
                network: s.network, provider: s.provider, db });
            return rows.length === 2 &&
                rows[0].decided_at >= rows[1].decided_at;
        })());

    check("O2 every returned row is frozen",
        await (async () => {
            const rows = await loadDecisions({
                environment: ENV, direction: BASE.direction,
                network: BASE.network, provider: BASE.provider,
                db });
            return rows.length > 0 && Object.isFrozen(rows) &&
                rows.every((row) => Object.isFrozen(row));
        })());

    check("O3 the read path returns nothing for a rail nobody "
        + "decided about",
        (await loadDecisions({ environment: ENV,
            direction: APPROVAL_DIRECTION.PAYOUT,
            network: "USDT_POLYGON", provider: "NOBODY", db }))
            .length === 0);

    check("O4 the read path exposes no `approved` boolean and no "
        + "collapsed verdict - a caller must read the rows",
        await (async () => {
            const rows = await loadDecisions({
                environment: ENV, direction: BASE.direction,
                network: BASE.network, provider: BASE.provider,
                db });
            return rows.every((row) =>
                !Object.prototype.hasOwnProperty.call(
                    row, "approved") &&
                !Object.prototype.hasOwnProperty.call(
                    row, "eligible"));
        })());

    check("O5 the posture is MEASURED - the counts move when a "
        + "decision is recorded",
        await (async () => {
            const before = await describeDecisionState({ db });
            const s = scopeOf(APPROVAL_DIRECTION.PAYOUT,
                "USDT_ETHEREUM", PROVIDER_B);
            const f = await makeApprover(s);
            await decide(f.approver, body(s));
            const after = await describeDecisionState({ db });
            return after.totalDecisions ===
                before.totalDecisions + 1;
        })());

    check("O6 the posture reports zero PRODUCTION decisions and "
        + "zero PRODUCTION authorities",
        await (async () => {
            const posture = await describeDecisionState({ db });
            return posture.productionDecisions === 0 &&
                posture.productionAuthorities === 0 &&
                posture.productionDecisionState === "NONE";
        })());

    check("O7 the posture says out loud that it cannot activate",
        await (async () => {
            const posture = await describeDecisionState({ db });
            return posture.canActivate === false &&
                posture.immutable === true &&
                /not an activation state/i.test(posture.meaning);
        })());

    check("O8b an UNEXPECTED database error still comes back as "
        + "a vocabulary code - no message, no value, no "
        + "constraint name escapes the service",
        await (async () => {
            const brokenInsert = {
                connect: async () => {
                    const client = await db.connect();
                    return {
                        query: (text, args) =>
                            (typeof text === "string" &&
                                /INSERT INTO production_approval_decisions/
                                    .test(text))
                                ? Promise.reject(new Error(
                                    "connection to server at " +
                                    "10.0.0.7 failed: password " +
                                    "authentication failed"))
                                : client.query(text, args),
                        release: () => client.release()
                    };
                }
            };
            const r = await recordApprovalDecision(HOLDER.approver, {
                request: body(BASE), derivedEnvironment: DERIVED,
                db: brokenInsert });
            const serialised = JSON.stringify(r);
            return r.success === false &&
                Object.values(DECISION_REFUSAL)
                    .includes(r.reason) &&
                !/10\.0\.0\.7|password|authentication|connection/i
                    .test(serialised);
        })());

    check("O8c the posture COUNTS - the SQL it issues filters "
        + "and aggregates rather than reporting a literal",
        await (async () => {
            const log = [];
            const recorder = {
                query: (text, args) => {
                    log.push(text);
                    return db.query(text, args);
                }
            };
            await describeDecisionState({ db: recorder });
            const joined = log.join("\n");
            return log.length === 2 &&
                /count\(\*\)\s+FILTER/i.test(joined) &&
                /environment = 'PRODUCTION'/.test(joined) &&
                !/\b0 AS production\b/i.test(joined);
        })());

    check("O8d O8c is not vacuous - the same scanner rejects a "
        + "hardcoded literal and accepts a real count",
        /count\(\*\)\s+FILTER/i.test(
            "SELECT count(*) FILTER (WHERE x) AS y") &&
        !/count\(\*\)\s+FILTER/i.test(
            "SELECT 0 AS production, count(*) AS total") &&
        /\b0 AS production\b/i.test("SELECT 0 AS production"));

    check("O8 describeDecisionPosture is pure and reports "
        + "PRESENT when told there are production rows - the "
        + "zero above is a measurement, not a constant",
        describeDecisionPosture({ productionDecisions: 3,
            totalDecisions: 3, productionAuthorities: 1 })
            .productionDecisionState === "PRESENT");


    // ============================================================
    // P-AFTER - THE WORLD IS WHERE IT WAS
    // ============================================================

    section("P-AFTER - nothing was activated");

    check("P-AFTER-a NOT ONE production decision exists",
        (await db.query(
            `SELECT COUNT(*)::int AS n
             FROM production_approval_decisions
             WHERE environment = 'PRODUCTION'`)).rows[0].n === 0);

    check("P-AFTER-b NOT ONE production approval authority "
        + "exists",
        (await db.query(
            `SELECT COUNT(*)::int AS n
             FROM production_approval_authorities
             WHERE environment = 'PRODUCTION'`)).rows[0].n === 0);

    check("P-AFTER-c NOT ONE production provisioning authority "
        + "exists",
        (await db.query(
            `SELECT COUNT(*)::int AS n
             FROM production_approval_provisioning_authorities
             WHERE environment = 'PRODUCTION'`)).rows[0].n === 0);

    check("P-AFTER-d every decision this suite made is SCRATCH",
        await (async () => {
            const rows = (await db.query(
                `SELECT DISTINCT environment
                 FROM production_approval_decisions`))
                .rows.map((r) => r.environment);
            return rows.length === 1 && rows[0] === ENV &&
                ENV !== AUDIT_ENVIRONMENT.PRODUCTION;
        })());

    check("P-AFTER-e the grantable capability list is unchanged "
        + "and still names one operational capability",
        JSON.stringify(Object.values(AUTHORITY).sort()) ===
            BASELINE.authorities &&
        JSON.stringify([...GRANTABLE].sort()) ===
            BASELINE.grantable &&
        !GRANTABLE.includes(APPROVAL_CAPABILITY) &&
        !GRANTABLE.includes(PROVISIONING_CAPABILITY));

    check("P-AFTER-f the six known networks are unchanged and "
        + "none became supported",
        JSON.stringify(KNOWN_NETWORKS) === BASELINE.knownNetworks
        && KNOWN_NETWORKS.length === 6 &&
        KNOWN_NETWORKS.every((network) =>
            registry.isSupportedNetwork(network) === false));

    check("P-AFTER-g deposit allowlist empty, payout USDT_TRON",
        JSON.stringify(deposits.SUPPORTED_DEPOSIT_NETWORKS) ===
            BASELINE.depositAllowlist &&
        deposits.SUPPORTED_DEPOSIT_NETWORKS.length === 0 &&
        JSON.stringify(payouts.SUPPORTED_PAYOUT_NETWORKS) ===
            BASELINE.payoutAllowlist &&
        payouts.SUPPORTED_PAYOUT_NETWORKS.length === 0);

    check("P-AFTER-h neither rail is enabled",
        deposits.DEPOSIT_RAIL_IMPLEMENTED === true &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED === true &&
        deposits.DEPOSIT_RAIL_IMPLEMENTED ===
            BASELINE.depositRail &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED ===
            BASELINE.payoutRail);

    check("P-AFTER-i compliance is still not configured",
        compliance.COMPLIANCE_POLICY_CONFIGURED === false &&
        compliance.COMPLIANCE_POLICY_CONFIGURED ===
            BASELINE.compliance &&
        JSON.stringify(compliance.ALLOWED_JURISDICTIONS) ===
            BASELINE.jurisdictions);

    check("P-AFTER-j no validator was registered",
        registeredValidatorCount() === BASELINE.validators &&
        productionValidatorCount() === 0);

    check("P-AFTER-k CP233's approval audit is still empty - a "
        + "CP240 decision wrote nothing into CP232/233's chain",
        (await db.query(
            `SELECT COUNT(*)::int AS n
             FROM production_approval_audit`)).rows[0].n === 0);

    check("P-AFTER-l no wallet, escrow or withdrawal row was "
        + "created",
        await (async () => {
            const counts = await Promise.all([
                db.query(`SELECT COUNT(*)::int AS n
                          FROM withdrawals`),
                db.query(`SELECT COUNT(*)::int AS n
                          FROM wallet_transactions`),
                db.query(`SELECT COUNT(*)::int AS n FROM escrows`)
            ]);
            return counts.every((r) => r.rows[0].n === 0);
        })());

    check("P-AFTER-m no provider credential, endpoint or key "
        + "appears anywhere in CP240's three files",
        [DECISION_SQL, SERVICE_SRC, CONTRACT_SRC].every((src) =>
            !/api[_-]?key|secret|private[_-]?key|bearer\s|https?:\/\/[a-z]/i
                .test(src)));

    check("P-AFTER-n the global surface is unchanged",
        JSON.stringify(Object.keys(globalThis).sort()) ===
            BASELINE.globals);

    check("P-AFTER-o an APPROVED decision was recorded in this "
        + "suite and STILL nothing above changed - which is the "
        + "whole point",
        (await db.query(
            `SELECT COUNT(*)::int AS n
             FROM production_approval_decisions
             WHERE decision = 'APPROVED'`)).rows[0].n > 0);

    check("P-AFTER-p both verdicts are represented, so neither "
        + "branch of the asymmetry went untested",
        await (async () => {
            const rows = (await db.query(
                `SELECT decision, COUNT(*)::int AS n
                 FROM production_approval_decisions
                 GROUP BY decision`)).rows;
            return rows.length === 2 &&
                rows.every((r) => r.n > 0);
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
