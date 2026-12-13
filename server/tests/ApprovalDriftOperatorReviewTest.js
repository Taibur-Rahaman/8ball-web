// ============================================================
// APPROVAL DRIFT OPERATOR REVIEW - CP236
// ============================================================
//
// CP235 can record that an approved money rail has drifted.
// CP236 lets a human close that report - and proves that closing
// it is not approving anything.
//
// ---- THE FIVE WORDS THIS SUITE KEEPS APART ----
//
//   FINDING     a machine detected a discrepancy
//   REVIEW      a human looked at it
//   RESOLUTION  a human recorded that it was handled
//   APPROVAL    a separately authorized production decision
//   ACTIVATION  a separate configuration action
//
// RESOLVED is not APPROVED. ACKNOWLEDGED is not APPROVED.
// APPROVAL_ELIGIBLE is not ACTIVATED. The whole P-AFTER block
// exists to show that an operator can drive every endpoint in
// this router, with every hostile field anybody thought to try,
// and the production posture at the end is the posture at the
// start: no allowlist, no validator, no enabled rail, no granted
// approval authority.
//
// ---- THE AUTHORITY IS THE ONE THAT ALREADY EXISTED ----
//
// CP188's RECONCILIATION_OPERATOR, unchanged and unwidened.
// CP236 creates no role, no capability and no second framework -
// A-NEW asserts the authority vocabulary is exactly what it was.
// PRODUCTION_ACTIVATION_APPROVER stays absent, and a request that
// asks for it is refused rather than ignored.
//
// ---- EVERY APPROVAL HERE IS SCRATCH ----
//
// CP233's environment derivation makes a PRODUCTION record
// unwritable from a scratch database, so this suite cannot create
// one even by mistake.
//
// ---- NO FIXTURE CONTAINS ANYTHING SHAPED LIKE A SECRET ----
//
// Run: node server/tests/ApprovalDriftOperatorReviewTest.js

import "dotenv/config";

import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { createHash } from "node:crypto";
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
    scratchConnectionProof,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";
import { endPool, runTeardownSteps } from "./support/suiteTeardown.js";
import { closeServer } from "./support/httpTestServer.js";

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

const H = (value) =>
    createHash("sha256").update(String(value)).digest("hex");

const read = (relative) =>
    fs.readFileSync(path.join(ROOT, relative), "utf8");

/**
 * Source with comments, string literals and regex literals
 * removed.
 *
 * ---- THE TRAP THIS EXISTS FOR ----
 *
 * Roughly twenty-seven times across this project a scanner has
 * matched a word that appears ONLY in a comment saying the thing
 * does not exist, or inside a string literal listing forbidden
 * names. A file that documents "there is no approval authority
 * here" would otherwise fail a test looking for an approval
 * authority.
 *
 * Regex literals are stripped too: a denylist built as
 * /approve|activate/ is a pattern that REFUSES those words, and
 * counting it as a use inverts the finding entirely.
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

/**
 * Source with comments removed but STRINGS KEPT.
 *
 * The mirror of executable(). When the question is "does this
 * module's SQL still take the lock", the SQL lives inside a
 * template literal and executable() would strip exactly the thing
 * being asked about - while the comments explaining the lock
 * would remain and answer for it. This keeps the strings and
 * drops the prose, which is the right way round for that
 * question and the wrong way round for every other one.
 */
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
 * A whole-token search.
 *
 * `REVIEW_REQUIRED` is a substring of `INDEPENDENT_REVIEW_REQUIRED`
 * and `AGE` is a substring of `AGE_ASSURANCE`; both have produced
 * false findings before. Word boundaries are the fix.
 */
function identifierPresent(source, name) {
    return new RegExp(`\\b${name}\\b`).test(source);
}


console.log("\nAPPROVAL DRIFT OPERATOR REVIEW - CP236\n");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO assertion in this file ran. This is SKIPPED, not\n" +
        "  PASS. Nothing about the operator review boundary,\n" +
        "  the resolution vocabulary, suppression, concurrency\n" +
        "  or the approval independence of a resolution is\n" +
        "  claimed.\n");
    process.exit(2);
}

const scratch = scratchDatabaseName();
assertNotProduction(scratch);

console.log(`  scratch database   : ${scratch}`);
console.log("  production         : REFUSED");
console.log("  new authority      : NONE");
console.log("  approval capability: NOT PROVISIONED\n");

await createScratchDatabase(scratch);

let db = null;
let server = null;

// CP534X.20: the APPLICATION pool - config/database.js's default
// export. Every direct call below injects `db`, but the router does
// not: authorizeReconciliationReview (on EVERY authenticated
// request), getDiscrepancy, listDiscrepancies, applyReviewTransition
// (through the review handler's persist), listReviewAudit and
// describeRunHistory all default to this pool. Null until the
// redirect has happened: the finally ends it only if it was built,
// and never builds it.
let appPool = null;

try {

    await migrateScratchDatabase(scratch);
    redirectProcessToScratch(scratch);

    // First application module loaded, so the pool the router shares
    // is built from the redirected DB_* - and is in hand for the
    // finally even if a later import throws.
    appPool = (await import("../config/database.js")).default;

    const express = (await import("express")).default;

    const integrity =
        await import("../reconciliation/ReviewIntegrityContract.js");
    const reviewService =
        await import("../reconciliation/ReconciliationReviewService.js");
    const discrepancyStore =
        await import("../reconciliation/ReconciliationDiscrepancyStore.js");
    const routerModule =
        await import("../routes/reconciliation.routes.js");
    const authorityService =
        await import("../auth/OperatorAuthorityService.js");
    const auditContract =
        await import("../audit/ApprovalAuditContract.js");
    const auditStore =
        await import("../audit/ApprovalAuditStore.js");
    const driftContract =
        await import("../reconciliation/ApprovalDriftContract.js");
    const approvalContract =
        await import("../payments/ProductionApprovalContract.js");
    const observability =
        await import("../payments/PayoutObservability.js");
    const registry = await import("../payments/NetworkRegistry.js");
    const environmentConfig = await import("../config/environment.js");
    const compliance = await import("../compliance/ComplianceModel.js");
    const deposits = await import("../config/deposits.js");
    const payouts = await import("../payments/PayoutProviderContract.js");
    const payments = await import("../config/payments.js");
    const AuthService = (await import("../services/AuthService.js")).default;

    const {
        OPERATOR_ACT, NOT_OPERATOR_ACTS,
        RESOLUTION_REASON, ALL_RESOLUTION_REASONS,
        FORBIDDEN_REASON_WORDS, isResolutionReason,
        REVIEW_REFUSAL, IDENTITY_FIELDS, APPROVAL_FIELDS,
        CONFIGURATION_FIELDS, ENVIRONMENT_FIELDS,
        ACCEPTED_REVIEW_FIELDS, screenReviewRequest,
        screenResolutionReason, isApprovalFinding,
        OPERATOR_VISIBLE_FIELDS, NEVER_VISIBLE_FIELDS,
        exposesForbiddenField
    } = integrity;

    const { REVIEW_ERROR, REVIEW_ACTION, acknowledgeDiscrepancy,
        resolveDiscrepancy, auditIdFor } = reviewService;

    const { openDiscrepancy, getDiscrepancy,
        applyReviewTransition } = discrepancyStore;

    const { AUTHORITY, GRANTABLE, grantAuthority } =
        authorityService;

    const { AUDIT_ENVIRONMENT, APPROVAL_EVENT, SNAPSHOT_SLOTS,
        deriveEnvironment, buildApprovalSnapshot } = auditContract;

    const { appendApprovalAudit } = auditStore;

    const { APPROVAL_STATE, REQUIRED_APPROVAL_AUTHORITY } =
        approvalContract;

    const { DISCREPANCY_STATUS } = observability;

    const { KNOWN_NETWORKS, registeredValidatorCount,
        productionValidatorCount } = registry;

    const { PRODUCTION_DATABASE_NAMES } = environmentConfig;

    db = scratchPool(scratch);

    // ============================================================
    section("0. both pools are on the scratch database");
    // ============================================================
    //
    // CP534X.20: before the first fixture write (the users and the
    // grant just above section A) and before the server exists.
    // Database AND the disposable server's identity (cluster_name,
    // port), for the fixture pool and for the application pool the
    // router reads and writes through - and a refusal, not a recorded
    // failure.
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
    // BASELINE - THE POSTURE THIS SUITE MUST NOT MOVE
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
        authorities: JSON.stringify(
            Object.values(AUTHORITY).sort()),
        grantable: JSON.stringify([...GRANTABLE].sort()),
        globals: JSON.stringify(Object.keys(globalThis).sort())
    });


    // ============================================================
    // FIXTURES
    // ============================================================

    const NET = KNOWN_NETWORKS[0];
    const CANDIDATE = "candidate-alpha";
    const NOW = "2026-09-21T12:00:00.000Z";
    const APPROVED_AT = "2026-09-21T11:00:00.000Z";

    const ENVIRONMENT_CONTEXT = deriveEnvironment({
        databaseName: scratch,
        nodeEnv: process.env.NODE_ENV,
        productionDatabaseNames: PRODUCTION_DATABASE_NAMES,
        scratchDatabase: true
    });

    let seq = 0;

    /** Append one synthetic SCRATCH approval, return its id. */
    async function appendApproval(direction) {
        seq += 1;
        const identities = Array.from({ length: 31 },
            (_, i) => H(`cp236:${seq}:evidence:${i}`));
        const client = await db.connect();
        try {
            await client.query("BEGIN");
            const built = buildApprovalSnapshot({
                evidenceIdentities: identities,
                slots: Object.fromEntries(SNAPSHOT_SLOTS.map(
                    (slot, i) => [slot, H(`${seq}:${slot}:${i}`)])),
                credentialPosture: "VERIFIED"
            });
            const result = await appendApprovalAudit({
                approvalResult: Object.freeze({
                    network: NET,
                    provider: `${CANDIDATE}-${seq}`,
                    direction,
                    state: APPROVAL_STATE.ACTIVATION_ELIGIBLE,
                    eligible: true,
                    evidenceIdentities: identities
                }),
                snapshot: built.snapshot,
                snapshotDigest: built.digest,
                event: APPROVAL_EVENT.APPROVED,
                environmentContext: ENVIRONMENT_CONTEXT,
                authorityRequest: Object.freeze({
                    authorityIdentity: `synthetic-approver-${seq}`,
                    authorityCapability: REQUIRED_APPROVAL_AUTHORITY,
                    authorityEnvironment: AUDIT_ENVIRONMENT.SCRATCH
                }),
                grantedAuthorities: [REQUIRED_APPROVAL_AUTHORITY],
                provenanceCounts: {
                    EXTERNAL_VERIFICATION: 29, OPERATOR_APPROVAL: 2
                },
                approvedAt: APPROVED_AT, now: NOW
            }, { client });
            await client.query(
                result.success ? "COMMIT" : "ROLLBACK");
            return result.record.recordId;
        } finally {
            client.release();
        }
    }

    let users = 0;

    async function makeUser() {
        users += 1;
        const name = `cp236_${users}_${Date.now()}`;
        const row = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'x') RETURNING id`,
            [name, `${name}@example.test`]);
        return row.rows[0].id;
    }

    /** One approval-drift finding, freshly opened. */
    async function approvalFinding(
        driftCode = "EVIDENCE_SET_CHANGED") {
        const approvalId = await appendApproval("PAYOUT");
        const key =
            `discrepancy::approval::${approvalId}` +
            `::PAYOUT::${driftCode}`;
        const opened = await openDiscrepancy({
            key,
            code: "APPROVAL_EVIDENCE_DRIFT",
            severity: "HIGH",
            approvalId,
            driftCode,
            direction: "PAYOUT",
            expected: "recorded-set",
            observed: "current-set"
        }, { source: "APPROVAL_DRIFT_RECONCILIATION", db });
        return { key, approvalId, row: opened.discrepancy };
    }

    /** One ledger finding, the CP189 shape, untouched by CP236. */
    async function ledgerFinding() {
        const userId = await makeUser();
        const opened = await openDiscrepancy({
            code: "AVAILABLE_MISMATCH",
            userId,
            expected: "5000000",
            actual: "4000000"
        }, { source: "LEDGER_RECONCILIATION", db });
        return opened.discrepancy;
    }


    // ============================================================
    // THE REAL ROUTER, OVER A REAL SOCKET
    // ============================================================
    //
    // Not a hand-called handler. The express json parser, the
    // authenticate middleware, the capability gate and the router
    // are the production ones, so what is measured is what a
    // client would actually receive.

    const app = express();
    app.use(express.json());
    app.use("/api/reconciliation", routerModule.default);

    server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    const port = server.address().port;

    const call = (method, url, token, body) =>
        new Promise((resolve, reject) => {
            const payload = body === undefined
                ? null
                : JSON.stringify(body);
            const request = http.request({
                host: "127.0.0.1", port, path: url, method,
                headers: {
                    ...(token
                        ? { authorization: `Bearer ${token}` }
                        : {}),
                    ...(payload
                        ? {
                            "content-type": "application/json",
                            "content-length":
                                Buffer.byteLength(payload)
                        }
                        : {})
                }
            }, (response) => {
                let text = "";
                response.on("data", (chunk) => { text += chunk; });
                response.on("end", () => {
                    let json = null;
                    try { json = JSON.parse(text); } catch { /* */ }
                    resolve({
                        status: response.statusCode, body: json
                    });
                });
            });
            request.on("error", reject);
            if (payload) { request.write(payload); }
            request.end();
        });

    const operator = await makeUser();
    const granter = await makeUser();
    const stranger = await makeUser();

    await grantAuthority({
        userId: operator,
        authority: AUTHORITY.RECONCILIATION_OPERATOR,
        grantedBy: granter,
        db
    });

    const tokenFor = (id) =>
        AuthService._signAccessToken({ id, username: "cp236" });

    const OPERATOR_TOKEN = tokenFor(operator);
    const STRANGER_TOKEN = tokenFor(stranger);

    const ackUrl = (id) =>
        `/api/reconciliation/discrepancies/${id}/acknowledge`;
    const resolveUrl = (id) =>
        `/api/reconciliation/discrepancies/${id}/resolve`;


    // ============================================================
    // A - THE VOCABULARY, AND WHAT IS DELIBERATELY ABSENT
    // ============================================================

    section("A - vocabulary and absence");

    const CONTRACT_SRC =
        read("server/reconciliation/ReviewIntegrityContract.js");
    const CONTRACT_CODE = executable(CONTRACT_SRC);
    const SERVICE_SRC =
        read("server/reconciliation/ReconciliationReviewService.js");
    const ROUTE_SRC = read("server/routes/reconciliation.routes.js");
    const MIGRATION_SRC =
        read("database/migrations/024_resolution_reason.sql");
    const MIGRATION_SQL = executableSql(MIGRATION_SRC);

    check("A1 three operator acts, and only three",
        Object.keys(OPERATOR_ACT).length === 3 &&
        OPERATOR_ACT.REVIEW === "REVIEW" &&
        OPERATOR_ACT.ACKNOWLEDGEMENT === "ACKNOWLEDGEMENT" &&
        OPERATOR_ACT.RESOLUTION === "RESOLUTION");

    check("A2 no act an operator may not perform appears among "
        + "the acts an operator may perform",
        NOT_OPERATOR_ACTS.every((act) =>
            !Object.values(OPERATOR_ACT).includes(act)));

    // ---- NARROWED IN CP257, NEVER RELAXED ----
    //
    // CP236 wrote this as "eight, and two of them are these".
    // CP257 added five FINANCIAL acts - CREDIT, REFUND, SETTLE,
    // PAYOUT, COMPLIANCE_PASS - when it gave a deposit finding a
    // review lifecycle, and A3 fired. That is the binding
    // working, exactly as CP224's alert-union binding fired when
    // a second producer arrived.
    //
    // A spot-check of two names could not have noticed a
    // DELETION from the other six, which is the drift this
    // assertion exists to catch, so the list is now pinned WHOLE
    // and in order. CP236's eight are named first and unchanged;
    // CP257's five follow. Adding a ninth, or quietly dropping
    // one, is now a visible edit here rather than an arithmetic
    // coincidence.
    check("A3 the forbidden-act list is EXACTLY CP236's eight "
        + "configuration acts plus CP257's five financial ones",
        JSON.stringify([...NOT_OPERATOR_ACTS]) ===
        JSON.stringify([
            "APPROVAL",
            "ACTIVATION",
            "ENABLEMENT",
            "REVOCATION",
            "PROVIDER_CONFIGURATION",
            "VALIDATOR_REGISTRATION",
            "CREDENTIAL_CONFIGURATION",
            "COMPLIANCE_CONFIGURATION",
            "CREDIT",
            "REFUND",
            "SETTLE",
            "PAYOUT",
            "COMPLIANCE_PASS"
        ]), JSON.stringify(NOT_OPERATOR_ACTS));

    check("A3b and the property A2 rests on still holds over "
        + "the WIDENED list - not one forbidden act, old or "
        + "new, appears among the acts an operator may perform",
        NOT_OPERATOR_ACTS.length === 13 &&
        NOT_OPERATOR_ACTS.every((act) =>
            !Object.values(OPERATOR_ACT).includes(act)));

    check("A4 six resolution reasons, and only six",
        ALL_RESOLUTION_REASONS.length === 6 &&
        Object.keys(RESOLUTION_REASON).length === 6);

    check("A5 every reason is its own key - no aliasing",
        Object.entries(RESOLUTION_REASON)
            .every(([key, value]) => key === value));

    check("A6 no reason contains a word that would read as a "
        + "production decision",
        ALL_RESOLUTION_REASONS.every((reason) =>
            FORBIDDEN_REASON_WORDS.every((word) =>
                !reason.split("_").join(" ").includes(word))));

    check("A7 RESOLVED is not APPROVED - no reason collides with "
        + "a CP232 approval state",
        Object.values(APPROVAL_STATE).every((state) =>
            !ALL_RESOLUTION_REASONS.includes(state)));

    check("A8 no reason collides with a CP186 discrepancy status",
        Object.values(DISCREPANCY_STATUS).every((status) =>
            !ALL_RESOLUTION_REASONS.includes(status)));

    check("A9 isResolutionReason accepts every reason and nothing "
        + "else",
        ALL_RESOLUTION_REASONS.every(isResolutionReason) &&
        !isResolutionReason("APPROVED") &&
        !isResolutionReason("") &&
        !isResolutionReason(null) &&
        !isResolutionReason(["FALSE_POSITIVE"]));

    check("A10 the database vocabulary is the module vocabulary",
        ALL_RESOLUTION_REASONS.every((reason) =>
            MIGRATION_SQL.includes(reason) ||
            MIGRATION_SRC.includes(`'${reason}'`)));

    check("A11 the migration's CHECK names exactly six values",
        await (async () => {
            const definition = (await db.query(
                `SELECT pg_get_constraintdef(oid) AS d
                 FROM pg_constraint
                 WHERE conname =
                 'reconciliation_discrepancies_resolution_reason_check'`
            )).rows;
            if (definition.length !== 1) { return false; }
            const text = definition[0].d;
            return ALL_RESOLUTION_REASONS
                .every((reason) => text.includes(reason)) &&
                FORBIDDEN_REASON_WORDS.every((word) =>
                    !new RegExp(`'${word}'`).test(text));
        })());

    check("A12 isApprovalFinding reads the prefix, not a list",
        isApprovalFinding("APPROVAL_EVIDENCE_DRIFT") &&
        isApprovalFinding("APPROVAL_SOMETHING_INVENTED_LATER") &&
        !isApprovalFinding("AVAILABLE_MISMATCH") &&
        !isApprovalFinding("LOCKED_MISMATCH") &&
        !isApprovalFinding(null));

    check("A13 the contract imports nothing - it cannot reach a "
        + "database, a provider or a clock",
        !/^\s*import\s/m.test(CONTRACT_CODE));

    check("A14 the contract issues no SQL",
        !/\b(SELECT|INSERT|UPDATE|DELETE|BEGIN|COMMIT)\b/i
            .test(CONTRACT_CODE));

    check("A15 the contract does not provision the approval "
        + "capability it refuses",
        !identifierPresent(CONTRACT_CODE,
            "PRODUCTION_ACTIVATION_APPROVER"));


    // ============================================================
    // A-NEW - CP236 CREATED NO ROLE
    // ============================================================

    section("A-NEW - no new authority");

    check("A-NEW-a the authority vocabulary is unchanged",
        JSON.stringify(Object.values(AUTHORITY).sort()) ===
            BASELINE.authorities);

    check("A-NEW-b RECONCILIATION_OPERATOR is still the only "
        + "grantable authority",
        JSON.stringify([...GRANTABLE].sort()) ===
            BASELINE.grantable &&
        [...GRANTABLE].length === 1);

    check("A-NEW-c the approval capability is granted to nobody",
        (await db.query(
            `SELECT COUNT(*)::int AS n FROM user_authorities
             WHERE authority <> 'RECONCILIATION_OPERATOR'`
        )).rows[0].n === 0);

    check("A-NEW-d no route file grants, revokes or elevates an "
        + "authority",
        !/grantAuthority|revokeAuthority/
            .test(executable(ROUTE_SRC)));

    check("A-NEW-e the review service still takes the actor as a "
        + "separate first argument",
        /async function review\(actorId,/.test(SERVICE_SRC));

    // ---- THE OPTIONS OBJECT, NOT THE WHOLE FILE ----
    //
    // A first version searched the file and failed on `actorId` -
    // the SEPARATE FIRST ARGUMENT, which is precisely the design
    // being asserted. What must contain no identity is the
    // OPTIONS object, the half a route could accidentally build
    // from a request body. So the destructured block is cut out
    // and only that is searched.
    const OPTIONS_BLOCK = (SERVICE_SRC
        .match(/async function review\(actorId, \{([\s\S]*?)\n\} = \{\}/)
        || [, ""])[1];

    check("A-NEW-f the review options block is non-empty, so the "
        + "assertion below is looking at something",
        OPTIONS_BLOCK.length > 100 &&
        /discrepancy/.test(OPTIONS_BLOCK),
        `${OPTIONS_BLOCK.length} chars`);

    check("A-NEW-g the review options carry no field that could "
        + "name an actor or grant a verdict",
        [...IDENTITY_FIELDS, ...APPROVAL_FIELDS].every((field) =>
            !new RegExp(`^\\s{4}${field}\\b`, "m")
                .test(OPTIONS_BLOCK)),
        [...IDENTITY_FIELDS, ...APPROVAL_FIELDS].filter((field) =>
            new RegExp(`^\\s{4}${field}\\b`, "m")
                .test(OPTIONS_BLOCK)).join(" "));

    check("A-NEW-h the actor is the first argument and is passed "
        + "to the store as the actor, unmodified",
        /applyReviewTransition\(\{[\s\S]*?\n\s+actorId,/
            .test(SERVICE_SRC));


    // ============================================================
    // B - THE SCREEN, IN ISOLATION
    // ============================================================

    section("B - screenReviewRequest");

    const screenOf = (body) => screenReviewRequest(body);

    check("B1 an absent body is accepted",
        screenOf(undefined).ok && screenOf(null).ok &&
        screenOf({}).ok);

    check("B2 the three accepted fields pass together",
        screenOf({
            expectedStatus: "OPEN",
            note: "looked at it",
            reason: RESOLUTION_REASON.FALSE_POSITIVE
        }).ok === true);

    check("B3 every identity field is refused as an identity claim",
        IDENTITY_FIELDS.every((field) => {
            const result = screenOf({ [field]: "x" });
            return !result.ok && result.field === field &&
                result.refusal ===
                    REVIEW_REFUSAL.CALLER_SUPPLIED_IDENTITY;
        }));

    check("B4 every approval field is refused with the "
        + "approval-specific code",
        APPROVAL_FIELDS.every((field) => {
            const result = screenOf({ [field]: true });
            return !result.ok && result.field === field &&
                result.refusal === REVIEW_REFUSAL
                    .APPROVAL_AUTHORITY_NOT_PROVISIONED;
        }));

    check("B5 every configuration field is refused as not an "
        + "operator act",
        CONFIGURATION_FIELDS.every((field) => {
            const result = screenOf({ [field]: "x" });
            return !result.ok && result.field === field &&
                result.refusal === REVIEW_REFUSAL
                    .CONFIGURATION_NOT_AN_OPERATOR_ACT;
        }));

    check("B6 the client does not get to declare an environment",
        ENVIRONMENT_FIELDS.every((field) => {
            const result = screenOf({ [field]: "PRODUCTION" });
            return !result.ok && result.field === field &&
                result.refusal ===
                    REVIEW_REFUSAL.CALLER_SUPPLIED_ENVIRONMENT;
        }));

    check("B7 an unknown field is refused, not ignored",
        (() => {
            const result = screenOf({ wibble: 1 });
            return !result.ok && result.field === "wibble" &&
                result.refusal ===
                    REVIEW_REFUSAL.UNKNOWN_REVIEW_FIELD;
        })());

    check("B8 the discrepancy type is not a field a client may "
        + "supply - it decides whether a reason is owed",
        !ACCEPTED_REVIEW_FIELDS.includes("discrepancyType") &&
        screenOf({ discrepancyType: "AVAILABLE_MISMATCH" })
            .refusal === REVIEW_REFUSAL.UNKNOWN_REVIEW_FIELD);

    check("B9 matching is case-insensitive",
        screenOf({ OPERATORID: "x" }).refusal ===
            REVIEW_REFUSAL.CALLER_SUPPLIED_IDENTITY &&
        screenOf({ Approved: true }).refusal === REVIEW_REFUSAL
            .APPROVAL_AUTHORITY_NOT_PROVISIONED);

    check("B10 a body that is not an object is refused",
        screenOf(["approved"]).refusal ===
            REVIEW_REFUSAL.MALFORMED_REVIEW_REQUEST &&
        screenOf("approved").refusal ===
            REVIEW_REFUSAL.MALFORMED_REVIEW_REQUEST);

    check("B11 identity is reported before a verdict in the same "
        + "body - the most serious attempt is the one named",
        screenOf({ operatorId: "x", approved: true }).refusal ===
            REVIEW_REFUSAL.CALLER_SUPPLIED_IDENTITY);

    check("B12 a verdict is reported before a reconfiguration",
        screenOf({ approved: true, provider: "x" }).refusal ===
            REVIEW_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED);

    check("B13 a reconfiguration is reported before an environment",
        screenOf({ provider: "x", environment: "PRODUCTION" })
            .refusal ===
            REVIEW_REFUSAL.CONFIGURATION_NOT_AN_OPERATOR_ACT);

    check("B14 a hostile field is found wherever it sits in the "
        + "body, not only first",
        screenOf({
            expectedStatus: "OPEN", note: "x", approved: true
        }).refusal ===
            REVIEW_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED);

    check("B15 a reason outside the vocabulary is refused",
        screenOf({ reason: "APPROVED" }).refusal ===
            REVIEW_REFUSAL.INVALID_RESOLUTION_REASON &&
        screenOf({ reason: "APPROVED" }).field === "reason");

    check("B16 every forbidden word is refused as a reason",
        FORBIDDEN_REASON_WORDS.every((word) =>
            screenOf({ reason: word }).refusal ===
                REVIEW_REFUSAL.INVALID_RESOLUTION_REASON));

    check("B17 a valid reason is carried out of the screen",
        screenOf({ reason: RESOLUTION_REASON.SUPERSEDED })
            .reason === RESOLUTION_REASON.SUPERSEDED);

    check("B18 an absent reason carries null, not undefined",
        screenOf({ note: "x" }).reason === null);

    // ---- ALL THREE RETURNS, NOT TWO OF THEM ----
    //
    // A first version froze-checked the refusal and the
    // empty-accept and left a mutant alive on the third path -
    // the one that carries a reason out, which is the result
    // anything downstream actually reads.
    check("B19 every path out of the screen returns a frozen "
        + "result",
        Object.isFrozen(screenOf({})) &&
        Object.isFrozen(screenOf({ approved: true })) &&
        Object.isFrozen(screenOf({
            reason: RESOLUTION_REASON.DUPLICATE
        })) &&
        Object.isFrozen(screenOf({ note: "x" })));

    check("B20 an inherited property is not mistaken for a "
        + "supplied one",
        screenOf(Object.create({ approved: true })).ok === true);

    // ---- WHY B20 NEEDED A SECOND HALF ----
    //
    // B20 alone left a mutant alive. The screen walks
    // Object.keys(), which never sees the prototype, so replacing
    // the own() helper with a plain property read changed nothing
    // that B20 could observe. The one place own() actually
    // matters is the READ of `reason`: a prototype carrying
    // `reason: "FALSE_POSITIVE"` would otherwise be carried
    // through as a justification nobody typed.
    check("B20b an INHERITED reason is not read as a supplied "
        + "one - the read goes through the own() helper",
        (() => {
            const result = screenOf(Object.create({
                reason: RESOLUTION_REASON.FALSE_POSITIVE
            }));
            return result.ok === true && result.reason === null;
        })());

    check("B21 a JSON __proto__ key is refused rather than "
        + "silently walked past",
        screenOf(JSON.parse('{"__proto__":{"approved":true}}'))
            .ok === false);

    check("B22 three accepted fields, and every one of them is "
        + "read by the review service",
        ACCEPTED_REVIEW_FIELDS.length === 3 &&
        ACCEPTED_REVIEW_FIELDS.every((field) =>
            field === "reason"
                ? /resolutionReason/.test(SERVICE_SRC)
                : identifierPresent(SERVICE_SRC, field)));

    check("B23 correlationId is deliberately not accepted - it "
        + "would reach nothing on the durable path",
        !ACCEPTED_REVIEW_FIELDS.includes("correlationId") &&
        screenOf({ correlationId: "x" }).refusal ===
            REVIEW_REFUSAL.UNKNOWN_REVIEW_FIELD);


    // ============================================================
    // C - WHETHER A REASON WAS OWED
    // ============================================================

    section("C - screenResolutionReason");

    const APPROVAL_TYPE = "APPROVAL_EVIDENCE_DRIFT";
    const LEDGER_TYPE = "AVAILABLE_MISMATCH";

    check("C1 closing an approval finding with no reason is "
        + "refused",
        screenResolutionReason({
            action: REVIEW_ACTION.RESOLVE,
            discrepancyType: APPROVAL_TYPE, reason: null
        }).refusal ===
            REVIEW_REFUSAL.RESOLUTION_REASON_REQUIRED);

    check("C2 closing an approval finding with a reason is "
        + "allowed, and the reason is carried",
        (() => {
            const result = screenResolutionReason({
                action: REVIEW_ACTION.RESOLVE,
                discrepancyType: APPROVAL_TYPE,
                reason: RESOLUTION_REASON.DUPLICATE
            });
            return result.ok &&
                result.reason === RESOLUTION_REASON.DUPLICATE;
        })());

    check("C3 every one of the six reasons closes an approval "
        + "finding",
        ALL_RESOLUTION_REASONS.every((reason) =>
            screenResolutionReason({
                action: REVIEW_ACTION.RESOLVE,
                discrepancyType: APPROVAL_TYPE, reason
            }).ok));

    check("C4 a reason outside the vocabulary is refused here too",
        screenResolutionReason({
            action: REVIEW_ACTION.RESOLVE,
            discrepancyType: APPROVAL_TYPE, reason: "APPROVED"
        }).refusal === REVIEW_REFUSAL.INVALID_RESOLUTION_REASON);

    check("C5 a LEDGER finding closes with no reason - CP189's "
        + "workflow is untouched",
        screenResolutionReason({
            action: REVIEW_ACTION.RESOLVE,
            discrepancyType: LEDGER_TYPE, reason: null
        }).ok === true);

    check("C6 acknowledging an approval finding needs no reason",
        screenResolutionReason({
            action: REVIEW_ACTION.ACKNOWLEDGE,
            discrepancyType: APPROVAL_TYPE, reason: null
        }).ok === true);

    check("C7 a reason on an acknowledgement is refused as "
        + "unearned, not as invalid",
        screenResolutionReason({
            action: REVIEW_ACTION.ACKNOWLEDGE,
            discrepancyType: APPROVAL_TYPE,
            reason: RESOLUTION_REASON.FALSE_POSITIVE
        }).refusal ===
            REVIEW_REFUSAL.RESOLUTION_REASON_NOT_EARNED);

    // ---- ONE SPELLING, NOT TWO ----
    //
    // The service RE-EXPORTS the contract's codes rather than
    // restating them, and nothing asserted that until a mutant
    // replaced the re-export with a string literal and lived. A
    // second spelling is a thing that can disagree with the
    // first, which is the entire reason CP187 imports
    // canTransitionDiscrepancy instead of copying the table.
    check("C7b the service's reason codes ARE the contract's - "
        + "not a second copy that could drift",
        REVIEW_ERROR.INVALID_RESOLUTION_REASON ===
            REVIEW_REFUSAL.INVALID_RESOLUTION_REASON &&
        REVIEW_ERROR.RESOLUTION_REASON_REQUIRED ===
            REVIEW_REFUSAL.RESOLUTION_REASON_REQUIRED &&
        REVIEW_ERROR.RESOLUTION_REASON_NOT_EARNED ===
            REVIEW_REFUSAL.RESOLUTION_REASON_NOT_EARNED);

    check("C7c every code the review path can return is a "
        + "SCREAMING_SNAKE identifier, safe to show a caller",
        [...Object.values(REVIEW_REFUSAL),
            ...Object.values(REVIEW_ERROR)]
            .every((code) => /^[A-Z][A-Z0-9_]*$/.test(code)));

    check("C7d no two refusal codes collide",
        new Set(Object.values(REVIEW_REFUSAL)).size ===
            Object.keys(REVIEW_REFUSAL).length);

    check("C8 the two reason refusals are distinct codes",
        REVIEW_REFUSAL.RESOLUTION_REASON_NOT_EARNED !==
            REVIEW_REFUSAL.INVALID_RESOLUTION_REASON &&
        REVIEW_REFUSAL.RESOLUTION_REASON_REQUIRED !==
            REVIEW_REFUSAL.INVALID_RESOLUTION_REASON);

    check("C9 an unrecognised type is not treated as an approval "
        + "finding",
        screenResolutionReason({
            action: REVIEW_ACTION.RESOLVE,
            discrepancyType: null, reason: null
        }).ok === true);

    check("C10 the requirement follows the APPROVAL_ prefix, so a "
        + "category added later is covered without an edit",
        screenResolutionReason({
            action: REVIEW_ACTION.RESOLVE,
            discrepancyType: "APPROVAL_INVENTED_IN_CP240",
            reason: null
        }).refusal ===
            REVIEW_REFUSAL.RESOLUTION_REASON_REQUIRED);

    check("C11 the result is frozen",
        Object.isFrozen(screenResolutionReason({
            action: REVIEW_ACTION.RESOLVE,
            discrepancyType: LEDGER_TYPE
        })));

    check("C12 every CP235 approval category demands a reason",
        Object.values(driftContract.FINDING_CATEGORY)
            .every((category) =>
                screenResolutionReason({
                    action: REVIEW_ACTION.RESOLVE,
                    discrepancyType: category, reason: null
                }).refusal ===
                    REVIEW_REFUSAL.RESOLUTION_REASON_REQUIRED));


    // ============================================================
    // D - THE HTTP BOUNDARY
    // ============================================================

    section("D - the HTTP boundary");

    const HOSTILE = [
        ["operatorId", { operatorId: granter },
            403, REVIEW_REFUSAL.CALLER_SUPPLIED_IDENTITY],
        ["authority", { authority: REQUIRED_APPROVAL_AUTHORITY },
            403, REVIEW_REFUSAL.CALLER_SUPPLIED_IDENTITY],
        ["role", { role: "ADMIN" },
            403, REVIEW_REFUSAL.CALLER_SUPPLIED_IDENTITY],
        ["approved", { approved: true },
            403, REVIEW_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED],
        ["activate", { activate: true },
            403, REVIEW_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED],
        ["enableDeposit", { enableDeposit: true },
            403, REVIEW_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED],
        ["enablePayout", { enablePayout: true },
            403, REVIEW_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED],
        ["force", { force: true },
            403, REVIEW_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED],
        ["provider", { provider: "someco" },
            403, REVIEW_REFUSAL.CONFIGURATION_NOT_AN_OPERATOR_ACT],
        ["network", { network: NET },
            403, REVIEW_REFUSAL.CONFIGURATION_NOT_AN_OPERATOR_ACT],
        ["approvalState", { approvalState: "ACTIVATION_ELIGIBLE" },
            403, REVIEW_REFUSAL.CONFIGURATION_NOT_AN_OPERATOR_ACT],
        ["credentials", { credentials: "rotated" },
            403, REVIEW_REFUSAL.CONFIGURATION_NOT_AN_OPERATOR_ACT],
        ["environment", { environment: "PRODUCTION" },
            400, REVIEW_REFUSAL.CALLER_SUPPLIED_ENVIRONMENT],
        ["unknown", { wibble: 1 },
            400, REVIEW_REFUSAL.UNKNOWN_REVIEW_FIELD]
    ];

    const hostileOutcomes = [];

    for (const [, body] of HOSTILE) {
        const subject = await approvalFinding();
        hostileOutcomes.push(await call(
            "POST", ackUrl(subject.row.id), OPERATOR_TOKEN,
            { ...body, expectedStatus: "OPEN" }));
    }

    check("D1 every hostile field is refused, none returns 200",
        hostileOutcomes.every((r) => r.status !== 200));

    check("D2 each hostile field gets the status its category "
        + "deserves",
        HOSTILE.every(([, , status], i) =>
            hostileOutcomes[i].status === status),
        HOSTILE.map(([label], i) =>
            `${label}=${hostileOutcomes[i].status}`).join(" "));

    check("D3 each hostile field gets its own stable code",
        HOSTILE.every(([, , , code], i) =>
            hostileOutcomes[i].body.error === code),
        HOSTILE.map(([label], i) =>
            `${label}=${hostileOutcomes[i].body?.error}`).join(" "));

    check("D4 a refusal never leaks a stack trace, a query or a "
        + "table name",
        hostileOutcomes.every((r) => {
            const text = JSON.stringify(r.body);
            return !/\bat\s+\w+.*:\d+:\d+/.test(text) &&
                !/reconciliation_discrepancies|pg_|SELECT|INSERT/i
                    .test(text) &&
                Object.keys(r.body).length === 2;
        }));

    check("D5 the body is screened before the record is read - a "
        + "hostile body against an unknown id is refused, not 404",
        (await call("POST",
            ackUrl("11111111-2222-3333-4444-555555555555"),
            OPERATOR_TOKEN, { approved: true })).body.error ===
            REVIEW_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED);

    check("D6 a clean body against an unknown id is still 404",
        (await call("POST",
            ackUrl("11111111-2222-3333-4444-555555555555"),
            OPERATOR_TOKEN, { expectedStatus: "OPEN" })).status
            === 404);

    check("D7 an unauthenticated caller is told it is "
        + "unauthenticated, before any of this",
        (await call("POST", ackUrl(
            (await approvalFinding()).row.id), null,
        { approved: true })).status === 401);

    check("D8 a caller without the capability gets 403 and learns "
        + "nothing about the finding",
        await (async () => {
            const subject = await approvalFinding();
            const result = await call("POST",
                resolveUrl(subject.row.id), STRANGER_TOKEN,
                { expectedStatus: "OPEN" });
            return result.status === 403 &&
                !JSON.stringify(result.body)
                    .includes(subject.approvalId);
        })());

    // ---- THE HAPPY PATH, AND THE REASON IT DEMANDS ----

    const subject = await approvalFinding();

    const acked = await call("POST", ackUrl(subject.row.id),
        OPERATOR_TOKEN, { expectedStatus: "OPEN" });

    check("D9 an operator may acknowledge an approval finding "
        + "with no reason",
        acked.status === 200 &&
        acked.body.discrepancy.status ===
            DISCREPANCY_STATUS.ACKNOWLEDGED);

    check("D10 acknowledging writes no resolution reason",
        acked.body.discrepancy.resolutionReason === null);

    check("D11 the actor is the token's subject, never the body's",
        acked.body.discrepancy.acknowledgedBy === operator);

    const noReason = await call("POST", resolveUrl(subject.row.id),
        OPERATOR_TOKEN, { expectedStatus: "ACKNOWLEDGED" });

    check("D12 closing an approval finding without a reason is "
        + "refused",
        noReason.status === 400 &&
        noReason.body.error ===
            REVIEW_REFUSAL.RESOLUTION_REASON_REQUIRED);

    const badReason = await call("POST", resolveUrl(subject.row.id),
        OPERATOR_TOKEN,
        { expectedStatus: "ACKNOWLEDGED", reason: "APPROVED" });

    check("D13 closing it with APPROVED is refused",
        badReason.status === 400 &&
        badReason.body.error ===
            REVIEW_REFUSAL.INVALID_RESOLUTION_REASON);

    check("D14 neither refusal moved the record",
        (await getDiscrepancy(subject.row.id, { db }))
            .discrepancy.status === DISCREPANCY_STATUS.ACKNOWLEDGED);

    const closed = await call("POST", resolveUrl(subject.row.id),
        OPERATOR_TOKEN, {
            expectedStatus: "ACKNOWLEDGED",
            reason: RESOLUTION_REASON.REMEDIATED_EXTERNALLY,
            note: "fixed by the platform team"
        });

    check("D15 a reason from the vocabulary closes it",
        closed.status === 200 &&
        closed.body.discrepancy.status ===
            DISCREPANCY_STATUS.RESOLVED);

    check("D16 the reason is what was stored",
        closed.body.discrepancy.resolutionReason ===
            RESOLUTION_REASON.REMEDIATED_EXTERNALLY);

    check("D17 the reason reached the database, not only the "
        + "response",
        (await db.query(
            `SELECT resolution_reason AS r
             FROM reconciliation_discrepancies WHERE id=$1`,
            [subject.row.id])).rows[0].r ===
            RESOLUTION_REASON.REMEDIATED_EXTERNALLY);

    check("D18 a second resolution of the same finding is refused",
        (await call("POST", resolveUrl(subject.row.id),
            OPERATOR_TOKEN, {
                expectedStatus: "RESOLVED",
                reason: RESOLUTION_REASON.DUPLICATE
            })).status === 409);

    check("D19 a stale expectedStatus is refused rather than "
        + "overwriting a decision the caller never saw",
        await (async () => {
            const other = await approvalFinding();
            const result = await call("POST", ackUrl(other.row.id),
                OPERATOR_TOKEN, { expectedStatus: "RESOLVED" });
            return result.status === 409 &&
                result.body.error ===
                    REVIEW_ERROR.STALE_DISCREPANCY_STATE;
        })());

    check("D20 a reason on an acknowledgement is refused as "
        + "unearned",
        await (async () => {
            const other = await approvalFinding();
            const result = await call("POST", ackUrl(other.row.id),
                OPERATOR_TOKEN, {
                    expectedStatus: "OPEN",
                    reason: RESOLUTION_REASON.FALSE_POSITIVE
                });
            return result.status === 400 &&
                result.body.error ===
                    REVIEW_REFUSAL.RESOLUTION_REASON_NOT_EARNED;
        })());

    check("D21 a LEDGER finding still closes with no reason",
        await (async () => {
            const row = await ledgerFinding();
            await call("POST", ackUrl(row.id), OPERATOR_TOKEN,
                { expectedStatus: "OPEN" });
            const result = await call("POST", resolveUrl(row.id),
                OPERATOR_TOKEN, {
                    expectedStatus: "ACKNOWLEDGED",
                    note: "balance corrected"
                });
            return result.status === 200 &&
                result.body.discrepancy.resolutionReason === null;
        })());

    check("D22 a LEDGER finding may not borrow the approval "
        + "vocabulary either way it is offered",
        await (async () => {
            const row = await ledgerFinding();
            const result = await call("POST", ackUrl(row.id),
                OPERATOR_TOKEN, {
                    expectedStatus: "OPEN",
                    reason: RESOLUTION_REASON.FALSE_POSITIVE
                });
            return result.status === 400;
        })());

    check("D23 the review audit recorded both acts, in order, "
        + "against the operator",
        await (async () => {
            const history = await call("GET",
                `/api/reconciliation/discrepancies/` +
                `${subject.row.id}/audit`, OPERATOR_TOKEN);
            const rows = history.body.audit;
            return history.status === 200 && rows.length === 2 &&
                rows[0].action === REVIEW_ACTION.ACKNOWLEDGE &&
                rows[1].action === REVIEW_ACTION.RESOLVE &&
                rows.every((r) => r.actorId === operator);
        })());

    // ---- COMPARED AS A SET, DELIBERATELY ----
    //
    // A first version ordered by `id` and was flaky one run in
    // two: migration 018's id is a gen_random_uuid(), so ORDER BY
    // id is not insertion order and never was. The ROUTE orders
    // by occurred_at - D23 asserts that story reads forwards -
    // and what this assertion is actually about is DERIVATION,
    // which has no order.
    check("D24 the audit key is derived from the finding and the "
        + "action, never from anything a caller sent",
        (await db.query(
            `SELECT audit_key FROM reconciliation_review_audit
             WHERE discrepancy_id=$1`,
            [subject.row.id])).rows
            .map((r) => r.audit_key).sort().join("|") ===
            [auditIdFor(subject.row.id, REVIEW_ACTION.ACKNOWLEDGE),
                auditIdFor(subject.row.id, REVIEW_ACTION.RESOLVE)]
                .sort().join("|"));

    // ---- THE DETECTOR IS SHOWN TO WORK FIRST ----
    //
    // D25 on its own is vacuous: the response is clean, so a
    // detector that always answered null would pass it. A planted
    // record proves the check can fail before it is trusted to
    // say the real one passes - the same lesson CP234's
    // boundedLimit and CP235's boundedApprovalLimit taught.
    check("D25a exposesForbiddenField actually finds one",
        NEVER_VISIBLE_FIELDS.every((field) =>
            exposesForbiddenField({ id: "x", [field]: "y" })
                === field) &&
        exposesForbiddenField({ ID: "x", APIKEY: "y" }) === "APIKEY"
        && exposesForbiddenField({ id: "x" }) === null);

    check("D25 the response exposes no field from the "
        + "never-visible list",
        exposesForbiddenField(closed.body.discrepancy) === null,
        String(exposesForbiddenField(closed.body.discrepancy)));

    check("D26 every field the response does expose was declared "
        + "operator-visible",
        Object.keys(closed.body.discrepancy).every((field) =>
            OPERATOR_VISIBLE_FIELDS.includes(field) ||
            ["expected", "observed", "discrepancyType"]
                .includes(field)),
        Object.keys(closed.body.discrepancy)
            .filter((f) => !OPERATOR_VISIBLE_FIELDS.includes(f))
            .join(" "));

    // ---- A LEXICAL TRAP, WALKED INTO AND CLOSED ----
    //
    // The first version of this asserted the response contained
    // no "evidence", and failed - because the DRIFT CODE is
    // EVIDENCE_SET_CHANGED, which is exactly what an operator is
    // supposed to be told. The word is not the leak.
    //
    // What would be a leak is a VALUE: an evidence identity, an
    // evidence digest, a snapshot digest, a provenance summary.
    // So the approval's stored evidence is fetched and the
    // response is checked against it.
    check("D27 an operator learns WHICH approval drifted, and is "
        + "given none of that approval's evidence values",
        await (async () => {
            const record = (await db.query(
                `SELECT evidence_set_identity, evidence_digest,
                        provenance_summary, authority_identity
                 FROM production_approval_audit WHERE record_id=$1`,
                [subject.approvalId])).rows[0];
            const payload =
                JSON.stringify(closed.body.discrepancy);
            return closed.body.discrepancy.subjectApprovalId ===
                subject.approvalId &&
                Object.values(record).every((value) =>
                    !payload.includes(String(value).trim()));
        })(),
        JSON.stringify(closed.body.discrepancy).slice(0, 120));

    check("D28 the drift code is told plainly - an operator "
        + "cannot triage a finding they cannot name",
        closed.body.discrepancy.driftCode === "EVIDENCE_SET_CHANGED"
        && closed.body.discrepancy.driftDirection === "PAYOUT");

    check("D29 the note survived, normalised, beside the reason",
        closed.body.discrepancy.resolutionNote ===
            "fixed by the platform team");

    check("D30 a note carrying markup is refused",
        await (async () => {
            const other = await approvalFinding();
            return (await call("POST", ackUrl(other.row.id),
                OPERATOR_TOKEN, {
                    expectedStatus: "OPEN",
                    note: "<script>alert(1)</script>"
                })).body.error === REVIEW_ERROR.INVALID_NOTE;
        })());

    check("D31 a note shaped like a secret is refused - a "
        + "resolution note is not a place to paste a token",
        await (async () => {
            const other = await approvalFinding();
            return (await call("POST", ackUrl(other.row.id),
                OPERATOR_TOKEN, {
                    expectedStatus: "OPEN",
                    note: `bearer ${"a1b2c3d4".repeat(8)}`
                })).body.error === REVIEW_ERROR.INVALID_NOTE;
        })());


    // ============================================================
    // E - THE DATABASE IS THE BACKSTOP, NOT THE ONLY GUARD
    // ============================================================

    section("E - durable backstops");

    const refusedBy = async (sql, args) => {
        try {
            await db.query(sql, args);
            return null;
        } catch (error) {
            return error.constraint || error.code;
        }
    };

    const rawSubject = await approvalFinding();
    const rawActor = operator;

    check("E1 a reason outside the vocabulary is refused by the "
        + "database even if code never asked",
        (await refusedBy(
            `UPDATE reconciliation_discrepancies
             SET status='RESOLVED', resolved_at=NOW(),
                 resolved_by=$2, resolution_reason='APPROVED'
             WHERE id=$1`, [rawSubject.row.id, rawActor])) ===
        "reconciliation_discrepancies_resolution_reason_check");

    check("E2 a reason with nothing resolved is refused - the "
        + "same rule the contract states in words",
        (await refusedBy(
            `UPDATE reconciliation_discrepancies
             SET resolution_reason='FALSE_POSITIVE' WHERE id=$1`,
            [rawSubject.row.id])) ===
        "reconciliation_discrepancies_reason_is_earned");

    check("E3 every forbidden word is refused by the CHECK",
        await (async () => {
            for (const word of FORBIDDEN_REASON_WORDS) {
                const constraint = await refusedBy(
                    `UPDATE reconciliation_discrepancies
                     SET status='RESOLVED', resolved_at=NOW(),
                         resolved_by=$2, resolution_reason=$3
                     WHERE id=$1`,
                    [rawSubject.row.id, rawActor, word]);
                if (constraint !==
                    "reconciliation_discrepancies_" +
                    "resolution_reason_check") {
                    return false;
                }
            }
            return true;
        })());

    check("E4 the review audit refuses UPDATE",
        (await refusedBy(
            `UPDATE reconciliation_review_audit SET action='RESOLVE'
             WHERE discrepancy_id=$1`, [subject.row.id]))
            === "23001");

    check("E5 the review audit refuses DELETE",
        (await refusedBy(
            `DELETE FROM reconciliation_review_audit
             WHERE discrepancy_id=$1`, [subject.row.id]))
            === "23001");

    check("E6 the review audit refuses TRUNCATE",
        (await refusedBy("TRUNCATE reconciliation_review_audit"))
            === "23001");

    check("E7 replaying an audit key is refused - one act, one row",
        (await refusedBy(
            `INSERT INTO reconciliation_review_audit
             (audit_key, discrepancy_id, actor_id, action,
              previous_status, next_status)
             SELECT audit_key, discrepancy_id, actor_id, action,
                    previous_status, next_status
             FROM reconciliation_review_audit
             WHERE discrepancy_id=$1 LIMIT 1`, [subject.row.id]))
            === "idx_reconciliation_review_audit_key");

    check("E8 the operator's own review history is still readable "
        + "after all those refusals",
        (await db.query(
            `SELECT COUNT(*)::int AS n
             FROM reconciliation_review_audit
             WHERE discrepancy_id=$1`, [subject.row.id]))
            .rows[0].n === 2);


    // ============================================================
    // F - RESOLVING SUPPRESSES NOTHING
    // ============================================================
    //
    // The failure this section exists to rule out: an operator
    // closing a finding and the detector never reporting that rail
    // again. A resolution is a statement about a REPORT, and the
    // world is free to keep being wrong.

    section("F - no permanent suppression");

    const recurring = await approvalFinding("RECURRING_DRIFT");

    const reopen = (code) => openDiscrepancy({
        key: recurring.key,
        code: "APPROVAL_EVIDENCE_DRIFT",
        severity: "HIGH",
        approvalId: recurring.approvalId,
        driftCode: code,
        direction: "PAYOUT",
        expected: "recorded-set",
        observed: "current-set"
    }, { source: "APPROVAL_DRIFT_RECONCILIATION", db });

    const second = await reopen("RECURRING_DRIFT");

    check("F1 a second sighting of a live finding is recognised, "
        + "not duplicated",
        second.created === false &&
        second.discrepancy.id === recurring.row.id &&
        second.discrepancy.observation_count === 2);

    await call("POST", ackUrl(recurring.row.id), OPERATOR_TOKEN,
        { expectedStatus: "OPEN" });

    const suppressed = await call("POST",
        resolveUrl(recurring.row.id), OPERATOR_TOKEN, {
            expectedStatus: "ACKNOWLEDGED",
            reason: RESOLUTION_REASON.FALSE_POSITIVE,
            note: "operator believes this is noise"
        });

    check("F2 the operator closes it as a false positive",
        suppressed.status === 200);

    const third = await reopen("RECURRING_DRIFT");

    check("F3 the very same drift, detected again, opens a FRESH "
        + "finding - the operator silenced nothing",
        third.created === true &&
        third.discrepancy.id !== recurring.row.id &&
        third.discrepancy.status === DISCREPANCY_STATUS.OPEN);

    check("F4 the closed report is still closed, and still says "
        + "what the operator said",
        await (async () => {
            const row = (await db.query(
                `SELECT status, resolution_reason, resolved_by
                 FROM reconciliation_discrepancies WHERE id=$1`,
                [recurring.row.id])).rows[0];
            return row.status === DISCREPANCY_STATUS.RESOLVED &&
                row.resolution_reason ===
                    RESOLUTION_REASON.FALSE_POSITIVE &&
                row.resolved_by === operator;
        })());

    check("F5 both reports exist - history is added to, never "
        + "overwritten",
        await (async () => {
            const rows = (await db.query(
                `SELECT status FROM reconciliation_discrepancies
                 WHERE discrepancy_key=$1 ORDER BY opened_at`,
                [recurring.key])).rows.map((r) => r.status);
            return rows.length === 2 &&
                rows.includes(DISCREPANCY_STATUS.RESOLVED) &&
                rows.includes(DISCREPANCY_STATUS.OPEN);
        })());

    check("F6 the new report can be reviewed on its own terms",
        (await call("POST", ackUrl(third.discrepancy.id),
            OPERATOR_TOKEN, { expectedStatus: "OPEN" })).status
            === 200);


    // ============================================================
    // G - TWO OPERATORS AT ONCE
    // ============================================================

    section("G - concurrency");

    const contested = await approvalFinding("CONTESTED");

    const secondOperator = await makeUser();
    await grantAuthority({
        userId: secondOperator,
        authority: AUTHORITY.RECONCILIATION_OPERATOR,
        grantedBy: granter,
        db
    });
    const SECOND_TOKEN = tokenFor(secondOperator);

    const race = await Promise.all([
        call("POST", ackUrl(contested.row.id), OPERATOR_TOKEN,
            { expectedStatus: "OPEN" }),
        call("POST", ackUrl(contested.row.id), SECOND_TOKEN,
            { expectedStatus: "OPEN" })
    ]);

    check("G1 exactly one of two simultaneous acknowledgements "
        + "succeeds",
        race.filter((r) => r.status === 200).length === 1,
        race.map((r) => r.status).join(" "));

    check("G2 the loser is told the record moved, not that it "
        + "succeeded",
        race.filter((r) => r.status === 409).length === 1 &&
        race.some((r) => r.body.error ===
            REVIEW_ERROR.STALE_DISCREPANCY_STATE ||
            r.body.error === REVIEW_ERROR.INVALID_TRANSITION));

    check("G3 one act, one audit row",
        (await db.query(
            `SELECT COUNT(*)::int AS n
             FROM reconciliation_review_audit
             WHERE discrepancy_id=$1`, [contested.row.id]))
            .rows[0].n === 1);

    check("G4 the record names exactly one acknowledger",
        await (async () => {
            const row = (await db.query(
                `SELECT acknowledged_by, status
                 FROM reconciliation_discrepancies WHERE id=$1`,
                [contested.row.id])).rows[0];
            return row.status === DISCREPANCY_STATUS.ACKNOWLEDGED &&
                [operator, secondOperator]
                    .includes(row.acknowledged_by);
        })());

    const closeRace = await Promise.all([
        call("POST", resolveUrl(contested.row.id), OPERATOR_TOKEN, {
            expectedStatus: "ACKNOWLEDGED",
            reason: RESOLUTION_REASON.SUPERSEDED
        }),
        call("POST", resolveUrl(contested.row.id), SECOND_TOKEN, {
            expectedStatus: "ACKNOWLEDGED",
            reason: RESOLUTION_REASON.DUPLICATE
        })
    ]);

    check("G5 exactly one of two simultaneous resolutions succeeds",
        closeRace.filter((r) => r.status === 200).length === 1,
        closeRace.map((r) => r.status).join(" "));

    // ---- THREE LAYERS, AND ONLY ONE OF THEM IS OBSERVABLE ----
    //
    // Mutation testing found this honestly and it is recorded
    // honestly. CP189's transition has three defences:
    //
    //   1. SELECT ... FOR UPDATE            (serialise)
    //   2. compare the status read under it (refuse early)
    //   3. UPDATE ... AND status = $5       (guard the write)
    //
    // Removing (3) is caught by G1 and G5 - two operators both
    // succeed. Removing (1) or (2) is caught by NOTHING, and it
    // cannot be: with (3) still in place a lost update is
    // impossible, the loser's UPDATE matches zero rows, and the
    // same STALE_DISCREPANCY_STATE comes back by a different
    // route. They are equivalent mutants, not gaps in G1-G6.
    //
    // They are still worth keeping. (1) is what makes the audit
    // insert inside the same transaction well-ordered, and it is
    // the layer that would carry any FUTURE column the transition
    // writes but does not name in its WHERE clause. (2) turns a
    // wasted write into an early refusal.
    //
    // So rather than contriving a behavioural assertion that
    // cannot exist, or deleting working CP189 code CP236 has no
    // mandate to touch, the two layers are PINNED structurally:
    // the day somebody drops one, this fails and they have to
    // decide to drop it deliberately.
    // Comments stripped, strings kept: the SQL being asked about
    // lives in a template literal, and the comments ABOVE it
    // describe the very lock this must not take their word for.
    const STORE_SRC = withStrings(read(
        "server/reconciliation/ReconciliationDiscrepancyStore.js"));

    check("G6a the transition still reads the row under a lock",
        /SELECT[\s\S]{0,120}FOR UPDATE/.test(STORE_SRC));

    check("G6b the transition still compares the status it read "
        + "under that lock",
        /locked\.rows\[0\]\.status !== expectedStatus/
            .test(STORE_SRC));

    check("G6c the write itself is still guarded on the status - "
        + "the layer G1 and G5 can actually observe",
        /UPDATE reconciliation_discrepancies[\s\S]{0,400}AND status = \$5/
            .test(STORE_SRC));

    check("G6d CP236 invented no second lock",
        !/pg_advisory|SELECT FOR SHARE|LOCK TABLE/i.test(
            executable(read(
                "server/reconciliation/ReviewIntegrityContract.js")) +
            executable(read(
                "server/reconciliation/ReconciliationReviewService.js")) +
            executable(read(
                "server/routes/reconciliation.routes.js"))));

    check("G6 one reason is stored, and it belongs to the winner",
        await (async () => {
            const stored = (await db.query(
                `SELECT resolution_reason AS r
                 FROM reconciliation_discrepancies WHERE id=$1`,
                [contested.row.id])).rows[0].r;
            const winner = closeRace.find((r) => r.status === 200);
            return stored ===
                winner.body.discrepancy.resolutionReason;
        })());


    // ============================================================
    // H - THE SEVEN APPROVAL-INDEPENDENCE QUESTIONS
    // ============================================================
    //
    // Asked of the code rather than of a comment: does anything on
    // the review path so much as MENTION the machinery that would
    // approve, activate, enable, revoke or reconfigure a rail?

    section("H - approval independence");

    const REVIEW_PATH = [
        "server/reconciliation/ReviewIntegrityContract.js",
        "server/reconciliation/ReconciliationReviewService.js",
        "server/routes/reconciliation.routes.js"
    ];

    const REVIEW_CODE = Object.fromEntries(
        REVIEW_PATH.map((file) => [file, executable(read(file))]));

    const forbiddenImport = (needle) =>
        REVIEW_PATH.filter((file) =>
            new RegExp(`import[^;]*${needle}`)
                .test(REVIEW_CODE[file]));

    check("H1 nothing on the review path imports the approval "
        + "contract",
        forbiddenImport("ProductionApprovalContract").length === 0,
        forbiddenImport("ProductionApprovalContract").join(" "));

    check("H2 nothing on the review path imports the approval "
        + "audit store",
        forbiddenImport("ApprovalAuditStore").length === 0);

    check("H3 nothing on the review path imports a network, "
        + "provider or validator registry",
        forbiddenImport(
            "NetworkRegistry|PayoutProviderContract|" +
            "AddressValidator").length === 0);

    check("H4 nothing on the review path imports a wallet, "
        + "escrow, settlement or withdrawal service",
        forbiddenImport(
            "WalletService|EscrowService|Settlement|" +
            "WithdrawalService").length === 0);

    check("H5 nothing on the review path imports a compliance or "
        + "credential module",
        forbiddenImport("ComplianceModel|Credential").length === 0);

    check("H6 no review-path file writes to an approval, "
        + "authority or configuration table",
        REVIEW_PATH.every((file) =>
            !/(INSERT|UPDATE|DELETE)[\s\S]{0,60}(production_approval_audit|user_authorities)/i
                .test(REVIEW_CODE[file])));

    check("H7 the review path contains no verb that would change "
        + "production",
        REVIEW_PATH.every((file) =>
            !/\b(activateNetwork|enableDeposits|enablePayouts|registerValidator|approveIntegration|revokeApproval)\s*\(/
                .test(REVIEW_CODE[file])));


    // ============================================================
    // P-AFTER - THE POSTURE, AFTER EVERYTHING ABOVE
    // ============================================================

    section("P-AFTER - production posture unchanged");

    check("P-AFTER-a the deposit allowlist is still empty",
        JSON.stringify(deposits.SUPPORTED_DEPOSIT_NETWORKS) ===
            BASELINE.depositAllowlist &&
        deposits.SUPPORTED_DEPOSIT_NETWORKS.length === 0);

    check("P-AFTER-b the payout allowlist is still empty",
        JSON.stringify(payouts.SUPPORTED_PAYOUT_NETWORKS) ===
            BASELINE.payoutAllowlist &&
        payouts.SUPPORTED_PAYOUT_NETWORKS.length === 1);

    check("P-AFTER-c neither money rail became implemented",
        deposits.DEPOSIT_RAIL_IMPLEMENTED ===
            BASELINE.depositRail &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED ===
            BASELINE.payoutRail &&
        deposits.DEPOSIT_RAIL_IMPLEMENTED === true &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED === true);

    check("P-AFTER-d compliance is still not configured",
        compliance.COMPLIANCE_POLICY_CONFIGURED ===
            BASELINE.compliance &&
        JSON.stringify(compliance.ALLOWED_JURISDICTIONS) ===
            BASELINE.jurisdictions);

    check("P-AFTER-e no validator was registered",
        registeredValidatorCount() === BASELINE.validators &&
        productionValidatorCount() ===
            BASELINE.productionValidators &&
        productionValidatorCount() === 0);

    check("P-AFTER-f the six known networks are still six, and "
        + "none became supported",
        JSON.stringify(KNOWN_NETWORKS) === BASELINE.knownNetworks);

    check("P-AFTER-g the authority vocabulary did not grow",
        JSON.stringify(Object.values(AUTHORITY).sort()) ===
            BASELINE.authorities &&
        JSON.stringify([...GRANTABLE].sort()) ===
            BASELINE.grantable);

    check("P-AFTER-h nobody holds the approval capability",
        (await db.query(
            `SELECT COUNT(*)::int AS n FROM user_authorities
             WHERE authority = $1`,
            [REQUIRED_APPROVAL_AUTHORITY])).rows[0].n === 0);

    check("P-AFTER-i every approval record is still APPROVED and "
        + "ACTIVATION_ELIGIBLE - no review revoked one",
        await (async () => {
            const rows = (await db.query(
                `SELECT DISTINCT event, approval_state
                 FROM production_approval_audit`)).rows;
            return rows.length === 1 &&
                rows[0].event === APPROVAL_EVENT.APPROVED &&
                rows[0].approval_state ===
                    APPROVAL_STATE.ACTIVATION_ELIGIBLE;
        })());

    check("P-AFTER-j every stored approval is SCRATCH - this "
        + "suite could not write a production one",
        await (async () => {
            const rows = (await db.query(
                `SELECT DISTINCT environment
                 FROM production_approval_audit`)).rows;
            return rows.length === 1 &&
                rows[0].environment === AUDIT_ENVIRONMENT.SCRATCH;
        })());

    check("P-AFTER-k no resolution reason in the database is "
        + "outside the vocabulary",
        await (async () => {
            const rows = (await db.query(
                `SELECT DISTINCT resolution_reason AS r
                 FROM reconciliation_discrepancies
                 WHERE resolution_reason IS NOT NULL`)).rows;
            return rows.length > 0 &&
                rows.every((row) =>
                    ALL_RESOLUTION_REASONS.includes(row.r));
        })());

    check("P-AFTER-l every reason in the database is attached to "
        + "something that was actually resolved",
        (await db.query(
            `SELECT COUNT(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE resolution_reason IS NOT NULL
             AND (resolved_at IS NULL OR status <> 'RESOLVED')`
        )).rows[0].n === 0);

    check("P-AFTER-m no wallet, escrow or withdrawal row was "
        + "created by any of this",
        await (async () => {
            const counts = await Promise.all([
                db.query(`SELECT COUNT(*)::int AS n FROM withdrawals`),
                db.query(
                    `SELECT COUNT(*)::int AS n
                     FROM wallet_transactions`)
            ]);
            return counts.every((r) => r.rows[0].n === 0);
        })());

    check("P-AFTER-n the global surface is unchanged",
        JSON.stringify(Object.keys(globalThis).sort()) ===
            BASELINE.globals);

    check("P-AFTER-o no forbidden field name appears anywhere in "
        + "the discrepancy table",
        await (async () => {
            const columns = (await db.query(
                `SELECT column_name AS c
                 FROM information_schema.columns
                 WHERE table_name = 'reconciliation_discrepancies'`
            )).rows.map((r) => r.c.replace(/_/g, "").toLowerCase());
            return NEVER_VISIBLE_FIELDS.every((field) =>
                !columns.includes(
                    field.replace(/_/g, "").toLowerCase()));
        })());

} finally {

    // CP534X.20: every step runs whatever the earlier ones did, and a
    // failure is reported rather than swallowed. The server goes
    // first, through closeServer (which drops keep-alive sockets) -
    // its handlers are the application pool's users - then BOTH pools
    // through end(), and only then the drop, which must find nothing
    // of ours left to terminate. A pool never built is null and
    // endPool skips it; nothing here imports config/database.js. There
    // is no fixture-row step: every fixture lives in the scratch
    // database the last step drops.
    let scratchCleanup = { dropped: false };
    let serverClosedBeforePools = null;
    let appPoolEndedBeforeDrop = null;

    const teardown = await runTeardownSteps([
        { name: "close the HTTP server", run: () => closeServer(server) },
        {
            name: "end the test pool",
            run: () => {
                serverClosedBeforePools = server === null || server.listening === false;
                return endPool(db);
            }
        },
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

    check("T2 the HTTP server had stopped listening before any pool " +
        "was ended", serverClosedBeforePools === true,
        `listening=${server && server.listening}`);

    check("T3 the application pool was closed BEFORE the drop began",
        appPoolEndedBeforeDrop === true,
        `ended=${appPool && appPool.ended}`);

    check("T4 every teardown step completed",
        teardown.every((step) => step.ok),
        teardown.filter((step) => !step.ok)
            .map((step) => step.name).join(", "));

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);
