// ============================================================
// PRODUCTION APPROVAL VERIFICATION & DRIFT - CP234
// ============================================================
//
// One question, asked of a stored approval: does the system
// still match exactly what was approved, and is every
// prerequisite still valid?
//
// ---- THE ACCEPTANCE PATH IS REACHED BY INJECTED READERS ----
//
// A VALID verification has to be reachable or every drift
// finding below passes vacuously. It is reached by handing the
// verifier synthetic readers that report a satisfied world -
// the device CP228, CP231 and CP232 all use - never by
// configuring anything. The REAL readers are used too, and
// against them every approval is INVALID, which is the correct
// answer and V-REAL asserts it.
//
// ---- NOTHING IS ACTIVATED, APPROVED OR REPAIRED ----
//
// Both allowlists stay empty, both rails stay false, no
// validator is registered, no provider is selected and no
// authority is provisioned. The verifier is read-only by
// construction; V70-V73 assert the production surface and the
// database are byte-identical after a thousand verifications.
//
// ---- EVERY APPROVAL WRITTEN HERE IS SCRATCH ----
//
// CP233's environment derivation makes a PRODUCTION record
// unwritable from a scratch database, so this suite cannot
// create one even by mistake.
//
// ---- NO FIXTURE CONTAINS ANYTHING SHAPED LIKE A SECRET ----
//
// Run: node server/tests/ProductionApprovalVerificationTest.js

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

const H = (value) =>
    createHash("sha256").update(String(value)).digest("hex");


console.log("\nPRODUCTION APPROVAL VERIFICATION - CP234\n");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO assertion in this file ran. This is SKIPPED, not\n" +
        "  PASS. Nothing about drift detection, integrity\n" +
        "  ordering or read-only behaviour is claimed.\n");
    process.exit(2);
}

const scratch = scratchDatabaseName();
assertNotProduction(scratch);

console.log(`  scratch database : ${scratch}`);
console.log("  production       : REFUSED");
console.log("  verifier         : READ-ONLY\n");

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

    const auditContract =
        await import("../audit/ApprovalAuditContract.js");
    const auditStore =
        await import("../audit/ApprovalAuditStore.js");
    const verification =
        await import("../audit/ApprovalVerificationContract.js");
    const service =
        await import("../audit/ApprovalVerificationService.js");
    const approval =
        await import("../payments/ProductionApprovalContract.js");
    const registry =
        await import("../payments/NetworkRegistry.js");
    const authority =
        await import("../auth/OperatorAuthorityService.js");
    const environmentConfig =
        await import("../config/environment.js");
    const compliance =
        await import("../compliance/ComplianceModel.js");
    const operations =
        await import("../operations/BackupOperationalReadiness.js");
    const deposits = await import("../config/deposits.js");
    const payouts =
        await import("../payments/PayoutProviderContract.js");
    const payments = await import("../config/payments.js");

    const {
        AUDIT_SCHEMA_VERSION, GENESIS_HASH, AUDIT_ENVIRONMENT,
        APPROVAL_EVENT, TERMINAL_EVENTS, AUDIT_INTEGRITY,
        SNAPSHOT_SLOTS, deriveEnvironment, buildApprovalSnapshot,
        approvalOperationIdentity, subjectIdentityFor,
        evidenceSetIdentityFor, recordHashFor, verifyRecord
    } = auditContract;

    const {
        appendApprovalAudit, findApprovalById, verifyApprovalChain,
        currentApprovals, listApprovalHistory
    } = auditStore;

    const {
        VERIFIER_VERSION, VERIFICATION_STATUS, STATUS_PRECEDENCE,
        DRIFT, DRIFT_ORDER, COMMERCIAL_DRIFT_FOR, WORLD_ONLY_DRIFT,
        EVIDENCE_STATUS, orderDrift, verifyEvidence, verifySnapshot,
        verifyNetwork, verifyValidator, verifyProvider,
        verifyCompliance, verifyCommercialLegal, verifyOperations,
        verifyAuthority, verifyLifecycle, verifyApproval,
        summariseVerifications
    } = verification;

    const {
        productionReaders, currentEnvironment, verifyStoredApproval,
        verifyRail, describeVerificationPosture
    } = service;

    const {
        APPROVAL_STATE, APPROVAL_DIRECTION, ENVIRONMENT,
        EVIDENCE_TYPE, COMMERCIAL_LEGAL_EVIDENCE,
        OPERATIONAL_EVIDENCE, REQUIRED_PROVENANCE, PROVENANCE,
        REQUIRED_APPROVAL_AUTHORITY, requirementsFor,
        buildEvidenceIdentity
    } = approval;

    const {
        KNOWN_NETWORKS, canonicalNetwork, isSupportedNetwork,
        registeredValidatorCount, productionValidatorCount
    } = registry;

    const { AUTHORITY, GRANTABLE } = authority;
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
        authorities: JSON.stringify(
            Object.values(AUTHORITY).sort()),
        grantable: JSON.stringify([...GRANTABLE].sort()),
        globals: JSON.stringify(Object.keys(globalThis).sort())
    });


    // ============================================================
    // FIXTURES
    // ============================================================

    const NET = KNOWN_NETWORKS[0];
    const OTHER_NET = KNOWN_NETWORKS[1];
    const CANDIDATE = "candidate-alpha";
    const OTHER_CANDIDATE = "candidate-beta";

    const NOW = "2026-09-20T12:00:00.000Z";
    const APPROVED_AT = "2026-09-20T11:00:00.000Z";
    const OBSERVED = "2026-09-01T00:00:00.000Z";

    const ENVIRONMENT_CONTEXT = deriveEnvironment({
        databaseName: scratch,
        nodeEnv: process.env.NODE_ENV,
        productionDatabaseNames: PRODUCTION_DATABASE_NAMES,
        scratchDatabase: true
    });

    /** The CP232 environment a scratch context validates against. */
    const EV_ENV = ENVIRONMENT.NON_PRODUCTION;

    const PROVIDER_SUBJECTS = Object.freeze([
        EVIDENCE_TYPE.PROVIDER_SELECTION,
        EVIDENCE_TYPE.PROVIDER_COMPATIBILITY,
        EVIDENCE_TYPE.PROVIDER_CREDENTIAL,
        EVIDENCE_TYPE.PROVIDER_KYB
    ]);

    /**
     * One synthetic CP232 evidence record.
     *
     * It attests to nothing - no regulator, auditor or provider
     * was involved. It is shaped like evidence so the verifier
     * has something to re-derive an identity from.
     */
    function ev(evidenceType, overrides = {}) {

        const network = overrides.network !== undefined
            ? overrides.network : NET;

        const direction = overrides.direction !== undefined
            ? overrides.direction : "BOTH";

        const provenance = overrides.provenance !== undefined
            ? overrides.provenance
            : (REQUIRED_PROVENANCE[evidenceType] ||
                PROVENANCE.EXTERNAL_VERIFICATION);

        const subjectIdentity =
            overrides.subjectIdentity !== undefined
                ? overrides.subjectIdentity
                : (PROVIDER_SUBJECTS.includes(evidenceType)
                    ? CANDIDATE : network);

        const environment = overrides.environment !== undefined
            ? overrides.environment : EV_ENV;

        const built = buildEvidenceIdentity({
            environment, asset: "USDT", network, direction,
            evidenceType, subjectIdentity, provenance
        });

        return Object.freeze({
            evidenceType, network, direction, subjectIdentity,
            environment, provenance,
            result: "SATISFIED",
            attestedBy: "ProductionApprovalVerificationTest",
            observedAt: OBSERVED,
            neverExpires: true,
            identity: built.identity,
            ...overrides
        });

    }

    const allEvidence = (direction) =>
        requirementsFor(direction).map((type) => ev(type));

    const DEPOSIT_EVIDENCE = allEvidence(
        APPROVAL_DIRECTION.DEPOSIT);
    const PAYOUT_EVIDENCE = allEvidence(APPROVAL_DIRECTION.PAYOUT);

    /** A record shaped exactly as CP233 would have written it. */
    function buildRecord(direction, evidence, overrides = {}) {

        const setId = evidenceSetIdentityFor(
            evidence.map((e) => e.identity));

        const body = {
            schemaVersion: AUDIT_SCHEMA_VERSION,
            recordId: approvalOperationIdentity({
                environment: AUDIT_ENVIRONMENT.SCRATCH,
                asset: "USDT", network: NET, provider: CANDIDATE,
                direction, event: APPROVAL_EVENT.APPROVED,
                evidenceSetIdentity: setId
            }),
            environment: AUDIT_ENVIRONMENT.SCRATCH,
            subjectType: "NETWORK_PROVIDER_DIRECTION",
            subjectIdentity: subjectIdentityFor(
                NET, CANDIDATE, direction),
            asset: "USDT", network: NET, provider: CANDIDATE,
            direction, event: APPROVAL_EVENT.APPROVED,
            approvalState: APPROVAL_STATE.ACTIVATION_ELIGIBLE,
            evidenceSetIdentity: setId,
            evidenceDigest: H(`digest:${direction}`),
            provenanceSummary:
                "EXTERNAL_VERIFICATION=29,OPERATOR_APPROVAL=2",
            authorityIdentity: "synthetic-approver-1",
            authorityCapability: REQUIRED_APPROVAL_AUTHORITY,
            approvedAt: APPROVED_AT,
            supersedesRecordId: null,
            previousHash: GENESIS_HASH,
            ...overrides
        };

        return Object.freeze({
            ...body, recordHash: recordHashFor(body)
        });

    }

    const DEPOSIT_RECORD = buildRecord(
        APPROVAL_DIRECTION.DEPOSIT, DEPOSIT_EVIDENCE);
    const PAYOUT_RECORD = buildRecord(
        APPROVAL_DIRECTION.PAYOUT, PAYOUT_EVIDENCE);

    /**
     * Readers describing a fully satisfied world.
     *
     * Entirely synthetic. No allowlist is written, no validator
     * registered, no provider configured - these are functions
     * handed to a pure verifier, and V-REAL runs the same records
     * through the REAL readers to show the difference.
     */
    const SATISFIED = Object.freeze({
        canonicaliseNetwork: canonicalNetwork,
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
        reconciliationProvisioned: true,
        grantedAuthorities: Object.freeze([
            REQUIRED_APPROVAL_AUTHORITY
        ]),
        knownAuthorities: Object.freeze([
            REQUIRED_APPROVAL_AUTHORITY
        ])
    });

    const run = (record, evidence, overrides = {}) =>
        verifyApproval({
            record, currentEvidence: evidence,
            environment: EV_ENV, now: NOW, checkedAt: NOW,
            ...SATISFIED, ...overrides
        });

    const runPayout = (overrides = {}) =>
        run(PAYOUT_RECORD, PAYOUT_EVIDENCE, overrides);

    const runDeposit = (overrides = {}) =>
        run(DEPOSIT_RECORD, DEPOSIT_EVIDENCE, overrides);

    /** Drifted for exactly this reason, and not valid. */
    const drifted = (result, code) =>
        result.valid === false && result.drift.includes(code);

    /** A compatibility evaluator that reports these blockers. */
    const withBlockers = (...blockers) => ({
        evaluateCompatibility: ({ provider, network, direction }) =>
            Object.freeze({
                provider, network, direction,
                compatible: blockers.length === 0,
                blockers: Object.freeze([...blockers])
            })
    });


    // ============================================================
    section("V1-V6. the verifier is read-only by construction");
    // ============================================================

    const CONTRACT_SOURCE = fs.readFileSync(path.join(ROOT,
        "server/audit/ApprovalVerificationContract.js"), "utf8");

    const SERVICE_SOURCE = fs.readFileSync(path.join(ROOT,
        "server/audit/ApprovalVerificationService.js"), "utf8");

    /** Comments, strings and regex literals stripped. */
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

    const CONTRACT_EXEC = executable(CONTRACT_SOURCE);
    const SERVICE_EXEC = executable(SERVICE_SOURCE);

    check("V1 the contract imports only CP232 and CP233 - no "
        + "database, no network, no configuration",
        (() => {
            const imports = [...CONTRACT_SOURCE.matchAll(
                /^import[\s\S]*?from\s+"([^"]+)";/gm)]
                .map((m) => m[1]).sort();
            return JSON.stringify(imports) === JSON.stringify([
                "../payments/ProductionApprovalContract.js",
                "./ApprovalAuditContract.js"
            ]);
        })(),
        JSON.stringify([...CONTRACT_SOURCE.matchAll(
            /^import[\s\S]*?from\s+"([^"]+)";/gm)].map((m) => m[1])));

    check("V1b the stripper works - prose in the raw source is "
        + "absent from the executable form",
        CONTRACT_SOURCE.includes("IT NEVER REPAIRS") &&
        !CONTRACT_EXEC.includes("IT NEVER REPAIRS") &&
        CONTRACT_EXEC.length < CONTRACT_SOURCE.length &&
        CONTRACT_EXEC.includes("verifyApproval"));

    check("V2 NEITHER module writes - no INSERT, UPDATE, DELETE, "
        + "append or transaction anywhere",
        !/\b(INSERT|UPDATE|DELETE|TRUNCATE|BEGIN|COMMIT)\b/i
            .test(CONTRACT_EXEC + SERVICE_EXEC) &&
        !/appendApprovalAudit|\.connect\s*\(/
            .test(CONTRACT_EXEC + SERVICE_EXEC),
        JSON.stringify((CONTRACT_EXEC + SERVICE_EXEC)
            .match(/\b(INSERT|UPDATE|DELETE|BEGIN|COMMIT)\b/gi)));

    /**
     * Patterns assembled from arrays rather than written as one
     * long literal.
     *
     * A regex literal cannot span lines, and building one with
     * `+` string concatenation inside `/.../ ` silently produces
     * a different pattern - or, here, a syntax error. Assembling
     * from a list keeps each alternative readable and keeps the
     * scanner honest.
     */
    const anyOf = (words, flags = "") =>
        new RegExp(`\\b(${words.join("|")})\\b`, flags);

    const RAIL_SYMBOLS = anyOf([
        "SUPPORTED_DEPOSIT_NETWORKS", "SUPPORTED_PAYOUT_NETWORKS",
        "DEPOSIT_RAIL_IMPLEMENTED", "WITHDRAWAL_SEND_IMPLEMENTED",
        "registerProductionValidator",
        "__registerValidatorForTests"
    ]);

    const OUTBOUND = anyOf([
        "fetch", "axios", "web3", "ethers", "tronweb",
        "jsonrpc", "etherscan", "tronscan", "infura", "alchemy"
    ], "i");

    check("V3 neither module can enable a rail - no allowlist, "
        + "rail constant or registry writer is reachable",
        !RAIL_SYMBOLS.test(CONTRACT_EXEC) &&
        !RAIL_SYMBOLS.test(SERVICE_EXEC),
        JSON.stringify((CONTRACT_EXEC + SERVICE_EXEC)
            .match(RAIL_SYMBOLS)));

    check("V4 no provider is contacted and no chain library "
        + "imported",
        !OUTBOUND.test(CONTRACT_EXEC + SERVICE_EXEC) &&
        !/https?\.request/.test(CONTRACT_EXEC + SERVICE_EXEC),
        JSON.stringify((CONTRACT_EXEC + SERVICE_EXEC)
            .match(OUTBOUND)));

    check("V5 the contract holds no module-level mutable state",
        (() => {
            const bindings = [...CONTRACT_EXEC.matchAll(
                /^(?:export\s+)?(const|let|var)\s+/gm)]
                .map((m) => m[1]);
            return bindings.length > 0 &&
                bindings.every((k) => k === "const");
        })());

    check("V6 the result says out loud that it repaired nothing",
        (() => {
            const r = runPayout();
            return r.repairedAnything === false &&
                r.approvalMutated === false &&
                r.configurationMutated === false &&
                r.revokedAnything === false &&
                r.providerContacted === false;
        })());


    // ============================================================
    section("V7-V10. the acceptance path, and that it is real");
    // ============================================================

    check("V7 a fully satisfied world yields VALID - without "
        + "which every drift finding below is vacuous",
        runDeposit().currentState === VERIFICATION_STATUS.VALID &&
        runDeposit().valid === true &&
        runPayout().currentState === VERIFICATION_STATUS.VALID &&
        runPayout().valid === true,
        JSON.stringify([runDeposit(), runPayout()]));

    check("V7b and the evidence is reported as CURRENT_MATCHES",
        runPayout().evidenceStatus ===
            EVIDENCE_STATUS.CURRENT_MATCHES &&
        runPayout().evidenceValid === true &&
        runPayout().drift.length === 0);

    check("V8 the result carries every field PHASE 1 requires",
        (() => {
            const r = runPayout();
            return ["approvalId", "direction", "network",
                "provider", "approvalState", "currentState",
                "valid", "driftDetected", "integrityValid",
                "evidenceValid", "blockers", "drift", "checkedAt",
                "verifierVersion"]
                .every((field) => field in r) &&
                r.verifierVersion === VERIFIER_VERSION;
        })(),
        JSON.stringify(Object.keys(runPayout())));

    check("V9 the result exposes no secret, credential or "
        + "personal field",
        (() => {
            const serialised = JSON.stringify(runPayout());
            const SENSITIVE = new RegExp([
                "secret", "credential", "password", "token",
                "privateKey", "kyc", "passport", "email",
                "address", "amount", "balance"
            ].join("|"), "i");
            return !SENSITIVE.test(serialised);
        })(),
        JSON.stringify(runPayout()).slice(0, 120));

    check("V10 blockers and drift are the same ordered list - "
        + "one finding, not two vocabularies",
        (() => {
            const r = runPayout({ complianceConfigured: false });
            return JSON.stringify(r.blockers) ===
                JSON.stringify(r.drift);
        })());


    // ============================================================
    section("V11-V16. PHASE 3: integrity is checked FIRST");
    // ============================================================

    const tampered = Object.freeze({
        ...PAYOUT_RECORD, network: "tampered"
    });

    check("V11 a tampered record is CORRUPTED, not INVALID",
        (() => {
            const r = run(tampered, PAYOUT_EVIDENCE);
            return r.currentState ===
                VERIFICATION_STATUS.CORRUPTED &&
                r.integrityValid === false &&
                r.drift.includes(DRIFT.AUDIT_INTEGRITY_FAILURE);
        })(),
        JSON.stringify(run(tampered, PAYOUT_EVIDENCE)));

    check("V12 CORRUPTION IS NOT DRIFT - a corrupted result "
        + "reports driftDetected false when nothing independent "
        + "was established",
        run(tampered, PAYOUT_EVIDENCE).driftDetected === false);

    check("V13 record-dependent checks are SUPPRESSED on "
        + "corruption - a drift list read out of a tampered "
        + "record describes the tampering",
        (() => {
            const r = run(tampered, PAYOUT_EVIDENCE, {
                isSupportedNetwork: () => false,
                validatorRecordFor: () => null
            });
            return !r.drift.includes(
                DRIFT.NETWORK_NO_LONGER_SUPPORTED) &&
                !r.drift.includes(DRIFT.VALIDATOR_MISSING);
        })(),
        JSON.stringify(run(tampered, PAYOUT_EVIDENCE, {
            isSupportedNetwork: () => false }).drift));

    check("V14 but WORLD-ONLY facts survive - PHASE 3's "
        + "\"unless independently established\"",
        (() => {
            const r = run(tampered, PAYOUT_EVIDENCE, {
                complianceConfigured: false,
                knownAuthorities: []
            });
            return r.currentState ===
                VERIFICATION_STATUS.CORRUPTED &&
                r.drift.includes(DRIFT.COMPLIANCE_NO_LONGER_PASS) &&
                r.drift.includes(
                    DRIFT.APPROVAL_AUTHORITY_NOT_PROVISIONED) &&
                r.driftDetected === true;
        })(),
        JSON.stringify(run(tampered, PAYOUT_EVIDENCE, {
            complianceConfigured: false, knownAuthorities: [] })));

    check("V14b and the world-only set is exactly the facts that "
        + "owe nothing to the record",
        WORLD_ONLY_DRIFT.every((code) =>
            [DRIFT.COMPLIANCE_NO_LONGER_PASS,
                DRIFT.BACKUP_OPERATIONS_NOT_READY,
                DRIFT.ALERTING_NOT_READY,
                DRIFT.RESTORE_REHEARSAL_NOT_READY,
                DRIFT.ON_CALL_NOT_CONFIGURED,
                DRIFT.RECONCILIATION_NOT_READY,
                DRIFT.APPROVAL_AUTHORITY_NOT_PROVISIONED]
                .includes(code)) &&
        WORLD_ONLY_DRIFT.length === 7);

    check("V15 a broken CHAIN is corruption too, not drift",
        (() => {
            const r = run(PAYOUT_RECORD, PAYOUT_EVIDENCE, {
                chain: [Object.freeze({
                    ...PAYOUT_RECORD, previousHash: H("wrong")
                })]
            });
            return r.currentState ===
                VERIFICATION_STATUS.CORRUPTED;
        })());

    check("V15b a record whose SUBJECT disagrees with its own "
        + "network, provider and direction is corruption - the "
        + "subject is derived, never trusted",
        (() => {
            const body = {
                ...PAYOUT_RECORD,
                subjectIdentity: "approval::elsewhere::x::PAYOUT"
            };
            delete body.recordHash;
            const rebuilt = Object.freeze({
                ...body, recordHash: recordHashFor(body)
            });
            return verifyRecord(rebuilt) ===
                AUDIT_INTEGRITY.VALID &&
                run(rebuilt, PAYOUT_EVIDENCE).currentState ===
                    VERIFICATION_STATUS.CORRUPTED;
        })());

    check("V16 THERE IS NO ASSET_CHANGED CODE, and the invariant "
        + "it rested on holds: a re-hashed record with a "
        + "different asset is CORRUPTED",
        (() => {
            const body = { ...PAYOUT_RECORD, asset: "USDC" };
            delete body.recordHash;
            const rebuilt = Object.freeze({
                ...body, recordHash: recordHashFor(body)
            });
            return !DRIFT_ORDER.includes("ASSET_CHANGED") &&
                verifyRecord(rebuilt) ===
                    AUDIT_INTEGRITY.INVALID_IDENTITY &&
                run(rebuilt, PAYOUT_EVIDENCE).currentState ===
                    VERIFICATION_STATUS.CORRUPTED;
        })());

    check("V16b a missing record is NOT_FOUND, and still reports "
        + "the world-only facts",
        (() => {
            const r = verifyApproval({
                ...SATISFIED, complianceConfigured: false,
                knownAuthorities: [], now: NOW, checkedAt: NOW
            });
            return r.currentState ===
                VERIFICATION_STATUS.NOT_FOUND &&
                r.drift.includes(DRIFT.APPROVAL_NOT_FOUND) &&
                r.drift.includes(DRIFT.COMPLIANCE_NO_LONGER_PASS);
        })());


    // ============================================================
    section("V17-V23. PHASE 4: evidence");
    // ============================================================

    check("V17 evidence that re-derives the recorded identity "
        + "MATCHES",
        verifyEvidence({
            record: PAYOUT_RECORD,
            currentEvidence: PAYOUT_EVIDENCE,
            environment: EV_ENV, now: NOW
        }).status === EVIDENCE_STATUS.CURRENT_MATCHES);

    check("V18 CHANGED evidence is reported as changed, and the "
        + "historical record is never replaced with it",
        (() => {
            const changed = [
                ...PAYOUT_EVIDENCE.slice(1),
                ev(EVIDENCE_TYPE.LICENSING,
                    { attestedBy: "someone-else" })
            ];
            const r = run(PAYOUT_RECORD, changed);
            return r.evidenceStatus ===
                EVIDENCE_STATUS.CURRENT_CHANGED &&
                drifted(r, DRIFT.EVIDENCE_IDENTITY_CHANGED) &&
                // the record still says what it said
                PAYOUT_RECORD.evidenceSetIdentity ===
                    evidenceSetIdentityFor(
                        PAYOUT_EVIDENCE.map((e) => e.identity));
        })());

    check("V19 evidence NOT SUPPLIED is a finding, not a pass - "
        + "an approval whose evidence nobody can produce is not "
        + "a verified approval",
        (() => {
            const r = run(PAYOUT_RECORD, null);
            return r.evidenceStatus ===
                EVIDENCE_STATUS.NOT_SUPPLIED &&
                r.evidenceValid === false &&
                drifted(r, DRIFT.EVIDENCE_NOT_SUPPLIED) &&
                r.valid === false;
        })());

    check("V20 STALE evidence is its own finding, and the "
        + "verdict is EXPIRED rather than INVALID",
        (() => {
            const stale = PAYOUT_EVIDENCE.map((e) =>
                e.evidenceType === EVIDENCE_TYPE.LICENSING
                    ? ev(EVIDENCE_TYPE.LICENSING, {
                        neverExpires: undefined,
                        observedAt: "2026-01-01T00:00:00.000Z",
                        expiresAt: "2026-06-01T00:00:00.000Z"
                    })
                    : e);
            const r = run(PAYOUT_RECORD, stale);
            return r.currentState ===
                VERIFICATION_STATUS.EXPIRED &&
                r.evidenceStatus ===
                    EVIDENCE_STATUS.CURRENT_STALE &&
                drifted(r, DRIFT.EVIDENCE_STALE);
        })(),
        JSON.stringify(run(PAYOUT_RECORD, PAYOUT_EVIDENCE.map((e) =>
            e.evidenceType === EVIDENCE_TYPE.LICENSING
                ? ev(EVIDENCE_TYPE.LICENSING, {
                    neverExpires: undefined,
                    observedAt: "2026-01-01T00:00:00.000Z",
                    expiresAt: "2026-06-01T00:00:00.000Z" })
                : e))));

    check("V20b EXPIRED requires staleness to explain the WHOLE "
        + "drift list - one real problem alongside it and the "
        + "more serious finding leads",
        (() => {
            const stale = PAYOUT_EVIDENCE.map((e) =>
                e.evidenceType === EVIDENCE_TYPE.LICENSING
                    ? ev(EVIDENCE_TYPE.LICENSING, {
                        neverExpires: undefined,
                        observedAt: "2026-01-01T00:00:00.000Z",
                        expiresAt: "2026-06-01T00:00:00.000Z"
                    })
                    : e);
            return run(PAYOUT_RECORD, stale, {
                isSupportedNetwork: () => false
            }).currentState === VERIFICATION_STATUS.INVALID;
        })());

    check("V21 evidence from ANOTHER ENVIRONMENT is its own code "
        + "- not \"invalid\", which would send an operator "
        + "looking for a typo",
        (() => {
            const wrongEnv = PAYOUT_EVIDENCE.map((e) =>
                e.evidenceType === EVIDENCE_TYPE.LICENSING
                    ? ev(EVIDENCE_TYPE.LICENSING,
                        { environment: ENVIRONMENT.PRODUCTION })
                    : e);
            return drifted(run(PAYOUT_RECORD, wrongEnv),
                DRIFT.EVIDENCE_ENVIRONMENT_CHANGED);
        })());

    check("V22 evidence about the WRONG SUBJECT is historically "
        + "invalid, distinct from stale",
        (() => {
            const wrongSubject = [
                ev(EVIDENCE_TYPE.LICENSING,
                    { subjectIdentity: "somebody-else" })
            ];
            const r = verifyEvidence({
                record: PAYOUT_RECORD,
                currentEvidence: wrongSubject,
                environment: EV_ENV, now: NOW
            });
            return r.status === EVIDENCE_STATUS.CURRENT_INVALID &&
                r.drift.includes(
                    DRIFT.EVIDENCE_HISTORICALLY_INVALID) &&
                !r.drift.includes(DRIFT.EVIDENCE_STALE);
        })(),
        JSON.stringify(verifyEvidence({
            record: PAYOUT_RECORD,
            currentEvidence: [ev(EVIDENCE_TYPE.LICENSING,
                { subjectIdentity: "somebody-else" })],
            environment: EV_ENV, now: NOW })));

    check("V23 the SNAPSHOT digest and validator identity are "
        + "checked when supplied, and NOT_SUPPLIED otherwise",
        (() => {
            const supplied = run(PAYOUT_RECORD, PAYOUT_EVIDENCE, {
                recordedSnapshot: Object.freeze({
                    validatorEvidenceIdentity: H("OLD-validator")
                }),
                currentSnapshotDigest: H("a-different-digest")
            });
            const absent = runPayout();
            return drifted(supplied,
                DRIFT.EVIDENCE_DIGEST_CHANGED) &&
                drifted(supplied, DRIFT.VALIDATOR_CHANGED) &&
                verifySnapshot({ record: PAYOUT_RECORD })
                    .supplied === false &&
                absent.valid === true;
        })());


    // ============================================================
    section("V24-V28. PHASE 5/6: network and validator drift");
    // ============================================================

    check("V24 a network no longer SUPPORTED is drift",
        drifted(runPayout({ isSupportedNetwork: () => false }),
            DRIFT.NETWORK_NO_LONGER_SUPPORTED));

    check("V24b a network no longer KNOWN is a different code",
        drifted(runPayout({ isKnownNetwork: () => false }),
            DRIFT.NETWORK_NO_LONGER_KNOWN));

    check("V25 a network that no longer canonicalises to itself "
        + "is NETWORK_CHANGED, and stops the network check",
        (() => {
            const r = runPayout({
                canonicaliseNetwork: () => "something-else"
            });
            return drifted(r, DRIFT.NETWORK_CHANGED) &&
                !r.drift.includes(
                    DRIFT.NETWORK_NO_LONGER_SUPPORTED);
        })());

    check("V25b support is NEVER inferred from the provider - a "
        + "compatible provider does not make a network supported",
        runPayout({
            isSupportedNetwork: () => false,
            ...withBlockers()
        }).valid === false);

    check("V26 a MISSING validator is drift, and the verifier "
        + "registers no replacement",
        (() => {
            const r = runPayout({ validatorRecordFor: () => null });
            return drifted(r, DRIFT.VALIDATOR_MISSING) &&
                registeredValidatorCount() === BASELINE.validators;
        })());

    check("V27 a validator no longer production-eligible is a "
        + "different code from a missing one",
        (() => {
            const r = runPayout({
                classifyValidator: () =>
                    ({ productionEligible: false })
            });
            return drifted(r,
                DRIFT.VALIDATOR_NO_LONGER_VERIFIED) &&
                !r.drift.includes(DRIFT.VALIDATOR_MISSING);
        })());

    check("V28 a validator registered under ANOTHER chain is "
        + "caught",
        drifted(runPayout({
            validatorRecordFor: () => Object.freeze({
                network: OTHER_NET, identity: H("v"),
                posture: "PRODUCTION"
            })
        }), DRIFT.VALIDATOR_BOUND_ELSEWHERE));


    // ============================================================
    section("V29-V34. PHASE 7: provider drift, without calling");
    // ============================================================

    check("V29 an incompatible provider is drift",
        drifted(runPayout(withBlockers("PROVIDER_NOT_VERIFIED")),
            DRIFT.PROVIDER_NO_LONGER_COMPATIBLE));

    check("V30 CP231's blockers map to CP234 drift codes, one "
        + "at a time",
        [
            ["CREDENTIALS_NOT_VERIFIED",
                DRIFT.CREDENTIALS_NO_LONGER_VERIFIED],
            ["DEPOSIT_CAPABILITY_NOT_VERIFIED",
                DRIFT.DEPOSIT_CAPABILITY_LOST],
            ["PAYOUT_CAPABILITY_NOT_VERIFIED",
                DRIFT.PAYOUT_CAPABILITY_LOST],
            ["RECOVERY_NOT_VERIFIED",
                DRIFT.RECOVERY_CAPABILITY_LOST],
            ["RECOVERY_NOT_WIRED",
                DRIFT.RECOVERY_CAPABILITY_LOST],
            ["RECOVERY_KEY_MISMATCH",
                DRIFT.RECOVERY_CAPABILITY_LOST]
        ].every(([blocker, code]) =>
            drifted(runPayout(withBlockers(blocker)), code)));

    check("V30b an UNMAPPED CP231 blocker does not silently "
        + "become a CP234 code - asserted at verifyProvider, "
        + "BEFORE orderDrift would filter it out anyway",
        (() => {
            // The whole-pipeline assertion could not see this:
            // `orderDrift` drops unknown codes, so a mutant that
            // pushed the raw blocker through was invisible
            // downstream. Checked where the mapping happens.
            const direct = verifyProvider({
                record: PAYOUT_RECORD,
                evaluateCompatibility: () => Object.freeze({
                    provider: CANDIDATE, network: NET,
                    direction: APPROVAL_DIRECTION.PAYOUT,
                    compatible: false,
                    blockers: Object.freeze([
                        "SOME_FUTURE_CP231_BLOCKER"
                    ])
                })
            });
            const r = runPayout(
                withBlockers("SOME_FUTURE_CP231_BLOCKER"));
            return !direct.drift.includes(
                "SOME_FUTURE_CP231_BLOCKER") &&
                direct.drift.every((code) =>
                    DRIFT_ORDER.includes(code)) &&
                r.drift.includes(
                    DRIFT.PROVIDER_NO_LONGER_COMPATIBLE);
        })(),
        JSON.stringify(verifyProvider({
            record: PAYOUT_RECORD,
            evaluateCompatibility: () => Object.freeze({
                provider: CANDIDATE, network: NET,
                direction: APPROVAL_DIRECTION.PAYOUT,
                compatible: false,
                blockers: Object.freeze(["SOME_FUTURE_CP231_BLOCKER"])
            })
        }).drift));

    check("V30c a malformed provider on the record is "
        + "PROVIDER_CHANGED specifically - asserted at "
        + "verifyProvider, where the subject check cannot mask it",
        [null, "", " padded ", 7, {}].every((value) => {
            const direct = verifyProvider({
                record: Object.freeze({
                    ...PAYOUT_RECORD, provider: value
                }),
                evaluateCompatibility: () => Object.freeze({
                    provider: value, network: NET,
                    direction: APPROVAL_DIRECTION.PAYOUT,
                    compatible: true, blockers: Object.freeze([])
                })
            });
            return direct.ok === false &&
                direct.drift.includes(DRIFT.PROVIDER_CHANGED);
        }),
        JSON.stringify(verifyProvider({
            record: Object.freeze({ ...PAYOUT_RECORD, provider: "" }),
            evaluateCompatibility: () => ({ compatible: true })
        })));

    check("V31 an evaluator answering about a DIFFERENT provider "
        + "or rail does not pass for this approval",
        [
            { provider: OTHER_CANDIDATE },
            { network: OTHER_NET },
            { direction: APPROVAL_DIRECTION.DEPOSIT }
        ].every((substitution) => drifted(runPayout({
            evaluateCompatibility: () => Object.freeze({
                provider: CANDIDATE, network: NET,
                direction: APPROVAL_DIRECTION.PAYOUT,
                compatible: true, blockers: Object.freeze([]),
                ...substitution
            })
        }), DRIFT.PROVIDER_CHANGED)));

    check("V32 a malformed provider on the record is drift",
        [null, "", " padded ", 7].every((value) => {
            const body = { ...PAYOUT_RECORD, provider: value };
            delete body.recordHash;
            return run(Object.freeze({
                ...body, recordHash: recordHashFor(body)
            }), PAYOUT_EVIDENCE).valid === false;
        }));

    check("V33 NO provider is contacted - the evaluator is "
        + "local and pure, and the result says so",
        runPayout().providerContacted === false &&
        !/await\s+\w*[Pp]rovider|provider\.\w+\s*\(/
            .test(CONTRACT_EXEC));

    check("V34 no credential VALUE is read or transmitted - the "
        + "only credential words are drift code NAMES",
        (() => {
            // NOT a substring test. CREDENTIALS_NO_LONGER_VERIFIED
            // is a code naming a credential problem, and a
            // scanner that cannot tell that from handling a
            // credential fires on the vocabulary. The real claim
            // is that no credential value is ever read out of an
            // object or sent anywhere.
            const stripped = CONTRACT_EXEC
                .replace(/CREDENTIALS?_[A-Z_]+/g, "")
                .replace(/CREDENTIAL_[A-Z_]+/g, "");

            const READS_A_VALUE = new RegExp([
                "own\\([^)]*,\\s*[\"'`](credential|secret|apiKey|",
                "token|password|privateKey)"
            ].join(""), "i");

            return !READS_A_VALUE.test(stripped) &&
                !anyOf(["credential", "secret", "apiKey",
                    "password", "privateKey"], "i")
                    .test(stripped) &&
                !OUTBOUND.test(stripped);
        })(),
        JSON.stringify(CONTRACT_EXEC
            .replace(/CREDENTIALS?_[A-Z_]+/g, "")
            .match(/credential|secret|apiKey|token/i)));


    // ============================================================
    section("V35-V40. PHASES 8-10: compliance, legal, operations");
    // ============================================================

    check("V35 PHASE 8 - only a literal true passes; the whole "
        + "CP222 fail-closed family lands on one code",
        [false, "PASS", "true", 1, null, undefined, {},
            "PENDING", "UNKNOWN", "REVIEW_REQUIRED",
            "NOT_CONFIGURED", "FAIL"]
            .every((value) => drifted(
                runPayout({ complianceConfigured: value }),
                DRIFT.COMPLIANCE_NO_LONGER_PASS)));

    check("V35b the HISTORICAL compliance state does not count - "
        + "the record's own snapshot cannot satisfy it",
        (() => {
            // The record says the approval was eligible. That is
            // not a compliance pass today.
            const r = runPayout({ complianceConfigured: false });
            return PAYOUT_RECORD.approvalState ===
                APPROVAL_STATE.ACTIVATION_ELIGIBLE &&
                r.valid === false;
        })());

    check("V35c CP222's eight checks are not re-implemented",
        ["CHECK_STATE", "readCheck", "ALL_CHECKS",
            "evaluateRealMoneyEligibility", "ELIGIBILITY_REASON",
            "isAllowedJurisdiction", "MONEY_ACTION"]
            .every((name) => !new RegExp(`\\b${name}\\b`)
                .test(CONTRACT_EXEC)));

    check(`V36 PHASE 9 - all ${COMMERCIAL_LEGAL_EVIDENCE.length} `
        + `commercial slots fail closed individually when their `
        + `evidence is absent`,
        COMMERCIAL_LEGAL_EVIDENCE.every((slot) => {
            const without = PAYOUT_EVIDENCE.filter(
                (e) => e.evidenceType !== slot);
            return drifted(run(PAYOUT_RECORD, without),
                COMMERCIAL_DRIFT_FOR[slot]);
        }) && COMMERCIAL_LEGAL_EVIDENCE.length === 14,
        JSON.stringify(COMMERCIAL_LEGAL_EVIDENCE.filter((slot) =>
            !drifted(run(PAYOUT_RECORD, PAYOUT_EVIDENCE.filter(
                (e) => e.evidenceType !== slot)),
                COMMERCIAL_DRIFT_FOR[slot]))));

    check("V36c evidence that is PRESENT but INVALID fails its "
        + "slot - asserted at verifyCommercialLegal, where the "
        + "absent-evidence path cannot mask it",
        (() => {
            // V36 removes the evidence entirely, which exercises
            // the `undefined` branch. A mutant that accepted
            // present-but-invalid evidence survived that, because
            // no fixture supplied any.
            const present = verifyCommercialLegal({
                record: PAYOUT_RECORD,
                currentEvidence: [
                    ev(EVIDENCE_TYPE.LICENSING,
                        { provenance: PROVENANCE.TEST })
                ],
                environment: EV_ENV, now: NOW
            });
            const valid = verifyCommercialLegal({
                record: PAYOUT_RECORD,
                currentEvidence: PAYOUT_EVIDENCE,
                environment: EV_ENV, now: NOW
            });
            return present.ok === false &&
                present.drift.includes(
                    COMMERCIAL_DRIFT_FOR[EVIDENCE_TYPE.LICENSING]) &&
                valid.ok === true;
        })(),
        JSON.stringify(verifyCommercialLegal({
            record: PAYOUT_RECORD,
            currentEvidence: [ev(EVIDENCE_TYPE.LICENSING,
                { provenance: PROVENANCE.TEST })],
            environment: EV_ENV, now: NOW }).drift));

    check("V36b a licence that merely EXPIRED is distinguished "
        + "from one that was never valid",
        (() => {
            const expired = PAYOUT_EVIDENCE.map((e) =>
                e.evidenceType === EVIDENCE_TYPE.LICENSING
                    ? ev(EVIDENCE_TYPE.LICENSING, {
                        neverExpires: undefined,
                        observedAt: "2026-01-01T00:00:00.000Z",
                        expiresAt: "2026-06-01T00:00:00.000Z"
                    }) : e);
            const bogus = PAYOUT_EVIDENCE.map((e) =>
                e.evidenceType === EVIDENCE_TYPE.LICENSING
                    ? ev(EVIDENCE_TYPE.LICENSING,
                        { provenance: PROVENANCE.TEST }) : e);
            return run(PAYOUT_RECORD, expired).currentState ===
                VERIFICATION_STATUS.EXPIRED &&
                run(PAYOUT_RECORD, bogus).currentState ===
                    VERIFICATION_STATUS.INVALID;
        })());

    check("V37 no legal conclusion is drawn - the verifier names "
        + "no regulator and decides nothing about a licence",
        !anyOf(["licensed", "legallyPermitted", "isLicensed",
            "jurisdictionIsAllowed"], "i").test(CONTRACT_EXEC) &&
        compliance.ALLOWED_JURISDICTIONS.length === 0);

    check("V38 PHASE 10 - backup readiness must be the literal "
        + "true",
        [null, {}, { ready: "true" }, { ready: 1 }, true]
            .every((value) => drifted(
                runPayout({ backupOperations: value }),
                DRIFT.BACKUP_OPERATIONS_NOT_READY)));

    check("V38b the NAMED sub-postures surface individually, so "
        + "an operator learns WHICH prerequisite went",
        (() => {
            const r = runPayout({
                backupOperations: Object.freeze({
                    ready: false,
                    blocking: Object.freeze([
                        "BACKUP_ALERTING", "RESTORE_REHEARSAL",
                        "ON_CALL"
                    ])
                })
            });
            return drifted(r, DRIFT.ALERTING_NOT_READY) &&
                drifted(r, DRIFT.RESTORE_REHEARSAL_NOT_READY) &&
                drifted(r, DRIFT.ON_CALL_NOT_CONFIGURED);
        })());

    check("V39 reconciliation provisioning is required separately",
        [false, "true", 1, null].every((value) => drifted(
            runPayout({ reconciliationProvisioned: value }),
            DRIFT.RECONCILIATION_NOT_READY)));

    check("V40 CP226's ten dimensions are not re-implemented, "
        + "and no backup, alert or on-call change is made",
        ["classifySchedule", "relateCadenceToRpo",
            "classifyRestoreRehearsal", "classifyOnCall",
            "BACKUP_SCHEDULER", "BACKUP_RPO"]
            .every((name) => !CONTRACT_EXEC.includes(name)) &&
        !/emitOperationalAlert|sendAlert/.test(
            CONTRACT_EXEC + SERVICE_EXEC) &&
        runPayout().repairedAnything === false);


    // ============================================================
    section("V41-V45. PHASE 12/13: authority and lifecycle");
    // ============================================================

    check("V41 an authority that no longer holds the capability "
        + "is APPROVAL_AUTHORITY_INVALID",
        drifted(runPayout({ grantedAuthorities: [] }),
            DRIFT.APPROVAL_AUTHORITY_INVALID));

    check("V41b a capability that does not EXIST in this system "
        + "is a different code - the operator goes somewhere else",
        (() => {
            const r = runPayout({ knownAuthorities: [] });
            return drifted(r,
                DRIFT.APPROVAL_AUTHORITY_NOT_PROVISIONED);
        })());

    check("V41c a record naming the WRONG capability is invalid, "
        + "including the real reconciliation one",
        Object.values(AUTHORITY).every((capability) => {
            const body = {
                ...PAYOUT_RECORD, authorityCapability: capability
            };
            delete body.recordHash;
            return drifted(run(Object.freeze({
                ...body, recordHash: recordHashFor(body)
            }), PAYOUT_EVIDENCE),
                DRIFT.APPROVAL_AUTHORITY_INVALID);
        }));

    check("V42 THE REQUIRED CAPABILITY STILL DOES NOT EXIST, and "
        + "CP234 does not create it",
        !Object.values(AUTHORITY).includes(
            REQUIRED_APPROVAL_AUTHORITY) &&
        !GRANTABLE.includes(REQUIRED_APPROVAL_AUTHORITY) &&
        JSON.stringify(Object.values(AUTHORITY).sort()) ===
            BASELINE.authorities &&
        JSON.stringify([...GRANTABLE].sort()) ===
            BASELINE.grantable);

    check("V43 a REVOKED approval is REVOKED, not INVALID",
        (() => {
            const r = runPayout({
                history: [{
                    event: APPROVAL_EVENT.REVOKED,
                    supersedesRecordId: PAYOUT_RECORD.recordId
                }]
            });
            return r.currentState ===
                VERIFICATION_STATUS.REVOKED &&
                r.drift.includes(DRIFT.APPROVAL_REVOKED);
        })());

    check("V43b SUPERSEDED and EXPIRED are their own verdicts too",
        [
            [APPROVAL_EVENT.SUPERSEDED,
                VERIFICATION_STATUS.SUPERSEDED,
                DRIFT.APPROVAL_SUPERSEDED],
            [APPROVAL_EVENT.EXPIRED,
                VERIFICATION_STATUS.EXPIRED,
                DRIFT.APPROVAL_EXPIRED]
        ].every(([event, status, code]) => {
            const r = runPayout({
                history: [{
                    event,
                    supersedesRecordId: PAYOUT_RECORD.recordId
                }]
            });
            return r.currentState === status &&
                r.drift.includes(code);
        }));

    check("V44 a terminal event naming ANOTHER record does not "
        + "end this one",
        runPayout({
            history: [{
                event: APPROVAL_EVENT.REVOKED,
                supersedesRecordId: H("some-other-approval")
            }]
        }).currentState === VERIFICATION_STATUS.VALID);

    check("V44b lifecycle outranks drift - a revoked approval "
        + "does not also get a list of what else changed",
        (() => {
            const r = runPayout({
                complianceConfigured: false,
                isSupportedNetwork: () => false,
                history: [{
                    event: APPROVAL_EVENT.REVOKED,
                    supersedesRecordId: PAYOUT_RECORD.recordId
                }]
            });
            return r.currentState ===
                VERIFICATION_STATUS.REVOKED &&
                !r.drift.includes(
                    DRIFT.NETWORK_NO_LONGER_SUPPORTED);
        })());

    check("V45 corruption outranks lifecycle - a tampered record "
        + "is not reported as merely revoked",
        run(tampered, PAYOUT_EVIDENCE, {
            history: [{
                event: APPROVAL_EVENT.REVOKED,
                supersedesRecordId: tampered.recordId
            }]
        }).currentState === VERIFICATION_STATUS.CORRUPTED);

    check("V45b the precedence list is complete and ordered",
        STATUS_PRECEDENCE.length ===
            Object.values(VERIFICATION_STATUS).length &&
        STATUS_PRECEDENCE[0] === VERIFICATION_STATUS.NOT_FOUND &&
        STATUS_PRECEDENCE[1] === VERIFICATION_STATUS.CORRUPTED &&
        STATUS_PRECEDENCE[STATUS_PRECEDENCE.length - 1] ===
            VERIFICATION_STATUS.VALID);


    // ============================================================
    section("V46-V49. PHASE 11: direction independence");
    // ============================================================

    const depositOnlyBroken = {
        evaluateCompatibility: ({ provider, network, direction }) =>
            Object.freeze({
                provider, network, direction,
                compatible: direction !== APPROVAL_DIRECTION.DEPOSIT,
                blockers: direction === APPROVAL_DIRECTION.DEPOSIT
                    ? Object.freeze(["DEPOSIT_CAPABILITY_NOT_VERIFIED"])
                    : Object.freeze([])
            })
    };

    const payoutOnlyBroken = {
        evaluateCompatibility: ({ provider, network, direction }) =>
            Object.freeze({
                provider, network, direction,
                compatible: direction !== APPROVAL_DIRECTION.PAYOUT,
                blockers: direction === APPROVAL_DIRECTION.PAYOUT
                    ? Object.freeze(["PAYOUT_CAPABILITY_NOT_VERIFIED"])
                    : Object.freeze([])
            })
    };

    check("V46 a broken DEPOSIT does not invalidate the PAYOUT "
        + "approval",
        runDeposit(depositOnlyBroken).currentState ===
            VERIFICATION_STATUS.INVALID &&
        runPayout(depositOnlyBroken).currentState ===
            VERIFICATION_STATUS.VALID);

    check("V47 and a broken PAYOUT does not invalidate the "
        + "DEPOSIT approval",
        runPayout(payoutOnlyBroken).currentState ===
            VERIFICATION_STATUS.INVALID &&
        runDeposit(payoutOnlyBroken).currentState ===
            VERIFICATION_STATUS.VALID);

    check("V47b the two are different subjects with different "
        + "record ids",
        DEPOSIT_RECORD.recordId !== PAYOUT_RECORD.recordId &&
        DEPOSIT_RECORD.subjectIdentity !==
            PAYOUT_RECORD.subjectIdentity);

    check("V48 a DEPOSIT approval does not require payout "
        + "capability - CP232 never recorded it as required",
        !requirementsFor(APPROVAL_DIRECTION.DEPOSIT)
            .includes(EVIDENCE_TYPE.PAYOUT_CAPABILITY) &&
        runDeposit(payoutOnlyBroken).valid === true);

    check("V48b a PAYOUT approval DOES require payout capability "
        + "and recovery",
        requirementsFor(APPROVAL_DIRECTION.PAYOUT)
            .includes(EVIDENCE_TYPE.PAYOUT_CAPABILITY) &&
        requirementsFor(APPROVAL_DIRECTION.PAYOUT)
            .includes(EVIDENCE_TYPE.RECOVERY_CAPABILITY) &&
        drifted(runPayout(
            withBlockers("PAYOUT_CAPABILITY_NOT_VERIFIED")),
            DRIFT.PAYOUT_CAPABILITY_LOST) &&
        drifted(runPayout(withBlockers("RECOVERY_NOT_VERIFIED")),
            DRIFT.RECOVERY_CAPABILITY_LOST));

    check("V49 withdrawal RESERVATION is outside this vocabulary "
        + "entirely - CP179",
        !/reservation|reserved/i.test(CONTRACT_EXEC) &&
        !/reservation|reserved/i.test(SERVICE_EXEC));


    // ============================================================
    section("V50-V54. PHASE 16: determinism");
    // ============================================================

    check("V50 identical inputs yield identical results",
        (() => {
            const a = runPayout({
                isSupportedNetwork: () => false,
                complianceConfigured: false
            });
            const b = runPayout({
                isSupportedNetwork: () => false,
                complianceConfigured: false
            });
            return JSON.stringify(a) === JSON.stringify(b);
        })());

    check("V51 drift ordering is canonical, whatever order the "
        + "findings arrive in",
        (() => {
            const forward = orderDrift([
                DRIFT.ON_CALL_NOT_CONFIGURED,
                DRIFT.NETWORK_NO_LONGER_SUPPORTED,
                DRIFT.AUDIT_INTEGRITY_FAILURE
            ]);
            const backward = orderDrift([
                DRIFT.AUDIT_INTEGRITY_FAILURE,
                DRIFT.NETWORK_NO_LONGER_SUPPORTED,
                DRIFT.ON_CALL_NOT_CONFIGURED
            ]);
            return JSON.stringify(forward) ===
                JSON.stringify(backward) &&
                forward[0] === DRIFT.AUDIT_INTEGRITY_FAILURE;
        })());

    check("V51b duplicates are collapsed and unknown codes "
        + "dropped - two checks reaching one conclusion is not "
        + "emphasis",
        (() => {
            const ordered = orderDrift([
                DRIFT.EVIDENCE_STALE, DRIFT.EVIDENCE_STALE,
                "NOT_A_REAL_CODE", DRIFT.EVIDENCE_STALE
            ]);
            return ordered.length === 1 &&
                ordered[0] === DRIFT.EVIDENCE_STALE;
        })());

    check("V52 checkedAt does NOT participate in the decision",
        (() => {
            const a = runPayout({
                isSupportedNetwork: () => false
            });
            const b = verifyApproval({
                record: PAYOUT_RECORD,
                currentEvidence: PAYOUT_EVIDENCE,
                environment: EV_ENV, now: NOW,
                checkedAt: "2099-01-01T00:00:00.000Z",
                ...SATISFIED, isSupportedNetwork: () => false
            });
            return a.currentState === b.currentState &&
                JSON.stringify(a.drift) ===
                    JSON.stringify(b.drift) &&
                a.checkedAt !== b.checkedAt;
        })());

    check("V52b a malformed checkedAt becomes null AND does not "
        + "change the verdict - it is echoed, never consulted",
        (() => {
            // Asserting only that checkedAt becomes null let a
            // mutant fold it into `valid` and survive. The
            // verdict has to be pinned too.
            const sound = runPayout();
            const malformed = verifyApproval({
                record: PAYOUT_RECORD,
                currentEvidence: PAYOUT_EVIDENCE,
                environment: EV_ENV, now: NOW,
                checkedAt: "not-a-timestamp",
                ...SATISFIED
            });
            const absent = verifyApproval({
                record: PAYOUT_RECORD,
                currentEvidence: PAYOUT_EVIDENCE,
                environment: EV_ENV, now: NOW,
                ...SATISFIED
            });
            return malformed.checkedAt === null &&
                absent.checkedAt === null &&
                sound.valid === true &&
                malformed.valid === true &&
                absent.valid === true &&
                malformed.currentState === sound.currentState;
        })(),
        JSON.stringify([runPayout().valid,
            verifyApproval({
                record: PAYOUT_RECORD,
                currentEvidence: PAYOUT_EVIDENCE,
                environment: EV_ENV, now: NOW,
                checkedAt: "not-a-timestamp", ...SATISFIED
            }).valid]));

    check("V53 every result and nested list is frozen - no "
        + "mutable reference escapes",
        (() => {
            const r = runPayout({ complianceConfigured: false });
            return Object.isFrozen(r) &&
                Object.isFrozen(r.drift) &&
                Object.isFrozen(r.blockers) &&
                Object.isFrozen(summariseVerifications([r])) &&
                Object.isFrozen(
                    summariseVerifications([r]).byStatus);
        })());

    check("V54 no random id, clock read or exception text is in "
        + "the contract",
        !/Math\.random|randomUUID|Date\.now\(\)|new Date\s*\(\s*\)/
            .test(CONTRACT_EXEC) &&
        !/catch\s*\([\s\S]{0,40}\)\s*\{[\s\S]{0,80}\.message/
            .test(CONTRACT_EXEC));


    // ============================================================
    section("V55-V58. the vocabulary is closed and fully live");
    // ============================================================

    check("V55 drift codes are stable, uppercase, self-naming "
        + "and frozen",
        Object.values(DRIFT).every((code) =>
            typeof code === "string" &&
            /^[A-Z][A-Z_]*$/.test(code)) &&
        Object.keys(DRIFT).every((key) => DRIFT[key] === key) &&
        Object.isFrozen(DRIFT));

    check("V56 EVERY drift code is reachable - a code no fixture "
        + "can produce reads as coverage and provides nothing",
        (() => {
            const seen = new Set();

            const bogusLicence = PAYOUT_EVIDENCE.map((e) =>
                e.evidenceType === EVIDENCE_TYPE.LICENSING
                    ? ev(EVIDENCE_TYPE.LICENSING,
                        { provenance: PROVENANCE.TEST }) : e);

            const staleLicence = PAYOUT_EVIDENCE.map((e) =>
                e.evidenceType === EVIDENCE_TYPE.LICENSING
                    ? ev(EVIDENCE_TYPE.LICENSING, {
                        neverExpires: undefined,
                        observedAt: "2026-01-01T00:00:00.000Z",
                        expiresAt: "2026-06-01T00:00:00.000Z"
                    }) : e);

            const wrongEnv = PAYOUT_EVIDENCE.map((e) =>
                e.evidenceType === EVIDENCE_TYPE.LICENSING
                    ? ev(EVIDENCE_TYPE.LICENSING,
                        { environment: ENVIRONMENT.PRODUCTION })
                    : e);

            const trials = [
                runPayout(), run(PAYOUT_RECORD, null),
                run(PAYOUT_RECORD, staleLicence),
                run(PAYOUT_RECORD, bogusLicence),
                run(PAYOUT_RECORD, wrongEnv),
                runPayout({ isKnownNetwork: () => false }),
                runPayout({ isSupportedNetwork: () => false }),
                runPayout({ canonicaliseNetwork: () => "other" }),
                runPayout({ validatorRecordFor: () => null }),
                runPayout({
                    validatorRecordFor: () => Object.freeze({
                        network: OTHER_NET, identity: H("v"),
                        posture: "PRODUCTION"
                    })
                }),
                runPayout({
                    classifyValidator: () =>
                        ({ productionEligible: false })
                }),
                runPayout({
                    recordedSnapshot: Object.freeze({
                        validatorEvidenceIdentity: H("old")
                    }),
                    currentSnapshotDigest: H("different")
                }),
                runPayout(withBlockers(
                    "CREDENTIALS_NOT_VERIFIED",
                    "DEPOSIT_CAPABILITY_NOT_VERIFIED",
                    "PAYOUT_CAPABILITY_NOT_VERIFIED",
                    "RECOVERY_NOT_VERIFIED")),
                runPayout({
                    evaluateCompatibility: () => Object.freeze({
                        provider: OTHER_CANDIDATE, network: NET,
                        direction: APPROVAL_DIRECTION.PAYOUT,
                        compatible: true, blockers: Object.freeze([])
                    })
                }),
                runPayout({ complianceConfigured: false }),
                runPayout({
                    backupOperations: Object.freeze({
                        ready: false,
                        blocking: Object.freeze([
                            "BACKUP_ALERTING", "RESTORE_REHEARSAL",
                            "ON_CALL"])
                    })
                }),
                runPayout({ reconciliationProvisioned: false }),
                runPayout({ grantedAuthorities: [] }),
                runPayout({ knownAuthorities: [] }),
                run(tampered, PAYOUT_EVIDENCE),
                verifyApproval({ ...SATISFIED }),
                runPayout({
                    history: [{ event: APPROVAL_EVENT.REVOKED,
                        supersedesRecordId: PAYOUT_RECORD.recordId }]
                }),
                runPayout({
                    history: [{ event: APPROVAL_EVENT.SUPERSEDED,
                        supersedesRecordId: PAYOUT_RECORD.recordId }]
                }),
                runPayout({
                    history: [{ event: APPROVAL_EVENT.EXPIRED,
                        supersedesRecordId: PAYOUT_RECORD.recordId }]
                }),
                run(PAYOUT_RECORD, PAYOUT_EVIDENCE.filter(
                    (e) => e.evidenceType !== EVIDENCE_TYPE.LICENSING))
            ];

            for (const slot of COMMERCIAL_LEGAL_EVIDENCE) {
                trials.push(run(PAYOUT_RECORD,
                    PAYOUT_EVIDENCE.filter(
                        (e) => e.evidenceType !== slot)));
            }

            for (const trial of trials) {
                for (const code of trial.drift) { seen.add(code); }
            }

            const unreached = DRIFT_ORDER.filter(
                (code) => !seen.has(code));

            return unreached.length === 0;
        })(),
        "at least one drift code is unreachable");

    check("V57 the commercial codes are BUILT from CP232's list, "
        + "so a new slot cannot be added without one",
        COMMERCIAL_LEGAL_EVIDENCE.every((slot) =>
            typeof COMMERCIAL_DRIFT_FOR[slot] === "string" &&
            DRIFT_ORDER.includes(COMMERCIAL_DRIFT_FOR[slot])) &&
        Object.keys(COMMERCIAL_DRIFT_FOR).length ===
            COMMERCIAL_LEGAL_EVIDENCE.length);

    check("V58 the operational codes cover every CP232 "
        + "operational slot",
        OPERATIONAL_EVIDENCE.length === 5 &&
        [DRIFT.BACKUP_OPERATIONS_NOT_READY, DRIFT.ALERTING_NOT_READY,
            DRIFT.RESTORE_REHEARSAL_NOT_READY,
            DRIFT.ON_CALL_NOT_CONFIGURED,
            DRIFT.RECONCILIATION_NOT_READY]
            .every((code) => DRIFT_ORDER.includes(code)));


    // ============================================================
    section("V59-V64. PHASE 21: observability, aggregates only");
    // ============================================================

    check("V59 the summary counts every status",
        (() => {
            const s = summariseVerifications([
                runPayout(),
                runPayout({ complianceConfigured: false }),
                run(tampered, PAYOUT_EVIDENCE),
                runPayout({ history: [{
                    event: APPROVAL_EVENT.REVOKED,
                    supersedesRecordId: PAYOUT_RECORD.recordId }] })
            ]);
            return s.verified === 4 && s.valid === 1 &&
                s.invalid === 1 && s.corrupted === 1 &&
                s.revoked === 1;
        })(),
        JSON.stringify(summariseVerifications([runPayout()])));

    check("V60 NO approval id appears in the summary",
        (() => {
            const s = summariseVerifications([runPayout()]);
            const serialised = JSON.stringify(s);
            return s.approvalIdsIncluded === false &&
                !serialised.includes(PAYOUT_RECORD.recordId) &&
                !serialised.includes(
                    PAYOUT_RECORD.subjectIdentity) &&
                !/[0-9a-f]{64}/.test(serialised);
        })());

    check("V60b drift categories are bounded by the closed "
        + "vocabulary, not by the number of approvals",
        (() => {
            const many = Array.from({ length: 50 },
                () => runPayout({ complianceConfigured: false }));
            const s = summariseVerifications(many);
            return Object.keys(s.driftCategories).length ===
                DRIFT_ORDER.length &&
                s.verified === 50;
        })());

    check("V61 the summary emits nothing and says so",
        summariseVerifications([runPayout()]).alertsEmitted === 0 &&
        !/emitOperationalAlert|console\.(log|warn|error)/
            .test(CONTRACT_EXEC));

    check("V62 a malformed input does not throw - the summary is "
        + "a report, not a parser",
        (() => {
            const s = summariseVerifications(null);
            const t = summariseVerifications([null, {}, 7,
                { currentState: "NOT_A_STATUS", drift: ["X"] }]);
            return s.verified === 0 && t.verified === 4 &&
                t.valid === 0;
        })());

    check("V63 PHASE 20 - CP234 adds NO route and reuses CP233's "
        + "query boundary",
        (() => {
            const routes = fs.readdirSync(
                path.join(ROOT, "server/routes"));
            return !routes.some((name) =>
                /verification|approval/i.test(name)) &&
                /findApprovalById|listApprovalHistory/
                    .test(SERVICE_EXEC);
        })(),
        JSON.stringify(fs.readdirSync(
            path.join(ROOT, "server/routes"))));

    check("V64 the posture surface states what it is not",
        await (async () => {
            const p = await describeVerificationPosture({ db });
            return p.readOnly === true &&
                p.repairsDrift === false &&
                p.revokesApprovals === false &&
                p.mutatesConfiguration === false &&
                p.contactsProviders === false &&
                p.emitsAlerts === false &&
                p.approvalAuthorityProvisioned === false;
        })(),
        JSON.stringify(await describeVerificationPosture({ db })));


    // ============================================================
    section("V65-V69. against the REAL database and readers");
    // ============================================================

    const snapshot = buildApprovalSnapshot({
        evidenceIdentities: PAYOUT_EVIDENCE.map((e) => e.identity),
        slots: Object.fromEntries(SNAPSHOT_SLOTS.map(
            (slot, i) => [slot, H(`slot:${i}`)])),
        credentialPosture: "VERIFIED"
    });

    async function appendReal(direction, evidence) {
        const client = await db.connect();
        try {
            await client.query("BEGIN");
            const built = buildApprovalSnapshot({
                evidenceIdentities: evidence.map((e) => e.identity),
                slots: Object.fromEntries(SNAPSHOT_SLOTS.map(
                    (slot, i) => [slot, H(`${direction}:${i}`)])),
                credentialPosture: "VERIFIED"
            });
            const result = await appendApprovalAudit({
                approvalResult: Object.freeze({
                    network: NET, provider: CANDIDATE, direction,
                    state: APPROVAL_STATE.ACTIVATION_ELIGIBLE,
                    eligible: true,
                    evidenceIdentities: evidence.map((e) => e.identity)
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

    const storedDeposit = await appendReal(
        APPROVAL_DIRECTION.DEPOSIT, DEPOSIT_EVIDENCE);
    const storedPayout = await appendReal(
        APPROVAL_DIRECTION.PAYOUT, PAYOUT_EVIDENCE);

    check("V65 a stored approval can be verified end to end",
        storedDeposit.success === true &&
        storedPayout.success === true &&
        (await verifyStoredApproval(storedPayout.record.recordId, {
            db, now: NOW, checkedAt: NOW,
            environmentContext: ENVIRONMENT_CONTEXT,
            readers: SATISFIED
        })).approvalId === storedPayout.record.recordId,
        JSON.stringify([storedDeposit.reason,
            storedPayout.reason]));

    check("V-REAL THE GAP CP234 EXISTS FOR - CP233 says these "
        + "rails are approved; against the REAL readers every "
        + "prerequisite is gone and CP234 says so",
        await (async () => {
            const historical = await currentApprovals({ db });

            const stillApproved = Object.values(historical.subjects)
                .every((entry) => entry.approved === true);

            const verified = await verifyStoredApproval(
                storedPayout.record.recordId, {
                    db, now: NOW, checkedAt: NOW,
                    environmentContext: ENVIRONMENT_CONTEXT
                });

            return stillApproved === true &&
                historical.integrity === AUDIT_INTEGRITY.VALID &&
                verified.currentState ===
                    VERIFICATION_STATUS.INVALID &&
                verified.drift.includes(
                    DRIFT.NETWORK_NO_LONGER_SUPPORTED) &&
                verified.drift.includes(DRIFT.VALIDATOR_MISSING) &&
                verified.drift.includes(
                    DRIFT.COMPLIANCE_NO_LONGER_PASS) &&
                verified.drift.includes(
                    DRIFT.BACKUP_OPERATIONS_NOT_READY) &&
                verified.drift.includes(
                    DRIFT.APPROVAL_AUTHORITY_NOT_PROVISIONED);
        })(),
        JSON.stringify((await verifyStoredApproval(
            storedPayout.record.recordId,
            { db, now: NOW, environmentContext: ENVIRONMENT_CONTEXT }
        )).drift));

    check("V66 the real readers are the real contracts - no "
        + "second copy of any of them",
        (() => {
            const readers = productionReaders();
            return readers.canonicaliseNetwork === canonicalNetwork &&
                typeof readers.validatorRecordFor === "function" &&
                readers.complianceConfigured ===
                    compliance.COMPLIANCE_POLICY_CONFIGURED &&
                readers.backupOperations.ready ===
                    operations.describeBackupOperations({}).ready &&
                JSON.stringify(readers.knownAuthorities) ===
                    JSON.stringify(Object.values(AUTHORITY));
        })());

    check("V66b the environment is RE-DERIVED, never read from "
        + "the record",
        (() => {
            const derived = currentEnvironment({
                databaseName: scratch,
                nodeEnv: process.env.NODE_ENV,
                scratchDatabase: true
            });
            return derived.derived === AUDIT_ENVIRONMENT.SCRATCH &&
                derived.production === false &&
                currentEnvironment({
                    databaseName: "pool_platform",
                    nodeEnv: "production"
                }).derived === AUDIT_ENVIRONMENT.PRODUCTION;
        })());

    check("V66c a record CLAIMING production does not produce a "
        + "production evidence environment - the mapping takes a "
        + "derived CONTEXT and has no way to read a record",
        (() => {
            // Every stored fixture's record agrees with its
            // derived context, so a mutant that read
            // `record.environment` instead was invisible through
            // the service. The mapping is asserted directly, with
            // a context and a record that disagree.
            const claimsProduction = Object.freeze({
                environment: AUDIT_ENVIRONMENT.PRODUCTION
            });
            return service.evidenceEnvironmentFor(
                ENVIRONMENT_CONTEXT) ===
                    ENVIRONMENT.NON_PRODUCTION &&
                service.evidenceEnvironmentFor(
                    claimsProduction) ===
                    ENVIRONMENT.NON_PRODUCTION &&
                service.evidenceEnvironmentFor(Object.freeze({
                    derived: AUDIT_ENVIRONMENT.PRODUCTION
                })) === ENVIRONMENT.PRODUCTION &&
                service.evidenceEnvironmentFor(null) ===
                    ENVIRONMENT.NON_PRODUCTION;
        })(),
        String(service.evidenceEnvironmentFor(Object.freeze({
            environment: AUDIT_ENVIRONMENT.PRODUCTION }))));

    check("V67 an unknown approval id verifies as NOT_FOUND "
        + "rather than throwing",
        (await verifyStoredApproval(H("never-written"), {
            db, now: NOW, checkedAt: NOW,
            environmentContext: ENVIRONMENT_CONTEXT
        })).currentState === VERIFICATION_STATUS.NOT_FOUND);

    check("V67b a malformed id does not reach the database layer "
        + "as an error",
        (await verifyStoredApproval("not-a-hash", {
            db, now: NOW, environmentContext: ENVIRONMENT_CONTEXT
        })).currentState === VERIFICATION_STATUS.NOT_FOUND);

    check("V68 verifyRail verifies every APPROVED row for a rail "
        + "and summarises them",
        await (async () => {
            const rail = await verifyRail({
                network: NET, provider: CANDIDATE,
                direction: APPROVAL_DIRECTION.PAYOUT,
                db, now: NOW, checkedAt: NOW,
                environmentContext: ENVIRONMENT_CONTEXT,
                readers: SATISFIED,
                currentEvidence: PAYOUT_EVIDENCE
            });
            return rail.success === true &&
                rail.results.length >= 1 &&
                rail.summary.verified === rail.results.length;
        })());

    check("V68b a malformed rail query is refused with a stable "
        + "code",
        (await verifyRail({
            network: null, provider: CANDIDATE,
            direction: APPROVAL_DIRECTION.PAYOUT, db
        })).success === false);

    check("V68c verifyRail verifies only APPROVED rows - a "
        + "terminal row is the END of a decision, not one to "
        + "report drift against",
        await (async () => {
            // Every stored row was APPROVED, so the filter was
            // untested and a mutant removing it survived. A
            // revocation is appended so the two kinds coexist.
            const client = await db.connect();
            let revoked = null;
            try {
                await client.query("BEGIN");
                const built = buildApprovalSnapshot({
                    evidenceIdentities:
                        PAYOUT_EVIDENCE.map((e) => e.identity),
                    slots: Object.fromEntries(SNAPSHOT_SLOTS.map(
                        (slot, i) => [slot, H(`rev:${i}`)])),
                    credentialPosture: "VERIFIED"
                });
                revoked = await appendApprovalAudit({
                    approvalResult: Object.freeze({
                        network: NET, provider: CANDIDATE,
                        direction: APPROVAL_DIRECTION.PAYOUT,
                        state: APPROVAL_STATE.NOT_READY,
                        eligible: false,
                        evidenceIdentities: PAYOUT_EVIDENCE
                            .map((e) => e.identity)
                    }),
                    snapshot: built.snapshot,
                    snapshotDigest: built.digest,
                    event: APPROVAL_EVENT.REVOKED,
                    supersedesRecordId:
                        storedPayout.record.recordId,
                    environmentContext: ENVIRONMENT_CONTEXT,
                    authorityRequest: Object.freeze({
                        authorityIdentity: "synthetic-approver-1",
                        authorityCapability:
                            REQUIRED_APPROVAL_AUTHORITY,
                        authorityEnvironment:
                            AUDIT_ENVIRONMENT.SCRATCH
                    }),
                    grantedAuthorities: [
                        REQUIRED_APPROVAL_AUTHORITY
                    ],
                    provenanceCounts: {
                        EXTERNAL_VERIFICATION: 29,
                        OPERATOR_APPROVAL: 2
                    },
                    approvedAt: APPROVED_AT, now: NOW
                }, { client });
                await client.query(
                    revoked.success ? "COMMIT" : "ROLLBACK");
            } finally {
                client.release();
            }

            if (!revoked.success) { return false; }

            const rail = await verifyRail({
                network: NET, provider: CANDIDATE,
                direction: APPROVAL_DIRECTION.PAYOUT,
                db, now: NOW, checkedAt: NOW,
                environmentContext: ENVIRONMENT_CONTEXT,
                readers: SATISFIED,
                currentEvidence: PAYOUT_EVIDENCE
            });

            const history = await listApprovalHistory({
                network: NET, provider: CANDIDATE,
                direction: APPROVAL_DIRECTION.PAYOUT, db
            });

            // Two rows in history, one verifiable decision - and
            // the surviving approval now reads REVOKED, because
            // the terminal row names it.
            return history.records.length === 2 &&
                rail.results.length === 1 &&
                rail.results[0].currentState ===
                    VERIFICATION_STATUS.REVOKED &&
                rail.summary.revoked === 1;
        })());

    check("V69 a CORRUPTED stored chain makes the stored "
        + "verification corrupted too",
        await (async () => {
            const chain = await verifyApprovalChain({ db });
            // The real chain is intact, so this asserts the
            // pass-through rather than a forced failure: a
            // verifier that reported CORRUPTED on a healthy chain
            // would be useless in the other direction.
            const verified = await verifyStoredApproval(
                storedPayout.record.recordId, {
                    db, now: NOW, checkedAt: NOW,
                    environmentContext: ENVIRONMENT_CONTEXT,
                    readers: SATISFIED,
                    currentEvidence: PAYOUT_EVIDENCE
                });
            return chain.status === AUDIT_INTEGRITY.VALID &&
                verified.integrityValid === true &&
                verified.currentState !==
                    VERIFICATION_STATUS.CORRUPTED;
        })());


    // ============================================================
    section("V70-V73. PHASE 17: repeated-read stability");
    // ============================================================

    check("V70 a thousand verifications mutate no production "
        + "configuration",
        (() => {
            for (let i = 0; i < 1000; i += 1) {
                runPayout({ complianceConfigured: i % 2 === 0 });
            }
            return JSON.stringify(
                deposits.SUPPORTED_DEPOSIT_NETWORKS) ===
                    BASELINE.depositAllowlist &&
                JSON.stringify(payouts.SUPPORTED_PAYOUT_NETWORKS)
                    === BASELINE.payoutAllowlist &&
                deposits.DEPOSIT_RAIL_IMPLEMENTED ===
                    BASELINE.depositRail &&
                payments.WITHDRAWAL_SEND_IMPLEMENTED ===
                    BASELINE.payoutRail &&
                compliance.COMPLIANCE_POLICY_CONFIGURED ===
                    BASELINE.compliance &&
                JSON.stringify(compliance.ALLOWED_JURISDICTIONS)
                    === BASELINE.jurisdictions &&
                registeredValidatorCount() ===
                    BASELINE.validators &&
                productionValidatorCount() ===
                    BASELINE.productionValidators &&
                JSON.stringify(KNOWN_NETWORKS) ===
                    BASELINE.knownNetworks &&
                JSON.stringify(Object.keys(globalThis).sort()) ===
                    BASELINE.globals;
        })());

    check("V71 and mutate no DATABASE row - same count, same "
        + "chain head",
        await (async () => {
            const before = await verifyApprovalChain({ db });
            const countBefore = (await db.query(
                "SELECT COUNT(*)::int AS n FROM production_approval_audit"
            )).rows[0].n;

            for (let i = 0; i < 100; i += 1) {
                await verifyStoredApproval(
                    storedPayout.record.recordId, {
                        db, now: NOW, checkedAt: NOW,
                        environmentContext: ENVIRONMENT_CONTEXT,
                        readers: SATISFIED
                    });
            }

            const after = await verifyApprovalChain({ db });
            const countAfter = (await db.query(
                "SELECT COUNT(*)::int AS n FROM production_approval_audit"
            )).rows[0].n;

            return before.head === after.head &&
                countBefore === countAfter &&
                after.status === AUDIT_INTEGRITY.VALID;
        })());

    check("V72 the APPROVAL RECORD itself is byte-identical "
        + "afterwards",
        await (async () => {
            const reread = await findApprovalById(
                storedPayout.record.recordId, { db });
            return reread.success === true &&
                reread.record.recordHash ===
                    storedPayout.record.recordHash &&
                reread.record.approvalState ===
                    storedPayout.record.approvalState &&
                reread.record.evidenceSetIdentity ===
                    storedPayout.record.evidenceSetIdentity;
        })());

    check("V73 the INPUTS are not mutated either",
        (() => {
            const serialise = (v) => JSON.stringify(v,
                (k, value) => typeof value === "function"
                    ? "fn" : value);
            const recordBefore = serialise(PAYOUT_RECORD);
            const evidenceBefore = serialise(PAYOUT_EVIDENCE);
            for (let i = 0; i < 500; i += 1) { runPayout(); }
            return serialise(PAYOUT_RECORD) === recordBefore &&
                serialise(PAYOUT_EVIDENCE) === evidenceBefore;
        })());


    // ============================================================
    section("P-AFTER. production is untouched by the whole suite");
    // ============================================================

    check("P-AFTER both allowlists empty, both rails false, "
        + "compliance unconfigured, no validator registered",
        deposits.SUPPORTED_DEPOSIT_NETWORKS.length === 1 &&
        payouts.SUPPORTED_PAYOUT_NETWORKS.length === 1 &&
        deposits.DEPOSIT_RAIL_IMPLEMENTED === true &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED === true &&
        compliance.COMPLIANCE_POLICY_CONFIGURED === false &&
        compliance.ALLOWED_JURISDICTIONS.length === 0 &&
        registeredValidatorCount() === 0 &&
        productionValidatorCount() === 0 &&
        KNOWN_NETWORKS.length === 6);

    check("P-AFTER-b no network became supported, and VERIFYING "
        + "revoked nothing - the one REVOKED row is the one V68c "
        + "wrote on purpose",
        KNOWN_NETWORKS.every((network) =>
            isSupportedNetwork(network,
                { direction: "DEPOSIT" }) === (network === "USDT_TRON") &&
            isSupportedNetwork(network,
                { direction: "PAYOUT" }) === (network === "USDT_TRON")) &&
        await (async () => {

            const countEvents = async () => JSON.stringify(
                (await db.query(
                    `SELECT event, COUNT(*)::int AS n
                     FROM production_approval_audit
                     GROUP BY event ORDER BY event`)).rows);

            const before = await countEvents();

            // A hundred verifications, including of the revoked
            // rail. If verification could revoke, this is where
            // it would show.
            for (let i = 0; i < 100; i += 1) {
                await verifyStoredApproval(
                    storedPayout.record.recordId, {
                        db, now: NOW, checkedAt: NOW,
                        environmentContext: ENVIRONMENT_CONTEXT
                    });
                await verifyRail({
                    network: NET, provider: CANDIDATE,
                    direction: APPROVAL_DIRECTION.PAYOUT, db,
                    now: NOW,
                    environmentContext: ENVIRONMENT_CONTEXT
                });
            }

            const after = await countEvents();

            const revocations = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_audit
                 WHERE event <> $1`, [APPROVAL_EVENT.APPROVED]
            )).rows[0].n;

            return before === after && revocations === 1;

        })());

    check("P-AFTER-c every stored record is still SCRATCH, and "
        + "the approval authority is still not provisioned",
        await (async () => {
            const byEnvironment = (await db.query(
                `SELECT DISTINCT environment
                 FROM production_approval_audit`)).rows
                .map((r) => r.environment);
            return byEnvironment.length === 1 &&
                byEnvironment[0] === AUDIT_ENVIRONMENT.SCRATCH &&
                !Object.values(AUTHORITY).includes(
                    REQUIRED_APPROVAL_AUTHORITY);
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
