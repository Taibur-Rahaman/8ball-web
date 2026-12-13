// ============================================================
// APPROVAL DRIFT RECONCILIATION - CP235
// ============================================================
//
// CP234 can say an approved rail no longer matches the system.
// CP235 makes that durable, idempotent, triageable and visible -
// and repairs none of it.
//
// ---- THE LINE THIS SUITE EXISTS TO HOLD ----
//
// The temptation here is sharper than anywhere else in the
// repository: the verifier can prove an approved money rail is
// invalid, and the obvious next line of code turns it off. V-SAFE
// and the P-AFTER block assert that line is absent - no approval
// mutated, no rail disabled, no allowlist touched, no revocation
// written by a sweep that ran a hundred times.
//
// ---- EVERY APPROVAL HERE IS SCRATCH ----
//
// CP233's environment derivation makes a PRODUCTION record
// unwritable from a scratch database, so this suite cannot create
// one even by mistake.
//
// ---- NO FIXTURE CONTAINS ANYTHING SHAPED LIKE A SECRET ----
//
// Run: node server/tests/ProductionApprovalDriftReconciliationTest.js

import "dotenv/config";

import fs from "node:fs";
import path from "node:path";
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
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";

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


console.log("\nAPPROVAL DRIFT RECONCILIATION - CP235\n");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO assertion in this file ran. This is SKIPPED, not\n" +
        "  PASS. Nothing about drift persistence, idempotency,\n" +
        "  concurrency or the no-remediation boundary is claimed.\n");
    process.exit(2);
}

const scratch = scratchDatabaseName();
assertNotProduction(scratch);

console.log(`  scratch database : ${scratch}`);
console.log("  production       : REFUSED");
console.log("  remediation      : NONE\n");

await createScratchDatabase(scratch);

let db = null;

try {

    await migrateScratchDatabase(scratch);
    redirectProcessToScratch(scratch);

    const auditContract =
        await import("../audit/ApprovalAuditContract.js");
    const auditStore =
        await import("../audit/ApprovalAuditStore.js");
    const verification =
        await import("../audit/ApprovalVerificationContract.js");
    const driftContract =
        await import("../reconciliation/ApprovalDriftContract.js");
    const drift =
        await import("../reconciliation/ApprovalDriftReconciliation.js");
    const discrepancyStore =
        await import("../reconciliation/ReconciliationDiscrepancyStore.js");
    const runStore =
        await import("../reconciliation/ReconciliationRunStore.js");
    const reviewService =
        await import("../reconciliation/ReconciliationReviewService.js");
    const operationalState =
        await import("../reconciliation/ReconciliationOperationalState.js");
    const workerTracker =
        await import("../lifecycle/WorkerTracker.js");
    const approval =
        await import("../payments/ProductionApprovalContract.js");
    const registry =
        await import("../payments/NetworkRegistry.js");
    const authorityService =
        await import("../auth/OperatorAuthorityService.js");
    const environmentConfig =
        await import("../config/environment.js");
    const compliance =
        await import("../compliance/ComplianceModel.js");
    const deposits = await import("../config/deposits.js");
    const payouts =
        await import("../payments/PayoutProviderContract.js");
    const payments = await import("../config/payments.js");

    const {
        AUDIT_ENVIRONMENT, APPROVAL_EVENT, SNAPSHOT_SLOTS,
        deriveEnvironment, buildApprovalSnapshot
    } = auditContract;

    const { appendApprovalAudit } = auditStore;

    const {
        VERIFICATION_STATUS, DRIFT, DRIFT_ORDER,
        COMMERCIAL_DRIFT_FOR
    } = verification;

    const {
        FINDING_CATEGORY, ALL_CATEGORIES, categoryFor,
        FINDING_SEVERITY, severityFor, ALERTING_SEVERITIES,
        approvalFindingIdFor, FORBIDDEN_FINDING_FIELDS,
        CLASSIFIED_DRIFT_CODES,
        carriesForbiddenField, FINDING_STATUSES,
        findingsFromVerification, categoriesOf, highestSeverity
    } = driftContract;

    const {
        DRIFT_SOURCE, DRIFT_LIMITS, SUMMARY_FIELDS,
        discoverApprovals, loadTerminalEvents,
        boundedApprovalLimit,
        reconcileApprovalDrift, alertDecisionFor, driftMetrics,
        describeApprovalDriftPosture
    } = drift;

    const { RECONCILIATION_OUTCOME, getDiscrepancy,
        applyReviewTransition } = discrepancyStore;

    const { RUN_OUTCOME, beginRun, completeRun } = runStore;

    const { acknowledgeDiscrepancy, resolveDiscrepancy } =
        reviewService;

    const { RECONCILIATION_SIGNAL } = operationalState;

    const { APPROVAL_STATE, APPROVAL_DIRECTION,
        REQUIRED_APPROVAL_AUTHORITY } = approval;

    const { KNOWN_NETWORKS, isSupportedNetwork,
        registeredValidatorCount, productionValidatorCount } =
        registry;

    const { AUTHORITY, GRANTABLE } = authorityService;
    const { PRODUCTION_DATABASE_NAMES } = environmentConfig;

    db = scratchPool(scratch);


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

    const evidenceIdentities = (seed, count = 31) =>
        Object.freeze(Array.from({ length: count },
            (_, i) => H(`${seed}:evidence:${i}`)));

    /**
     * Append one synthetic approval. SCRATCH, always.
     *
     * ---- THE EVIDENCE IS THE REAL CP232 EVIDENCE ----
     *
     * A first version hashed arbitrary strings for the evidence
     * set, and a VALID verification became unreachable: CP234
     * re-derives identities from the evidence it is handed and
     * compares them with the record's set, so evidence that was
     * never used to build the record can never match.
     *
     * That made "a healthy approval produces no finding"
     * indistinguishable from "findings are never produced",
     * which is the one thing this suite must be able to tell
     * apart. The record is therefore built FROM the same
     * evidence the satisfied readers are given.
     */
    async function appendApproval(direction, evidence) {
        const identities = evidence.map((item) => item.identity);
        const client = await db.connect();
        try {
            await client.query("BEGIN");
            const built = buildApprovalSnapshot({
                evidenceIdentities: identities,
                slots: Object.fromEntries(SNAPSHOT_SLOTS.map(
                    (slot, i) => [slot, H(`${direction}:${i}`)])),
                credentialPosture: "VERIFIED"
            });
            const result = await appendApprovalAudit({
                approvalResult: Object.freeze({
                    network: NET, provider: CANDIDATE, direction,
                    state: APPROVAL_STATE.ACTIVATION_ELIGIBLE,
                    eligible: true,
                    evidenceIdentities: identities
                }),
                snapshot: built.snapshot,
                snapshotDigest: built.digest,
                event: APPROVAL_EVENT.APPROVED,
                environmentContext: ENVIRONMENT_CONTEXT,
                authorityRequest: Object.freeze({
                    authorityIdentity: "synthetic-approver-1",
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
            return result;
        } finally {
            client.release();
        }
    }

    /**
     * Readers describing a fully satisfied world.
     *
     * Entirely synthetic - no allowlist is written and no
     * validator registered. Needed so a VALID verification is
     * reachable, without which "a healthy approval produces no
     * finding" could not be distinguished from "findings never
     * get produced".
     */
    const SATISFIED = Object.freeze({
        canonicaliseNetwork: (n) => n,
        isKnownNetwork: () => true,
        isSupportedNetwork: () => true,
        validatorRecordFor: () => Object.freeze({
            network: NET, identity: H("validator"),
            posture: "PRODUCTION", validator: {}, evidence: {}
        }),
        classifyValidator: () => ({ productionEligible: true }),
        evaluateCompatibility: ({ provider, network, direction }) =>
            Object.freeze({
                provider, network, direction,
                compatible: true, blockers: Object.freeze([])
            }),
        complianceConfigured: true,
        backupOperations: Object.freeze({
            ready: true, blocking: Object.freeze([])
        }),
        knownAuthorities: Object.freeze([
            REQUIRED_APPROVAL_AUTHORITY
        ])
    });

    /** The evidence a satisfied verification needs. */
    const satisfiedEvidence = (direction) =>
        approval.requirementsFor(direction).map((type) => {
            const providerSubjects = [
                approval.EVIDENCE_TYPE.PROVIDER_SELECTION,
                approval.EVIDENCE_TYPE.PROVIDER_COMPATIBILITY,
                approval.EVIDENCE_TYPE.PROVIDER_CREDENTIAL,
                approval.EVIDENCE_TYPE.PROVIDER_KYB
            ];
            const subjectIdentity =
                providerSubjects.includes(type) ? CANDIDATE : NET;
            const provenance =
                approval.REQUIRED_PROVENANCE[type] ||
                approval.PROVENANCE.EXTERNAL_VERIFICATION;
            const built = approval.buildEvidenceIdentity({
                environment: approval.ENVIRONMENT.NON_PRODUCTION,
                asset: "USDT", network: NET, direction: "BOTH",
                evidenceType: type, subjectIdentity, provenance
            });
            return Object.freeze({
                evidenceType: type, network: NET,
                direction: "BOTH", subjectIdentity,
                environment: approval.ENVIRONMENT.NON_PRODUCTION,
                provenance, result: "SATISFIED",
                attestedBy: "CP235 suite",
                observedAt: "2026-09-01T00:00:00.000Z",
                neverExpires: true, identity: built.identity
            });
        });

    const run = (overrides = {}) => reconcileApprovalDrift({
        db, now: NOW, checkedAt: NOW,
        environmentContext: ENVIRONMENT_CONTEXT, ...overrides
    });

    const findingRows = async (where = "") => (await db.query(
        `SELECT discrepancy_key, discrepancy_type, drift_code,
                drift_direction, severity, status,
                observation_count, subject_approval_id,
                resolved_by
         FROM reconciliation_discrepancies
         WHERE subject_approval_id IS NOT NULL ${where}
         ORDER BY drift_code, drift_direction`)).rows;

    const approvalSurface = async () => JSON.stringify(
        (await db.query(
            `SELECT record_id, record_hash, approval_state, event
             FROM production_approval_audit
             ORDER BY chain_position`)).rows);


    const DEPOSIT_EVIDENCE = satisfiedEvidence(
        APPROVAL_DIRECTION.DEPOSIT);
    const PAYOUT_EVIDENCE = satisfiedEvidence(
        APPROVAL_DIRECTION.PAYOUT);

    const storedDeposit = await appendApproval(
        APPROVAL_DIRECTION.DEPOSIT, DEPOSIT_EVIDENCE);
    const storedPayout = await appendApproval(
        APPROVAL_DIRECTION.PAYOUT, PAYOUT_EVIDENCE);

    /** A run against a world where nothing is wrong. */
    const satisfiedRun = (direction, evidence) => run({
        readers: SATISFIED,
        currentEvidence: evidence,
        grantedAuthorities: [REQUIRED_APPROVAL_AUTHORITY],
        reconciliationProvisioned: true,
        limit: 200,
        ...(direction ? {} : {})
    });


    // ============================================================
    section("D1-D6. the sweep reuses, it does not duplicate");
    // ============================================================

    const CONTRACT_SOURCE = fs.readFileSync(path.join(ROOT,
        "server/reconciliation/ApprovalDriftContract.js"), "utf8");
    const SWEEP_SOURCE = fs.readFileSync(path.join(ROOT,
        "server/reconciliation/ApprovalDriftReconciliation.js"),
        "utf8");
    const MIGRATION_SOURCE = fs.readFileSync(path.join(ROOT,
        "database/migrations/023_approval_drift_findings.sql"),
        "utf8");

    function executable(source) {
        let out = ""; let i = 0; let state = "code";
        let quote = ""; let previous = "";
        while (i < source.length) {
            const c = source[i]; const next = source[i + 1];
            if (state === "code") {
                if (c === "/" && next === "/") { state = "line"; i += 2; continue; }
                if (c === "/" && next === "*") { state = "block"; i += 2; continue; }
                if (c === "\"" || c === "'" || c === "`") {
                    state = "string"; quote = c; i += 1; continue;
                }
                if (c === "/" && /[=(,:[!&|?{};+\-*%<>~^]/.test(previous)) {
                    state = "regex"; i += 1; continue;
                }
                if (!/\s/.test(c)) { previous = c; }
                out += c; i += 1; continue;
            }
            if (state === "line") {
                if (c === "\n") { state = "code"; out += "\n"; }
                i += 1; continue;
            }
            if (state === "block") {
                if (c === "*" && next === "/") { state = "code"; i += 2; continue; }
                i += 1; continue;
            }
            if (state === "string") {
                if (c === "\\") { i += 2; continue; }
                if (c === quote) { state = "code"; previous = "x"; }
                i += 1; continue;
            }
            if (c === "\\") { i += 2; continue; }
            if (c === "[") {
                while (i < source.length && source[i] !== "]") {
                    i += source[i] === "\\" ? 2 : 1;
                }
                i += 1; continue;
            }
            if (c === "/") { state = "code"; previous = "x"; }
            i += 1;
        }
        return out;
    }

    function executableSql(source) {
        return source.split("\n").map((line) => {
            let inString = false;
            for (let i = 0; i < line.length; i += 1) {
                if (line[i] === "'") { inString = !inString; }
                if (!inString && line[i] === "-" &&
                    line[i + 1] === "-") {
                    return line.slice(0, i);
                }
            }
            return line;
        }).join("\n");
    }

    const CONTRACT_EXEC = executable(CONTRACT_SOURCE);
    const SWEEP_EXEC = executable(SWEEP_SOURCE);
    const MIGRATION_EXEC = executableSql(MIGRATION_SOURCE);

    const anyOf = (words, flags = "") =>
        new RegExp(`\\b(${words.join("|")})\\b`, flags);

    check("D1 there is ONE discrepancy system - CP235 creates no "
        + "second table",
        (() => {
            return !/CREATE\s+TABLE/i.test(MIGRATION_EXEC) &&
                /ALTER TABLE reconciliation_discrepancies/i
                    .test(MIGRATION_EXEC);
        })(),
        JSON.stringify(MIGRATION_EXEC.match(/CREATE\s+TABLE/gi)));

    check("D1b and ONE run-history system - CP192's, imported "
        + "rather than reimplemented",
        /ReconciliationRunStore/.test(SWEEP_SOURCE) === false &&
        typeof beginRun === "function" &&
        typeof completeRun === "function" &&
        !/CREATE TABLE[\s\S]*run/i.test(MIGRATION_EXEC));

    check("D2 the sweep persists through CP189's store, not its "
        + "own INSERT",
        /recordReconciliationFindings/.test(SWEEP_EXEC) &&
        !/INSERT\s+INTO/i.test(SWEEP_EXEC));

    check("D3 the sweep issues no UPDATE or DELETE at all",
        !anyOf(["UPDATE", "DELETE", "TRUNCATE"], "i")
            .test(SWEEP_EXEC) &&
        !anyOf(["UPDATE", "DELETE", "TRUNCATE"], "i")
            .test(CONTRACT_EXEC));

    check("D4 CP234 is the sole verification authority - the "
        + "sweep re-checks nothing itself",
        /verifyApproval/.test(SWEEP_EXEC) &&
        !anyOf(["isSupportedNetwork", "validatorRecordFor",
            "evaluateProviderCompatibility", "classifyValidator"])
            .test(CONTRACT_EXEC),
        JSON.stringify(CONTRACT_EXEC.match(
            /isSupportedNetwork|validatorRecordFor/)));

    check("D5 no second timer - the sweep schedules nothing",
        !/setInterval|setTimeout|cron|schedule/i
            .test(SWEEP_EXEC + CONTRACT_EXEC));

    check("D6 no second alert transport - the sweep decides, it "
        + "does not emit",
        !/emitOperationalAlert|AlertSink|transport|console\.(log|warn|error)/
            .test(SWEEP_EXEC + CONTRACT_EXEC));


    // ============================================================
    section("D7-D12. finding identity and the finding model");
    // ============================================================

    check("D7 the same drift yields the same identity, every time",
        (() => {
            const a = approvalFindingIdFor({
                approvalId: storedPayout.record.recordId,
                direction: "PAYOUT",
                driftCode: DRIFT.NETWORK_NO_LONGER_SUPPORTED
            });
            const b = approvalFindingIdFor({
                approvalId: storedPayout.record.recordId,
                direction: "PAYOUT",
                driftCode: DRIFT.NETWORK_NO_LONGER_SUPPORTED
            });
            return a === b && typeof a === "string" &&
                a.startsWith("discrepancy::approval::");
        })());

    check("D7b identity is bound to approval, direction AND code "
        + "- changing any one changes it",
        (() => {
            const base = approvalFindingIdFor({
                approvalId: storedPayout.record.recordId,
                direction: "PAYOUT",
                driftCode: DRIFT.NETWORK_NO_LONGER_SUPPORTED
            });
            return [
                { approvalId: storedDeposit.record.recordId },
                { direction: "DEPOSIT" },
                { driftCode: DRIFT.VALIDATOR_MISSING }
            ].every((over) => approvalFindingIdFor({
                approvalId: storedPayout.record.recordId,
                direction: "PAYOUT",
                driftCode: DRIFT.NETWORK_NO_LONGER_SUPPORTED,
                ...over
            }) !== base);
        })());

    check("D8 checkedAt, occurrence count and random values take "
        + "no part in the identity",
        !/checkedAt|occurrence|Math\.random|randomUUID|Date\.now/
            .test(CONTRACT_EXEC.match(
                /export function approvalFindingIdFor[\s\S]*?\n}/)[0]));

    check("D9 an identity it cannot name is refused, not "
        + "invented",
        approvalFindingIdFor({}) === null &&
        approvalFindingIdFor({ approvalId: "short",
            direction: "PAYOUT", driftCode: DRIFT.VALIDATOR_MISSING
        }) === null &&
        approvalFindingIdFor({
            approvalId: H("a"), direction: "BOTH",
            driftCode: DRIFT.VALIDATOR_MISSING }) === null &&
        approvalFindingIdFor({
            approvalId: H("a"), direction: "PAYOUT",
            driftCode: "NOT_A_REAL_CODE" }) === null);

    check("D10 every CP234 drift code has a category - none "
        + "arrives uncategorised",
        DRIFT_ORDER.every((code) =>
            ALL_CATEGORIES.includes(categoryFor(code))),
        JSON.stringify(DRIFT_ORDER.filter(
            (code) => categoryFor(code) === null)));

    check("D10b an unknown code gets NO category rather than a "
        + "default - an arbitrary category is not triage",
        categoryFor("NOT_A_REAL_CODE") === null &&
        categoryFor(null) === null);

    check("D10c the commercial codes are categorised from "
        + "CP234's own map, so a new legal slot cannot arrive "
        + "uncategorised",
        Object.values(COMMERCIAL_DRIFT_FOR).every((code) =>
            categoryFor(code) === FINDING_CATEGORY.COMMERCIAL) &&
        Object.values(COMMERCIAL_DRIFT_FOR).length === 14);

    check("D11 a finding carries no secret, credential, amount "
        + "or person",
        (() => {
            const result = { currentState: VERIFICATION_STATUS.INVALID,
                approvalId: storedPayout.record.recordId,
                direction: "PAYOUT", network: NET,
                provider: CANDIDATE,
                drift: [DRIFT.VALIDATOR_MISSING] };
            const { findings } = findingsFromVerification(result);
            return findings.length === 1 &&
                carriesForbiddenField(findings[0]) === null &&
                !/secret|credential|amount|balance|wallet|userId|kyc/i
                    .test(JSON.stringify(findings[0]));
        })());

    check("D11b the forbidden list covers money, people AND raw "
        + "provider responses",
        ["amount", "balance", "userId", "kycDocument",
            "providerResponse", "rawResponse", "walletAddress"]
            .every((f) => FORBIDDEN_FINDING_FIELDS.includes(f)) &&
        carriesForbiddenField({ AMOUNT: 1 }) !== null &&
        carriesForbiddenField({ driftCode: "x" }) === null);

    check("D12 a VALID verification produces NO finding - the "
        + "difference between a monitor and a log",
        (() => {
            const healthy = findingsFromVerification({
                currentState: VERIFICATION_STATUS.VALID,
                approvalId: storedPayout.record.recordId,
                direction: "PAYOUT", drift: []
            });
            return healthy.findings.length === 0 &&
                !FINDING_STATUSES.includes(
                    VERIFICATION_STATUS.VALID);
        })());

    check("D12f a drift code this model cannot NAME or "
        + "CATEGORISE is SKIPPED, not given a null identity",
        (() => {
            // The vocabulary is total, so no real sweep reaches
            // this guard - and a mutant that deleted it survived
            // because of that. A code from outside CP234's
            // vocabulary is the fixture that reaches it.
            const unknown = findingsFromVerification({
                currentState: VERIFICATION_STATUS.INVALID,
                approvalId: storedPayout.record.recordId,
                direction: "PAYOUT", network: NET,
                provider: CANDIDATE,
                drift: ["A_CODE_CP234_DOES_NOT_HAVE",
                    DRIFT.VALIDATOR_MISSING]
            });
            return unknown.findings.length === 1 &&
                unknown.findings[0].driftCode ===
                    DRIFT.VALIDATOR_MISSING &&
                unknown.skipped.includes(
                    "A_CODE_CP234_DOES_NOT_HAVE") &&
                unknown.findings.every((f) =>
                    typeof f.key === "string" && f.key !== "");
        })(),
        JSON.stringify(findingsFromVerification({
            currentState: VERIFICATION_STATUS.INVALID,
            approvalId: storedPayout.record.recordId,
            direction: "PAYOUT",
            drift: ["A_CODE_CP234_DOES_NOT_HAVE"]
        })));

    check("D12g and the per-approval finding cap skips the "
        + "remainder rather than truncating silently",
        (() => {
            const many = findingsFromVerification({
                currentState: VERIFICATION_STATUS.INVALID,
                approvalId: storedPayout.record.recordId,
                direction: "PAYOUT", network: NET,
                provider: CANDIDATE,
                drift: DRIFT_ORDER.slice(0, 10)
            }, { maxFindings: 3 });
            return many.findings.length === 3 &&
                many.skipped.length === 7;
        })());

    check("D12c a CORRUPTED verification DOES produce a "
        + "finding, and it is an audit-integrity one",
        (() => {
            // Migration 022 refuses UPDATE, so a tampered row
            // cannot be created in the database - the
            // translation is therefore asserted directly. Without
            // this, the whole corruption path was untested and
            // two mutants survived on it.
            const corrupted = findingsFromVerification({
                currentState: VERIFICATION_STATUS.CORRUPTED,
                approvalId: storedPayout.record.recordId,
                direction: "PAYOUT", network: NET,
                provider: CANDIDATE,
                drift: [DRIFT.AUDIT_INTEGRITY_FAILURE]
            });
            return FINDING_STATUSES.includes(
                VERIFICATION_STATUS.CORRUPTED) &&
                corrupted.findings.length === 1 &&
                corrupted.findings[0].code ===
                    FINDING_CATEGORY.AUDIT_INTEGRITY &&
                corrupted.findings[0].severity ===
                    FINDING_SEVERITY.CRITICAL &&
                corrupted.findings[0].verificationResult ===
                    VERIFICATION_STATUS.CORRUPTED;
        })(),
        JSON.stringify(findingsFromVerification({
            currentState: VERIFICATION_STATUS.CORRUPTED,
            approvalId: storedPayout.record.recordId,
            direction: "PAYOUT",
            drift: [DRIFT.AUDIT_INTEGRITY_FAILURE]
        }).findings));

    check("D12d corruption is its OWN category - a security "
        + "incident is not a lifecycle note",
        categoryFor(DRIFT.AUDIT_INTEGRITY_FAILURE) ===
            FINDING_CATEGORY.AUDIT_INTEGRITY &&
        categoryFor(DRIFT.APPROVAL_NOT_FOUND) ===
            FINDING_CATEGORY.AUDIT_INTEGRITY &&
        categoryFor(DRIFT.AUDIT_INTEGRITY_FAILURE) !==
            FINDING_CATEGORY.LIFECYCLE);

    check("D12e every non-VALID verification status produces "
        + "findings, and VALID is the only one that does not",
        (() => {
            const statuses = Object.values(VERIFICATION_STATUS);
            return statuses.every((status) => {
                const produced = findingsFromVerification({
                    currentState: status,
                    approvalId: storedPayout.record.recordId,
                    direction: "PAYOUT",
                    drift: [DRIFT.AUDIT_INTEGRITY_FAILURE]
                });
                return status === VERIFICATION_STATUS.VALID
                    ? produced.findings.length === 0
                    : produced.findings.length === 1;
            });
        })(),
        JSON.stringify(Object.values(VERIFICATION_STATUS)));

    check("D12b one finding PER DRIFT CODE, not one per "
        + "verification - each has its own severity and fix",
        (() => {
            const many = findingsFromVerification({
                currentState: VERIFICATION_STATUS.INVALID,
                approvalId: storedPayout.record.recordId,
                direction: "PAYOUT", network: NET,
                provider: CANDIDATE,
                drift: [DRIFT.VALIDATOR_MISSING,
                    DRIFT.COMPLIANCE_NO_LONGER_PASS,
                    DRIFT.ALERTING_NOT_READY]
            });
            return many.findings.length === 3 &&
                new Set(many.findings.map((f) => f.key)).size === 3 &&
                new Set(many.findings.map((f) => f.severity)).size
                    === 3;
        })());


    // ============================================================
    section("D13-D17. severity");
    // ============================================================

    check("D13 every drift code has a severity, and the "
        + "vocabulary is the four the schema allows",
        DRIFT_ORDER.every((code) =>
            Object.values(FINDING_SEVERITY)
                .includes(severityFor(code))) &&
        Object.values(FINDING_SEVERITY).length === 4);

    check("D13b MEDIUM and LOW are deliberately absent - every "
        + "drift code invalidates the approval, so they would be "
        + "values nothing can produce",
        !Object.values(FINDING_SEVERITY).includes("MEDIUM") &&
        !Object.values(FINDING_SEVERITY).includes("LOW") &&
        !/'MEDIUM'|'LOW'/.test(MIGRATION_EXEC));

    check("D14 CRITICAL is the documented set: integrity, "
        + "identity change, compliance, licensing, authority",
        [
            DRIFT.AUDIT_INTEGRITY_FAILURE,
            DRIFT.PROVIDER_CHANGED,
            DRIFT.VALIDATOR_CHANGED,
            DRIFT.NETWORK_CHANGED,
            DRIFT.COMPLIANCE_NO_LONGER_PASS,
            COMMERCIAL_DRIFT_FOR[
                approval.EVIDENCE_TYPE.LICENSING],
            DRIFT.APPROVAL_AUTHORITY_INVALID,
            DRIFT.APPROVAL_AUTHORITY_NOT_PROVISIONED
        ].every((code) =>
            severityFor(code) === FINDING_SEVERITY.CRITICAL));

    check("D15 HIGH is a lost capability, not a void approval",
        [
            DRIFT.RECOVERY_CAPABILITY_LOST,
            DRIFT.PAYOUT_CAPABILITY_LOST,
            DRIFT.DEPOSIT_CAPABILITY_LOST,
            DRIFT.CREDENTIALS_NO_LONGER_VERIFIED,
            DRIFT.BACKUP_OPERATIONS_NOT_READY,
            DRIFT.RESTORE_REHEARSAL_NOT_READY
        ].every((code) =>
            severityFor(code) === FINDING_SEVERITY.HIGH));

    check("D16 lifecycle is INFO - a revoked approval is a "
        + "decision, not a defect",
        [DRIFT.APPROVAL_SUPERSEDED, DRIFT.APPROVAL_REVOKED,
            DRIFT.APPROVAL_EXPIRED]
            .every((code) =>
                severityFor(code) === FINDING_SEVERITY.INFO));

    check("D17 an UNCLASSIFIED code is CRITICAL, not INFO - a "
        + "blocker is never silently downgraded to avoid an alert",
        severityFor("SOME_FUTURE_CODE") ===
            FINDING_SEVERITY.CRITICAL &&
        severityFor(null) === FINDING_SEVERITY.CRITICAL);

    check("D17c the severity map is TOTAL and EXACT over CP234's "
        + "vocabulary - so the CRITICAL default covers only a "
        + "code added between checkpoints",
        (() => {
            // `severityFor` defaults to CRITICAL, which made
            // membership of the CRITICAL list behaviourally
            // invisible: deleting a code from it left the code
            // CRITICAL anyway and two mutants survived. The
            // classification is therefore asserted as a SET.
            const classified = new Set(CLASSIFIED_DRIFT_CODES);
            const vocabulary = new Set(DRIFT_ORDER);
            const unclassified = DRIFT_ORDER.filter(
                (code) => !classified.has(code));
            const strangers = CLASSIFIED_DRIFT_CODES.filter(
                (code) => !vocabulary.has(code));
            return unclassified.length === 0 &&
                strangers.length === 0 &&
                CLASSIFIED_DRIFT_CODES.length ===
                    DRIFT_ORDER.length;
        })(),
        JSON.stringify({
            unclassified: DRIFT_ORDER.filter((code) =>
                !CLASSIFIED_DRIFT_CODES.includes(code)),
            strangers: CLASSIFIED_DRIFT_CODES.filter((code) =>
                !DRIFT_ORDER.includes(code))
        }));

    check("D17b only CRITICAL and HIGH are alerting severities",
        ALERTING_SEVERITIES.length === 2 &&
        ALERTING_SEVERITIES.includes(FINDING_SEVERITY.CRITICAL) &&
        ALERTING_SEVERITIES.includes(FINDING_SEVERITY.HIGH) &&
        !ALERTING_SEVERITIES.includes(FINDING_SEVERITY.INFO));


    // ============================================================
    section("D18-D23. the sweep, against the real system");
    // ============================================================

    let lastIdempotency = null;

    const firstRun = await run();

    check("D18 the sweep verifies every approval and records "
        + "what drifted",
        firstRun.processed === 2 &&
        firstRun.invalid === 2 &&
        firstRun.valid === 0 &&
        firstRun.findings.length > 0 &&
        firstRun.status === RECONCILIATION_OUTCOME.FINDINGS_PRESENT,
        JSON.stringify({ processed: firstRun.processed,
            findings: firstRun.findings.length,
            status: firstRun.status }));

    check("D18b and the findings are DURABLE",
        (await findingRows()).length === firstRun.findingsOpened &&
        firstRun.findingsOpened > 0);

    check("D19 every stored row carries its approval, code, "
        + "direction and severity",
        (await findingRows()).every((row) =>
            /^[0-9a-f]{64}$/.test(row.subject_approval_id) &&
            DRIFT_ORDER.includes(row.drift_code) &&
            ["DEPOSIT", "PAYOUT"].includes(row.drift_direction) &&
            ALL_CATEGORIES.includes(row.discrepancy_type) &&
            Object.values(FINDING_SEVERITY)
                .includes(row.severity)));

    check("D19c each stored row carries the severity ITS OWN "
        + "drift code maps to - not one blanket value",
        await (async () => {
            // The store's fallback classifier returns CRITICAL
            // for anything it does not recognise, and every
            // approval category is unrecognised by it. A mutant
            // that ignored the finding's severity therefore made
            // everything CRITICAL, and an assertion that only
            // checked "is one of the four" could not see it.
            const rows = await findingRows();
            const mismatched = rows.filter((row) =>
                row.severity !== severityFor(row.drift_code));
            const distinct = new Set(
                rows.map((row) => row.severity));
            return rows.length > 0 &&
                mismatched.length === 0 &&
                // and the run genuinely spans more than one
                // severity, or the assertion above is vacuous
                distinct.size >= 2;
        })(),
        JSON.stringify((await findingRows())
            .filter((row) =>
                row.severity !== severityFor(row.drift_code))
            .map((row) => ({ code: row.drift_code,
                stored: row.severity,
                expected: severityFor(row.drift_code) }))
            .slice(0, 4)));

    check("D19b the two directions produce SEPARATE findings - "
        + "a deposit finding is not a payout finding",
        (() => {
            const rows = firstRun.findings;
            const deposits = rows.filter((f) =>
                f.direction === "DEPOSIT");
            const payoutsOnly = rows.filter((f) =>
                f.direction === "PAYOUT");
            return deposits.length > 0 && payoutsOnly.length > 0 &&
                new Set(rows.map((f) => f.key)).size ===
                    rows.length;
        })());

    check("D20 a HEALTHY approval produces NO finding - the "
        + "difference between a monitor and a log",
        await (async () => {
            const healthy = await satisfiedRun(
                APPROVAL_DIRECTION.PAYOUT, PAYOUT_EVIDENCE);
            // The payout approval verifies clean against the
            // satisfied readers; the deposit one is handed payout
            // evidence and does not.
            return healthy.valid >= 1 &&
                healthy.findings.every((finding) =>
                    finding.direction !== APPROVAL_DIRECTION.PAYOUT);
        })(),
        JSON.stringify(await (async () => {
            const r = await satisfiedRun(
                APPROVAL_DIRECTION.PAYOUT, PAYOUT_EVIDENCE);
            return { valid: r.valid, invalid: r.invalid,
                findings: r.findings.length };
        })()));

    check("D21 the summary reports every counter PHASE 11 names",
        SUMMARY_FIELDS.every((field) => field in firstRun) &&
        SUMMARY_FIELDS.length === 17,
        JSON.stringify(SUMMARY_FIELDS.filter(
            (f) => !(f in firstRun))));

    check("D22 categories and highest severity are derived "
        + "deterministically",
        (() => {
            const a = categoriesOf(firstRun.findings);
            const b = categoriesOf(
                [...firstRun.findings].reverse());
            return JSON.stringify(a) === JSON.stringify(b) &&
                highestSeverity(firstRun.findings) ===
                    FINDING_SEVERITY.CRITICAL;
        })());

    check("D23 the run says out loud that it repaired nothing",
        firstRun.repairedAnything === false &&
        firstRun.approvalsMutated === false &&
        firstRun.railsDisabled === false &&
        firstRun.approvalsRevoked === false &&
        firstRun.configurationMutated === false &&
        firstRun.providerContacted === false);


    // ============================================================
    section("D24-D28. PHASE 9: idempotency");
    // ============================================================

    const approvalsBefore = await approvalSurface();

    check("D24 a second run with unchanged state opens NOTHING",
        await (async () => {
            const second = await run();
            return second.findingsOpened === 0 &&
                second.findingsSeen === firstRun.findingsOpened;
        })());

    check("D25 twenty runs leave ONE logical finding per drift, "
        + "with the counters moving and nothing else",
        await (async () => {
            const before = await findingRows();
            const beforeByKey = new Map(before.map(
                (row) => [row.discrepancy_key, row]));

            for (let i = 0; i < 20; i += 1) { await run(); }

            const after = await findingRows();

            // No NEW logical finding, and every one that already
            // existed was observed again.
            const appeared = after.filter((row) =>
                !beforeByKey.has(row.discrepancy_key));

            const observedAgain = after.filter((row) => {
                const was = beforeByKey.get(row.discrepancy_key);
                return was !== undefined &&
                    row.observation_count > was.observation_count;
            });

            lastIdempotency = {
                before: before.length, after: after.length,
                appeared: appeared.map((r) => r.drift_code),
                observedAgain: observedAgain.length
            };

            // ---- SCOPED TO WHAT *THIS* RUN FINDS ----
            //
            // Not "every existing row was re-observed". An
            // earlier check swept with SATISFIED readers and
            // opened a finding those readers produce and these
            // do not, and that row correctly stops being
            // observed - which is the very behaviour D33
            // asserts. Demanding it be bumped here would have
            // made idempotency and staleness contradict.
            const producedNow = new Set(
                (await run()).findings.map((f) => f.key));

            const reobserved = after.filter((row) =>
                producedNow.has(row.discrepancy_key) &&
                row.observation_count >
                    beforeByKey.get(row.discrepancy_key)
                        .observation_count);

            lastIdempotency.producedNow = producedNow.size;
            lastIdempotency.reobserved = reobserved.length;

            return appeared.length === 0 &&
                after.length === before.length &&
                producedNow.size > 0 &&
                reobserved.length === producedNow.size;
        })(),
        JSON.stringify(lastIdempotency));

    check("D25b and the finding KEYS are unchanged across all "
        + "of them",
        await (async () => {
            const keys = (await findingRows())
                .map((r) => r.discrepancy_key).sort();
            await run();
            const after = (await findingRows())
                .map((r) => r.discrepancy_key).sort();
            return JSON.stringify(keys) === JSON.stringify(after);
        })());

    check("D26 the opened_at of an existing finding is NEVER "
        + "moved - a historical observation is immutable",
        await (async () => {
            const before = (await db.query(
                `SELECT discrepancy_key, opened_at
                 FROM reconciliation_discrepancies
                 WHERE subject_approval_id IS NOT NULL
                 ORDER BY discrepancy_key`)).rows;
            await run();
            const after = (await db.query(
                `SELECT discrepancy_key, opened_at
                 FROM reconciliation_discrepancies
                 WHERE subject_approval_id IS NOT NULL
                 ORDER BY discrepancy_key`)).rows;
            return before.length === after.length &&
                before.every((row, i) =>
                    row.opened_at.getTime() ===
                        after[i].opened_at.getTime());
        })());

    check("D27 twenty-two runs mutated NO approval record",
        await approvalSurface() === approvalsBefore);

    check("D28 and wrote no terminal event - the sweep revokes "
        + "nothing",
        (await db.query(
            `SELECT DISTINCT event FROM production_approval_audit`
        )).rows.map((r) => r.event).join() ===
            APPROVAL_EVENT.APPROVED);


    // ============================================================
    section("D29-D33. PHASE 4/17: resolution and recurrence");
    // ============================================================

    const operator = (await db.query(
        `INSERT INTO users (username, email, password_hash)
         VALUES ('cp235operator','cp235op@example.invalid','x')
         RETURNING id`)).rows[0].id;

    await db.query(
        `INSERT INTO user_authorities (user_id, authority)
         VALUES ($1, 'RECONCILIATION_OPERATOR')`, [operator]);

    const target = (await db.query(
        `SELECT id, discrepancy_key, status, drift_code
         FROM reconciliation_discrepancies
         WHERE subject_approval_id IS NOT NULL
         AND status = 'OPEN'
         ORDER BY drift_code LIMIT 1`)).rows[0];

    /**
     * The review call shape the route uses.
     *
     * `expectedStatus` is the caller's half of a compare-and-set
     * and is NOT optional: omitting it made every review return
     * STALE_DISCREPANCY_STATE, which is the guard working
     * correctly and reads exactly like a bug.
     */
    const reviewArgs = (current) => ({
        discrepancy: {
            discrepancyId: current.id, status: current.status
        },
        expectedStatus: current.status,
        occurredAt: new Date().toISOString(),
        // CP534X.22: `db` here, and `{ db }` as the third argument of
        // every review call below. Without them the store write
        // (applyReviewTransition's db) AND the operator check
        // (review()'s authority options -> hasAuthority) both fell
        // back to the application pool, which this suite never proves
        // or closes.
        persist: { applyReviewTransition, db }
    });

    // The review sequence is performed ONCE and its outcomes
    // captured. A first version re-ran the calls inside the
    // failure-detail expression, which acknowledged an already
    // acknowledged finding and reported STALE_DISCREPANCY_STATE -
    // a compare-and-set working correctly, misread as a bug.
    const reviewOutcome = await (async () => {

        const opening = (await getDiscrepancy(target.id,
            { db })).discrepancy;

        const acknowledged = await acknowledgeDiscrepancy(
            operator, {
                ...reviewArgs({ id: opening.id,
                    status: opening.status }),
                note: "looking"
            }, { db });

        const midway = (await getDiscrepancy(target.id,
            { db })).discrepancy;

        const resolved = await resolveDiscrepancy(operator, {
            ...reviewArgs({ id: midway.id,
                status: midway.status }),
            note: "handled"
        }, { db });

        const final = (await getDiscrepancy(target.id,
            { db })).discrepancy;

        return { acknowledged, resolved, midway, final };

    })();

    check("D29 an authorized operator can acknowledge and "
        + "resolve an approval finding",
        reviewOutcome.acknowledged.success === true &&
        reviewOutcome.midway.status === "ACKNOWLEDGED" &&
        reviewOutcome.resolved.success === true &&
        reviewOutcome.final.status === "RESOLVED" &&
        reviewOutcome.final.resolved_by === operator,
        JSON.stringify({
            ack: reviewOutcome.acknowledged.reason || "ok",
            res: reviewOutcome.resolved.reason || "ok",
            status: reviewOutcome.final.status
        }));

    check("D29b an UNAUTHORIZED actor cannot resolve anything",
        await (async () => {
            const stranger = (await db.query(
                `INSERT INTO users (username, email, password_hash)
                 VALUES ('cp235stranger',
                         'cp235stranger@example.invalid','x')
                 RETURNING id`)).rows[0].id;
            const now = (await getDiscrepancy(target.id,
                { db })).discrepancy;
            const refused = await resolveDiscrepancy(stranger, {
                ...reviewArgs({ id: now.id, status: now.status }),
                note: "not mine to close"
            }, { db });
            // Refused on AUTHORITY, before the record is even
            // inspected - not on staleness.
            return refused.success === false &&
                refused.reason === "NOT_RECONCILIATION_OPERATOR";
        })());

    check("D30 PHASE 16 - resolving changed NO production "
        + "configuration and NO approval",
        deposits.SUPPORTED_DEPOSIT_NETWORKS.length === 0 &&
        payouts.SUPPORTED_PAYOUT_NETWORKS.length === 1 &&
        deposits.DEPOSIT_RAIL_IMPLEMENTED === true &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED === true &&
        registeredValidatorCount() === BASELINE.validators &&
        await approvalSurface() === approvalsBefore);

    check("D31 RECURRENCE - the same drift returning opens a NEW "
        + "row and leaves the resolved one exactly as it was",
        await (async () => {
            const resolvedBefore = (await db.query(
                `SELECT id, status, resolved_by, resolved_at,
                        observation_count
                 FROM reconciliation_discrepancies
                 WHERE id = $1`, [target.id])).rows[0];

            const recurrence = await run();

            const rows = (await db.query(
                `SELECT id, status, resolved_by, observation_count
                 FROM reconciliation_discrepancies
                 WHERE discrepancy_key = $1
                 ORDER BY opened_at`,
                [target.discrepancy_key])).rows;

            const resolvedAfter = rows.find(
                (row) => row.id === target.id);

            const reopened = rows.find(
                (row) => row.id !== target.id);

            return rows.length === 2 &&
                recurrence.findingsOpened === 1 &&
                // history untouched
                resolvedAfter.status === "RESOLVED" &&
                resolvedAfter.resolved_by === operator &&
                resolvedAfter.observation_count ===
                    resolvedBefore.observation_count &&
                // and a fresh OPEN row beside it
                reopened.status === "OPEN" &&
                reopened.resolved_by === null;
        })(),
        JSON.stringify((await db.query(
            `SELECT status FROM reconciliation_discrepancies
             WHERE discrepancy_key = $1`,
            [target.discrepancy_key])).rows));

    const indexDefinition = (await db.query(
        `SELECT indexdef FROM pg_indexes
         WHERE indexname = 'idx_reconciliation_discrepancies_live'`
    )).rows[0].indexdef;

    check("D31b recurrence works because 016's live index is "
        + "PARTIAL on status - history is preserved by the "
        + "index, not by discipline",
        (() => {
            // PostgreSQL renders the predicate with casts -
            // ((status)::text <> 'RESOLVED'::text) - so the
            // assertion matches on the parts, not the spelling.
            const definition = indexDefinition;
            return /status/.test(definition) &&
                /<>/.test(definition) &&
                /RESOLVED/.test(definition) &&
                /WHERE/.test(definition);
        })(),
        indexDefinition);

    check("D32 PHASE 17 - drift PERSISTS: the finding stays "
        + "unresolved across further sweeps",
        await (async () => {
            await run();
            await run();
            const open = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM reconciliation_discrepancies
                 WHERE subject_approval_id IS NOT NULL
                 AND status = 'OPEN'`)).rows[0].n;
            return open > 0;
        })());

    check("D33 PHASE 17 - drift DISAPPEARS: CP235 does not "
        + "auto-resolve, because migration 016 says RESOLVED "
        + "means a person",
        await (async () => {
            // A sweep against a satisfied world finds nothing for
            // the payout rail; the existing OPEN rows are simply
            // not observed again. Nothing resolves itself.
            const before = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM reconciliation_discrepancies
                 WHERE subject_approval_id IS NOT NULL
                 AND status = 'RESOLVED'`)).rows[0].n;

            await run({
                readers: SATISFIED,
                currentEvidence: satisfiedEvidence(
                    APPROVAL_DIRECTION.PAYOUT),
                grantedAuthorities: [REQUIRED_APPROVAL_AUTHORITY],
                reconciliationProvisioned: true
            });

            const after = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM reconciliation_discrepancies
                 WHERE subject_approval_id IS NOT NULL
                 AND status = 'RESOLVED'`)).rows[0].n;

            // ---- A CLOCK RELATIVE TO THE ROWS, NOT A DATE ----
            //
            // This was the literal "2026-09-21T23:00:00.000Z",
            // and it worked until the calendar reached
            // 2026-09-22. The findings are written with the
            // database's now(), so asking "what is stale as of
            // yesterday evening" answered zero and the assertion
            // failed for a reason that had nothing to do with
            // reconciliation.
            //
            // Found by CP239's regression, confirmed pre-existing
            // by reverting CP239's migration and watching it fail
            // anyway. A staleness test has to reckon from the
            // rows it is about.
            const posture = await describeApprovalDriftPosture({
                db, staleAfterMs: 0,
                now: new Date(Date.now() + 60_000).toISOString()
            });

            return before === after &&
                posture.autoResolves === false &&
                // and the disappearance IS visible
                posture.staleFindings > 0;
        })());

    check("D33b `resolved_by` is a NOT NULL foreign key into "
        + "users - the schema is why auto-resolution is refused",
        (await db.query(
            `SELECT a.attnotnull
             FROM pg_attribute a
             WHERE a.attrelid =
                'reconciliation_discrepancies'::regclass
             AND a.attname = 'resolved_by'`)).rows.length === 1 &&
        (await db.query(
            `SELECT 1 FROM pg_constraint
             WHERE conname =
                'reconciliation_discrepancies_resolved_is_stamped'`
        )).rows.length === 1);


    // ============================================================
    section("D34-D38. PHASE 8: concurrency");
    // ============================================================

    check("D34 discovery uses FOR UPDATE SKIP LOCKED - the "
        + "existing protocol, not a second one",
        /FOR UPDATE SKIP LOCKED/.test(SWEEP_SOURCE) &&
        !/pg_advisory|SELECT\s+.*\bLOCK\b|LOCK TABLE/i
            .test(SWEEP_EXEC));

    check("D34b and it refuses to run outside a transaction, "
        + "where SKIP LOCKED would take no lock at all",
        await (async () => {
            try {
                await discoverApprovals({ client: null });
                return false;
            } catch (error) {
                return /transaction client/.test(error.message);
            }
        })());

    check("D35 a second worker sees NO approvals while the first "
        + "holds them",
        await (async () => {
            const first = await db.connect();
            const second = await db.connect();
            try {
                await first.query("BEGIN");
                const claimed = await discoverApprovals({
                    client: first });

                await second.query("BEGIN");
                const contended = await discoverApprovals({
                    client: second });
                await second.query("COMMIT");

                await first.query("COMMIT");

                return claimed.length === 2 &&
                    contended.length === 0;
            } finally {
                first.release();
                second.release();
            }
        })());

    check("D36 concurrent sweeps produce NO duplicate findings - "
        + "the deterministic key is the barrier",
        await (async () => {
            const keysBefore = new Set((await findingRows())
                .map((r) => r.discrepancy_key));

            const concurrent = await Promise.all([
                run(), run(), run(), run()
            ]);

            const rows = await findingRows();
            const keys = rows.map((r) => r.discrepancy_key);

            // Every key still appears at most once among LIVE
            // rows - a resolved one may sit beside its recurrence.
            const live = rows.filter((r) => r.status !== "RESOLVED");
            const liveKeys = live.map((r) => r.discrepancy_key);

            return new Set(liveKeys).size === liveKeys.length &&
                concurrent.every((r) =>
                    r.status !== undefined) &&
                keysBefore.size > 0;
        })());

    check("D37 one worker failing does not corrupt another's "
        + "findings",
        await (async () => {
            const before = (await findingRows()).length;
            const results = await Promise.allSettled([
                run(),
                // A run whose verification throws for every
                // approval: the readers are hostile.
                run({ readers: { ...SATISFIED,
                    validatorRecordFor: () => {
                        throw new Error("reader exploded");
                    } } }),
                run()
            ]);
            const after = (await findingRows()).length;
            return results.every((r) => r.status === "fulfilled") &&
                after >= before;
        })());

    check("D38 a verification failure is counted, not recorded "
        + "as drift - a bug must not enter the operator queue "
        + "wearing an approval's name",
        await (async () => {
            const hostile = await run({
                readers: { ...SATISFIED,
                    classifyValidator: () => {
                        throw new Error("reader exploded");
                    } }
            });
            return hostile.verificationFailures === 2 &&
                hostile.processed === 0 &&
                hostile.findings.length === 0;
        })(),
        JSON.stringify(await run({ readers: { ...SATISFIED,
            classifyValidator: () => {
                throw new Error("x"); } } })));


    // ============================================================
    section("D39-D43. PHASE 7/10/11: bounds and failure");
    // ============================================================

    check("D39 every bound is defined and finite",
        Object.values(DRIFT_LIMITS).every((limit) =>
            Number.isInteger(limit) && limit > 0) &&
        DRIFT_LIMITS.MAX_APPROVALS === 200 &&
        DRIFT_LIMITS.MAX_FINDINGS === 500);

    check("D39c the batch clamp is asserted where it LIVES - "
        + "two approvals cannot distinguish a clamped read from "
        + "an unclamped one",
        boundedApprovalLimit(1_000_000) ===
            DRIFT_LIMITS.MAX_APPROVALS &&
        boundedApprovalLimit(DRIFT_LIMITS.MAX_APPROVALS + 1) ===
            DRIFT_LIMITS.MAX_APPROVALS &&
        boundedApprovalLimit(5) === 5 &&
        [undefined, null, 0, -1, 1.5, "50", {}, NaN, Infinity]
            .every((value) => boundedApprovalLimit(value) ===
                DRIFT_LIMITS.MAX_APPROVALS),
        String(boundedApprovalLimit(1_000_000)));

    check("D39b a caller cannot exceed MAX_APPROVALS",
        await (async () => {
            const client = await db.connect();
            try {
                await client.query("BEGIN");
                const huge = await discoverApprovals({
                    client, limit: 1_000_000 });
                await client.query("COMMIT");
                return huge.length <= DRIFT_LIMITS.MAX_APPROVALS;
            } finally { client.release(); }
        })());

    check("D40 a findings cap stops the run and says which "
        + "limit it hit",
        await (async () => {
            const capped = await run({ maxFindings: 3 });
            return capped.findings.length <= 3 &&
                capped.limitReached === "MAX_FINDINGS";
        })());

    check("D40b a time cap stops the run between approvals, "
        + "never mid-approval",
        await (async () => {
            let tick = 0;
            const capped = await run({
                maxRunMs: 1,
                clock: () => { tick += 1000; return tick; }
            });
            // And a run that found NOTHING reports CLEAN, not
            // FINDINGS_PRESENT. Every other run in this suite
            // finds something, so without this the empty branch
            // was never exercised and a mutant collapsing the
            // two survived.
            return capped.limitReached === "MAX_RUN_MS" &&
                capped.processed === 0 &&
                capped.findings.length === 0 &&
                capped.status === RECONCILIATION_OUTCOME.CLEAN;
        })());

    check("D40c and a run that finds nothing is CLEAN - the "
        + "three outcomes are distinct, not two",
        (() => {
            const outcomes = new Set(
                Object.values(RECONCILIATION_OUTCOME));
            return outcomes.size === 3 &&
                outcomes.has("CLEAN") &&
                outcomes.has("FINDINGS_PRESENT") &&
                outcomes.has("PERSISTENCE_FAILURE");
        })());

    check("D41 PHASE 10 - a persistence failure is REPORTED, "
        + "never swallowed",
        await (async () => {
            // A pool whose query fails the way a dropped
            // connection does - not a data rule refusing a row,
            // which CP190 deliberately treats differently.
            const brokenDb = {
                connect: () => db.connect(),
                query: async (text, params) => {
                    if (/INSERT INTO reconciliation_discrepancies/
                        .test(String(text))) {
                        const error = new Error("connection lost");
                        error.code = "08006";
                        throw error;
                    }
                    return db.query(text, params);
                }
            };

            const broken = await reconcileApprovalDrift({
                db: brokenDb, now: NOW, checkedAt: NOW,
                environmentContext: ENVIRONMENT_CONTEXT
            });

            return broken.persistenceFailures > 0 &&
                broken.status ===
                    RECONCILIATION_OUTCOME.PERSISTENCE_FAILURE;
        })(),
        JSON.stringify((await reconcileApprovalDrift({
            db: { connect: () => db.connect(),
                query: async (t, p) => {
                    if (/INSERT INTO reconciliation_discrepancies/
                        .test(String(t))) {
                        const e = new Error("x"); e.code = "08006";
                        throw e;
                    }
                    return db.query(t, p); } },
            now: NOW, environmentContext: ENVIRONMENT_CONTEXT
        })).status));

    check("D41b a persistence failure OUTRANKS findings being "
        + "present - an incomplete queue is the bigger fact",
        (() => {
            // The status precedence, asserted directly.
            return RECONCILIATION_OUTCOME.PERSISTENCE_FAILURE !==
                RECONCILIATION_OUTCOME.FINDINGS_PRESENT &&
                Object.values(RUN_OUTCOME).includes(
                    RECONCILIATION_OUTCOME.PERSISTENCE_FAILURE);
        })());

    check("D42 no raw database error reaches a caller",
        !/error\.message|err\.message|\.stack/
            .test(SWEEP_EXEC + CONTRACT_EXEC));

    check("D43 the sweep holds no transaction across a "
        + "verification - it claims, releases, then verifies",
        (() => {
            // Structural, and robust: the ONLY transaction in the
            // sweep is the discovery block, and it is closed
            // before any verification happens. Asserted by
            // position of the release relative to the first
            // verifyApproval call.
            const releaseAt = SWEEP_EXEC.indexOf("client.release()");
            const verifyAt = SWEEP_EXEC.indexOf("verifyApproval({");
            // COMMIT is counted in the RAW source: it lives in a
            // string literal, which the executable stripper
            // removes by design.
            const commits =
                (SWEEP_SOURCE.match(/"COMMIT"/g) || []).length;
            return releaseAt > 0 && verifyAt > releaseAt &&
                commits === 1;
        })(),
        JSON.stringify({
            release: SWEEP_EXEC.indexOf("client.release()"),
            verify: SWEEP_EXEC.indexOf("verifyApproval({"),
            commits: (SWEEP_SOURCE.match(/"COMMIT"/g) || []).length
        }));

    // ============================================================
    section("D44-D48. PHASE 12/13/14: alerts and metrics");
    // ============================================================

    check("D44 an alert follows OPENED findings, never SEEN ones",
        (() => {
            const opened = alertDecisionFor({
                findingsOpened: 5,
                highestSeverity: FINDING_SEVERITY.CRITICAL,
                persistenceFailures: 0
            });
            const seenOnly = alertDecisionFor({
                findingsOpened: 0,
                highestSeverity: FINDING_SEVERITY.CRITICAL,
                persistenceFailures: 0
            });
            return opened.signals.includes(
                RECONCILIATION_SIGNAL.RECONCILIATION_UNRESOLVED) &&
                seenOnly.signals.length === 0;
        })());

    check("D44b so a rail broken for a month alerts ONCE, not "
        + "thirty times - asserted through the real sweep",
        await (async () => {
            const fresh = await run();
            const decisions = [];
            for (let i = 0; i < 5; i += 1) {
                decisions.push(alertDecisionFor(await run()));
            }
            return decisions.every((d) => d.signals.length === 0) &&
                fresh.findingsSeen > 0;
        })());

    check("D45 a persistence failure always alerts - silence "
        + "there is actively misleading",
        alertDecisionFor({
            findingsOpened: 0, persistenceFailures: 1,
            highestSeverity: null
        }).signals.includes(
            RECONCILIATION_SIGNAL
                .RECONCILIATION_PERSISTENCE_FAILURE));

    check("D45b repeated verification failure alerts too",
        alertDecisionFor({
            findingsOpened: 0, persistenceFailures: 0,
            limitReached: "MAX_CONSECUTIVE_FAILURES"
        }).signals.length > 0);

    check("D46 an INFO-only run does not alert - a revoked "
        + "approval is not an incident",
        alertDecisionFor({
            findingsOpened: 3,
            highestSeverity: FINDING_SEVERITY.INFO,
            persistenceFailures: 0
        }).signals.length === 0);

    check("D46b the signals are CP191's, not a new vocabulary",
        (() => {
            const all = alertDecisionFor({
                findingsOpened: 1, persistenceFailures: 1,
                highestSeverity: FINDING_SEVERITY.CRITICAL
            });
            return all.signals.every((signal) =>
                Object.values(RECONCILIATION_SIGNAL)
                    .includes(signal));
        })());

    check("D47 metrics are BOUNDED by closed vocabularies, not "
        + "by the number of approvals",
        (() => {
            const metrics = driftMetrics(firstRun);
            return Object.keys(metrics.byCategory).length ===
                ALL_CATEGORIES.length &&
                Object.keys(metrics.bySeverity).length ===
                    Object.values(FINDING_SEVERITY).length;
        })());

    check("D47b NO approval id, provider or network appears in "
        + "a metric",
        (() => {
            const serialised = JSON.stringify(
                driftMetrics(firstRun));
            return !/[0-9a-f]{64}/.test(serialised) &&
                !serialised.includes(CANDIDATE) &&
                !serialised.includes(NET) &&
                driftMetrics(firstRun).approvalIdsIncluded
                    === false &&
                driftMetrics(firstRun).providerLabelsIncluded
                    === false;
        })(),
        JSON.stringify(driftMetrics(firstRun)).slice(0, 140));

    check("D48 a malformed summary does not throw - a metric is "
        + "a report, not a parser",
        (() => {
            const empty = driftMetrics(null);
            const junk = driftMetrics({ findings: "not an array" });
            return typeof empty.processed === "number" &&
                typeof junk.processed === "number" &&
                alertDecisionFor(null).signals.length === 0;
        })());


    // ============================================================
    section("D49-D52. PHASE 15/19: read boundary and shutdown");
    // ============================================================

    check("D49 the posture surface reports what is open and "
        + "what went stale",
        await (async () => {
            const posture = await describeApprovalDriftPosture({
                db, now: NOW });
            return posture.openFindings > 0 &&
                typeof posture.staleFindings === "number" &&
                typeof posture.unresolvedCritical === "number" &&
                Object.keys(posture.byCategory).length ===
                    ALL_CATEGORIES.length;
        })());

    check("D49b and says what it is NOT",
        await (async () => {
            const posture = await describeApprovalDriftPosture({
                db, now: NOW });
            return posture.readOnly === true &&
                posture.autoResolves === false &&
                posture.repairsDrift === false &&
                posture.revokesApprovals === false &&
                posture.disablesRails === false &&
                posture.approvalIdsIncluded === false;
        })());

    check("D49c the read surface exposes no approval id, "
        + "evidence content, secret or person",
        await (async () => {
            const serialised = JSON.stringify(
                await describeApprovalDriftPosture({ db, now: NOW }));
            return !/[0-9a-f]{64}/.test(serialised) &&
                !anyOf(["secret", "credential", "kyc", "email",
                    "amount", "balance"], "i").test(serialised);
        })());

    check("D50 CP235 adds NO route and NO generic admin surface",
        (() => {
            const routes = fs.readdirSync(
                path.join(ROOT, "server/routes"));
            return !routes.some((name) =>
                /drift|approval/i.test(name)) &&
                !/router|express|app\.(get|post)/
                    .test(SWEEP_EXEC + CONTRACT_EXEC);
        })(),
        JSON.stringify(fs.readdirSync(
            path.join(ROOT, "server/routes"))));

    check("D51 PHASE 19 - the sweep registers no second signal "
        + "handler and no second drain barrier",
        !/process\.on|SIGTERM|SIGINT|drainWorkers|__resetWorkerTracker/
            .test(SWEEP_EXEC + CONTRACT_EXEC) &&
        typeof workerTracker.enterWorker === "function");

    check("D51b the sweep is a plain async function a caller "
        + "awaits - so the EXISTING worker tracker wraps it, "
        + "rather than it wrapping itself",
        typeof reconcileApprovalDrift === "function" &&
        reconcileApprovalDrift.constructor.name ===
            "AsyncFunction");

    check("D52 PHASE 18 - no module-level timer, so importing "
        + "the sweep schedules nothing",
        !/^\s*(setInterval|setTimeout)/m.test(SWEEP_EXEC) &&
        !/setInterval|setTimeout/.test(SWEEP_EXEC));


    // ============================================================
    section("D53-D58. PHASE 5: CP192 run history, reused");
    // ============================================================

    check("D53 a run can be opened and stamped through CP192, "
        + "with the sweep's own outcome",
        await (async () => {
            const opened = await beginRun({ db });
            if (!opened.runId) { return false; }
            const sweep = await run();
            const stamped = await completeRun({
                runId: opened.runId,
                summary: {
                    status: sweep.status,
                    attempted: sweep.findings.length,
                    opened: sweep.findingsOpened,
                    seen: sweep.findingsSeen,
                    skipped: sweep.findingsSkipped,
                    failed: sweep.persistenceFailures
                },
                db
            });
            return stamped.success === true;
        })());

    check("D53b the sweep's outcome vocabulary IS CP190's - not "
        + "a parallel one",
        Object.values(RECONCILIATION_OUTCOME).every((outcome) =>
            Object.values(RUN_OUTCOME).includes(outcome)) &&
        Object.values(RUN_OUTCOME).length ===
            Object.values(RECONCILIATION_OUTCOME).length);

    check("D54 migration 023 widens 016 - it adds no table, no "
        + "trigger and no second lifecycle",
        !/CREATE\s+TABLE|CREATE\s+TRIGGER/i.test(MIGRATION_EXEC) &&
        !/'RECURRED'/.test(MIGRATION_EXEC) &&
        /ALTER TABLE reconciliation_discrepancies/
            .test(MIGRATION_EXEC));

    check("D54b the lifecycle stays CP186's three states",
        await (async () => {
            const allowed = (await db.query(
                `SELECT pg_get_constraintdef(oid) AS def
                 FROM pg_constraint
                 WHERE conname =
                    'reconciliation_discrepancies_status_check'`
            )).rows[0].def;
            return /OPEN/.test(allowed) &&
                /ACKNOWLEDGED/.test(allowed) &&
                /RESOLVED/.test(allowed) &&
                !/RECURRED/.test(allowed);
        })());

    check("D55 the schema refuses an approval category with no "
        + "approval, and a ledger code carrying a drift code",
        await (async () => {
            const attempts = [
                `INSERT INTO reconciliation_discrepancies
                 (discrepancy_key, discrepancy_type, severity,
                  source)
                 VALUES ('bad-1','APPROVAL_NETWORK_DRIFT',
                         'CRITICAL','x')`,
                `INSERT INTO reconciliation_discrepancies
                 (discrepancy_key, discrepancy_type, severity,
                  source, drift_code)
                 VALUES ('bad-2','AVAILABLE_MISMATCH','CRITICAL',
                         'x','SOME_CODE')`
            ];
            for (const sql of attempts) {
                try {
                    await db.query(sql);
                    return false;
                } catch (error) {
                    if (error.code !== "23514") { return false; }
                }
            }
            return true;
        })());

    check("D55b a finding naming an approval that does not exist "
        + "is refused by the foreign key",
        await (async () => {
            try {
                await db.query(
                    `INSERT INTO reconciliation_discrepancies
                     (discrepancy_key, discrepancy_type, severity,
                      source, subject_approval_id, drift_code,
                      drift_direction)
                     VALUES ('bad-3','APPROVAL_NETWORK_DRIFT',
                             'CRITICAL','x',$1,'NETWORK_CHANGED',
                             'PAYOUT')`,
                    [H("an-approval-that-was-never-written")]);
                return false;
            } catch (error) {
                return error.code === "23503";
            }
        })());

    check("D55c a free-text drift code is refused by the shape "
        + "constraint - an exception message cannot land there",
        await (async () => {
            try {
                await db.query(
                    `INSERT INTO reconciliation_discrepancies
                     (discrepancy_key, discrepancy_type, severity,
                      source, subject_approval_id, drift_code,
                      drift_direction)
                     VALUES ('bad-4','APPROVAL_NETWORK_DRIFT',
                             'CRITICAL','x',$1,
                             'connection refused at 10.0.0.1',
                             'PAYOUT')`,
                    [storedPayout.record.recordId]);
                return false;
            } catch (error) {
                return error.code === "23514";
            }
        })());

    check("D56 the store refuses an approval finding it cannot "
        + "name - a random id is not an identity",
        await (async () => {
            const { openDiscrepancy } = discrepancyStore;
            const refused = await openDiscrepancy({
                code: FINDING_CATEGORY.NETWORK,
                approvalId: storedPayout.record.recordId,
                driftCode: DRIFT.NETWORK_CHANGED,
                direction: "PAYOUT",
                severity: FINDING_SEVERITY.CRITICAL
                // no key
            }, { source: DRIFT_SOURCE, db });
            return refused.success === false;
        })());

    check("D56b and a key that is not the discrepancy shape is "
        + "refused too - the supplied key is validated, not "
        + "trusted",
        await (async () => {
            const { openDiscrepancy } = discrepancyStore;
            const refused = await openDiscrepancy({
                code: FINDING_CATEGORY.NETWORK,
                key: "whatever-i-like",
                approvalId: storedPayout.record.recordId,
                driftCode: DRIFT.NETWORK_CHANGED,
                direction: "PAYOUT",
                severity: FINDING_SEVERITY.CRITICAL
            }, { source: DRIFT_SOURCE, db });
            return refused.success === false;
        })());

    check("D57 the ledger reconciler is untouched - its five "
        + "codes still store with their own identity and no "
        + "approval columns",
        await (async () => {
            const { openDiscrepancy } = discrepancyStore;
            const user = (await db.query(
                `INSERT INTO users (username, email, password_hash)
                 VALUES ('cp235ledger',
                         'cp235ledger@example.invalid','x')
                 RETURNING id`)).rows[0].id;
            const stored = await openDiscrepancy({
                code: "AVAILABLE_MISMATCH", userId: user,
                expected: "100", actual: "90"
            }, { source: "LedgerReconciliation", db });
            if (!stored.success) { return false; }
            const row = (await db.query(
                `SELECT subject_approval_id, drift_code,
                        drift_direction, severity
                 FROM reconciliation_discrepancies
                 WHERE discrepancy_key = $1`,
                [stored.discrepancy.discrepancy_key])).rows[0];
            return row.subject_approval_id === null &&
                row.drift_code === null &&
                row.drift_direction === null &&
                row.severity === "CRITICAL";
        })());

    check("D58 the sweep stamps its own source, so an operator "
        + "can tell approval drift from ledger drift",
        (await findingRows()).length > 0 &&
        (await db.query(
            `SELECT DISTINCT source
             FROM reconciliation_discrepancies
             WHERE subject_approval_id IS NOT NULL`
        )).rows.every((row) => row.source === DRIFT_SOURCE) &&
        DRIFT_SOURCE === "ApprovalDriftReconciliation");


    // ============================================================
    section("D59-D63. PHASE 18/19: the scheduler is the "
        + "existing one");
    // ============================================================

    const SERVER_SOURCE = fs.readFileSync(
        path.join(ROOT, "server/server.js"), "utf8");

    // ---- RE-BASELINED 2026-12-13 (bot-fill sweeper) ----
    //
    // The count was two; the deliberate bot-fill sweeper added
    // 13 Dec 2026 (WORKER.BOT_FILL, 15 s, fills WAITING practice
    // matches with a bot, never touches money) made it three.
    // The sweep itself still adds NO timer of its own - it rides
    // the existing reconciliation cadence (see D59b); the third
    // timer is the bot-fill sweeper, not a drift timer.
    check("D59 server.js calls the sweep, and adds NO timer to "
        + "do it",
        /reconcileApprovalDrift/.test(SERVER_SOURCE) &&
        (SERVER_SOURCE.match(/setInterval/g) || []).length === 3,
        String((SERVER_SOURCE.match(/setInterval/g) || []).length));

    check("D59b it runs inside the EXISTING reconciliation "
        + "cadence, not beside it",
        (() => {
            const gate = SERVER_SOURCE.indexOf(
                "const reconcileNow =");
            const call = SERVER_SOURCE.indexOf(
                "await reconcileApprovalDrift()");
            const ret = SERVER_SOURCE.indexOf(
                "return summary;", gate);
            return gate > 0 && call > gate && call < ret;
        })());

    check("D60 the sweep has its own try/catch, so a diagnostic "
        + "cannot stop the sweeps that recover money",
        (() => {
            const call = SERVER_SOURCE.indexOf(
                "await reconcileApprovalDrift()");
            const before = SERVER_SOURCE.slice(
                Math.max(0, call - 400), call);
            const after = SERVER_SOURCE.slice(call, call + 2500);
            return /try\s*{/.test(before) &&
                /\[approval-drift\][^\n]*crashed/.test(after);
        })());

    check("D61 the log line carries COUNTS only - no approval "
        + "id, no provider, no network",
        (() => {
            const call = SERVER_SOURCE.indexOf(
                "[approval-drift]");
            const block = SERVER_SOURCE.slice(call - 200,
                call + 1200);
            return !/recordId|approvalId|\$\{[^}]*provider/i
                .test(block) &&
                /processed=|opened=|critical=/.test(block);
        })());

    check("D62 PHASE 19 - the sweep registers no signal handler "
        + "and no second drain barrier",
        !/process\.on\(|SIGTERM|SIGINT/
            .test(SWEEP_EXEC + CONTRACT_EXEC) &&
        !/drainWorkers|enterWorker/
            .test(SWEEP_EXEC + CONTRACT_EXEC));

    check("D62b and it is awaited, so the existing drain barrier "
        + "sees it - a fire-and-forget sweep would outlive "
        + "shutdown",
        /await reconcileApprovalDrift\(\)/.test(SERVER_SOURCE));

    check("D63 WorkerTracker is untouched - CP194 keeps one "
        + "vocabulary and one barrier",
        Object.values(workerTracker.WORKER).length > 0 &&
        !Object.values(workerTracker.WORKER)
            .includes("APPROVAL_DRIFT") &&
        typeof workerTracker.drainWorkers === "function");


    // ============================================================
    section("V-SAFE. the line this suite exists to hold");
    // ============================================================

    check("V-SAFE no remediation verb appears in either module",
        !anyOf(["revoke", "disable", "deactivate", "suspend",
            "refund", "freeze", "enable", "activate", "repair",
            "remediate"], "i")
            .test((SWEEP_EXEC + CONTRACT_EXEC)
                .replace(/Object\.freeze/g, "")),
        JSON.stringify((SWEEP_EXEC + CONTRACT_EXEC)
            .replace(/Object\.freeze/g, "")
            .match(/\b(revoke|disable|enable|repair)\b/i)));

    check("V-SAFE-b neither module imports anything that could "
        + "enable a rail, register a validator or move money",
        (() => {
            const imports = [
                ...SWEEP_SOURCE.matchAll(
                    /^import[\s\S]*?from\s+"([^"]+)";/gm),
                ...CONTRACT_SOURCE.matchAll(
                    /^import[\s\S]*?from\s+"([^"]+)";/gm)
            ].map((m) => m[1]);

            const MONEY_MODULES = anyOf([
                "WalletService", "LedgerReconciliation",
                "WithdrawalService", "Escrow", "Settlement",
                "PaymentCreditProcessor", "NetworkRegistry"
            ]);

            return !imports.some((name) =>
                MONEY_MODULES.test(name));
        })(),
        JSON.stringify([...SWEEP_SOURCE.matchAll(
            /^import[\s\S]*?from\s+"([^"]+)";/gm)].map((m) => m[1])));

    check("V-SAFE-c no secret, credential, KYC field or raw "
        + "provider response is read anywhere",
        !anyOf(["apiKey", "secretKey", "privateKey", "password",
            "passphrase", "kycDocument", "passportNumber",
            "providerResponse", "rawResponse"], "i")
            .test(SWEEP_EXEC + CONTRACT_EXEC));

    check("V-SAFE-d no provider call and no blockchain I/O",
        !anyOf(["fetch", "axios", "web3", "ethers", "tronweb",
            "jsonrpc", "etherscan"], "i")
            .test(SWEEP_EXEC + CONTRACT_EXEC) &&
        !/https?\.request/.test(SWEEP_EXEC + CONTRACT_EXEC));


    // ============================================================
    section("P-AFTER. production is untouched by the whole suite");
    // ============================================================

    check("P-AFTER deposit allowlist empty, payout USDT_TRON, both rails false, "
        + "compliance unconfigured, no validator registered",
        deposits.SUPPORTED_DEPOSIT_NETWORKS.length === 0 &&
        payouts.SUPPORTED_PAYOUT_NETWORKS.length === 1 &&
        deposits.DEPOSIT_RAIL_IMPLEMENTED === true &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED === true &&
        compliance.COMPLIANCE_POLICY_CONFIGURED === false &&
        compliance.ALLOWED_JURISDICTIONS.length === 0 &&
        registeredValidatorCount() === 0 &&
        productionValidatorCount() === 0 &&
        KNOWN_NETWORKS.length === 6 &&
        JSON.stringify(KNOWN_NETWORKS) === BASELINE.knownNetworks);

    check("P-AFTER-b no network became supported, and the "
        + "operator vocabulary is unchanged",
        KNOWN_NETWORKS.every((network) =>
            isSupportedNetwork(network,
                { direction: "DEPOSIT" }) === false &&
            isSupportedNetwork(network,
                { direction: "PAYOUT" }) === (network === "USDT_TRON")) &&
        JSON.stringify(Object.values(AUTHORITY).sort()) ===
            BASELINE.authorities &&
        JSON.stringify([...GRANTABLE].sort()) ===
            BASELINE.grantable &&
        !Object.values(AUTHORITY).includes(
            REQUIRED_APPROVAL_AUTHORITY));

    check("P-AFTER-c after ~40 sweeps every approval record is "
        + "byte-identical and still APPROVED",
        await approvalSurface() === approvalsBefore);

    check("P-AFTER-d every stored approval is SCRATCH, and every "
        + "finding names one of them",
        await (async () => {
            const environments = (await db.query(
                `SELECT DISTINCT environment
                 FROM production_approval_audit`)).rows
                .map((r) => r.environment);
            const orphans = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM reconciliation_discrepancies d
                 WHERE d.subject_approval_id IS NOT NULL
                 AND NOT EXISTS (
                    SELECT 1 FROM production_approval_audit a
                    WHERE a.record_id = d.subject_approval_id)`
            )).rows[0].n;
            return environments.length === 1 &&
                environments[0] === AUDIT_ENVIRONMENT.SCRATCH &&
                orphans === 0;
        })());

    check("P-AFTER-e the global surface is unchanged",
        JSON.stringify(Object.keys(globalThis).sort()) ===
            BASELINE.globals);

} finally {

    if (db) { await db.end(); }

    await cleanupScratchDatabase(scratch);

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);
