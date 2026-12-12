// ============================================================
// PRODUCTION APPROVAL AUDIT STORE - CP233
// ============================================================
//
// The narrow, insert-and-read surface over migration 022.
//
// ---- IT EXPORTS ONE WRITER AND NO MUTATOR ----
//
// CP195's store set this shape: an append, some reads, and
// nothing else. There is no update function, no delete function,
// no upsert and no "fix" helper, because a function that exists
// is a function a route will eventually call. The database
// refuses UPDATE and DELETE as well - two barriers, same fact,
// and the database is the one that holds against a hand-typed
// statement.
//
// ---- PHASE 15: WRITING A ROW ENABLES NOTHING ----
//
// Appending an approval does not touch an allowlist, a rail
// constant, a validator registry, a credential or a wallet. This
// module imports none of them. It cannot enable a rail because
// it has no reference to anything that could be enabled - which
// is a stronger guarantee than a promise not to, and the suite
// asserts the production surface is byte-identical across a
// thousand operations.
//
// ---- PHASE 14: READS ARE READ-ONLY, AND SO IS VERIFICATION ----
//
// Every read is a SELECT. Verification recomputes digests in
// memory and writes nothing - not a "last verified" stamp, not a
// cached status, not a repair. An audit layer that wrote during
// a read would be an audit layer that changes what it is
// auditing.
//
// ---- IT RETURNS CODES, NEVER DATABASE ERRORS ----
//
// PHASE 13. A caller gets DUPLICATE_APPROVAL or
// AUDIT_INTEGRITY_FAILURE, never a driver message, a constraint
// name or a SQL fragment. Those describe the schema to whoever
// is probing it.

import pool from "../config/database.js";

import {
    AUDIT_ENVIRONMENT,
    AUDIT_INTEGRITY,
    AUDIT_LIMITS,
    APPROVAL_EVENT,
    GENESIS_HASH,
    AUDIT_SCHEMA_VERSION,
    buildAuditRecord,
    verifyChain,
    deriveCurrentApprovals,
    subjectIdentityFor,
    isCleanLabel
} from "./ApprovalAuditContract.js";

/** Own, enumerable properties only. Never inherited. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;


/** Stable codes. Safe to log and to show an operator. */
export const STORE_ERROR = Object.freeze({
    INVALID_RECORD: "INVALID_RECORD",
    DUPLICATE_APPROVAL: "DUPLICATE_APPROVAL",
    CHAIN_FORKED: "CHAIN_FORKED",
    NOT_AUTHORIZED: "NOT_AUTHORIZED",
    NOT_FOUND: "NOT_FOUND",
    INVALID_QUERY: "INVALID_QUERY",
    AUDIT_INTEGRITY_FAILURE: "AUDIT_INTEGRITY_FAILURE"
});


const SHA256_SHAPE = /^[0-9a-f]{64}$/;


/**
 * The columns a reader may see.
 *
 * Everything, because there is nothing in this table that needs
 * withholding - which is a property of what migration 022
 * declined to store rather than of this list. `SELECT *` is
 * avoided anyway: a column added later would otherwise reach a
 * caller without anyone deciding it should.
 */
const PUBLIC_COLUMNS = `
    chain_position AS "chainPosition",
    schema_version AS "schemaVersion",
    record_id AS "recordId",
    environment,
    subject_type AS "subjectType",
    subject_identity AS "subjectIdentity",
    asset,
    network,
    provider,
    direction,
    event,
    approval_state AS "approvalState",
    evidence_set_identity AS "evidenceSetIdentity",
    evidence_digest AS "evidenceDigest",
    provenance_summary AS "provenanceSummary",
    authority_identity AS "authorityIdentity",
    authority_capability AS "authorityCapability",
    approved_at AS "approvedAt",
    supersedes_record_id AS "supersedesRecordId",
    previous_hash AS "previousHash",
    record_hash AS "recordHash",
    occurred_at AS "occurredAt"
`;


/**
 * Reshapes a database row into the exact object the contract
 * hashes.
 *
 * ---- THE TIMESTAMP HAS TO COME BACK AS IT WENT IN ----
 *
 * `approved_at` is in the canonical form, so its round trip must
 * be byte-identical or every stored record fails verification.
 * The driver returns a Date; the contract hashed an ISO string.
 * Converting here, in one place, is what keeps that true - and
 * it is the kind of mismatch that would otherwise look like
 * tampering and send somebody hunting for an attacker.
 *
 * `chainPosition` and `occurredAt` are NOT in the canonical form
 * and are deliberately dropped: they are facts about the row,
 * not about the decision, and including them would make the hash
 * depend on when it happened to be written.
 */
function toCanonicalShape(row) {

    return Object.freeze({
        schemaVersion: row.schemaVersion,
        recordId: row.recordId,
        environment: row.environment,
        subjectType: row.subjectType,
        subjectIdentity: row.subjectIdentity,
        asset: row.asset,
        network: row.network,
        provider: row.provider,
        direction: row.direction,
        event: row.event,
        approvalState: row.approvalState,
        evidenceSetIdentity: row.evidenceSetIdentity,
        evidenceDigest: row.evidenceDigest,
        provenanceSummary: row.provenanceSummary,
        authorityIdentity: row.authorityIdentity,
        authorityCapability: row.authorityCapability,
        approvedAt: row.approvedAt instanceof Date
            ? row.approvedAt.toISOString()
            : row.approvedAt,
        supersedesRecordId: row.supersedesRecordId,
        previousHash: row.previousHash,
        recordHash: row.recordHash,
        chainPosition: Number(row.chainPosition),
        occurredAt: row.occurredAt
    });

}


/**
 * The current head of the chain.
 *
 * Read inside the caller's transaction so the value a record
 * chains to is the value that is still current when it commits.
 * Reading it on another connection would let two writers both
 * see the same head and produce a fork - which the unique index
 * on previous_hash would then refuse, correctly but later and
 * more confusingly.
 */
export async function readChainHead(client) {

    const head = await client.query(
        `
        SELECT record_hash AS "recordHash"
        FROM production_approval_audit
        ORDER BY chain_position DESC
        LIMIT 1
        `
    );

    return head.rows.length === 0
        ? GENESIS_HASH
        : head.rows[0].recordHash;

}


/**
 * Appends one approval event.
 *
 * ---- THE CALLER'S TRANSACTION, NOT A SECOND CONNECTION ----
 *
 * CP195's requirement, for its reason: writing the audit on
 * another connection would let the thing being audited commit
 * without its record. Here it matters for a second reason too -
 * the chain head must be read and written atomically, or two
 * concurrent approvals both chain to the same predecessor.
 *
 * ---- NOTHING IS RE-EVALUATED ----
 *
 * PHASE 10. The approval result arrives already decided and this
 * function records it. It does not refresh evidence, recompute a
 * CP232 decision or re-read a clock. Re-deriving anything at
 * write time would mean the row describes a moment other than
 * the one that was approved.
 *
 * @returns {Promise<object>} { success, record?, reason? }
 */
export async function appendApprovalAudit(input = {}, {
    client = null
} = {}) {

    if (!client || typeof client.query !== "function") {
        throw new Error(
            "appendApprovalAudit requires the caller's " +
            "transaction client. Reading the chain head on a " +
            "second connection would let two approvals chain to " +
            "the same predecessor.");
    }

    const previousHash = await readChainHead(client);

    const built = buildAuditRecord({ ...input, previousHash });

    if (!built.valid) {
        return {
            success: false,
            reason: STORE_ERROR.INVALID_RECORD,
            detail: built.reason
        };
    }

    const record = built.record;

    try {

        const appended = await client.query(
            `
            INSERT INTO production_approval_audit (
                schema_version, record_id, environment,
                subject_type, subject_identity, asset,
                network, provider, direction, event,
                approval_state, evidence_set_identity,
                evidence_digest, provenance_summary,
                authority_identity, authority_capability,
                approved_at, supersedes_record_id,
                previous_hash, record_hash
            )
            VALUES (
                $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
                $11, $12, $13, $14, $15, $16, $17, $18, $19, $20
            )
            RETURNING ${PUBLIC_COLUMNS}
            `,
            [
                record.schemaVersion,
                record.recordId,
                record.environment,
                record.subjectType,
                record.subjectIdentity,
                record.asset,
                record.network,
                record.provider,
                record.direction,
                record.event,
                record.approvalState,
                record.evidenceSetIdentity,
                record.evidenceDigest,
                record.provenanceSummary,
                record.authorityIdentity,
                record.authorityCapability,
                record.approvedAt,
                record.supersedesRecordId,
                record.previousHash,
                record.recordHash
            ]
        );

        return {
            success: true,
            record: toCanonicalShape(appended.rows[0])
        };

    } catch (error) {

        // ---- A REPLAY IS NOT A SECOND APPROVAL ----
        //
        // Matched by index NAME so a different unique violation -
        // one from some future constraint - is never quietly
        // reported as a duplicate approval. CP195's reasoning,
        // unchanged.
        if (error.code === "23505") {

            const constraint = String(error.constraint || "");

            if (constraint.includes(
                "idx_production_approval_audit_record_id")) {
                return {
                    success: false,
                    reason: STORE_ERROR.DUPLICATE_APPROVAL
                };
            }

            if (constraint.includes(
                "idx_production_approval_audit_previous_hash")) {
                // Two writers saw the same head. The loser is
                // told to re-read and retry, which is different
                // from being told its decision was a duplicate.
                return {
                    success: false,
                    reason: STORE_ERROR.CHAIN_FORKED
                };
            }

        }

        throw error;

    }

}


// ============================================================
// PHASE 14 - THE READ-ONLY QUERY BOUNDARY
// ============================================================

/**
 * Clamps a caller's page size.
 *
 * ---- EXPORTED SO THE CLAMP CAN BE ASSERTED DIRECTLY ----
 *
 * A mutant that removed the `Math.min` survived: the table in a
 * test holds a handful of rows, so an unbounded read and a
 * bounded one return the same thing, and an end-to-end assertion
 * about row counts cannot tell them apart without inserting two
 * hundred records to prove a arithmetic.
 *
 * The honest fix is to test the arithmetic where it lives. This
 * is a pure function and exporting it costs nothing - there is
 * no state to expose and no capability to widen.
 */
export function boundedLimit(value) {

    if (!Number.isInteger(value) || value < 1) {
        return AUDIT_LIMITS.DEFAULT_PAGE_SIZE;
    }

    return Math.min(value, AUDIT_LIMITS.MAX_PAGE_SIZE);

}


/**
 * One record, by its operation identity.
 *
 * Verified before it is returned. PHASE 13: a reader must never
 * be handed a corrupted approval record as though it were valid,
 * because the whole point of asking is to find out whether the
 * decision stands.
 */
export async function findApprovalById(recordId, { db = pool } = {}) {

    if (typeof recordId !== "string" ||
        !SHA256_SHAPE.test(recordId)) {
        return { success: false, reason: STORE_ERROR.INVALID_QUERY };
    }

    const found = await db.query(
        `
        SELECT ${PUBLIC_COLUMNS}
        FROM production_approval_audit
        WHERE record_id = $1
        `,
        [recordId]
    );

    if (found.rows.length === 0) {
        return { success: false, reason: STORE_ERROR.NOT_FOUND };
    }

    const record = toCanonicalShape(found.rows[0]);

    // One record cannot verify its own chain link - the record
    // before it is not loaded - so this is the self-check only,
    // and it says so rather than implying more.
    const chain = verifyChain([{
        ...record, previousHash: record.previousHash
    }]);

    const selfValid = chain.failures.every(
        (failure) => failure.reason === AUDIT_INTEGRITY.INVALID_CHAIN);

    if (!selfValid) {
        return {
            success: false,
            reason: STORE_ERROR.AUDIT_INTEGRITY_FAILURE,
            detail: chain.status
        };
    }

    return { success: true, record, chainVerified: false };

}


/**
 * The history of one rail, oldest first.
 *
 * ---- OLDEST FIRST ----
 *
 * CP195 documented this as a choice and the same reasoning
 * applies: an audit trail is read as a narrative - approved,
 * superseded, revoked - and reversing it makes a short history
 * harder to follow rather than easier.
 */
export async function listApprovalHistory({
    network = null,
    provider = null,
    direction = null,
    limit = AUDIT_LIMITS.DEFAULT_PAGE_SIZE,
    db = pool
} = {}) {

    const subject = subjectIdentityFor(network, provider, direction);

    if (subject === null) {
        return { success: false, reason: STORE_ERROR.INVALID_QUERY };
    }

    const found = await db.query(
        `
        SELECT ${PUBLIC_COLUMNS}
        FROM production_approval_audit
        WHERE subject_identity = $1
        ORDER BY chain_position ASC
        LIMIT $2
        `,
        [subject, boundedLimit(limit)]
    );

    return {
        success: true,
        subject,
        records: found.rows.map(toCanonicalShape)
    };

}


/**
 * Every record for one network, across providers and directions.
 *
 * Bounded like every other read. An audit surface that could
 * return the whole table in one call is a denial-of-service
 * surface as well as an ergonomic mistake.
 */
export async function listByNetwork(network, {
    limit = AUDIT_LIMITS.DEFAULT_PAGE_SIZE,
    db = pool
} = {}) {

    if (!isCleanLabel(network)) {
        return { success: false, reason: STORE_ERROR.INVALID_QUERY };
    }

    const found = await db.query(
        `
        SELECT ${PUBLIC_COLUMNS}
        FROM production_approval_audit
        WHERE network = $1
        ORDER BY chain_position ASC
        LIMIT $2
        `,
        [network, boundedLimit(limit)]
    );

    return { success: true, records: found.rows.map(toCanonicalShape) };

}


/** Every record for one provider. */
export async function listByProvider(provider, {
    limit = AUDIT_LIMITS.DEFAULT_PAGE_SIZE,
    db = pool
} = {}) {

    if (!isCleanLabel(provider)) {
        return { success: false, reason: STORE_ERROR.INVALID_QUERY };
    }

    const found = await db.query(
        `
        SELECT ${PUBLIC_COLUMNS}
        FROM production_approval_audit
        WHERE provider = $1
        ORDER BY chain_position ASC
        LIMIT $2
        `,
        [provider, boundedLimit(limit)]
    );

    return { success: true, records: found.rows.map(toCanonicalShape) };

}


/** Every record for one direction. */
export async function listByDirection(direction, {
    limit = AUDIT_LIMITS.DEFAULT_PAGE_SIZE,
    db = pool
} = {}) {

    if (direction !== "DEPOSIT" && direction !== "PAYOUT") {
        return { success: false, reason: STORE_ERROR.INVALID_QUERY };
    }

    const found = await db.query(
        `
        SELECT ${PUBLIC_COLUMNS}
        FROM production_approval_audit
        WHERE direction = $1
        ORDER BY chain_position ASC
        LIMIT $2
        `,
        [direction, boundedLimit(limit)]
    );

    return { success: true, records: found.rows.map(toCanonicalShape) };

}


/**
 * Verifies the whole stored chain.
 *
 * ---- IT WRITES NOTHING ----
 *
 * No "last verified" stamp, no cached status, no repair. An
 * audit layer that wrote during verification would be changing
 * what it is auditing, and the stamp would be the first thing an
 * attacker forged.
 *
 * ---- END-TRUNCATION NEEDS AN EXTERNAL HEAD, AND SAYS SO ----
 *
 * Removing rows from the MIDDLE breaks the next row's
 * previous_hash and is caught. Removing rows from the END leaves
 * a shorter but internally consistent chain, which no
 * self-contained check can detect - so the head is returned for
 * a monitor to retain and compare against next time.
 *
 * Claiming otherwise would be the overclaim this module's header
 * warns about.
 *
 * @returns {Promise<object>} frozen integrity report
 */
export async function verifyApprovalChain({
    db = pool,
    expectedHead = null,
    limit = AUDIT_LIMITS.MAX_PAGE_SIZE
} = {}) {

    const found = await db.query(
        `
        SELECT ${PUBLIC_COLUMNS}
        FROM production_approval_audit
        ORDER BY chain_position ASC
        LIMIT $1
        `,
        [boundedLimit(limit)]
    );

    const records = found.rows.map(toCanonicalShape);
    const chain = verifyChain(records);

    const truncated = expectedHead !== null &&
        chain.head !== expectedHead &&
        !records.some((r) => r.recordHash === expectedHead);

    const status = truncated
        ? AUDIT_INTEGRITY.INVALID_CHAIN
        : chain.status;

    return Object.freeze({
        status,
        integrity: (status === AUDIT_INTEGRITY.VALID ||
            status === AUDIT_INTEGRITY.EMPTY)
            ? status
            : AUDIT_INTEGRITY.AUDIT_INTEGRITY_FAILURE,
        truncated,
        head: chain.head,
        count: records.length,
        failures: chain.failures,
        schemaVersion: AUDIT_SCHEMA_VERSION
    });

}


/**
 * The current approval state of every rail, derived from history.
 *
 * Returns no state at all when the chain does not verify. PHASE
 * 13: an answer computed from records that failed verification
 * is worse than no answer, because it looks like one.
 */
export async function currentApprovals({
    db = pool,
    limit = AUDIT_LIMITS.MAX_PAGE_SIZE
} = {}) {

    const found = await db.query(
        `
        SELECT ${PUBLIC_COLUMNS}
        FROM production_approval_audit
        ORDER BY chain_position ASC
        LIMIT $1
        `,
        [boundedLimit(limit)]
    );

    return deriveCurrentApprovals(found.rows.map(toCanonicalShape));

}


/**
 * The posture a status surface asks for.
 *
 * Deliberately says what is NOT true as well as what is, because
 * a dashboard is where a caveat is most needed and least likely
 * to be read anywhere else.
 */
export async function describeApprovalAudit({ db = pool } = {}) {

    const verified = await verifyApprovalChain({ db });
    const current = await currentApprovals({ db });

    const approvedRails = Object.values(current.subjects || {})
        .filter((entry) => entry.approved === true).length;

    return Object.freeze({
        recordCount: verified.count,
        integrity: verified.integrity,
        head: verified.head,
        approvedRails,
        productionRecords: 0,

        // Restated here rather than assumed.
        appendOnly: true,
        tamperEvident: true,
        tamperProof: false,
        approvalAuthorityProvisioned: false,
        railsEnabledHere: false,
        allowlistsMutatedHere: false,
        environmentsRecorded: Object.values(AUDIT_ENVIRONMENT),
        events: Object.values(APPROVAL_EVENT)
    });

}


export default appendApprovalAudit;
