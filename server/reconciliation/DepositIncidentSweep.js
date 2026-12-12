// ============================================================
// DEPOSIT INCIDENT SWEEP - CP654
// ============================================================
//
// The standalone ADAPTER between the deposit detector and the two places
// its findings belong:
//
//   the six integrity findings   ->  the deposit incident store
//                                    (bounded, decision D6)
//   DEPOSIT_RETRY_EXHAUSTED      ->  the EXISTING discrepancy path,
//                                    exclusively (migration 033's queue)
//
// ---- IT IS CALLED BY NOTHING ----
//
// No scheduler, route, alert or production module imports this file, and
// it imports nothing but the pure incident contract. Every collaborator -
// the detector, the incident recorder, the discrepancy recorder, the
// optional live-incident lookup, the database handle and the clock - is
// INJECTED. A future production caller supplies the real ones; until then
// this module cannot reach a database, a provider or a timer on its own.
//
// ---- WHAT IT DECIDES, AND WHAT IT NEVER DOES ----
//
// It decides ROUTING and ORDER and it reports the run. It never changes a
// finding: each one is handed on as the very object the detector made, so
// amounts stay exact decimal strings and ids and users stay as detected.
// It does not derive an occurrence number or an incident key for storage -
// DepositIncidentStore does, inside its own transaction. It computes keys
// only to ORDER findings (see below), through the contract's own screen.
//
// ---- APPROVED DECISIONS THIS FOLLOWS ----
//
//   D3  an incident is never auto-resolved for being absent from a later
//       sweep. Age is read from last_observed_at; nothing is closed here.
//   D4  reconciliation_runs is not touched. The run summary is returned
//       to the caller and kept separate.
//   D5  no alert is sent or built here.
//   D6  explicit maxFindings and budgetMs, an explicit INCOMPLETE outcome,
//       and no silent truncation. Failure outranks incompleteness in the
//       STATUS, but truncated, limit and remaining always survive.
//
// ---- EXPLICIT LIMITATIONS ----
//
// 1. DETECTION IS NOT BOUNDED. reconcileDeposits issues seven unbounded
//    queries and holds every finding in memory. maxFindings and budgetMs
//    bound what is RECORDED, not what is DETECTED, so a truncated run
//    here means "not all findings were recorded", never "not all were
//    found". Bounding detection needs a change to the detector.
// 2. The cap applies to the incident findings only. The retry-exhausted
//    path is the existing discrepancy recorder and is not capped.
// 3. The time budget bounds when new work STARTS: detection and the
//    ordering lookup consume it first, and the incident store stops
//    starting findings once it is spent. It does not interrupt a finding
//    in progress.
// 4. No coordination across processes: two instances running this at once
//    are safe (the store dedupes by key) but double-count observations.
//
// ---- ORDER, AND WHY IT EXISTS ----
//
// With a cap of N and findings in detector order, the same first N would
// be processed every sweep and the rest NEVER recorded. When a lookup is
// supplied, findings are therefore ordered:
//
//   1. findings with NO live incident yet (a new incident, or a
//      recurrence after a resolved one), in detector order;
//   2. findings that already have a live incident, OLDEST last_observed_at
//      first (ties by incident key), so a capped sweep moves on to the
//      ones it has not seen for longest and every one is eventually seen;
//   3. findings the contract refuses, last (the store counts them as
//      skipped; they should never crowd out a real one).
//
// If the lookup fails or returns something unusable the order falls back
// to the DETECTOR's order and the result SAYS SO (ordering.lookup). A
// failed lookup never classifies everything as new.

import crypto from "node:crypto";

import {
    BATCH_STATUS,
    BOUNDED_LIMIT,
    DETECTION_OUTCOME,
    batchStatus,
    isUuid,
    screenBounds,
    screenDetectionMetadata,
    screenFinding
} from "./DepositIncidentContract.js";


/** The only source this adapter ever stamps. Never caller-supplied. */
export const SWEEP_SOURCE = "DepositReconciliation";

/** The one finding code that is NOT an incident. */
const RETRY_EXHAUSTED = "DEPOSIT_RETRY_EXHAUSTED";

/** Every outcome a sweep can report. */
export const SWEEP_OUTCOME = Object.freeze({
    CLEAN: BATCH_STATUS.CLEAN,
    FINDINGS_RECORDED: BATCH_STATUS.FINDINGS_RECORDED,
    NOTHING_STORED: BATCH_STATUS.NOTHING_STORED,
    INCOMPLETE: BATCH_STATUS.INCOMPLETE,
    PARTIAL: BATCH_STATUS.PARTIAL,
    PERSISTENCE_FAILURE: BATCH_STATUS.PERSISTENCE_FAILURE,
    /**
     * The detector threw or returned something that is not a detection.
     * No findings are known, so nothing is claimed - above all not CLEAN.
     */
    DETECTION_FAILED: "DETECTION_FAILED"
});

/** Why a lookup-based ordering was or was not used. */
export const ORDERING_LOOKUP = Object.freeze({
    OK: "OK",
    FAILED: "FAILED",
    MALFORMED: "MALFORMED",
    SKIPPED: "SKIPPED"
});

const isCount = (value) =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const isFn = (value) => typeof value === "function";


// ------------------------------------------------------------
// shapes returned by collaborators, checked rather than trusted
// ------------------------------------------------------------

const BATCH_FIELDS = ["attempted", "opened", "observed", "recurred",
    "skipped", "failed", "remaining", "received"];

/** An incident batch result we are willing to build a status on. */
function validBatch(result) {

    if (result === null || typeof result !== "object" ||
        !Object.values(BATCH_STATUS).includes(result.status)) {
        return false;
    }

    if (!BATCH_FIELDS.every((field) => isCount(result[field]))) {
        return false;
    }

    if (typeof result.truncated !== "boolean" ||
        result.truncated !== (result.remaining > 0)) {
        return false;
    }

    if (result.truncated &&
        !Object.values(BOUNDED_LIMIT).includes(result.limit)) {
        return false;
    }

    if (!result.truncated && result.limit !== null) {
        return false;
    }

    // The accounting invariants the bounded batch guarantees.
    return result.opened + result.observed + result.recurred +
        result.skipped + result.failed === result.attempted &&
        result.attempted + result.remaining === result.received;

}

const DISCREPANCY_FIELDS = ["attempted", "opened", "seen", "skipped",
    "failed"];

/**
 * A discrepancy-recorder summary we are willing to build a status on. It
 * must ACCOUNT for every finding it was handed: a recorder that silently
 * dropped some would otherwise let a run look complete.
 */
function validDiscrepancySummary(result, handed) {

    return result !== null && typeof result === "object" &&
        DISCREPANCY_FIELDS.every((field) => isCount(result[field])) &&
        result.attempted === handed &&
        result.opened + result.seen + result.skipped + result.failed ===
            result.attempted;

}


// ------------------------------------------------------------
// ordering
// ------------------------------------------------------------

/**
 * Orders the incident findings (see the header). Never throws: any
 * trouble with the lookup becomes the DETECTOR order and a flag.
 */
async function orderIncidentFindings(findings, {
    lookupLiveIncidents, db, correlationId
}) {

    const detectorOrder = (lookup) => ({
        ordered: findings,
        ordering: {
            strategy: "DETECTOR_ORDER",
            lookup,
            newFindings: null,
            seenFindings: null,
            invalidFindings: null
        }
    });

    if (!isFn(lookupLiveIncidents)) {
        return detectorOrder(ORDERING_LOOKUP.SKIPPED);
    }

    if (findings.length === 0) {
        return {
            ordered: findings,
            ordering: {
                strategy: "NEW_FIRST_THEN_OLDEST_OBSERVED",
                lookup: ORDERING_LOOKUP.OK,
                newFindings: 0, seenFindings: 0, invalidFindings: 0
            }
        };
    }

    // Keys come from the contract's OWN screen, so the ordering uses the
    // exact identity the store will use, and a finding the contract
    // refuses is recognised as invalid here too.
    const keyed = findings.map((finding) => {
        let screened;

        try {
            screened = screenFinding(finding,
                { source: SWEEP_SOURCE, correlationId });
        } catch {
            screened = { ok: false };
        }

        return { finding, key: screened.ok ? screened.row.incident_key : null };
    });

    const keys = [...new Set(keyed.filter((k) => k.key !== null)
        .map((k) => k.key))];

    let looked;

    try {
        looked = await lookupLiveIncidents(keys, { db });
    } catch {
        return detectorOrder(ORDERING_LOOKUP.FAILED);
    }

    if (looked === null || typeof looked !== "object" ||
        looked.success !== true || !Array.isArray(looked.live)) {
        return detectorOrder(looked && looked.success === false
            ? ORDERING_LOOKUP.FAILED
            : ORDERING_LOOKUP.MALFORMED);
    }

    const lastObserved = new Map();

    for (const row of looked.live) {

        const at = row && row.last_observed_at instanceof Date
            ? row.last_observed_at.getTime()
            : Date.parse(row && row.last_observed_at);

        if (!row || typeof row.incident_key !== "string" ||
            !Number.isFinite(at)) {
            return detectorOrder(ORDERING_LOOKUP.MALFORMED);
        }

        lastObserved.set(row.incident_key, at);

    }

    const fresh = [];
    const seen = [];
    const invalid = [];

    for (const entry of keyed) {
        if (entry.key === null) {
            invalid.push(entry);
        } else if (lastObserved.has(entry.key)) {
            seen.push(entry);
        } else {
            fresh.push(entry);
        }
    }

    seen.sort((a, b) => {
        const delta = lastObserved.get(a.key) - lastObserved.get(b.key);
        return delta !== 0 ? delta : (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
    });

    return {
        ordered: [...fresh, ...seen, ...invalid].map((e) => e.finding),
        ordering: {
            strategy: "NEW_FIRST_THEN_OLDEST_OBSERVED",
            lookup: ORDERING_LOOKUP.OK,
            newFindings: fresh.length,
            seenFindings: seen.length,
            invalidFindings: invalid.length
        }
    };

}


// ------------------------------------------------------------
// the sweep
// ------------------------------------------------------------

/**
 * One deposit sweep.
 *
 * @param {object} options
 * @param {number} options.maxFindings positive integer - REQUIRED: the
 *        INCIDENT phase's reserved count
 * @param {number} options.budgetMs positive finite number - REQUIRED: the
 *        INCIDENT phase's reserved time, counted from the start of the run
 *        (so detection and ordering are paid for out of it)
 * @param {number} options.discrepancyMaxFindings positive integer -
 *        REQUIRED: the RETRY_EXHAUSTED (discrepancy) phase's reserved count
 * @param {number} options.discrepancyBudgetMs positive finite number -
 *        REQUIRED: the discrepancy phase's reserved time, counted from the
 *        START OF THAT PHASE (so a slow incident phase never reduces it)
 * @param {Function} options.detect  ({db}) => {findings, checked}
 * @param {Function} options.recordIncidents  the bounded incident
 *        recorder: (findings, {maxFindings, budgetMs, source,
 *        correlationId, db, now}) => batch result
 * @param {Function} options.recordDiscrepancies  the existing discrepancy
 *        recorder: (findings, {source, correlationId, db}) => summary
 * @param {Function} [options.lookupLiveIncidents]  (keys, {db}) =>
 *        {success, live: [{incident_key, last_observed_at}]}; without it
 *        the detector's order is used
 * @param {object} [options.db] passed through to every collaborator
 * @param {Function} [options.now] milliseconds; default Date.now
 * @param {string} [options.runId] a durable run UUID, used verbatim as the
 *        correlation id; when absent one is generated here. There is
 *        deliberately NO \`correlationId\` option: it is derived, never
 *        accepted from a caller.
 *
 * @throws {RangeError} missing or invalid limits, or an invalid runId
 * @throws {TypeError} a missing collaborator, or a correlationId option
 */
export async function runDepositIncidentSweep(options = {}) {

    const {
        maxFindings, budgetMs, discrepancyMaxFindings, discrepancyBudgetMs,
        detect, recordIncidents, recordDiscrepancies,
        lookupLiveIncidents = null, db = null, now = Date.now, runId
    } = options;

    // ---- the caller's mistakes are thrown, never reported as a run ----

    if (Object.prototype.hasOwnProperty.call(options, "correlationId")) {
        throw new TypeError("correlationId is derived from runId and is " +
            "never accepted as an option");
    }

    const bounds = screenBounds({ maxFindings, budgetMs });

    if (!bounds.ok) {
        throw new RangeError(bounds.message);
    }

    // The discrepancy phase is bounded by the SAME rules, under its own
    // names: nothing is defaulted and nothing is inferred from the
    // incident bounds.
    const discrepancyBounds = screenBounds({
        maxFindings: discrepancyMaxFindings,
        budgetMs: discrepancyBudgetMs
    });

    if (!discrepancyBounds.ok) {
        throw new RangeError(discrepancyBounds.message
            .replace(/^maxFindings/, "discrepancyMaxFindings")
            .replace(/^budgetMs/, "discrepancyBudgetMs"));
    }

    if (!isFn(detect) || !isFn(recordIncidents) ||
        !isFn(recordDiscrepancies) || !isFn(now)) {
        throw new TypeError("detect, recordIncidents, recordDiscrepancies " +
            "and now must be functions");
    }

    if (lookupLiveIncidents !== null && !isFn(lookupLiveIncidents)) {
        throw new TypeError("lookupLiveIncidents must be a function");
    }

    if (runId !== undefined && !isUuid(runId)) {
        throw new RangeError("runId, when supplied, must be a UUID");
    }

    const correlationId = runId ?? crypto.randomUUID();

    const clock = () => {
        const value = now();

        if (typeof value !== "number" || !Number.isFinite(value)) {
            throw new TypeError("now() must return a finite number");
        }

        return value;
    };

    const startedAt = clock();

    const result = {
        outcome: null,
        correlationId,
        source: SWEEP_SOURCE,
        detection: {
            completed: false, reason: null, checked: null,
            detected: 0, incidentFindings: 0, retryExhaustedFindings: 0,
            complete: false, outcome: null, limit: null,
            failed: [], overflowed: [],
            detectorsRun: null, detectorsTotal: null, detectors: null
        },
        ordering: null,
        incidents: null,
        incidentsError: null,
        retryExhausted: null,
        retryExhaustedError: null,
        totals: null,
        discrepancyAccounting: null,
        truncated: false,
        limit: null,
        remaining: 0,
        incidentRemaining: 0,
        discrepancyRemaining: 0,
        maxFindings: bounds.maxFindings,
        budgetMs: bounds.budgetMs,
        discrepancyMaxFindings: discrepancyBounds.maxFindings,
        discrepancyBudgetMs: discrepancyBounds.budgetMs,
        elapsedMs: 0
    };

    // ---- 1. detect ----
    let detected;

    try {
        detected = await detect({ db });
    } catch {
        // A thrown detector says nothing about what is wrong, and its
        // message could name a host or a role: only the fact is reported.
        result.detection.reason = "THREW";
        result.outcome = SWEEP_OUTCOME.DETECTION_FAILED;
        result.elapsedMs = clock() - startedAt;
        return result;
    }

    if (detected === null || typeof detected !== "object" ||
        !Array.isArray(detected.findings) ||
        typeof detected.checked !== "number" ||
        !Number.isFinite(detected.checked)) {
        result.detection.reason = "MALFORMED_RESULT";
        result.outcome = SWEEP_OUTCOME.DETECTION_FAILED;
        result.elapsedMs = clock() - startedAt;
        return result;
    }

    // ---- 1b. bounded-detection metadata, when the detector supplies it ----
    //
    // A detector that returns `detection` (the bounded detector) is held
    // to it: self-contradictory metadata is a malformed detection. A
    // detector that does not (the unbounded one) is treated as it always
    // was: complete.
    let meta = null;

    if (detected.detection !== undefined) {

        if (!screenDetectionMetadata(detected.detection).ok) {
            result.detection.reason = "MALFORMED_RESULT";
            result.outcome = SWEEP_OUTCOME.DETECTION_FAILED;
            result.elapsedMs = clock() - startedAt;
            return result;
        }

        meta = detected.detection;

        if (meta.outcome === DETECTION_OUTCOME.DETECTION_FAILED) {
            // No detector ran. Nothing is known, so nothing is claimed.
            result.detection = {
                ...result.detection,
                reason: "ALL_DETECTORS_FAILED",
                checked: detected.checked,
                complete: false,
                outcome: meta.outcome,
                limit: meta.limit,
                failed: [...meta.failed],
                overflowed: [...meta.overflowed],
                detectorsRun: meta.detectorsRun,
                detectorsTotal: meta.detectorsTotal,
                detectors: meta.detectors
            };
            result.outcome = SWEEP_OUTCOME.DETECTION_FAILED;
            result.elapsedMs = clock() - startedAt;
            return result;
        }

    }

    // ---- 2. partition ----
    //
    // Exactly one code is diverted. Everything else - the six incident
    // codes, an unknown code, a malformed element - goes to the incident
    // recorder, which counts what it refuses as skipped. Nothing is
    // dropped here.
    const retryFindings = [];
    const incidentFindings = [];

    for (const finding of detected.findings) {
        if (finding !== null && typeof finding === "object" &&
            finding.code === RETRY_EXHAUSTED) {
            retryFindings.push(finding);
        } else {
            incidentFindings.push(finding);
        }
    }

    // `completed`: the detector returned a usable detection.
    // `complete`: EVERY detector ran in full and none overflowed. The
    // first can be true while the second is false.
    result.detection = {
        completed: true,
        reason: null,
        checked: detected.checked,
        detected: detected.findings.length,
        incidentFindings: incidentFindings.length,
        retryExhaustedFindings: retryFindings.length,
        complete: meta === null ? true : meta.complete,
        outcome: meta === null ? DETECTION_OUTCOME.COMPLETE : meta.outcome,
        limit: meta === null ? null : meta.limit,
        failed: meta === null ? [] : [...meta.failed],
        overflowed: meta === null ? [] : [...meta.overflowed],
        detectorsRun: meta === null ? null : meta.detectorsRun,
        detectorsTotal: meta === null ? null : meta.detectorsTotal,
        detectors: meta === null ? null : meta.detectors
    };

    // ---- 3. order ----
    const { ordered, ordering } = await orderIncidentFindings(
        incidentFindings, { lookupLiveIncidents, db, correlationId });

    result.ordering = ordering;

    // ---- 4. the incident batch, on what is left of the time budget ----
    const budgetLeft = bounds.budgetMs - (clock() - startedAt);

    let batch = null;

    if (ordered.length === 0) {

        // Nothing to record: still ask the recorder, so one code path
        // produces every batch result.
        batch = await runIncidentBatch(ordered, bounds.budgetMs);

    } else if (budgetLeft <= 0) {

        // Detection and ordering used the whole budget. Nothing was
        // started, and that is said plainly: INCOMPLETE, TIME_BUDGET,
        // every finding remaining. The recorder is not called with a
        // budget it would refuse.
        batch = {
            status: BATCH_STATUS.INCOMPLETE,
            received: ordered.length,
            attempted: 0,
            remaining: ordered.length,
            truncated: true,
            limit: BOUNDED_LIMIT.TIME_BUDGET,
            opened: 0, observed: 0, recurred: 0, skipped: 0, failed: 0,
            maxFindings: bounds.maxFindings,
            budgetMs: bounds.budgetMs,
            elapsedMs: 0,
            synthetic: true
        };

    } else {

        batch = await runIncidentBatch(ordered, budgetLeft);

    }

    async function runIncidentBatch(list, budget) {

        let returned;

        try {
            returned = await recordIncidents(list, {
                maxFindings: bounds.maxFindings,
                budgetMs: budget,
                source: SWEEP_SOURCE,
                correlationId,
                db,
                now
            });
        } catch {
            result.incidentsError = "THREW";
            return null;
        }

        // It must also account for exactly the findings it was handed.
        if (!validBatch(returned) || returned.received !== list.length) {
            result.incidentsError = "MALFORMED_RESULT";
            return null;
        }

        return returned;

    }

    result.incidents = batch;

    // ---- 5. the retry-exhausted findings: the existing path, BOUNDED ----
    //
    // Two reserved phases. The incident phase above had its own count and
    // its own time. This phase has ITS OWN reserve, counted from the moment
    // it starts, so a slow or truncated incident phase can never reduce it,
    // and it can never reduce the incident phase (it runs second). What the
    // incident phase did not use is handed on:
    //
    //   count  maxFindings - attempted, but ONLY if the incident phase had
    //          nothing left over (an incident phase that wanted more has
    //          not "unused" anything)
    //   time   what remains of the incident budget when the phase ends
    //
    // and only if the incident recorder actually ran: a recorder that threw
    // or returned nonsense transfers nothing. The capacity flows one way,
    // incident to discrepancy: the discrepancy phase's leftovers are not
    // given back, because the incident phase is already over.
    //
    // THE CHUNK IS ONE FINDING. The existing recorder takes an array and
    // cannot be told to stop, and no chunk size may be invented, so the
    // smallest honest chunk is used: the limits are checked before every
    // finding, and the recorder is called once per finding. A call already
    // in progress is never interrupted, so the time limit is a limit on
    // when new work STARTS, not a wall-clock cutoff.
    //
    // Idempotency is the recorder's own: a finding it did not receive this
    // run is detected again next run, and one it did store is "seen".
    const phaseStart = clock();

    const incidentLeftover = {
        count: batch !== null && batch.remaining === 0
            ? Math.max(0, bounds.maxFindings - batch.attempted) : 0,
        timeMs: batch !== null
            ? Math.max(0, startedAt + bounds.budgetMs - phaseStart) : 0
    };

    const effectiveMax =
        discrepancyBounds.maxFindings + incidentLeftover.count;
    const effectiveBudget =
        discrepancyBounds.budgetMs + incidentLeftover.timeMs;

    const account = {
        received: retryFindings.length,
        attempted: 0,
        processed: 0,
        opened: 0,
        seen: 0,
        skipped: 0,
        failed: 0,
        remaining: 0,
        truncated: false,
        limit: null,
        maxFindings: discrepancyBounds.maxFindings,
        budgetMs: discrepancyBounds.budgetMs,
        effectiveMaxFindings: effectiveMax,
        effectiveBudgetMs: effectiveBudget,
        elapsedMs: 0
    };

    // What the recorder itself reported, over the chunks it answered
    // properly: the same shape the unbounded call returned.
    const answered = { attempted: 0, opened: 0, seen: 0, skipped: 0,
        failed: 0 };
    let answeredChunks = 0;

    for (let index = 0; index < retryFindings.length; index += 1) {

        // Count first, then time - the order the incident batch uses.
        if (index >= effectiveMax) {
            account.limit = BOUNDED_LIMIT.MAX_FINDINGS;
            break;
        }

        if (clock() - phaseStart >= effectiveBudget) {
            account.limit = BOUNDED_LIMIT.TIME_BUDGET;
            break;
        }

        let returned = null;

        try {
            returned = await recordDiscrepancies([retryFindings[index]], {
                source: SWEEP_SOURCE, correlationId, db
            });
        } catch {
            // Counts only: the message could name a host or a user.
            result.retryExhaustedError =
                result.retryExhaustedError ?? "THREW";
            account.attempted += 1;
            account.failed += 1;
            continue;
        }

        // A null or undefined RETURN is malformed too, not "no result":
        // only a thrown error is reported as THREW.
        if (!validDiscrepancySummary(returned, 1)) {
            result.retryExhaustedError =
                result.retryExhaustedError ?? "MALFORMED_RESULT";
            account.attempted += 1;
            account.failed += 1;
            continue;
        }

        answeredChunks += 1;
        account.attempted += 1;

        for (const field of ["opened", "seen", "skipped", "failed"]) {
            account[field] += returned[field];
            answered[field] += returned[field];
        }

        answered.attempted += returned.attempted;

    }

    account.remaining = account.received - account.attempted;
    account.truncated = account.remaining > 0;
    account.processed = account.opened + account.seen;
    account.elapsedMs = clock() - phaseStart;

    // The accounting the recorder's own contract allows, asserted. A
    // refused finding (skipped) is neither processed nor failed, so the
    // second identity has three terms, not two.
    if (account.attempted + account.remaining !== account.received ||
        account.processed + account.skipped + account.failed !==
            account.attempted) {
        throw new Error("discrepancy accounting does not add up");
    }

    result.discrepancyAccounting = account;

    // The legacy field: the recorder's own summary, summed over the chunks
    // it answered; null when it answered none (as before).
    result.retryExhausted = answeredChunks === 0 ? null : {
        status: answered.failed > 0 ? "PERSISTENCE_FAILURE"
            : answered.attempted > 0 ? "FINDINGS_PRESENT" : "CLEAN",
        ...answered
    };

    // ---- 6. the totals, and ONE status from the contract's own ----
    //
    // A collaborator that threw or returned nonsense is counted as FAILED
    // for every finding it was given: an unknown outcome is never a
    // success, and never an incomplete one either. Findings the discrepancy
    // phase never started are REMAINING, and count toward the total.
    const inc = batch ?? {
        attempted: incidentFindings.length, opened: 0, observed: 0,
        recurred: 0, skipped: 0, failed: incidentFindings.length,
        remaining: 0
    };

    const totals = {
        attempted: inc.attempted + account.attempted,
        opened: inc.opened + account.opened,
        observed: inc.observed + account.seen,
        recurred: inc.recurred,
        skipped: inc.skipped + account.skipped,
        failed: inc.failed + account.failed,
        remaining: inc.remaining + account.remaining
    };

    result.totals = totals;
    result.outcome = batchStatus(totals);

    // An incomplete DETECTION (a detector overflowed or failed) means
    // findings may exist that were never seen. However cleanly the ones
    // that WERE seen were recorded, the run is not CLEAN, not
    // FINDINGS_RECORDED and not NOTHING_STORED. A failure status keeps
    // its precedence (PARTIAL, PERSISTENCE_FAILURE) and everything -
    // detection.overflowed, detection.failed, truncated, limit and
    // remaining - is still reported.
    if (result.detection.complete === false &&
        (result.outcome === SWEEP_OUTCOME.CLEAN ||
            result.outcome === SWEEP_OUTCOME.FINDINGS_RECORDED ||
            result.outcome === SWEEP_OUTCOME.NOTHING_STORED)) {
        result.outcome = SWEEP_OUTCOME.INCOMPLETE;
    }

    // Incompleteness survives EVERY status, including the failure ones.
    // `remaining` is the TOTAL: findings of either phase that were never
    // started. Each phase's own count is reported too. `limit` names the
    // first limit reached - the incident phase's, else the discrepancy
    // phase's; each phase's own limit is on its own summary.
    result.incidentRemaining = inc.remaining;
    result.discrepancyRemaining = account.remaining;
    result.truncated = (batch ? batch.truncated : false) ||
        account.truncated;
    result.limit = (batch ? batch.limit : null) ?? account.limit;
    result.remaining = inc.remaining + account.remaining;
    result.elapsedMs = clock() - startedAt;

    // CLEAN is only ever the product of a completed detection, complete
    // processing and zero findings: assert it rather than assume it.
    if (result.outcome === SWEEP_OUTCOME.CLEAN &&
        (!result.detection.completed || !result.detection.complete ||
            result.remaining !== 0 ||
            result.detection.detected !== 0 || result.truncated)) {
        throw new Error("a sweep may not report CLEAN unless detection " +
            "completed in full, nothing remains and nothing was found");
    }

    return result;

}

// ------------------------------------------------------------
// the run summary: a PURE, identity-free projection of one run
// ------------------------------------------------------------

/** The shape version of a run summary. */
export const RUN_SUMMARY_SCHEMA = "deposit-sweep-run-summary/1";

// Every string a summary may carry comes from one of these lists or is a
// detector NAME of the documented shape. Nothing else is ever copied.
const SUMMARY_DETECTION_REASONS = ["THREW", "MALFORMED_RESULT",
    "ALL_DETECTORS_FAILED"];
const SUMMARY_COLLABORATOR_ERRORS = ["THREW", "MALFORMED_RESULT"];
const SUMMARY_ORDERING_STRATEGIES = ["DETECTOR_ORDER",
    "NEW_FIRST_THEN_OLDEST_OBSERVED"];
const SUMMARY_DETECTOR_FAILURES = ["QUERY_FAILED", "NOT_RUN",
    "CONNECT_FAILED", "TRANSACTION_FAILED"];
const SUMMARY_DETECTION_LIMITS = ["DETECTION_CAP"];
const SUMMARY_DETECTOR_NAME = /^[A-Z][A-Z0-9_]{0,63}$/;
const SUMMARY_MAX_DETECTORS = 32;

const sCount = (value) => isCount(value) ? value : null;
const sFlag = (value) => typeof value === "boolean" ? value : null;
const sOneOf = (value, allowed) =>
    typeof value === "string" && allowed.includes(value) ? value : null;
const sPositive = (value) =>
    typeof value === "number" && Number.isFinite(value) && value > 0
        ? value : null;
const sObject = (value) =>
    value !== null && typeof value === "object" && !Array.isArray(value)
        ? value : null;
const sNames = (value) => Array.isArray(value)
    ? value.filter((n) => typeof n === "string" &&
        SUMMARY_DETECTOR_NAME.test(n)).slice(0, SUMMARY_MAX_DETECTORS)
    : [];
const sIso = (ms) => typeof ms === "number" && Number.isFinite(ms) &&
    Math.abs(ms) <= 8.64e15 ? new Date(ms).toISOString() : null;

function summaryPhase(value, fields, extra) {

    const phase = sObject(value);

    if (phase === null) {
        return null;
    }

    const out = {};

    for (const field of fields) {
        out[field] = sCount(phase[field]);
    }

    return { ...out, ...extra(phase) };

}

/**
 * Builds the structured summary of ONE completed sweep, for a future
 * logger or metrics reader. It is a PURE value:
 *
 *   - no I/O, no log, no metric, no environment, no clock, no randomness;
 *   - nothing is generated: the run id and both timestamps come from the
 *     caller (or from the result's own correlation id);
 *   - the inputs are never mutated;
 *   - the same inputs give the same output.
 *
 * ---- WHAT IT NEVER CARRIES ----
 *
 * It is built by ALLOWLIST: each field is read by name and checked for
 * its type, and everything else on the result - findings, keys, user and
 * payment identities, amounts, error text - is simply never looked at.
 * Counts, booleans, enum values, limits, detector NAMES and the explicit
 * run id are the whole of it. A malformed or absent part becomes null,
 * not a copy.
 *
 * @param {object} result what runDepositIncidentSweep returned
 * @param {object} [meta] { runId, startedAtMs, endedAtMs, durationMs }
 *        all caller-supplied; startedAtMs / endedAtMs are epoch
 *        milliseconds
 */
export function buildSweepRunSummary(result, meta = {}) {

    const r = sObject(result) ?? {};
    const m = sObject(meta) ?? {};

    const startedAt = sIso(m.startedAtMs);
    const endedAt = sIso(m.endedAtMs);

    let durationMs = null;
    let durationSource = null;

    if (typeof m.durationMs === "number" && Number.isFinite(m.durationMs) &&
        m.durationMs >= 0) {
        durationMs = m.durationMs;
        durationSource = "SUPPLIED";
    } else if (startedAt !== null && endedAt !== null &&
        m.endedAtMs >= m.startedAtMs) {
        durationMs = m.endedAtMs - m.startedAtMs;
        durationSource = "TIMESTAMPS";
    }

    const runId = isUuid(m.runId) ? m.runId
        : isUuid(r.correlationId) ? r.correlationId : null;

    // ---- detection ----
    const d = sObject(r.detection) ?? {};
    const table = sObject(d.detectors);
    const detectors = {};

    if (table !== null) {
        for (const name of Object.keys(table)
            .filter((n) => SUMMARY_DETECTOR_NAME.test(n))
            .slice(0, SUMMARY_MAX_DETECTORS)) {

            const entry = sObject(table[name]) ?? {};

            detectors[name] = {
                ok: sFlag(entry.ok),
                returned: sCount(entry.returned),
                overflow: sFlag(entry.overflow),
                failure: sOneOf(entry.failure, SUMMARY_DETECTOR_FAILURES)
            };
        }
    }

    const detection = {
        completed: sFlag(d.completed),
        complete: sFlag(d.complete),
        outcome: sOneOf(d.outcome, Object.values(DETECTION_OUTCOME)),
        reason: sOneOf(d.reason, SUMMARY_DETECTION_REASONS),
        limit: sOneOf(d.limit, SUMMARY_DETECTION_LIMITS),
        checked: sCount(d.checked),
        detected: sCount(d.detected),
        incidentFindings: sCount(d.incidentFindings),
        retryExhaustedFindings: sCount(d.retryExhaustedFindings),
        detectorsRun: sCount(d.detectorsRun),
        detectorsTotal: sCount(d.detectorsTotal),
        failed: sNames(d.failed),
        overflowed: sNames(d.overflowed),
        detectors
    };

    // ---- ordering ----
    const o = sObject(r.ordering);
    const ordering = o === null ? null : {
        strategy: sOneOf(o.strategy, SUMMARY_ORDERING_STRATEGIES),
        lookup: sOneOf(o.lookup, Object.values(ORDERING_LOOKUP)),
        newFindings: sCount(o.newFindings),
        seenFindings: sCount(o.seenFindings),
        invalidFindings: sCount(o.invalidFindings)
    };

    // ---- the two persistence phases ----
    const incidents = summaryPhase(r.incidents, ["received", "attempted",
        "opened", "observed", "recurred", "skipped", "failed", "remaining",
        "elapsedMs"], (p) => ({
        truncated: sFlag(p.truncated),
        limit: sOneOf(p.limit, Object.values(BOUNDED_LIMIT)),
        maxFindings: sCount(p.maxFindings),
        budgetMs: sPositive(p.budgetMs),
        error: sOneOf(r.incidentsError, SUMMARY_COLLABORATOR_ERRORS)
    }));

    const discrepancies = summaryPhase(r.discrepancyAccounting, ["received",
        "attempted", "processed", "opened", "seen", "skipped", "failed",
        "remaining", "effectiveMaxFindings", "elapsedMs"], (p) => ({
        truncated: sFlag(p.truncated),
        limit: sOneOf(p.limit, Object.values(BOUNDED_LIMIT)),
        maxFindings: sCount(p.maxFindings),
        budgetMs: sPositive(p.budgetMs),
        effectiveBudgetMs: sPositive(p.effectiveBudgetMs),
        error: sOneOf(r.retryExhaustedError, SUMMARY_COLLABORATOR_ERRORS)
    }));

    // ---- totals, and the one honest flag ----
    const t = sObject(r.totals);
    const totals = t === null ? null : {
        attempted: sCount(t.attempted), opened: sCount(t.opened),
        observed: sCount(t.observed), recurred: sCount(t.recurred),
        skipped: sCount(t.skipped), failed: sCount(t.failed),
        remaining: sCount(t.remaining)
    };

    const outcome = sOneOf(r.outcome, Object.values(SWEEP_OUTCOME));
    const remaining = sCount(r.remaining);
    const truncated = sFlag(r.truncated);

    // `incomplete` is FALSE only for a run positively verified to be whole,
    // and every condition below must be affirmatively true: an unknown,
    // missing or malformed part makes it TRUE, never false. A failure is
    // not "complete work" however little remains: PARTIAL and
    // PERSISTENCE_FAILURE are never whole, whatever else is zero.
    const WHOLE_OUTCOMES = [SWEEP_OUTCOME.CLEAN,
        SWEEP_OUTCOME.FINDINGS_RECORDED, SWEEP_OUTCOME.NOTHING_STORED];

    const phaseWhole = (phase) => phase !== null &&
        phase.failed === 0 && phase.remaining === 0 &&
        phase.truncated === false && phase.error === null &&
        phase.limit === null;

    const wholeRun = outcome !== null && WHOLE_OUTCOMES.includes(outcome) &&
        detection.completed === true && detection.complete === true &&
        detection.outcome === DETECTION_OUTCOME.COMPLETE &&
        detection.limit === null && detection.reason === null &&
        detection.failed.length === 0 && detection.overflowed.length === 0 &&
        Array.isArray(d.failed) && d.failed.length === 0 &&
        Array.isArray(d.overflowed) && d.overflowed.length === 0 &&
        phaseWhole(incidents) && phaseWhole(discrepancies) &&
        totals !== null && totals.failed === 0 && totals.remaining === 0 &&
        remaining === 0 && truncated === false &&
        sCount(r.incidentRemaining) === 0 &&
        sCount(r.discrepancyRemaining) === 0 &&
        sOneOf(r.limit, Object.values(BOUNDED_LIMIT)) === null &&
        r.limit === null;

    const incomplete = !wholeRun;

    return {
        schema: RUN_SUMMARY_SCHEMA,
        runId,
        startedAt,
        endedAt,
        durationMs,
        durationSource,
        outcome,
        incomplete,
        truncated,
        limit: sOneOf(r.limit, Object.values(BOUNDED_LIMIT)),
        remaining,
        incidentRemaining: sCount(r.incidentRemaining),
        discrepancyRemaining: sCount(r.discrepancyRemaining),
        detection,
        ordering,
        incidents,
        discrepancies,
        totals
    };

}

export default runDepositIncidentSweep;
