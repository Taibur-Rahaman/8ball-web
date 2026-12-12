import express from "express";

import authenticate from "../middleware/authenticate.js";

import {
    authorizeReconciliationReview,
    AUTHORITY_ERROR
} from "../reconciliation/ReconciliationAuthority.js";

import {
    acknowledgeDiscrepancy,
    resolveDiscrepancy,
    REVIEW_ERROR
} from "../reconciliation/ReconciliationReviewService.js";

import {
    getDiscrepancy,
    listDiscrepancies,
    applyReviewTransition,
    isDiscrepancyId,
    STORE_ERROR,
    LIST_LIMITS
} from "../reconciliation/ReconciliationDiscrepancyStore.js";

import {
    describeReconciliationHealth,
    SNAPSHOT_FIELDS
} from "../reconciliation/ReconciliationOperationalState.js";

import {
    describeRunHistory
} from "../reconciliation/ReconciliationRunStore.js";

import {
    describeAlertPosture,
    POSTURE_FIELDS
} from "../reconciliation/OperationalAlertContract.js";

import {
    listReviewAudit,
    AUDIT_LIMITS
} from "../reconciliation/ReconciliationAuditStore.js";

import {
    screenReviewRequest,
    REVIEW_REFUSAL
} from "../reconciliation/ReviewIntegrityContract.js";

const router = express.Router();

// ============================================================
// RECONCILIATION REVIEW - AN OPERATOR SURFACE, NOT AN ADMIN ONE
// ============================================================
//
// CP189. Four endpoints, and they are the only four.
//
// ---- WHY THIS IS NOT /api/admin ----
//
// There is no admin role in this codebase and CP188 deliberately
// did not create one - it created a CAPABILITY,
// RECONCILIATION_OPERATOR, that grants exactly this and nothing
// else. An /api/admin prefix would be a promise that more is
// coming and a place for the next privileged thing to be added
// without its own review.
//
// tournament.routes.js refuses to expose its lifecycle operations
// for the same reason. This router exposes ONE subject.
//
// ---- WHAT AN OPERATOR CAN DO HERE ----
//
// Read discrepancies, and move one through CP186's lifecycle.
// That is the whole surface. There is no create, no delete, no
// edit, no bulk action, and no endpoint that touches a wallet, an
// escrow, a withdrawal or a payout. A reconciliation review is an
// operational act; correcting a balance, if one ever genuinely
// needs correcting, is a separate deliberate act through the
// authoritative services and is not reachable from here.
//
// ---- THE CLIENT SUPPLIES NO IDENTITY AND NO AUTHORITY ----
//
// Every handler takes the actor from req.userId, set by
// authenticate.js from a VERIFIED bearer token, and passes it as
// the SEPARATE FIRST argument the review service requires. The
// body is read for exactly two fields - expectedStatus and note -
// and neither can name a person or a capability.
//
// ---- EVERY RECORD IS OPERATOR-VISIBLE, DELIBERATELY ----
//
// Unlike withdrawals, a discrepancy has no owner. It is a finding
// ABOUT a wallet, not a thing belonging to its holder, and an
// operator reviewing "is this wallet's ledger sound" needs to see
// findings across wallets by definition. So there is no ownership
// filter here - the authority check IS the access control, which
// is why it guards the read endpoints too and not only the
// mutations.

/**
 * The capability gate.
 *
 * ---- IT IS SEPARATE FROM authenticate, AND RUNS AFTER IT ----
 *
 * authenticate answers "who are you" and returns 401. This
 * answers "may you" and returns 403. Two questions, two statuses,
 * two middlewares - and in that order, so an unauthenticated
 * caller is told it is unauthenticated rather than learning the
 * state of this gate instead. WithdrawalRouteTest Q1 pins the
 * same ordering for the same reason on the withdrawal router.
 *
 * ---- IT READS THE DATABASE EVERY TIME ----
 *
 * CP188's authority is durable and uncached, so a revoked
 * operator is refused on their very next request - no token to
 * expire, no cache to invalidate.
 */
async function requireReconciliationOperator(req, res, next) {

    try {

        const decision =
            await authorizeReconciliationReview(req.userId);

        if (decision.authorized) {
            return next();
        }

        // 403, not 404. The caller is authenticated and is being
        // told their capability is insufficient, which is a fact
        // they can act on - a 404 here would be the route lying
        // to somebody who may legitimately be about to be granted
        // the capability.
        return res.status(403).json({
            success: false,
            error: decision.reason ||
                AUTHORITY_ERROR.NOT_RECONCILIATION_OPERATOR
        });

    } catch (error) {

        // The PostgreSQL detail stays server-side. The log
        // carries the failure and nothing about the request - no
        // user id, no path.
        console.error(
            "[reconciliation] authority check failed:",
            error.message);

        return res.status(500).json({
            success: false, error: "RECONCILIATION_UNAVAILABLE"
        });

    }

}

/**
 * The status a refusal deserves.
 *
 * A Map for the CP167 reason - `TABLE[key] || FALLBACK` answers
 * for "constructor" on a plain object, and a lookup deciding an
 * HTTP status must inherit nothing.
 *
 * Anything absent from this map is 400, never 500: an unmapped
 * refusal is still a refusal, and the 500 path is reserved for
 * something that actually threw.
 */
const REFUSAL_STATUS = new Map([
    [AUTHORITY_ERROR.NOT_AUTHENTICATED, 401],
    [AUTHORITY_ERROR.NOT_RECONCILIATION_OPERATOR, 403],
    [REVIEW_ERROR.NOT_AUTHENTICATED, 401],
    [REVIEW_ERROR.NOT_RECONCILIATION_OPERATOR, 403],
    [STORE_ERROR.DISCREPANCY_NOT_FOUND, 404],
    [REVIEW_ERROR.INVALID_TRANSITION, 409],
    [REVIEW_ERROR.STALE_DISCREPANCY_STATE, 409],
    [STORE_ERROR.STALE_DISCREPANCY_STATE, 409],
    [STORE_ERROR.INVALID_TRANSITION, 409],
    [REVIEW_ERROR.INVALID_NOTE, 400],
    [REVIEW_ERROR.INVALID_DISCREPANCY, 400],
    [REVIEW_ERROR.INVALID_TIMESTAMP, 400],
    [STORE_ERROR.INVALID_STATUS, 400],
    [STORE_ERROR.INVALID_ACTOR, 400],
    [STORE_ERROR.INVALID_DISCREPANCY, 400],

    // ---- CP236: THE REVIEW-INTEGRITY REFUSALS ----
    //
    // Three 403s and three 400s, and the split is the point.
    //
    // 403 is "you are who you say you are, you hold the operator
    // capability, and what you just asked for is not within it".
    // Claiming to be somebody else, asking to approve or enable a
    // rail, and asking to reconfigure one are all requests for an
    // AUTHORITY this account does not have - so they get the same
    // status as a non-operator hitting this router at all, and the
    // sender learns their attempt was refused rather than reading
    // a 200 and assuming it worked.
    //
    // 400 is "the request is malformed". An environment the client
    // does not get to declare, a reason outside the vocabulary, a
    // missing reason and an unrecognised field are all mistakes a
    // legitimate operator can make and fix.
    [REVIEW_REFUSAL.CALLER_SUPPLIED_IDENTITY, 403],
    [REVIEW_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED, 403],
    [REVIEW_REFUSAL.CONFIGURATION_NOT_AN_OPERATOR_ACT, 403],
    [REVIEW_REFUSAL.CALLER_SUPPLIED_ENVIRONMENT, 400],
    [REVIEW_REFUSAL.UNKNOWN_REVIEW_FIELD, 400],
    [REVIEW_REFUSAL.MALFORMED_REVIEW_REQUEST, 400],
    [REVIEW_REFUSAL.INVALID_RESOLUTION_REASON, 400],
    [REVIEW_REFUSAL.RESOLUTION_REASON_REQUIRED, 400],
    [REVIEW_REFUSAL.RESOLUTION_REASON_NOT_EARNED, 400]
]);

const statusFor = (reason) => REFUSAL_STATUS.get(reason) || 400;

/**
 * What a discrepancy looks like over HTTP.
 *
 * ---- AN ALLOWLIST, NOT A SPREAD ----
 *
 * Every field is named. A column added to the table in some
 * future migration does not appear here until somebody adds it
 * deliberately, which is the difference between a response shape
 * and a database dump.
 *
 * There is nothing sensitive to omit - migration 016 has no
 * metadata column, no address, no token and no amount - but the
 * allowlist is what keeps that true after the next migration.
 */
function present(row) {

    return {
        id: row.id,
        discrepancyType: row.discrepancy_type,
        severity: row.severity,
        status: row.status,
        subjectUserId: row.subject_user_id,
        subjectWithdrawalId: row.subject_withdrawal_id,
        expected: row.expected_value,
        observed: row.observed_value,
        source: row.source,
        openedAt: row.opened_at,
        lastObservedAt: row.last_observed_at,
        observationCount: row.observation_count,
        acknowledgedAt: row.acknowledged_at,
        acknowledgedBy: row.acknowledged_by,
        acknowledgementNote: row.acknowledgement_note,
        resolvedAt: row.resolved_at,
        resolvedBy: row.resolved_by,
        resolutionNote: row.resolution_note,
        // CP236. Named deliberately, like every field above it.
        resolutionReason: row.resolution_reason,
        // CP235. Which approval a finding is about, and what
        // drifted - the three columns migration 023 added. An
        // operator investigating needs to know WHICH approval;
        // they are not given the evidence, and CP233 made sure
        // there is none stored to give.
        subjectApprovalId: row.subject_approval_id,
        driftCode: row.drift_code,
        driftDirection: row.drift_direction,
        discrepancyKey: row.discrepancy_key
    };

}

/**
 * What an AUDIT EVENT looks like over HTTP.
 *
 * ---- AN ALLOWLIST, LIKE present() ----
 *
 * Eight fields, every one named. Migration 018 has no amount, no
 * balance, no wallet, no withdrawal, no destination, no provider,
 * no credential, no metadata and no free text - so there is
 * nothing here to redact - but the allowlist is what keeps that
 * true after the next migration rather than relying on the table
 * staying as it is.
 *
 * The actor is the authenticated uuid and nothing else. No email,
 * no username, no join.
 */
function presentAudit(row) {

    return {
        id: row.id,
        auditKey: row.audit_key,
        discrepancyId: row.discrepancy_id,
        actorId: row.actor_id,
        action: row.action,
        previousStatus: row.previous_status,
        nextStatus: row.next_status,
        occurredAt: row.occurred_at
    };

}

/**
 * What a RUN looks like over HTTP.
 *
 * ---- AN ALLOWLIST, LIKE present() ----
 *
 * Every field named. Migration 017 has no amount, no balance, no
 * wallet, no withdrawal, no metadata and no payload column - the
 * numbers here are COUNTS OF FINDINGS - but the allowlist is what
 * keeps that true after the next migration rather than relying on
 * the table staying as it is.
 *
 * `completed` is derived rather than exposing the caller to a
 * null timestamp they have to interpret: an incomplete run is the
 * state CP192 most needs an operator to recognise, so the
 * response says it in a word.
 */
function presentRun(row) {

    if (!row) {
        return null;
    }

    return {
        id: row.id,
        startedAt: row.started_at,
        completedAt: row.completed_at,
        completed: row.completed_at !== null,
        outcome: row.outcome,
        attempted: row.attempted,
        opened: row.opened,
        seen: row.seen,
        skipped: row.skipped,
        failed: row.failed,
        failureClassification: row.failure_classification
    };

}

/**
 * The one place an unexpected throw becomes a response.
 *
 * The PostgreSQL detail stays server-side: a client that could
 * read it would learn the schema. The log carries the failure and
 * nothing about the request.
 */
function failed(res, where, error) {

    console.error(
        `[reconciliation] ${where} failed:`, error.message);

    return res.status(500).json({
        success: false, error: "RECONCILIATION_FAILED"
    });

}

// ============================================================
// GET /api/reconciliation/discrepancies
// ============================================================
//
// Bounded. Three filters, each matched against a closed
// vocabulary by the store, a page size clamped to MAX_PAGE_SIZE,
// and a deterministic order. There is no free-text search, no
// sort parameter and no column parameter - every one of those is
// a way for a listing endpoint to become an arbitrary query
// engine over a money-adjacent table.

router.get(
    "/discrepancies",
    authenticate,
    requireReconciliationOperator,
    async (req, res) => {

        try {

            const asInt = (value) => {
                const parsed = Number.parseInt(value, 10);
                return Number.isSafeInteger(parsed) ? parsed : null;
            };

            const page = await listDiscrepancies({
                status: req.query.status,
                severity: req.query.severity,
                discrepancyType: req.query.type,
                limit: asInt(req.query.limit) ||
                    LIST_LIMITS.DEFAULT_PAGE_SIZE,
                offset: asInt(req.query.offset) || 0
            });

            return res.status(200).json({
                success: true,
                discrepancies: page.discrepancies.map(present),
                limit: page.limit,
                offset: page.offset
            });

        } catch (error) {
            return failed(res, "list", error);
        }

    }
);

// ============================================================
// GET /api/reconciliation/discrepancies/:id
// ============================================================

router.get(
    "/discrepancies/:id",
    authenticate,
    requireReconciliationOperator,
    async (req, res) => {

        try {

            // ---- SHAPE FIRST, BEFORE POSTGRESQL ----
            //
            // CP180.5c.1's lesson: an id of the wrong shape makes
            // `WHERE id = $1` raise 22P02 rather than return no
            // rows, and a raised error is not a refusal - it
            // surfaces as a 500 where the honest answer is a 404.
            // The store checks this too; checking here means a
            // malformed id never even reaches it.
            if (!isDiscrepancyId(req.params.id)) {
                return res.status(404).json({
                    success: false,
                    error: STORE_ERROR.DISCREPANCY_NOT_FOUND
                });
            }

            const found = await getDiscrepancy(req.params.id);

            if (!found.success) {
                return res.status(statusFor(found.reason)).json({
                    success: false, error: found.reason
                });
            }

            return res.status(200).json({
                success: true,
                discrepancy: present(found.discrepancy)
            });

        } catch (error) {
            return failed(res, "read", error);
        }

    }
);

/**
 * The two mutations differ by one function, so they share this.
 *
 * ---- req.userId FIRST AND SEPARATELY ----
 *
 * Exactly as reserveWithdrawal takes it: the actor is the
 * SEPARATE FIRST argument and the body is passed nowhere near
 * it. The body contributes two fields, both validated downstream,
 * and there is no branch here that reads req.body.actorId,
 * .operatorId, .authority or .role - the review service has no
 * parameter for any of them, so a caller supplying one is
 * supplying a field that reaches nothing.
 *
 * The third argument - authority - is omitted entirely, so the
 * service takes its DEFAULT: a durable database read. It is not
 * derived from anything a client sent.
 */
function reviewHandler(review, where) {

    return async (req, res) => {

        try {

            // ---- CP236: THE BODY IS SCREENED ON SIGHT ----
            //
            // Before the id is parsed and before PostgreSQL is
            // touched, because a request carrying `approved: true`
            // or somebody else's `operatorId` should not cause the
            // server to do any work on its behalf - and because a
            // refusal issued after the lookup would double as an
            // oracle for whether an id names a real finding.
            //
            // CP232 and CP233 both refuse a caller-supplied
            // verdict this way for the same reason. Phase 0 found
            // this handler silently IGNORING those fields and
            // answering 200: nothing was granted, but the sender
            // had no way to learn their attempt had been refused
            // rather than honoured, and neither did the next
            // person to read this function.
            //
            // Passing the screen grants nothing. The capability
            // middleware has already run, CP186's state machine
            // still has to allow the move, and the actor still
            // comes from the token.
            const screened = screenReviewRequest(req.body);

            if (!screened.ok) {
                return res.status(statusFor(screened.refusal)).json({
                    success: false, error: screened.refusal
                });
            }

            if (!isDiscrepancyId(req.params.id)) {
                return res.status(404).json({
                    success: false,
                    error: STORE_ERROR.DISCREPANCY_NOT_FOUND
                });
            }

            const current = await getDiscrepancy(req.params.id);

            if (!current.success) {
                return res.status(statusFor(current.reason)).json({
                    success: false, error: current.reason
                });
            }

            const body = req.body || {};

            const outcome = await review(
                req.userId,
                {
                    // The record as it is RIGHT NOW, read a
                    // moment ago. The store re-reads it under
                    // FOR UPDATE before writing, so this is the
                    // caller's view and not the authority.
                    //
                    // The TYPE comes from the row the server just
                    // read, never from the body - it is what
                    // decides whether a reason is owed, so a
                    // client able to supply it could decide that
                    // no reason was owed. `discrepancyType` is
                    // absent from ACCEPTED_REVIEW_FIELDS and the
                    // screen above refuses it.
                    discrepancy: {
                        discrepancyId: current.discrepancy.id,
                        status: current.discrepancy.status,
                        discrepancyType:
                            current.discrepancy.discrepancy_type
                    },
                    expectedStatus: body.expectedStatus,
                    occurredAt: new Date().toISOString(),
                    note: body.note,
                    resolutionReason: screened.reason,
                    persist: { applyReviewTransition }
                }
            );

            if (!outcome.success) {
                return res.status(statusFor(outcome.reason)).json({
                    success: false, error: outcome.reason
                });
            }

            return res.status(200).json({
                success: true,
                discrepancy: present(outcome.discrepancy),
                action: outcome.audit.action,
                previousStatus: outcome.audit.previousStatus,
                nextStatus: outcome.audit.nextStatus
            });

        } catch (error) {
            return failed(res, where, error);
        }

    };

}

// ============================================================
// POST /api/reconciliation/discrepancies/:id/acknowledge
// POST /api/reconciliation/discrepancies/:id/resolve
// ============================================================
//
// POST rather than PATCH, matching the repository's existing
// shape: tournament.routes.js names POST /:id/cancel as the
// lifecycle-action convention, and withdrawals.routes.js follows
// it. There is no router.delete anywhere in server/.
//
// Both require expectedStatus in the body - CP187's
// compare-and-set, which is what stops a second operator holding
// a stale view from overwriting a decision it never saw.

router.post(
    "/discrepancies/:id/acknowledge",
    authenticate,
    requireReconciliationOperator,
    reviewHandler(acknowledgeDiscrepancy, "acknowledge")
);

router.post(
    "/discrepancies/:id/resolve",
    authenticate,
    requireReconciliationOperator,
    reviewHandler(resolveDiscrepancy, "resolve")
);

// ============================================================
// GET /api/reconciliation/discrepancies/:id/audit
// ============================================================
//
// CP195. The history of one discrepancy: who moved it, from which
// status to which, and when.
//
// ---- IT IS UNDER THE DISCREPANCY, NOT AT THE TOP LEVEL ----
//
// A collection endpoint over ALL audit rows would be a different
// thing: a searchable record of operator behaviour across the
// platform. This answers one question about one row, which is the
// question an operator reviewing that row actually has.
//
// ---- OLDEST FIRST ----
//
// Documented because it is a choice. The listing above orders
// newest-first because it is a QUEUE of work to pick up; this is
// a STORY of what already happened, and a story reads forwards.
//
// ---- THE ACTOR IS A UUID ----
//
// The one already established by authentication, and nothing
// more. No join to users, no email, no username - an operator
// needs to know WHICH account acted, and that is what a uuid
// says. Widening it would make this endpoint a way to enumerate
// account details through the audit trail.

router.get(
    "/discrepancies/:id/audit",
    authenticate,
    requireReconciliationOperator,
    async (req, res) => {

        try {

            // Shape first, before PostgreSQL. CP180.5c.1.
            if (!isDiscrepancyId(req.params.id)) {
                return res.status(404).json({
                    success: false,
                    error: STORE_ERROR.DISCREPANCY_NOT_FOUND
                });
            }

            // The discrepancy must exist. Otherwise an unknown id
            // would answer 200 with an empty history, which tells
            // a caller that the id is valid-but-unreviewed rather
            // than unknown - a small oracle, and free to close.
            const found = await getDiscrepancy(req.params.id);

            if (!found.success) {
                return res.status(statusFor(found.reason)).json({
                    success: false, error: found.reason
                });
            }

            const history = await listReviewAudit(req.params.id, {
                limit: AUDIT_LIMITS.DEFAULT_PAGE_SIZE
            });

            if (!history.success) {
                return res.status(statusFor(history.reason)).json({
                    success: false, error: history.reason
                });
            }

            return res.status(200).json({
                success: true,
                discrepancyId: found.discrepancy.id,
                audit: history.audit.map(presentAudit),
                limit: history.limit
            });

        } catch (error) {
            return failed(res, "audit", error);
        }

    }
);

// ============================================================
// GET /api/reconciliation/status
// ============================================================
//
// CP191. The fifth endpoint, and the reason it is here rather
// than anywhere else.
//
// ---- WHY NOT /readyz ----
//
// Because a load balancer reads /readyz, and a bookkeeping
// discrepancy is not a reason to stop sending traffic to a
// healthy process. Coupling them would take an accounting
// incident and turn it into an outage - every instance finding
// the same mismatch, every instance rotated out. health.routes.js
// also keeps those endpoints unauthenticated and deliberately
// free of inventory: "a health check is a yes/no, not an
// inventory". This is operator information and sits behind the
// operator's authorization.
//
// ---- WHY NOT /api/admin OR /api/ops ----
//
// Neither namespace exists in this repository and CP188 refused
// to create a generic administrator. This is the reconciliation
// operator's own surface, guarded by the capability that already
// gates the four endpoints above, and it exposes reconciliation
// and nothing else.
//
// ---- WHAT IT IS NOT ----
//
// Not overall service health. It answers "how is RECONCILIATION",
// and the field is named `health` inside a reconciliation
// response for that reason.
//
// ---- AND IT IS PROCESS-LOCAL ----
//
// The payload carries `durable: false` in its own body. A reader
// must not mistake these counters for history: they describe THIS
// process since THIS boot, and a restart resets them to
// RECONCILIATION_UNKNOWN.

router.get(
    "/status",
    authenticate,
    requireReconciliationOperator,
    async (req, res) => {

        try {

            const snapshot = describeReconciliationHealth();

            // ---- AN ALLOWLIST, LIKE present() ----
            //
            // Rebuilt field by field from SNAPSHOT_FIELDS rather
            // than returned directly, so a field added to the
            // state module does not reach a client until somebody
            // adds it to that list deliberately. There is no
            // spread here for the same reason there is none in
            // present().
            const body = {};

            for (const field of SNAPSHOT_FIELDS) {
                body[field] = snapshot[field];
            }

            // ---- CP192: THE DURABLE HALF ----
            //
            // Kept in its OWN envelope, beside the process-local
            // one rather than merged into it. CP191's whole point
            // was that `durable: false` must be legible; folding
            // durable rows into the same object as in-memory
            // counters would destroy exactly that distinction and
            // leave a reader unable to tell which half survives a
            // restart.
            //
            // Its own try/catch: the process-local snapshot is
            // always available and must not be withheld because
            // PostgreSQL is unreachable - which is precisely the
            // moment an operator is most likely to be reading
            // this page.
            let history = {
                durable: true,
                available: false,
                latestClean: null,
                latestFindings: null,
                latestFailure: null,
                latestIncomplete: null,
                totalRuns: null,
                incompleteRuns: null
            };

            try {

                const durable = await describeRunHistory();

                history = {
                    durable: true,
                    available: true,
                    latestClean: presentRun(durable.latestClean),
                    latestFindings:
                        presentRun(durable.latestFindings),
                    latestFailure: presentRun(durable.latestFailure),
                    latestIncomplete:
                        presentRun(durable.latestIncomplete),
                    totalRuns: durable.totalRuns,
                    incompleteRuns: durable.incompleteRuns
                };

            } catch (error) {

                // Logged server-side, never returned. A `pg`
                // error names hosts, databases and roles.
                console.error(
                    "[reconciliation] run history unavailable:",
                    error.message);

            }

            // ---- CP193: THE ALERTING ENVELOPE, ALLOWLISTED ----
            //
            // Rebuilt field by field from POSTURE_FIELDS, the
            // same discipline present() and the snapshot use. The
            // posture deliberately collects no URL, endpoint,
            // token, key or destination - so there is nothing
            // here to redact - but the allowlist is what keeps
            // that true when a future checkpoint registers a real
            // transport and is tempted to surface its settings.
            const posture = describeAlertPosture();

            const alerting = {};

            for (const field of POSTURE_FIELDS) {
                alerting[field] = posture[field];
            }

            return res.status(200).json({
                success: true,
                reconciliation: body,
                history,
                alerting
            });

        } catch (error) {
            return failed(res, "status", error);
        }

    }
);

export default router;
