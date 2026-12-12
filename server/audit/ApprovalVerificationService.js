// ============================================================
// APPROVAL VERIFICATION SERVICE - CP234
// ============================================================
//
// The wiring: loads an approval through CP233's existing query
// boundary and hands the pure verifier the real CP220, CP230,
// CP231, CP222 and CP226 readers.
//
// ---- PHASE 20: IT ADDS NO ROUTE ----
//
// CP233's audit query boundary already reads records, is already
// bounded, already returns stable codes and already exposes no
// secret - because there is none in the table. Duplicating it
// behind a second endpoint would create a second surface to
// authorize and a second place to get it wrong. This module is a
// library over that boundary, and any future endpoint is a thin
// authenticated GET onto these functions rather than new query
// logic.
//
// ---- READ-ONLY, AND THE IMPORT LIST IS THE PROOF ----
//
// Every import here is a reader or a pure classifier. There is
// no writer in this file: it never calls `appendApprovalAudit`,
// never opens a transaction, never issues an INSERT, UPDATE or
// DELETE, and never touches an allowlist, a rail constant or a
// registry. A verifier that could write would be a verifier that
// could approve.
//
// ---- IT REPAIRS NOTHING ----
//
// PHASE 15. Drift is returned to the caller. This module does
// not revoke, disable, register, refund, freeze or alert.

import {
    findApprovalById,
    listApprovalHistory,
    verifyApprovalChain,
    boundedLimit
} from "./ApprovalAuditStore.js";

import {
    AUDIT_INTEGRITY,
    AUDIT_ENVIRONMENT,
    deriveEnvironment,
    APPROVAL_EVENT
} from "./ApprovalAuditContract.js";

import {
    verifyApproval,
    summariseVerifications,
    VERIFICATION_STATUS,
    DRIFT,
    VERIFIER_VERSION
} from "./ApprovalVerificationContract.js";

import {
    REQUIRED_APPROVAL_AUTHORITY,
    ENVIRONMENT
} from "../payments/ProductionApprovalContract.js";

import {
    evaluateProviderCompatibility
} from "../payments/ProviderCompatibilityContract.js";

import {
    classifyProductionValidator
} from "../payments/ValidatorAttestation.js";

import {
    canonicalNetwork,
    isKnownNetwork,
    isSupportedNetwork,
    validatorRecordFor
} from "../payments/NetworkRegistry.js";

import {
    COMPLIANCE_POLICY_CONFIGURED
} from "../compliance/ComplianceModel.js";

import {
    describeBackupOperations
} from "../operations/BackupOperationalReadiness.js";

import {
    AUTHORITY
} from "../auth/OperatorAuthorityService.js";

import {
    PRODUCTION_DATABASE_NAMES
} from "../config/environment.js";

/** Own, enumerable properties only. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;


export const VERIFICATION_ERROR = Object.freeze({
    INVALID_QUERY: "INVALID_QUERY",
    NOT_FOUND: "NOT_FOUND",
    AUDIT_INTEGRITY_FAILURE: "AUDIT_INTEGRITY_FAILURE"
});


/**
 * The readers the verifier is given, all real, all read-only.
 *
 * Assembled in one place so "which contracts does CP234
 * consume" has a single answer a reader can check, and so a test
 * can substitute one reader without rebuilding the set.
 *
 * `isSupportedNetwork` is adapted because CP220 takes its
 * direction in an options object and the verifier passes it
 * positionally - a shim, in the one place that knows both
 * shapes, rather than either side bending.
 */
export function productionReaders(overrides = {}) {

    return {
        canonicaliseNetwork: canonicalNetwork,
        isKnownNetwork,
        isSupportedNetwork: (network, direction) =>
            isSupportedNetwork(network, { direction }),
        validatorRecordFor,
        classifyValidator: classifyProductionValidator,
        evaluateCompatibility: evaluateProviderCompatibility,
        complianceConfigured: COMPLIANCE_POLICY_CONFIGURED,
        backupOperations: describeBackupOperations({}),
        knownAuthorities: Object.values(AUTHORITY),
        ...overrides
    };

}


/**
 * Which CP232 environment evidence is validated against.
 *
 * ---- THE DERIVED CONTEXT DECIDES, NEVER THE RECORD ----
 *
 * Exported and used in both call sites rather than inlined,
 * because inlining it twice meant a mutant could rewrite one
 * copy to read `record.environment` and the tests could not
 * tell: every fixture's record agrees with its derived context,
 * so the two expressions returned the same value.
 *
 * A record claiming PRODUCTION must never produce PRODUCTION
 * here - that is the hole CP233 closed at write time and it
 * stays closed at read time.
 */
export function evidenceEnvironmentFor(environmentContext) {

    return own(environmentContext, "derived") ===
        AUDIT_ENVIRONMENT.PRODUCTION
        ? ENVIRONMENT.PRODUCTION
        : ENVIRONMENT.NON_PRODUCTION;

}


/**
 * Derives the environment the way CP233 does.
 *
 * Re-derived rather than read from the record, for CP233's
 * reason: a record may not declare where it is. A verifier that
 * trusted the record's own environment field would accept a
 * scratch approval as a production one on the record's say-so,
 * which is the exact hole CP233 closed at write time.
 */
export function currentEnvironment({
    databaseName = process.env.DB_NAME || null,
    nodeEnv = process.env.NODE_ENV || null,
    scratchDatabase = false
} = {}) {

    return deriveEnvironment({
        databaseName,
        nodeEnv,
        productionDatabaseNames: PRODUCTION_DATABASE_NAMES,
        scratchDatabase
    });

}


/**
 * Verify one stored approval against the current system.
 *
 * ---- THE CHAIN IS LOADED BEFORE THE VERDICT ----
 *
 * PHASE 3 wants integrity checked first, and `findApprovalById`
 * can only check a record against ITSELF - the record before it
 * is not loaded, and CP233 says so by returning
 * `chainVerified: false`. So the chain is read here and handed
 * to the verifier, which is what lets a broken LINK be caught
 * rather than only a broken RECORD.
 *
 * @returns {Promise<object>} frozen verification result
 */
export async function verifyStoredApproval(recordId, {
    db = undefined,
    currentEvidence = null,
    now = null,
    checkedAt = null,
    grantedAuthorities = [],
    compatibilityInput = null,
    reconciliationProvisioned = false,
    readers = null,
    environmentContext = null
} = {}) {

    const options = db === undefined ? {} : { db };

    const found = await findApprovalById(recordId, options);

    const resolved = readers || productionReaders();

    const environment = environmentContext ||
        currentEnvironment();

    // A record written in SCRATCH is checked against SCRATCH
    // evidence. One owner for the mapping - see above.
    const evidenceEnvironment =
        evidenceEnvironmentFor(environment);

    if (!found.success) {

        // A malformed id and an absent record are different
        // questions, and CP233 already distinguishes them. The
        // verifier is still run, with no record, so a caller
        // asking about a missing approval still learns the
        // world-only facts - the authority is not provisioned,
        // compliance is not configured - rather than only
        // "not found".
        return verifyApproval({
            record: null,
            environment: evidenceEnvironment,
            now,
            checkedAt,
            grantedAuthorities,
            reconciliationProvisioned,
            ...resolved
        });

    }

    const record = found.record;

    const history = await listApprovalHistory({
        network: record.network,
        provider: record.provider,
        direction: record.direction,
        limit: boundedLimit(200),
        ...options
    });

    const chain = await verifyApprovalChain(options);

    return verifyApproval({
        record,
        // The chain STATUS is what matters, and passing the
        // walked result rather than re-walking it here keeps one
        // chain implementation - CP233's.
        chain: chain.status === AUDIT_INTEGRITY.VALID ||
            chain.status === AUDIT_INTEGRITY.EMPTY
            ? null
            : [record],
        history: history.success ? history.records : null,
        currentEvidence,
        environment: evidenceEnvironment,
        now,
        checkedAt,
        grantedAuthorities,
        compatibilityInput,
        reconciliationProvisioned,
        ...resolved
    });

}


/**
 * Verify every approval for one rail.
 *
 * Bounded by CP233's own page size, and returns results in chain
 * order so a reader sees the history as a narrative - the same
 * choice CP195 and CP233 made and for the same reason.
 */
export async function verifyRail({
    network = null,
    provider = null,
    direction = null,
    db = undefined,
    currentEvidence = null,
    now = null,
    checkedAt = null,
    grantedAuthorities = [],
    compatibilityInput = null,
    reconciliationProvisioned = false,
    readers = null,
    environmentContext = null
} = {}) {

    const options = db === undefined ? {} : { db };

    const history = await listApprovalHistory({
        network, provider, direction, ...options
    });

    if (!history.success) {
        return Object.freeze({
            success: false,
            reason: VERIFICATION_ERROR.INVALID_QUERY
        });
    }

    const resolved = readers || productionReaders();

    const environment = environmentContext || currentEnvironment();

    const evidenceEnvironment =
        evidenceEnvironmentFor(environment);

    const chain = await verifyApprovalChain(options);

    const corrupt = chain.status !== AUDIT_INTEGRITY.VALID &&
        chain.status !== AUDIT_INTEGRITY.EMPTY;

    const results = history.records
        // Only APPROVED rows are verifiable decisions. A terminal
        // row is the END of one, and verifying it as though it
        // were an approval would report drift against something
        // nobody claims is live.
        .filter((record) => record.event === APPROVAL_EVENT.APPROVED)
        .map((record) => verifyApproval({
            record,
            chain: corrupt ? [record] : null,
            history: history.records,
            currentEvidence,
            environment: evidenceEnvironment,
            now,
            checkedAt,
            grantedAuthorities,
            compatibilityInput,
            reconciliationProvisioned,
            ...resolved
        }));

    return Object.freeze({
        success: true,
        subject: history.subject,
        results: Object.freeze(results),
        summary: summariseVerifications(results)
    });

}


/**
 * The posture a status surface asks for.
 *
 * Aggregates only. No approval id, no evidence identity, no
 * subject string - PHASE 21's high-cardinality rule applies to
 * anything derived from an approval, not only to a metric label.
 */
export async function describeVerificationPosture({
    db = undefined,
    now = null,
    reconciliationProvisioned = false,
    readers = null
} = {}) {

    const options = db === undefined ? {} : { db };

    const chain = await verifyApprovalChain(options);
    const environment = currentEnvironment();
    const resolved = readers || productionReaders();

    return Object.freeze({
        verifierVersion: VERIFIER_VERSION,
        environment: own(environment, "derived"),
        auditRecords: chain.count,
        auditIntegrity: chain.integrity,

        // The two standing facts every verification will report
        // until somebody changes them, surfaced here so a
        // dashboard does not have to run a verification to learn
        // them.
        approvalAuthorityProvisioned: Object.values(AUTHORITY)
            .includes(REQUIRED_APPROVAL_AUTHORITY),
        complianceConfigured: resolved.complianceConfigured === true,
        backupReady: own(resolved.backupOperations, "ready") === true,
        reconciliationProvisioned:
            reconciliationProvisioned === true,

        // What this surface is not.
        readOnly: true,
        repairsDrift: false,
        revokesApprovals: false,
        mutatesConfiguration: false,
        contactsProviders: false,
        emitsAlerts: false
    });

}


export default verifyStoredApproval;
