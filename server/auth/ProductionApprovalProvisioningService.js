// ============================================================
// PRODUCTION APPROVAL PROVISIONING - THE DURABLE HALF - CP239
// ============================================================
//
// The only sanctioned way to create, suspend, resume or revoke a
// production approval authority.
//
// ---- IT PROVISIONS NOBODY ----
//
// Nothing here can create a PRODUCTION provisioning authority,
// and no provisioning authority exists, so nothing here can
// create a production APPROVER either. Both refusals are
// enforced in three places:
//
//   the application  the gate below, before any work
//   the schema       026's production_is_unprovisioned CHECK
//   the foreign key  an approver row must name a live
//                    provisioning authority, and a production
//                    one is unwritable
//
// ---- THE AUTHORITY IS LOOKED UP, NEVER PASSED IN ----
//
// CP238's store took `provisioningAuthorities` as a parameter - a
// list of capabilities the caller said they held. That was
// honest for CP238, which had nowhere to look them up. CP239
// has migration 026, so the list is gone: the actor's authority
// is READ FROM THE DATABASE, under the same transaction as the
// write it authorizes.
//
// ---- IT MOUNTS NO ROUTE ----
//
// Nothing in server/routes imports this. CP188 refused to build
// an HTTP endpoint that grants an OPERATIONAL capability, on the
// grounds that the first such endpoint must be guarded by the
// authority it creates, which is circular. That reasoning does
// not get weaker as the capability gets more dangerous.

import pool from "../config/database.js";

import {
    PROVISIONING_CAPABILITY,
    PROVISIONING_REFUSAL,
    PROVISIONING_ACTION,
    PROVISIONING_LIFECYCLE,
    PROVISIONING_STATES,
    LIFECYCLE_REFUSAL,
    provisioningLifecycleFor,
    provisionerCoversScope,
    twoPersonRuleHolds,
    screenProvisioningRequest,
    describeProvisioningPosture
} from "./ProductionApprovalProvisioningContract.js";

import {
    APPROVAL_CAPABILITY,
    SCOPE_AXES
} from "./ProductionApprovalAuthorityContract.js";

import {
    canonicaliseScope,
    AUTHORITY_STATUS
} from "./ProductionApprovalAuthorityStore.js";

import {
    AUDIT_ENVIRONMENT
} from "../audit/ApprovalAuditContract.js";


const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


/** The default term of a newly issued approval authority. */
export const DEFAULT_APPROVAL_TERM_DAYS = 90;


const PROVISIONING_COLUMNS = `
    id, user_id, capability, environment, direction, network,
    provider, status, granted_at, granted_by, expires_at,
    suspended_at, suspended_by, revoked_at, revoked_by,
    revoked_reason, updated_at
`;


/**
 * Reads the actor's live provisioning authority for one scope.
 *
 * ---- ON THE CALLER'S CLIENT, INSIDE THEIR TRANSACTION ----
 *
 * `client` is required, not optional. The authorization read and
 * the write it authorizes must be one atomic unit: a
 * provisioning authority revoked between the check and the
 * insert would otherwise still have created an approver.
 *
 * FOR SHARE rather than FOR UPDATE - this reads the row and must
 * block a concurrent revocation from committing underneath it,
 * but it does not modify the provisioning authority itself.
 */
async function readProvisioningAuthority(client, actorId, scope) {

    const found = await client.query(
        `
        SELECT ${PROVISIONING_COLUMNS}, now() AS read_at
        FROM production_approval_provisioning_authorities
        WHERE user_id = $1
        AND capability = $2
        AND environment = $3
        AND direction = $4
        AND network = $5
        AND provider = $6
        FOR SHARE
        `,
        [actorId, PROVISIONING_CAPABILITY, scope.environment,
            scope.direction, scope.network, scope.provider]
    );

    return found.rows.length === 1 ? found.rows[0] : null;

}


/**
 * Records one provisioning act. Same client, same transaction.
 *
 * ---- NO AUTHORITY WITHOUT AUDIT, NO AUDIT WITHOUT AUTHORITY ----
 *
 * PHASE 10. Both statements run on one connection inside one
 * BEGIN, so a failure in either rolls back the other. The two
 * failures this prevents are an approval authority nobody can
 * attribute, and an audit trail describing a grant that never
 * happened.
 *
 * `occurred_at` is not a parameter. Migration 026 defaults it to
 * `now()` and no caller supplies it - a client timestamp in an
 * audit trail is a client-authored history.
 */
async function appendProvisioningAudit(client, {
    action, actorId, targetId, authorityId, scope,
    previousState, newState, correlationId = null
}) {

    const appended = await client.query(
        `
        INSERT INTO production_approval_provisioning_audit (
            action, actor_id, target_id, authority_id,
            environment, direction, network, provider,
            previous_state, new_state, correlation_id
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
        RETURNING id, action, actor_id, target_id, authority_id,
                  environment, direction, network, provider,
                  previous_state, new_state, correlation_id,
                  occurred_at
        `,
        [action, actorId, targetId, authorityId,
            scope.environment, scope.direction, scope.network,
            scope.provider, previousState, newState,
            correlationId]
    );

    return appended.rows[0];

}


// ============================================================
// PHASE 10 - PROVISION AN APPROVER
// ============================================================

/**
 * Creates a production approval authority, or refuses.
 *
 * The ten steps PHASE 10 asks for, in one transaction:
 *
 *   1. the request may claim nothing        (screen)
 *   2. the environment is DERIVED           (CP233)
 *   3. the scope is canonicalised           (CP229/232/233)
 *   4. the actor's provisioning authority is READ
 *   5. its lifecycle is checked             (live, unexpired)
 *   6. its scope must equal the requested scope
 *   7. the target is looked up, not trusted
 *   8. the two-person rule                  (actor != target)
 *   9. the authority row is inserted
 *  10. the audit row is appended, linked to it
 *
 * All of it, or none of it.
 *
 * @param {string} actorId   from a verified token. NEVER a body.
 * @param {object} request   the screened request
 * @param {object} derivedEnvironment  a CP233 derivation result
 */
export async function provisionApprover(actorId, {
    request = null,
    derivedEnvironment = null,
    now = null,
    correlationId = null,
    termDays = DEFAULT_APPROVAL_TERM_DAYS,
    db = pool
} = {}) {

    const refuse = (reason, axis = null) => Object.freeze({
        success: false, reason, axis,
        authority: null, audit: null
    });

    // ---- 1. THE REQUEST MAY CLAIM NOTHING ----
    const screened = screenProvisioningRequest(request);

    if (!screened.ok) {
        return refuse(screened.refusal, screened.field);
    }

    // ---- 2. THE ENVIRONMENT IS DERIVED, NOT NAMED ----
    if (derivedEnvironment === null ||
        typeof derivedEnvironment !== "object" ||
        Array.isArray(derivedEnvironment)) {
        return refuse(
            PROVISIONING_REFUSAL.ENVIRONMENT_NOT_DERIVED);
    }

    const environment = own(derivedEnvironment, "derived");

    if (!Object.values(AUDIT_ENVIRONMENT).includes(environment)) {
        return refuse(
            PROVISIONING_REFUSAL.ENVIRONMENT_NOT_DERIVED);
    }

    if (typeof actorId !== "string" || !UUID_SHAPE.test(actorId)) {
        return refuse(
            PROVISIONING_REFUSAL
                .APPROVAL_PROVISIONING_AUTHORITY_NOT_PROVISIONED);
    }

    const targetUserId = own(request, "targetUserId");

    if (typeof targetUserId !== "string" ||
        !UUID_SHAPE.test(targetUserId)) {
        return refuse(PROVISIONING_REFUSAL.TARGET_MALFORMED);
    }

    // ---- 8, EARLY. THE TWO-PERSON RULE ----
    //
    // Checked here as well as in the database, and BEFORE the
    // connection is taken, so a self-provisioning attempt does
    // no work at all. The database trigger is the one that
    // cannot be bypassed; this is the one that gives a caller a
    // stable code instead of a constraint name.
    if (!twoPersonRuleHolds(actorId, targetUserId)) {
        return refuse(
            PROVISIONING_REFUSAL.TWO_PERSON_RULE_VIOLATED);
    }

    // ---- 3. CANONICALISE ----
    const canonical = canonicaliseScope({
        environment,
        direction: own(request, "direction"),
        network: own(request, "network"),
        provider: own(request, "provider")
    });

    if (!canonical.ok) {
        return refuse(PROVISIONING_REFUSAL.SCOPE_INCOMPLETE,
            canonical.axis);
    }

    const scope = canonical.scope;

    const client = await db.connect();

    try {

        await client.query("BEGIN");

        // ---- 4. THE ACTOR'S AUTHORITY, READ NOT CLAIMED ----
        const authority =
            await readProvisioningAuthority(client, actorId, scope);

        if (authority === null) {
            await client.query("ROLLBACK");
            return refuse(
                PROVISIONING_REFUSAL
                    .APPROVAL_PROVISIONING_AUTHORITY_NOT_PROVISIONED);
        }

        if (authority.capability !== PROVISIONING_CAPABILITY) {
            await client.query("ROLLBACK");
            return refuse(PROVISIONING_REFUSAL.WRONG_CAPABILITY);
        }

        // ---- 5. LIFECYCLE ----
        const lifecycle = provisioningLifecycleFor(
            authority, authority.read_at);

        if (!PROVISIONING_STATES.includes(lifecycle)) {
            await client.query("ROLLBACK");
            return refuse(LIFECYCLE_REFUSAL.get(lifecycle) ||
                PROVISIONING_REFUSAL
                    .APPROVAL_PROVISIONING_AUTHORITY_NOT_PROVISIONED);
        }

        // ---- 6. EXACT SCOPE - OWNED BY THE QUERY ----
        //
        // There is no scope comparison here, and that is
        // deliberate rather than an omission.
        //
        // readProvisioningAuthority's WHERE clause names all
        // four axes, so a provisioner scoped to one rail simply
        // FINDS NOTHING when asked about another - the refusal
        // above already fired. A second comparison after it
        // would be unreachable, and mutation testing would show
        // it as a branch no test can kill.
        //
        // It also gives the better refusal. A caller who asks
        // about a rail they do not hold is told
        // APPROVAL_PROVISIONING_AUTHORITY_NOT_PROVISIONED and
        // not SCOPE_NOT_GRANTED, so they cannot walk the axes to
        // discover which scopes they DO hold - the same
        // non-oracle reasoning CP238's read path applies.
        //
        // The rule still has an owner and a test: the query is
        // pinned structurally, and provisionerCoversScope is
        // exercised directly by the suite.

        // ---- 7. THE TARGET IS LOOKED UP, NOT TRUSTED ----
        //
        // PHASE 6. A uuid in a request is a claim that somebody
        // exists. The foreign key would catch a fabricated one,
        // but as a constraint violation rather than an answer -
        // and a caller deserves to be told the person is not
        // there.
        const target = await client.query(
            `SELECT id FROM users WHERE id = $1`, [targetUserId]);

        if (target.rows.length !== 1) {
            await client.query("ROLLBACK");
            return refuse(PROVISIONING_REFUSAL.TARGET_NOT_FOUND);
        }

        // ---- 8, AGAIN, AGAINST THE STORED HOLDER ----
        //
        // The early check compared the ACTOR with the target.
        // This compares the HOLDER OF THE AUTHORITY BEING USED
        // with the target, which is the same person only if the
        // actor really holds it - and the row just read says so.
        // Two readings of one rule, from two directions.
        if (!twoPersonRuleHolds(authority.user_id, targetUserId)) {
            await client.query("ROLLBACK");
            return refuse(
                PROVISIONING_REFUSAL.TWO_PERSON_RULE_VIOLATED);
        }

        const expiresAt = new Date(
            Date.now() + termDays * 86_400_000).toISOString();

        // ---- 9. THE AUTHORITY ----
        //
        // ---- WHY THE AUTHORITY IS WRITTEN FIRST ----
        //
        // A first version appended the audit first, reasoning
        // that an audit which cannot be written should stop the
        // grant. It does stop it either way - both statements
        // are in one transaction, so a failure in either rolls
        // the other back and neither row survives.
        //
        // What audit-first cost was the LINK. The authority does
        // not exist until it is inserted, so the audit row was
        // written with a null `authority_id` and the PROVISION
        // act could not be found from the authority it created.
        // PHASE 14 asks for `authority_id` in the evidence, and
        // an audit trail whose first entry is unlinked is one
        // nobody can follow backwards.
        //
        // So: insert, then audit with the real id, both inside
        // the same BEGIN. No authority without audit, no audit
        // without authority, and the two are joined.
        //
        // `provisioned_by` names the authority that was used, so
        // migration 026's trigger can re-check the two-person
        // rule and the scope match against the row rather than
        // against anything this function computed.
        const inserted = await client.query(
            `
            INSERT INTO production_approval_authorities (
                user_id, capability, environment, direction,
                network, provider, status, granted_by,
                expires_at, provisioned_by
            )
            VALUES ($1, $2, $3, $4, $5, $6, 'ACTIVE', $7, $8, $9)
            RETURNING id, user_id, capability, environment,
                      direction, network, provider, status,
                      granted_at, granted_by, expires_at,
                      provisioned_by
            `,
            [targetUserId, APPROVAL_CAPABILITY, scope.environment,
                scope.direction, scope.network, scope.provider,
                authority.user_id, expiresAt, authority.id]
        );

        // ---- 10. THE AUDIT, LINKED TO WHAT IT DESCRIBES ----
        const audit = await appendProvisioningAudit(client, {
            action: PROVISIONING_ACTION.PROVISION,
            actorId,
            targetId: targetUserId,
            authorityId: inserted.rows[0].id,
            scope,
            previousState: PROVISIONING_LIFECYCLE.NOT_PROVISIONED,
            newState: AUTHORITY_STATUS.ACTIVE,
            correlationId
        });

        await client.query("COMMIT");

        return Object.freeze({
            success: true,
            reason: null,
            axis: null,
            authority: inserted.rows[0],
            audit
        });

    } catch (error) {

        await client.query("ROLLBACK").catch(() => {});

        // A trigger or constraint the application should have
        // caught first. It surfaces as a refusal rather than a
        // throw so no caller ever sees a constraint name.
        if (error.code === "23001") {
            return refuse(
                PROVISIONING_REFUSAL.TWO_PERSON_RULE_VIOLATED);
        }

        if (error.code === "23505") {
            return refuse(PROVISIONING_REFUSAL.INVALID_TRANSITION);
        }

        if (error.code === "23514" || error.code === "23503") {
            return refuse(PROVISIONING_REFUSAL.SCOPE_NOT_GRANTED);
        }

        throw error;

    } finally {

        client.release();

    }

}


// ============================================================
// PHASE 11 - THE SAME BOUNDARY FOR EVERY LIFECYCLE MUTATION
// ============================================================

const TRANSITIONS = new Map([
    ["ACTIVE", Object.freeze(["SUSPEND", "REVOKE"])],
    ["SUSPENDED", Object.freeze(["RESUME", "REVOKE"])],
    ["REVOKED", Object.freeze([])]
]);


/**
 * Suspends, resumes or revokes an approval authority.
 *
 * ---- GRANT PROTECTED AND REVOKE PUBLIC IS NOT A DESIGN ----
 *
 * PHASE 11. Every mutation goes through the same gate, reads the
 * same durable authority, and is audited the same way.
 *
 * RESUME is the one that matters most and is tested hardest.
 * Suspension and revocation only ever REDUCE what somebody can
 * do, so an over-permissive path there is a nuisance. Resume
 * RESTORES authority - a reconciliation operator who could reach
 * it could turn a suspended approver back on, which is
 * escalation wearing a maintenance verb.
 */
export async function transitionApprover(actorId, authorityId, action, {
    derivedEnvironment = null,
    reason = null,
    correlationId = null,
    db = pool
} = {}) {

    const refuse = (code) => Object.freeze({
        success: false, reason: code, authority: null, audit: null
    });

    if (!Object.values(PROVISIONING_ACTION).includes(action) ||
        action === PROVISIONING_ACTION.PROVISION) {
        return refuse(PROVISIONING_REFUSAL.INVALID_ACTION);
    }

    if (typeof actorId !== "string" || !UUID_SHAPE.test(actorId)) {
        return refuse(
            PROVISIONING_REFUSAL
                .APPROVAL_PROVISIONING_AUTHORITY_NOT_PROVISIONED);
    }

    if (typeof authorityId !== "string" ||
        !UUID_SHAPE.test(authorityId)) {
        return refuse(PROVISIONING_REFUSAL.AUTHORITY_NOT_FOUND);
    }

    if (derivedEnvironment === null ||
        typeof derivedEnvironment !== "object" ||
        Array.isArray(derivedEnvironment)) {
        return refuse(
            PROVISIONING_REFUSAL.ENVIRONMENT_NOT_DERIVED);
    }

    const environment = own(derivedEnvironment, "derived");

    if (!Object.values(AUDIT_ENVIRONMENT).includes(environment)) {
        return refuse(
            PROVISIONING_REFUSAL.ENVIRONMENT_NOT_DERIVED);
    }

    const client = await db.connect();

    try {

        await client.query("BEGIN");

        const locked = await client.query(
            `
            SELECT id, user_id, capability, environment, direction,
                   network, provider, status
            FROM production_approval_authorities
            WHERE id = $1
            FOR UPDATE
            `,
            [authorityId]
        );

        if (locked.rows.length === 0) {
            await client.query("ROLLBACK");
            return refuse(PROVISIONING_REFUSAL.AUTHORITY_NOT_FOUND);
        }

        const subject = locked.rows[0];

        // ---- THE SUBJECT MUST BE IN THIS ENVIRONMENT ----
        //
        // A TEST-derived caller cannot reach into a PRODUCTION
        // authority, nor the reverse. The derived environment is
        // the caller's world, and the row names its own.
        if (subject.environment !== environment) {
            await client.query("ROLLBACK");
            return refuse(
                PROVISIONING_REFUSAL
                    .APPROVAL_PROVISIONING_AUTHORITY_NOT_PROVISIONED);
        }

        // ---- THE SAME AUTHORITY CHECK AS provisionApprover ----
        const scope = Object.freeze({
            environment: subject.environment,
            direction: subject.direction,
            network: subject.network,
            provider: subject.provider
        });

        const authority =
            await readProvisioningAuthority(client, actorId, scope);

        if (authority === null) {
            await client.query("ROLLBACK");
            return refuse(
                PROVISIONING_REFUSAL
                    .APPROVAL_PROVISIONING_AUTHORITY_NOT_PROVISIONED);
        }

        const lifecycle = provisioningLifecycleFor(
            authority, authority.read_at);

        if (!PROVISIONING_STATES.includes(lifecycle)) {
            await client.query("ROLLBACK");
            return refuse(LIFECYCLE_REFUSAL.get(lifecycle) ||
                PROVISIONING_REFUSAL
                    .APPROVAL_PROVISIONING_AUTHORITY_NOT_PROVISIONED);
        }

        // Scope is owned by readProvisioningAuthority's WHERE
        // clause here too - see provisionApprover for why a
        // second comparison would be unreachable.

        // ---- TWO PEOPLE, STILL ----
        //
        // A provisioner may not suspend, resume or revoke their
        // OWN approval authority - which they should not hold,
        // but if some future path issues one, the separation
        // holds rather than quietly lapsing.
        if (!twoPersonRuleHolds(authority.user_id, subject.user_id)) {
            await client.query("ROLLBACK");
            return refuse(
                PROVISIONING_REFUSAL.TWO_PERSON_RULE_VIOLATED);
        }

        const allowed = TRANSITIONS.get(subject.status) || [];

        if (!allowed.includes(action)) {
            await client.query("ROLLBACK");
            return refuse(PROVISIONING_REFUSAL.INVALID_TRANSITION);
        }

        const PLAN = new Map([
            ["SUSPEND", {
                set: `status = 'SUSPENDED', suspended_at = now(),
                      suspended_by = $2`,
                guard: "$3",
                args: [authorityId, actorId, subject.status],
                next: "SUSPENDED"
            }],
            ["RESUME", {
                set: `status = 'ACTIVE', suspended_at = NULL,
                      suspended_by = NULL`,
                guard: "$2",
                args: [authorityId, subject.status],
                next: "ACTIVE"
            }],
            ["REVOKE", {
                set: `status = 'REVOKED', revoked_at = now(),
                      revoked_by = $2, revoked_reason = $3`,
                guard: "$4",
                args: [authorityId, actorId, reason, subject.status],
                next: "REVOKED"
            }]
        ]);

        const plan = PLAN.get(action);

        const moved = await client.query(
            `
            UPDATE production_approval_authorities
            SET ${plan.set}
            WHERE id = $1
            AND status = ${plan.guard}
            RETURNING id, user_id, capability, environment,
                      direction, network, provider, status,
                      suspended_at, suspended_by, revoked_at,
                      revoked_by, revoked_reason, provisioned_by
            `,
            plan.args
        );

        if (moved.rowCount !== 1) {
            await client.query("ROLLBACK");
            return refuse(PROVISIONING_REFUSAL.INVALID_TRANSITION);
        }

        const audit = await appendProvisioningAudit(client, {
            action,
            actorId,
            targetId: subject.user_id,
            authorityId,
            scope,
            previousState: subject.status,
            newState: plan.next,
            correlationId
        });

        await client.query("COMMIT");

        return Object.freeze({
            success: true,
            reason: null,
            authority: moved.rows[0],
            audit
        });

    } catch (error) {

        await client.query("ROLLBACK").catch(() => {});

        if (error.code === "23001") {
            return refuse(PROVISIONING_REFUSAL.INVALID_TRANSITION);
        }

        throw error;

    } finally {

        client.release();

    }

}


// ============================================================
// READ-ONLY
// ============================================================

/** Every provisioning authority a principal holds. Read-only. */
export async function loadProvisioningAuthorities(userId, {
    db = pool
} = {}) {

    if (typeof userId !== "string" || !UUID_SHAPE.test(userId)) {
        return Object.freeze({
            now: null, authorities: Object.freeze([])
        });
    }

    const found = await db.query(
        `
        SELECT ${PROVISIONING_COLUMNS}, now() AS read_at
        FROM production_approval_provisioning_authorities
        WHERE user_id = $1
        AND capability = $2
        ORDER BY granted_at DESC
        `,
        [userId, PROVISIONING_CAPABILITY]
    );

    return Object.freeze({
        now: found.rows.length > 0 ? found.rows[0].read_at : null,
        authorities: Object.freeze(found.rows)
    });

}


/** The provisioning audit for one authority. Read-only. */
export async function loadProvisioningAudit(authorityId, {
    db = pool
} = {}) {

    if (typeof authorityId !== "string" ||
        !UUID_SHAPE.test(authorityId)) {
        return Object.freeze([]);
    }

    const found = await db.query(
        `
        SELECT id, action, actor_id, target_id, authority_id,
               environment, direction, network, provider,
               previous_state, new_state, correlation_id,
               occurred_at
        FROM production_approval_provisioning_audit
        WHERE authority_id = $1
        ORDER BY occurred_at, id
        `,
        [authorityId]
    );

    return Object.freeze(found.rows);

}


export async function describeProvisioningState({ db = pool } = {}) {

    const counted = await db.query(
        `
        SELECT
            (SELECT COUNT(*)::int
             FROM production_approval_provisioning_authorities)
                AS provisioning_rows,
            (SELECT COUNT(*)::int
             FROM production_approval_provisioning_authorities
             WHERE status = 'ACTIVE') AS active_provisioning_rows,
            (SELECT COUNT(*)::int
             FROM production_approval_provisioning_authorities
             WHERE environment = 'PRODUCTION')
                AS production_provisioning_rows,
            (SELECT COUNT(*)::int
             FROM production_approval_authorities) AS approver_rows
        `
    );

    const row = counted.rows[0];

    return describeProvisioningPosture({
        provisioningRows: row.provisioning_rows,
        activeProvisioningRows: row.active_provisioning_rows,
        productionProvisioningRows:
            row.production_provisioning_rows,
        approverRows: row.approver_rows
    });

}


export { SCOPE_AXES };

export default provisionApprover;
