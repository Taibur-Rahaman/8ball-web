// ============================================================
// PRODUCTION APPROVAL AUTHORITY - THE DURABLE LIFECYCLE - CP238
// ============================================================
//
// Grant, suspend, resume, revoke and read the scoped capability
// CP237 defined - and refuse, today, to grant a production one.
//
// ---- IT PROVISIONS NOBODY ----
//
// Every path that would create a PRODUCTION-scoped authority
// terminates at PROVISIONING_AUTHORITY_NOT_PROVISIONED, and it
// would terminate there even if this module were wrong: migration
// 025's `production_is_unprovisioned` CHECK refuses the row
// outright. The application refusal exists so the caller gets a
// stable code rather than a constraint violation; the database
// refusal exists because an application check is only as good as
// the last person who edited it.
//
// ---- THE CAPABILITY THAT WOULD GRANT THIS DOES NOT EXIST ----
//
// PHASE 9 of the brief, and the most important thing in this
// file. A production approval authority has to be granted BY
// somebody, and the only capability this platform grants anybody
// is RECONCILIATION_OPERATOR.
//
// Letting that grant this would collapse the entire boundary:
// every reconciliation operator could hand themselves - or a
// colleague - the ability to approve a money rail, which is the
// exact escalation CP237 spent a checkpoint preventing.
//
// So the provisioning capability is NAMED and NOT CREATED:
//
//     PRODUCTION_ACTIVATION_APPROVER_PROVISIONER
//         = NOT_PROVISIONED
//
// It is absent from CP188's vocabulary, absent from GRANTABLE,
// and absent from migration 015's CHECK - the same three-deep
// absence the approver capability itself has. CP238 does not add
// it. The checkpoint that decides to provision production
// approvers is where that decision belongs, and it will have to
// be made in a diff by somebody who read this.
//
// ---- IT IS NOT AN HTTP SURFACE ----
//
// Nothing routes here. CP188 refused to create POST /grant for
// an operational capability, on the grounds that an endpoint
// granting privilege is the escalation problem an authorization
// layer exists to prevent, and that the first such endpoint would
// have to be guarded by the authority it creates. All of that is
// more true of this capability, not less.

import pool from "../config/database.js";

import {
    APPROVAL_CAPABILITY,
    AUTHORITY_STATE,
    SCOPE_AXES,
    isCompleteScope,
    scopeIdentityFor,
    lifecycleState,
    isExpired
} from "./ProductionApprovalAuthorityContract.js";

import {
    APPROVAL_DIRECTION,
    isCleanLabel,
    APPROVAL_LIMITS
} from "../payments/ProductionApprovalContract.js";

import {
    AUDIT_ENVIRONMENT
} from "../audit/ApprovalAuditContract.js";

import {
    canonicalNetwork
} from "../payments/NetworkRegistry.js";


/** Own, enumerable properties only. Never inherited. CP167. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


// ============================================================
// PHASE 9 - THE MISSING PROVISIONING CAPABILITY
// ============================================================

/**
 * The capability that would be allowed to grant an approver.
 *
 * NAMED so its absence is checkable - the CP217-A31 pattern.
 * A test asserts it is absent from CP188's vocabulary, from
 * GRANTABLE and from migration 015's CHECK, so the day somebody
 * adds it the binding fails and has to be narrowed deliberately.
 */
export const REQUIRED_PROVISIONING_AUTHORITY =
    "PRODUCTION_ACTIVATION_APPROVER_PROVISIONER";


/**
 * Capabilities that must never be accepted as provisioning
 * authority.
 *
 * RECONCILIATION_OPERATOR heads the list because it is the only
 * capability anybody actually holds, which makes it the only one
 * an escalation could realistically use.
 */
export const NOT_PROVISIONING_AUTHORITIES = Object.freeze([
    "RECONCILIATION_OPERATOR",
    "WITHDRAWAL_REVIEW_OPERATOR",
    APPROVAL_CAPABILITY,
    "ADMIN", "ADMINISTRATOR", "SUPER_ADMIN", "SUPERADMIN",
    "SUPERUSER", "ROOT", "OWNER", "*", "ALL", "ANY"
]);


// ============================================================
// STATUS - WHAT THE DATABASE STORES
// ============================================================

/**
 * The three stored states.
 *
 * ---- THREE, NOT FOUR ----
 *
 * EXPIRED is not stored. It is a function of `expires_at`
 * against DATABASE time, and a stored copy would be wrong for as
 * long as it took some job to notice - a window in which a
 * lapsed authority reads as live. `lifecycleFor` below derives
 * it, which is the same decision CP237 made when it refused to
 * add a fifth state to its vocabulary.
 */
export const AUTHORITY_STATUS = Object.freeze({
    ACTIVE: "ACTIVE",
    SUSPENDED: "SUSPENDED",
    REVOKED: "REVOKED"
});


export const ALL_AUTHORITY_STATUSES = Object.freeze(
    Object.values(AUTHORITY_STATUS));


/**
 * The full lifecycle a reader sees, including the derived one.
 *
 * Mapped onto CP237's vocabulary rather than inventing a second:
 * ACTIVE is CP237's PROVISIONED, and EXPIRED collapses to
 * NOT_PROVISIONED there. This map is what keeps the storage
 * terminology and the semantic terminology from drifting apart.
 */
export const LIFECYCLE = Object.freeze({
    ACTIVE: "ACTIVE",
    SUSPENDED: "SUSPENDED",
    REVOKED: "REVOKED",
    EXPIRED: "EXPIRED"
});


/** Exactly one lifecycle state authorizes. */
export const AUTHORIZING_LIFECYCLE = Object.freeze([
    LIFECYCLE.ACTIVE
]);


export const STORE_ERROR = Object.freeze({

    /**
     * The terminal for every production attempt.
     *
     * Distinct from CP237's APPROVAL_AUTHORITY_NOT_PROVISIONED,
     * and deliberately: that one means "you hold no approval
     * authority", this one means "nobody holds the authority
     * that would let them GIVE you one". They are different
     * facts and send a reader to different places.
     */
    PROVISIONING_AUTHORITY_NOT_PROVISIONED:
        "PROVISIONING_AUTHORITY_NOT_PROVISIONED",

    INVALID_PRINCIPAL: "INVALID_PRINCIPAL",
    INVALID_GRANTOR: "INVALID_GRANTOR",
    SELF_GRANT_REFUSED: "SELF_GRANT_REFUSED",
    INVALID_CAPABILITY: "INVALID_CAPABILITY",
    INVALID_SCOPE: "INVALID_SCOPE",
    INVALID_ENVIRONMENT: "INVALID_ENVIRONMENT",
    INVALID_DIRECTION: "INVALID_DIRECTION",
    INVALID_NETWORK: "INVALID_NETWORK",
    INVALID_PROVIDER: "INVALID_PROVIDER",
    INVALID_TERM: "INVALID_TERM",
    CALLER_SUPPLIED_STATUS: "CALLER_SUPPLIED_STATUS",
    DUPLICATE_ACTIVE_SCOPE: "DUPLICATE_ACTIVE_SCOPE",
    AUTHORITY_NOT_FOUND: "AUTHORITY_NOT_FOUND",
    INVALID_TRANSITION: "INVALID_TRANSITION",
    NOT_AUTHORIZED_TO_MANAGE: "NOT_AUTHORIZED_TO_MANAGE"

});


/** The columns a caller may ever see. No secret exists to omit. */
const PUBLIC_COLUMNS = `
    id,
    user_id,
    capability,
    environment,
    direction,
    network,
    provider,
    status,
    granted_at,
    granted_by,
    expires_at,
    suspended_at,
    suspended_by,
    revoked_at,
    revoked_by,
    revoked_reason,
    updated_at,

    -- CP239. Which provisioning authority issued this grant.
    -- NOT NULL with a foreign key, so "who gave this person the
    -- payout rail" is answered by following a key rather than
    -- by reading a log.
    provisioned_by
`;


// ============================================================
// PHASE 5 - CANONICAL VALIDATION, BORROWED NOT RESTATED
// ============================================================

/**
 * Canonicalises a scope, or says which axis is wrong.
 *
 * ---- EVERY AXIS IS SOMEBODY ELSE'S VOCABULARY ----
 *
 * environment  CP233's AUDIT_ENVIRONMENT
 * direction    CP232's APPROVAL_DIRECTION
 * network      CP229's canonicalNetwork, which also folds case
 * provider     CP232's isCleanLabel
 *
 * Not one of them is redefined here. A second definition of
 * "which chains exist" is a thing that can disagree with the
 * first, and the disagreement would be silent until the day a
 * grant was written for a chain the rest of the system had
 * forgotten.
 *
 * ---- ALIASES CANNOT CREATE A SECOND SCOPE ----
 *
 * `canonicalNetwork` upper-cases and trims, so `usdt_tron` and
 * ` USDT_TRON ` both become `USDT_TRON` and land on the same row
 * of the unique index. Without that, two grants that look
 * identical to a human would be two live authorities.
 *
 * @returns {object} frozen { ok, scope?, reason?, axis? }
 */
export function canonicaliseScope(scope) {

    const refuse = (reason, axis = null) =>
        Object.freeze({ ok: false, reason, axis, scope: null });

    if (scope === null || typeof scope !== "object" ||
        Array.isArray(scope)) {
        return refuse(STORE_ERROR.INVALID_SCOPE);
    }

    const environment = own(scope, "environment");

    if (!Object.values(AUDIT_ENVIRONMENT).includes(environment)) {
        return refuse(STORE_ERROR.INVALID_ENVIRONMENT,
            "environment");
    }

    const direction = own(scope, "direction");

    if (!Object.values(APPROVAL_DIRECTION).includes(direction)) {
        return refuse(STORE_ERROR.INVALID_DIRECTION, "direction");
    }

    // CP229 owns "which chain is this". It returns null for an
    // unknown chain, for the NETWORK_UNRESOLVED sentinel, and
    // for anything that is not a string - so a wildcard, a null
    // and a typo all land in the same refusal.
    const network = canonicalNetwork(own(scope, "network"));

    if (network === null) {
        return refuse(STORE_ERROR.INVALID_NETWORK, "network");
    }

    const provider = own(scope, "provider");

    // No provider has been selected, so there is no closed list
    // to check against - the rule is on SHAPE. The wildcard
    // words are refused explicitly because a provider column IS
    // free text, which makes it the one axis where "*" could
    // otherwise be written and mean something to a future reader.
    if (!isCleanLabel(provider, 64) ||
        /[*%?]/.test(provider) ||
        ["ALL", "ANY", "EVERY", "-"]
            .includes(provider.toUpperCase())) {
        return refuse(STORE_ERROR.INVALID_PROVIDER, "provider");
    }

    const canonical = Object.freeze({
        environment, direction, network, provider
    });

    // CP237 remains the semantic authority on what a complete
    // scope is. This asks it rather than re-deciding.
    if (!isCompleteScope(canonical)) {
        return refuse(STORE_ERROR.INVALID_SCOPE);
    }

    return Object.freeze({
        ok: true, scope: canonical, reason: null, axis: null
    });

}


/**
 * The lifecycle a stored row is actually in, right now.
 *
 * ---- `now` COMES FROM THE DATABASE ----
 *
 * Every caller in this module passes the value PostgreSQL
 * returned in the same query that read the row, so the decision
 * is made against one clock. A client timestamp is never a
 * parameter, and the application's own clock is not used either:
 * two application servers with drifting clocks would disagree
 * about whether the same authority had lapsed.
 */
export function lifecycleFor(row, now) {

    if (row === null || typeof row !== "object" ||
        Array.isArray(row)) {
        return LIFECYCLE.REVOKED;
    }

    const status = own(row, "status");

    if (status === AUTHORITY_STATUS.SUSPENDED) {
        return LIFECYCLE.SUSPENDED;
    }

    // ---- REVOKED HAS NO BRANCH OF ITS OWN, DELIBERATELY ----
    //
    // A first version tested for it explicitly, above this
    // default, and mutation testing showed the branch was
    // unreachable-by-observation: deleting it changed nothing,
    // because the default below already answers REVOKED.
    //
    // Rather than keep a line that exists only to be covered, it
    // is gone and the default OWNS the answer. That also makes
    // the fail-closed rule easier to read: everything that is
    // not ACTIVE and not SUSPENDED is REVOKED, including a
    // status nobody recognises.
    //
    // An unreadable status is not a reason to allow anything,
    // and REVOKED is the right fail-closed answer because it is
    // the one no caller treats as temporary.
    if (status !== AUTHORITY_STATUS.ACTIVE) {
        return LIFECYCLE.REVOKED;
    }

    const expires = own(row, "expires_at");

    const at = expires instanceof Date
        ? expires.getTime()
        : Date.parse(expires);

    const asked = now instanceof Date
        ? now.getTime()
        : Date.parse(now);

    // PHASE 7's boundary, stated once: now < expires_at is
    // active, now >= expires_at is expired. An unreadable term
    // or an unreadable clock is expired, because a term nobody
    // can evaluate is not a term anybody should be trusted under.
    if (!Number.isFinite(at) || !Number.isFinite(asked) ||
        asked >= at) {
        return LIFECYCLE.EXPIRED;
    }

    return LIFECYCLE.ACTIVE;

}


/** Does this stored row authorize, right now? */
export function rowAuthorizes(row, now) {
    return AUTHORIZING_LIFECYCLE.includes(lifecycleFor(row, now));
}


/**
 * A stored row, as CP237's contract expects to receive it.
 *
 * The bridge between the two halves: the database speaks
 * snake_case and stores three statuses, CP237 speaks camelCase
 * and knows four states. Converting in one place means the
 * contract never learns about columns and the table never learns
 * about CP237's vocabulary.
 */
export function asAuthorityRecord(row, now) {

    if (row === null || typeof row !== "object") {
        return null;
    }

    const lifecycle = lifecycleFor(row, now);

    const iso = (value) =>
        value === null || value === undefined
            ? undefined
            : new Date(value).toISOString();

    return Object.freeze({
        capability: own(row, "capability"),
        principal: own(row, "user_id"),

        // ACTIVE becomes PROVISIONED; everything else maps to the
        // CP237 state that refuses for the same reason. EXPIRED
        // has no CP237 state and becomes NOT_PROVISIONED, which
        // is exactly what CP237 decided an expired grant is.
        state: lifecycle === LIFECYCLE.ACTIVE
            ? AUTHORITY_STATE.PROVISIONED
            : (lifecycle === LIFECYCLE.SUSPENDED
                ? AUTHORITY_STATE.SUSPENDED
                : (lifecycle === LIFECYCLE.REVOKED
                    ? AUTHORITY_STATE.REVOKED
                    : AUTHORITY_STATE.NOT_PROVISIONED)),

        scope: Object.freeze({
            environment: own(row, "environment"),
            direction: own(row, "direction"),
            network: own(row, "network"),
            provider: own(row, "provider")
        }),

        revokedAt: iso(own(row, "revoked_at")),
        suspendedAt: iso(own(row, "suspended_at")),
        expiresAt: iso(own(row, "expires_at"))
    });

}


// ============================================================
// PHASE 8 / 9 - GRANT, AND WHY IT REFUSES
// ============================================================

/**
 * Issues a scoped approval authority, or refuses.
 *
 * ---- A PRODUCTION GRANT IS REFUSED, ALWAYS ----
 *
 * There is no argument, flag, environment variable or option
 * that makes it succeed. The refusal is
 * PROVISIONING_AUTHORITY_NOT_PROVISIONED and it is checked
 * FIRST, before the scope is even validated, so no production
 * grant attempt does any work.
 *
 * The `provisioningAuthorities` parameter is how a future
 * checkpoint will wire in a real provisioner: it is a list of
 * capabilities the CALLER was found to hold, looked up durably,
 * never claimed. Today nothing can put
 * PRODUCTION_ACTIVATION_APPROVER_PROVISIONER in it, because the
 * capability does not exist in any vocabulary - so today every
 * production attempt refuses.
 *
 * ---- THE ENVIRONMENT IS NOT A PARAMETER OF ITS OWN ----
 *
 * It arrives inside `scope`, and the CALLER of this function is
 * expected to have derived it - see grantScopedAuthority's
 * wrapper in the test harness and the read path below, both of
 * which take CP233's derivation result. A string parameter named
 * `environment` would be somewhere to write "PRODUCTION", and
 * the CHECK constraint would then be the only thing standing
 * between a typo and a production approver.
 *
 * @param {object} options
 * @param {string} options.userId       who receives it
 * @param {string} options.grantedBy    who decided
 * @param {object} options.scope        the four CP237 axes
 * @param {string} options.expiresAt    ISO-8601, finite
 * @param {string[]} [options.provisioningAuthorities]
 *   capabilities the GRANTOR holds. Looked up, never claimed.
 * @returns {Promise<object>}
 */
export async function grantScopedAuthority({
    userId,
    grantedBy,
    scope = null,
    expiresAt = null,
    provisioningAuthorities = [],

    // ---- CP239: THE PROVISIONING AUTHORITY THAT ISSUED THIS ----
    //
    // Migration 026 made `provisioned_by` NOT NULL with a
    // foreign key, so this is now REQUIRED - an approval
    // authority cannot exist without naming the provisioning
    // authority that created it.
    //
    // It is not merely recorded. 026's trigger reads the
    // referenced row and refuses the INSERT unless that
    // authority is live, unexpired, held by somebody OTHER than
    // the recipient, and scoped to exactly the same four axes.
    // The two-person rule and the scope match therefore hold
    // against this table by any path, including raw SQL.
    provisionedBy = null,
    db = pool
} = {}) {

    const refuse = (reason, axis = null) => Object.freeze({
        success: false, reason, axis, authority: null
    });

    const canonical = canonicaliseScope(scope);

    // ---- THE PROVISIONING GATE, FIRST ----
    //
    // Before the principal, before the term, before anything
    // touches the database. A production grant attempt must do
    // no work at all - not even a shape check that might leak
    // whether some other input was acceptable.
    if (canonical.ok &&
        canonical.scope.environment === AUDIT_ENVIRONMENT.PRODUCTION) {

        if (!Array.isArray(provisioningAuthorities) ||
            !provisioningAuthorities.includes(
                REQUIRED_PROVISIONING_AUTHORITY)) {
            return refuse(
                STORE_ERROR.PROVISIONING_AUTHORITY_NOT_PROVISIONED);
        }

    }

    if (!canonical.ok) {
        return refuse(canonical.reason, canonical.axis);
    }

    if (typeof userId !== "string" || !UUID_SHAPE.test(userId)) {
        return refuse(STORE_ERROR.INVALID_PRINCIPAL);
    }

    if (typeof grantedBy !== "string" ||
        !UUID_SHAPE.test(grantedBy)) {
        return refuse(STORE_ERROR.INVALID_GRANTOR);
    }

    // Stated in the application as well as the database, so the
    // caller gets a code rather than a constraint name.
    if (userId === grantedBy) {
        return refuse(STORE_ERROR.SELF_GRANT_REFUSED);
    }

    // ---- THE TERM IS REQUIRED AND MUST BE IN THE FUTURE ----
    //
    // Checked against DATABASE time, not the application's - the
    // comparison happens in SQL below. What is checked here is
    // only that a term was supplied and is a readable instant,
    // because a missing term is a caller mistake worth naming
    // rather than a constraint violation.
    if (!isCleanLabel(expiresAt, 40) ||
        !Number.isFinite(Date.parse(expiresAt))) {
        return refuse(STORE_ERROR.INVALID_TERM);
    }

    const { environment, direction, network, provider } =
        canonical.scope;

    try {

        const inserted = await db.query(
            `
            INSERT INTO production_approval_authorities (
                user_id, capability, environment, direction,
                network, provider, status, granted_by,
                expires_at, provisioned_by
            )
            VALUES ($1, $2, $3, $4, $5, $6, 'ACTIVE', $7, $8, $9)
            RETURNING ${PUBLIC_COLUMNS}
            `,
            [userId, APPROVAL_CAPABILITY, environment, direction,
                network, provider, grantedBy, expiresAt,
                provisionedBy]
        );

        return Object.freeze({
            success: true,
            reason: null,
            axis: null,
            authority: inserted.rows[0]
        });

    } catch (error) {

        // ---- THE DATABASE IS THE DUPLICATE BARRIER ----
        //
        // Not a SELECT-then-INSERT, which is a race two
        // concurrent grants both lose. This INSERTs and lets the
        // partial unique index refuse the second, then reports
        // it as a duplicate scope. The same pattern
        // openDiscrepancy and createDestination already use, and
        // the reason the index is PARTIAL on status = 'ACTIVE'.
        if (error.code === "23505" &&
            String(error.constraint || "").includes(
                "idx_production_approval_authorities_live")) {
            return refuse(STORE_ERROR.DUPLICATE_ACTIVE_SCOPE);
        }

        // ---- A CHECK THE APPLICATION SHOULD HAVE CAUGHT ----
        //
        // It surfaces as a refusal rather than a throw so a
        // caller never sees a constraint name, and the detail
        // stays server-side. Which refusal depends on WHICH
        // constraint: a first version answered INVALID_SCOPE for
        // every 23514, which told somebody who supplied a term
        // in the past that their scope was wrong.
        if (error.code === "23514") {

            const constraint = String(error.constraint || "");

            // The database's own statement that production is
            // unprovisioned. Reported as the provisioning
            // refusal, not as a malformed scope, because that is
            // what it means - and it is the answer even if the
            // application gate above were somehow bypassed.
            if (constraint.includes("production_is_unprovisioned")) {
                return refuse(
                    STORE_ERROR
                        .PROVISIONING_AUTHORITY_NOT_PROVISIONED);
            }

            if (constraint.includes("term_is_forward")) {
                return refuse(STORE_ERROR.INVALID_TERM);
            }

            if (constraint.includes("no_self_grant")) {
                return refuse(STORE_ERROR.SELF_GRANT_REFUSED);
            }

            if (constraint.includes("capability_check")) {
                return refuse(STORE_ERROR.INVALID_CAPABILITY);
            }

            return refuse(STORE_ERROR.INVALID_SCOPE);

        }

        if (error.code === "23503") {
            return refuse(STORE_ERROR.INVALID_PRINCIPAL);
        }

        // ---- CP239: MIGRATION 026's TRIGGER ----
        //
        // The provisioning authority is absent, not live, held
        // by the recipient, or scoped to a different rail. All
        // four are the same answer to a caller: you may not
        // create this. The detail stays server-side.
        if (error.code === "23001" || error.code === "23502") {
            return refuse(
                STORE_ERROR.PROVISIONING_AUTHORITY_NOT_PROVISIONED);
        }

        throw error;

    }

}


// ============================================================
// PHASE 10 / 11 - REVOKE, SUSPEND, RESUME
// ============================================================

/** Which lifecycle acts may follow which stored status. */
const TRANSITIONS = new Map([
    [AUTHORITY_STATUS.ACTIVE,
        Object.freeze(["SUSPEND", "REVOKE"])],
    [AUTHORITY_STATUS.SUSPENDED,
        Object.freeze(["RESUME", "REVOKE"])],
    // REVOKED is terminal. The trigger enforces it too.
    [AUTHORITY_STATUS.REVOKED, Object.freeze([])]
]);


/**
 * Moves one authority through the lifecycle, atomically.
 *
 * ---- WHO MAY DO THIS ----
 *
 * The same capability that may grant one:
 * PRODUCTION_ACTIVATION_APPROVER_PROVISIONER, which nobody
 * holds. A reconciliation operator cannot revoke, suspend or -
 * most importantly - RESUME a production approval authority.
 *
 * Resume is the one that matters most. Revocation and suspension
 * only ever reduce what somebody can do, so an over-permissive
 * revoke path is a nuisance. Resume RESTORES authority, and a
 * resume path a reconciliation operator could reach would be a
 * way to turn a suspended approver back on - escalation by
 * another name.
 *
 * ---- THE SCOPE IS NOT A PARAMETER ----
 *
 * There is no way to change what an authority covers. The
 * UPDATE names only lifecycle columns, and migration 025's
 * trigger refuses an UPDATE that touches the scope, the holder,
 * the capability, the term or the provenance even if some future
 * caller tries.
 *
 * @param {string} authorityId
 * @param {string} action  SUSPEND | RESUME | REVOKE
 * @param {object} options
 */
export async function transitionAuthority(authorityId, action, {
    actorId = null,
    reason = null,
    managingAuthorities = [],
    db = pool
} = {}) {

    const refuse = (code) => Object.freeze({
        success: false, reason: code, authority: null
    });

    // ---- AUTHORITY FIRST, BEFORE THE RECORD IS READ ----
    //
    // A caller who may not manage these learns nothing about the
    // authority, not even whether the id names one.
    if (!Array.isArray(managingAuthorities) ||
        !managingAuthorities.includes(
            REQUIRED_PROVISIONING_AUTHORITY)) {
        return refuse(
            STORE_ERROR.PROVISIONING_AUTHORITY_NOT_PROVISIONED);
    }

    if (typeof authorityId !== "string" ||
        !UUID_SHAPE.test(authorityId)) {
        return refuse(STORE_ERROR.AUTHORITY_NOT_FOUND);
    }

    if (typeof actorId !== "string" || !UUID_SHAPE.test(actorId)) {
        return refuse(STORE_ERROR.INVALID_GRANTOR);
    }

    if (!["SUSPEND", "RESUME", "REVOKE"].includes(action)) {
        return refuse(STORE_ERROR.INVALID_TRANSITION);
    }

    if (reason !== null &&
        !isCleanLabel(reason, 200)) {
        return refuse(STORE_ERROR.INVALID_TRANSITION);
    }

    const client = await db.connect();

    try {

        await client.query("BEGIN");

        // ---- READ UNDER A LOCK ----
        //
        // Two managers acting at once therefore serialise: the
        // first moves the row, the second re-reads the new
        // status and is refused INVALID_TRANSITION rather than
        // overwriting a decision it never saw.
        const locked = await client.query(
            `
            SELECT id, status
            FROM production_approval_authorities
            WHERE id = $1
            FOR UPDATE
            `,
            [authorityId]
        );

        if (locked.rows.length === 0) {
            await client.query("ROLLBACK");
            return refuse(STORE_ERROR.AUTHORITY_NOT_FOUND);
        }

        const current = locked.rows[0].status;
        const allowed = TRANSITIONS.get(current) || [];

        if (!allowed.includes(action)) {
            await client.query("ROLLBACK");
            return refuse(STORE_ERROR.INVALID_TRANSITION);
        }

        // ---- SQL AND ARGUMENTS BUILT TOGETHER, PER ACTION ----
        //
        // Hardcoded per action, chosen only after the current
        // status is known under the lock - the shape
        // applyReviewTransition uses, for the same reason: the
        // columns an act writes are a property of the act, not a
        // parameter somebody could supply.
        //
        // The argument list is built alongside the SQL rather
        // than shared. A uniform list was the first version and
        // PostgreSQL refused it 42P18: SUSPEND never mentions
        // the reason parameter, so its type is undeterminable -
        // a bind is not allowed to carry a parameter the
        // statement does not use.
        //
        // RESUME takes no actor column at all. It CLEARS the
        // suspension rather than stamping a new fact, and
        // inventing a column to record who cleared it would be
        // storing something no constraint could keep honest.
        const PLAN = new Map([

            ["SUSPEND", {
                set: `status = 'SUSPENDED',
                      suspended_at = now(),
                      suspended_by = $2`,
                guard: "$3",
                args: [authorityId, actorId, current]
            }],

            ["RESUME", {
                set: `status = 'ACTIVE',
                      suspended_at = NULL,
                      suspended_by = NULL`,
                guard: "$2",
                args: [authorityId, current]
            }],

            ["REVOKE", {
                set: `status = 'REVOKED',
                      revoked_at = now(),
                      revoked_by = $2,
                      revoked_reason = $3`,
                guard: "$4",
                args: [authorityId, actorId, reason, current]
            }]

        ]);

        const plan = PLAN.get(action);

        const moved = await client.query(
            `
            UPDATE production_approval_authorities
            SET ${plan.set}
            WHERE id = $1
            AND status = ${plan.guard}
            RETURNING ${PUBLIC_COLUMNS}
            `,
            plan.args
        );

        if (moved.rowCount !== 1) {
            // The lock should make this impossible. It rolls
            // back and refuses rather than retrying, because a
            // row that moved under a held lock is a fact nobody
            // has explained.
            await client.query("ROLLBACK");
            return refuse(STORE_ERROR.INVALID_TRANSITION);
        }

        await client.query("COMMIT");

        return Object.freeze({
            success: true,
            reason: null,
            authority: moved.rows[0]
        });

    } catch (error) {

        await client.query("ROLLBACK").catch(() => {});
        throw error;

    } finally {

        client.release();

    }

}


// ============================================================
// PHASE 14 - THE READ PATH. READ-ONLY, AND SAYS SO.
// ============================================================

/**
 * Loads a principal's live authorities and the database's clock.
 *
 * ---- ONE STATEMENT, ONE CLOCK ----
 *
 * `now()` is selected alongside the rows, so expiry is judged
 * against the same instant the rows were read at. Reading the
 * rows and then asking the application what time it is would
 * leave a window - small, but the kind that makes an incident
 * report say "intermittently".
 *
 * ---- IT WRITES NOTHING ----
 *
 * No INSERT, no UPDATE, no renewal, no auto-provision, no
 * lazy-expire that rewrites a status column. An authorization
 * read that mutates is an authorization read that can be
 * replayed into a grant.
 */
export async function loadAuthorities(userId, { db = pool } = {}) {

    if (typeof userId !== "string" || !UUID_SHAPE.test(userId)) {
        return Object.freeze({
            now: null, authorities: Object.freeze([])
        });
    }

    const found = await db.query(
        `
        SELECT ${PUBLIC_COLUMNS}, now() AS read_at
        FROM production_approval_authorities
        WHERE user_id = $1
        AND capability = $2
        ORDER BY granted_at DESC
        `,
        [userId, APPROVAL_CAPABILITY]
    );

    return Object.freeze({
        now: found.rows.length > 0 ? found.rows[0].read_at : null,
        authorities: Object.freeze(found.rows)
    });

}


/**
 * Does this principal hold a live authority for this scope?
 *
 * The nine steps PHASE 14 asks for, in order:
 *
 *   1. the principal is already authenticated - `userId` comes
 *      from a verified token and there is no other way in
 *   2. the environment arrives DERIVED (CP233), not named
 *   3. the requested scope is canonicalised
 *   4. the authority is loaded, with the database's clock
 *   5. the capability is checked
 *   6. the status is checked
 *   7. the expiry is checked against that clock
 *   8. the scope is matched exactly, axis by axis
 *   9. a frozen result is returned
 *
 * @returns {Promise<object>} frozen
 */
export async function authorizeScope(userId, {
    derivedEnvironment = null,
    direction = null,
    network = null,
    provider = null,
    db = pool
} = {}) {

    const refuse = (reason, axis = null) => Object.freeze({
        authorized: false, reason, axis,
        scopeIdentity: null, authorityId: null
    });

    // ---- 2. DERIVED, NOT NAMED ----
    //
    // A CP233 derivation RESULT, not a string. CP237 established
    // why: a string parameter is somewhere to write
    // "PRODUCTION".
    if (derivedEnvironment === null ||
        typeof derivedEnvironment !== "object" ||
        Array.isArray(derivedEnvironment)) {
        return refuse(STORE_ERROR.INVALID_ENVIRONMENT,
            "environment");
    }

    const environment = own(derivedEnvironment, "derived");

    if (!Object.values(AUDIT_ENVIRONMENT).includes(environment)) {
        return refuse(STORE_ERROR.INVALID_ENVIRONMENT,
            "environment");
    }

    // ---- 3. CANONICALISE ----
    const canonical = canonicaliseScope({
        environment, direction, network, provider
    });

    if (!canonical.ok) {
        return refuse(canonical.reason, canonical.axis);
    }

    // ---- 4. LOAD, WITH THE DATABASE'S CLOCK ----
    const held = await loadAuthorities(userId, { db });

    if (held.authorities.length === 0) {
        return refuse(
            STORE_ERROR.AUTHORITY_NOT_FOUND);
    }

    for (const row of held.authorities) {

        // ---- 5. CAPABILITY ----
        //
        // Equality against one constant. The query already
        // filters on it; this is the second reading, because a
        // future change to that WHERE clause should not silently
        // widen what counts.
        if (row.capability !== APPROVAL_CAPABILITY) {
            continue;
        }

        // ---- 6 AND 7. STATUS AND EXPIRY, TOGETHER ----
        if (!rowAuthorizes(row, held.now)) {
            continue;
        }

        // ---- 8. EXACT SCOPE, AXIS BY AXIS ----
        const matched = SCOPE_AXES.every((axis) =>
            String(row[axis]).trim() ===
            String(canonical.scope[axis]).trim());

        if (matched) {
            return Object.freeze({
                authorized: true,
                reason: null,
                axis: null,
                scopeIdentity: scopeIdentityFor(canonical.scope),
                authorityId: row.id
            });
        }

    }

    // ---- NOTHING MATCHED ----
    //
    // One refusal, whatever the reason. A caller learns that
    // they are not authorized for this scope, and not WHICH of
    // their grants came closest - which would let somebody with
    // one narrow grant enumerate the shape of the others.
    return refuse(STORE_ERROR.AUTHORITY_NOT_FOUND);

}


// ============================================================
// POSTURE
// ============================================================

/**
 * What this platform can say about stored approval authority.
 *
 * Counts every row, revoked ones included, because "has this
 * ever been granted" is the question an auditor asks and the
 * answer this platform wants to give is zero.
 */
export async function describeAuthorityPosture({ db = pool } = {}) {

    const counted = await db.query(
        `
        SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (
                WHERE status = 'ACTIVE')::int AS active,
            COUNT(*) FILTER (
                WHERE environment = 'PRODUCTION')::int AS production
        FROM production_approval_authorities
        `
    );

    const row = counted.rows[0];

    return Object.freeze({
        capability: APPROVAL_CAPABILITY,
        provisioningCapability: REQUIRED_PROVISIONING_AUTHORITY,
        provisioningProvisioned: false,

        totalRows: row.total,
        activeRows: row.active,
        productionRows: row.production,

        // ---- `provisioned` MEANS PRODUCTION-PROVISIONED ----
        //
        // A first version defined it as `activeRows > 0`, which
        // read `true` the moment a test wrote a synthetic
        // SCRATCH grant. Technically accurate, and exactly the
        // kind of field somebody screenshots into an incident
        // channel under the heading "are we provisioned".
        //
        // The question this platform needs answered is whether a
        // PRODUCTION approver exists. Synthetic grants in a
        // scratch database are not that, and the separate counts
        // above are there for anybody who wants the rest.
        provisioned: row.production > 0,

        scopeAxes: SCOPE_AXES,
        storedStatuses: ALL_AUTHORITY_STATUSES,
        authorizingLifecycle: AUTHORIZING_LIFECYCLE
    });

}


export { isExpired, lifecycleState };

export default authorizeScope;
