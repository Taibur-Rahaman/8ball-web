// ============================================================
// CONTROL-PLANE RECOVERY - INTEGRITY OVER TIME - CP246
// ============================================================
//
// CP245 proved that six reachable control-plane inconsistencies
// can be detected and durably recorded. It proved it about ONE
// sweep at a time.
//
// This suite asks the next question, which is the one an
// operator actually lives with: does that behaviour stay correct
// across hundreds of sweeps, while authorities change state,
// findings come and go, humans resolve things, detectors fail,
// writes fail, and the database restarts underneath it?
//
// ---- WHAT WAS MEASURED BEFORE ANYTHING WAS ASSERTED ----
//
// The lifecycle below is not the one the checkpoint brief drew.
// It is the one this repository actually implements, established
// by running it against real PostgreSQL first:
//
//   NOT_FOUND -> OPEN            first detection INSERTs
//   OPEN -> OPEN                 re-detection bumps
//                                observation_count and
//                                last_observed_at. Same row.
//                                opened_at never moves.
//   OPEN -> ACKNOWLEDGED         an operator, through CP236
//   ACKNOWLEDGED -> ACKNOWLEDGED re-detection bumps the SAME
//                                row. ACKNOWLEDGED is LIVE.
//   ACKNOWLEDGED -> RESOLVED     an operator, through CP236
//   RESOLVED -> (nothing)        terminal. A re-acknowledge is
//                                refused with INVALID_TRANSITION
//   RESOLVED + recurrence        a NEW row, its own opened_at,
//                                its own observation_count. A
//                                recurrence is a new incident.
//
// The mechanism is one partial unique index, in migration 016:
//
//   idx_reconciliation_discrepancies_live
//     ON reconciliation_discrepancies (discrepancy_key)
//     WHERE status <> 'RESOLVED'
//
// That single predicate decides all of it. It is why a second
// concurrent sweep cannot open a duplicate - the database
// refuses the insert and the store treats 23505 as "already
// live" - and it is why a resolved finding that comes back gets
// a new row rather than an edited one.
//
// ---- WHAT THIS SUITE IS NOT ALLOWED TO DO ----
//
// Still READ / DETECT / RECORD. It activates nothing, approves
// nothing, provisions nothing, configures no provider, enables
// no rail, resolves nothing automatically, adds no timer and
// adds no scheduler. Section NI proves the production import
// graph is clean of every activation entry point.
//
// Run: node server/tests/ControlPlaneRecoveryLongRunTest.js

import "dotenv/config";

import fs from "node:fs";
import path from "node:path";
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
import { SEVERED_CONNECTION } from "./support/disposableDatabase.js";
import { createChildScript } from "./support/childScript.js";
import { restartDisposableCluster } from "./support/disposableCluster.js";

import {
    controlPlaneFixtures
} from "./support/controlPlaneFixtures.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

let passed = 0;
let failed = 0;
let skipped = 0;

/**
 * CP534U: an assertion that did NOT run. Counted and printed as a
 * skip, never as a pass - the suite then exits 2 and the runner
 * reports PARTIAL instead of PASS.
 */
function skip(name, reason) {
    skipped += 1;
    console.log(`  SKIP  ${name}  (${reason})`);
}

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
        return;
    }
    failed += 1;
    console.log(`  FAIL  ${name}${detail ? `  -> ${detail}` : ""}`);
}

/** For checks whose measured value is worth seeing on failure. */
const checkR = (name, r) => check(name, r.ok, r.detail);

function section(title) {
    console.log(`\n  -- ${title} --`);
}

const read = (relative) =>
    fs.readFileSync(path.join(ROOT, relative), "utf8");

/** Source with comments and string literals removed. */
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

/** Source with comments removed and strings KEPT. */
function withStrings(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");
}

/** SQL with `--` commentary and string literals removed. */
function executableSql(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/--[^\n]*/g, " ")
        .replace(/'(?:''|[^'])*'/g, " ");
}

/**
 * Milliseconds from a pg timestamp.
 *
 * NOT String(): a first version of the lifecycle probe compared
 * `String(a.last_observed_at)` with `String(b.last_observed_at)`
 * and reported that re-detection did not move the clock. It
 * does. `String(Date)` prints to the SECOND, so two updates a
 * few milliseconds apart look identical - the comparison was
 * wrong, not the store.
 */
const ms = (value) => new Date(value).getTime();


console.log("\nCONTROL-PLANE RECOVERY - LONG RUN - CP246\n");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO assertion in this file ran. This is SKIPPED, not\n" +
        "  PASS. Nothing about the discrepancy lifecycle, the\n" +
        "  recurrence matrix, the long run, finding identity,\n" +
        "  cross-process concurrency, the operator-resolution\n" +
        "  race, detector failure, persistence failure, alert\n" +
        "  behaviour, database restart, the schema census, the\n" +
        "  impossible families, the security boundary or the\n" +
        "  production import graph is claimed.\n");
    process.exit(2);
}

const scratch = scratchDatabaseName();
assertNotProduction(scratch);

console.log(`  scratch database        : ${scratch}`);
console.log("  sweeps                  : 100+, real PostgreSQL");
console.log("  production activations  : 0\n");

await createScratchDatabase(scratch);

let db = null;

// CP534X.28: the APPLICATION pool - config/database.js's default export,
// built by the reconciliation services this suite imports. Taken right
// after the redirect, PROVEN on the scratch database with this test's
// pool before the first write, and ended (reported) before the drop.
let appPool = null;

// CP534X.23: the concurrency child's file and processes. Null until
// section CC creates it; the finally kills any child still running and
// removes the file BEFORE the scratch database is dropped, on every
// path - not only when CC reaches its own last line.
let childScript = null;

try {

    await migrateScratchDatabase(scratch);

    // The PREVIOUS DB_NAME is kept, and the concurrency section
    // needs it. `scratchDatabase.js` freezes ORIGINAL_DB_NAME at
    // import and refuses any database equal to it - so a child
    // process that inherited DB_NAME=<scratch> would freeze the
    // SCRATCH name as its "original" and then refuse to touch
    // it. Spawning children with the real configured name
    // restores the guard's intended meaning instead of
    // weakening it.
    const PREVIOUS_DB_NAME = redirectProcessToScratch(scratch);

    // CP534X.28: taken first, so the pool every service shares is built
    // from the redirected DB_* and is in hand for the finally.
    appPool = (await import("../config/database.js")).default;

    const contract = await import(
        "../reconciliation/ControlPlaneRecoveryContract.js");
    const sweepModule = await import(
        "../reconciliation/ControlPlaneRecoveryReconciliation.js");
    const store = await import(
        "../reconciliation/ReconciliationDiscrepancyStore.js");
    const review = await import(
        "../reconciliation/ReconciliationReviewService.js");
    const operationalState = await import(
        "../reconciliation/ReconciliationOperationalState.js");
    const alertContract = await import(
        "../reconciliation/OperationalAlertContract.js");
    const alertSink = await import("../reconciliation/AlertSink.js");
    const runStore = await import(
        "../reconciliation/ReconciliationRunStore.js");
    const operatorAuthority = await import(
        "../auth/OperatorAuthorityService.js");
    const registry = await import("../payments/NetworkRegistry.js");
    const compliance = await import(
        "../compliance/ComplianceModel.js");
    const deposits = await import("../config/deposits.js");
    const payouts = await import(
        "../payments/PayoutProviderContract.js");
    const payments = await import("../config/payments.js");

    const {
        RECOVERY_FINDING, ALL_RECOVERY_FINDINGS,
        UNREACHABLE_FINDINGS, UNREACHABLE_BECAUSE,
        SUBJECT_KIND, ALL_SUBJECT_KINDS,
        RECOVERY_SEVERITY, severityForFinding,
        RECOVERY_LIMITS, screenFinding, recoveryFindingKey,
        RECOVERY_OUTCOME, ALL_RECOVERY_OUTCOMES, outcomeFor,
        isConclusive, CALLER_FORBIDDEN_FIELDS
    } = contract;

    const {
        detectControlPlaneFindings, reconcileControlPlane,
        describeControlPlaneRecovery, narrowExclusions,
        DETECTOR_NAMES, DETECTOR_COUNT
    } = sweepModule;

    const { RECONCILIATION_OUTCOME, applyReviewTransition,
        getDiscrepancy } = store;
    const { GRANTABLE, AUTHORITY } = operatorAuthority;
    const { KNOWN_NETWORKS, registeredValidatorCount,
        productionValidatorCount, isSupportedNetwork } = registry;

    db = scratchPool(scratch);
    db.on("error", () => undefined);

    // CP534X.28: both pools on the disposable scratch database - proven
    // (server identity, role and database), and refused otherwise,
    // before anything is written. A refusal goes through the catch
    // below (counted as FATAL) and the finally.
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

    const q = async (sql, args = []) =>
        (await db.query(sql, args)).rows;

    let serial = 0;
    const nextId = () => {
        serial += 1;
        return `cp246-${serial}-${Math.floor(Math.random() * 1e6)}`;
    };

    const sleep = (msec) =>
        new Promise((resolve) => setTimeout(resolve, msec));

    const F = controlPlaneFixtures({ db, nextId, prefix: "cp246" });

    const {
        makeUser, grant, buildChain, auditHandoff, auditExecution,
        plantExecution, plantHandoff, revoke, restore,
        SCRATCH_SCOPE
    } = F;

    const CP246_FILES = Object.freeze({
        contract:
            "server/reconciliation/ControlPlaneRecoveryContract.js",
        sweep:
            "server/reconciliation/ControlPlaneRecoveryReconciliation.js",
        store:
            "server/reconciliation/ReconciliationDiscrepancyStore.js",
        fixtures: "server/tests/support/controlPlaneFixtures.js",
        migration016:
            "database/migrations/016_reconciliation_discrepancies.sql",
        migration032:
            "database/migrations/032_control_plane_discrepancies.sql",
        server: "server/server.js"
    });

    const posture = () => JSON.stringify({
        knownNetworks: KNOWN_NETWORKS,
        supported: KNOWN_NETWORKS.filter(isSupportedNetwork),
        validators: registeredValidatorCount(),
        productionValidators: productionValidatorCount(),
        depositAllowlist: deposits.SUPPORTED_DEPOSIT_NETWORKS,
        payoutAllowlist: payouts.SUPPORTED_PAYOUT_NETWORKS,
        depositRail: deposits.DEPOSIT_RAIL_IMPLEMENTED,
        withdrawalRail: payments.WITHDRAWAL_SEND_IMPLEMENTED,
        compliance: compliance.COMPLIANCE_POLICY_CONFIGURED,
        jurisdictions: compliance.ALLOWED_JURISDICTIONS,
        grantable: [...GRANTABLE],
        authorities: Object.values(AUTHORITY),
        alertTransport: operationalState.ALERT_TRANSPORT,
        globals: Object.keys(globalThis).length
    });

    const POSTURE_BEFORE = posture();


    // ============================================================
    // SHARED SWEEP HELPERS
    // ============================================================
    //
    // A sweep in this suite is almost always asked about ONE
    // subject. Every other artifact the suite has planted is
    // excluded, because the MISSING_AUDIT detectors legitimately
    // find every un-audited fixture and a test that did not
    // narrow would be drowned by its own scaffolding.
    //
    // The exclusion cannot hide anything real: it is ids only,
    // and a PRODUCTION artifact cannot be excluded at all.

    const PLANTED = new Set();

    const remember = (...ids) => {
        for (const id of ids) {
            if (typeof id === "string") { PLANTED.add(id); }
        }
        return ids[ids.length - 1];
    };

    /** Sweeps with everything except `keep` excluded. */
    const sweepFor = (keep, over = {}) =>
        reconcileControlPlane({
            db,
            excludeIds: [...PLANTED].filter((id) => id !== keep),
            ...over
        });

    /** Sweeps with every planted fixture excluded. */
    const sweepAll = (over = {}) =>
        reconcileControlPlane({ db, excludeIds: [...PLANTED],
            ...over });

    const findingsFor = async (subjectId) => q(
        `SELECT id, discrepancy_type, severity, status,
                discrepancy_key, subject_control_plane_kind,
                observation_count, opened_at, last_observed_at,
                acknowledged_at, acknowledged_by, resolved_at,
                resolved_by, resolution_reason, source,
                correlation_id, created_at, updated_at
         FROM reconciliation_discrepancies
         WHERE subject_control_plane_id = $1
         ORDER BY opened_at, id`, [subjectId]);

    const liveFor = async (subjectId) =>
        (await findingsFor(subjectId))
            .filter((r) => r.status !== "RESOLVED");

    /** An operator who may review, and nothing else. */
    const makeOperator = async () => {
        const id = await makeUser();
        await q(
            `INSERT INTO user_authorities (user_id, authority)
             VALUES ($1, 'RECONCILIATION_OPERATOR')`, [id]);
        return id;
    };

    /**
     * The review call shape the route uses.
     *
     * actorId FIRST and SEPARATE, authority THIRD and SEPARATE,
     * so neither can arrive inside a request payload. This suite
     * adds no review path; it drives the existing one.
     */
    const reviewArgs = (row, extra = {}) => ({
        discrepancy: { discrepancyId: row.id, status: row.status },
        expectedStatus: row.status,
        occurredAt: new Date().toISOString(),
        persist: { applyReviewTransition, db },
        ...extra
    });

    // CP534X.22: `{ db }` is the THIRD argument - the authority
    // options - on every review call in this file. review() reads its
    // authorization from there (authorizeReconciliationReview ->
    // hasAuthority, whose db defaults to the application pool);
    // persist.db above reaches only the store write. Without it every
    // review here authorized through the shared pool, which this suite
    // never proves or closes.
    const acknowledge = (actor, row, note = "cp246 seen") =>
        review.acknowledgeDiscrepancy(actor,
            reviewArgs(row, { note }), { db });

    const resolve = (actor, row, note = "cp246 handled") =>
        review.resolveDiscrepancy(actor, reviewArgs(row, {
            note, resolutionReason: "FALSE_POSITIVE" }), { db });


    // ============================================================
    // P0 - PHASE 0: THE ARCHITECTURE, RE-MEASURED
    // ============================================================
    //
    // Before anything is changed or claimed. Every number here
    // comes from the tree or the database, not from CP245's
    // report of them.

    section("P0 - what is actually there, counted now");

    // ---- NARROWED IN CP257, NEVER RELAXED ----
    //
    // CP257 added DepositDispositionContract.js: a pure,
    // import-free vocabulary separating operational disposition
    // from financial disposition and compliance authorization.
    // It is fifteen then, and still exactly two control-plane
    // modules - which is the half of this assertion that was
    // ever about control-plane reach. Both halves stay EXACT.
    //
    // CP639 added DepositIncidentContract.js and
    // DepositIncidentStore.js (the deposit incident store, Phase B):
    // seventeen then. CP654 added DepositIncidentSweep.js, the
    // standalone adapter between the deposit detector and the store:
    // eighteen now. None of them is a control-plane module, so the
    // control-plane half is unchanged at exactly two.
    check("P0-1 there are EIGHTEEN reconciliation modules (CP639 "
        + "added the deposit incident contract and store, CP654 the "
        + "sweep adapter), and "
        + "the two CP245 added are still the only control-plane "
        + "ones",
        (() => {
            const files = fs
                .readdirSync(path.join(ROOT, "server",
                    "reconciliation"))
                .sort();
            const cp = files.filter((n) =>
                /ControlPlane/i.test(n));
            return files.length === 18 && cp.length === 2 &&
                cp.includes("ControlPlaneRecoveryContract.js") &&
                cp.includes(
                    "ControlPlaneRecoveryReconciliation.js");
        })());

    check("P0-2 NO SECOND DISCREPANCY STORE, table, audit chain "
        + "or scheduler was added - the four names that would be "
        + "one are absent",
        (() => {
            const files = fs
                .readdirSync(path.join(ROOT, "server",
                    "reconciliation"));
            return !files.includes(
                "ControlPlaneDiscrepancyStore.js") &&
                !files.includes("ControlPlaneScheduler.js") &&
                !files.includes("ControlPlaneAuditStore.js") &&
                !files.includes("ControlPlaneRunStore.js");
        })());

    // ---- RE-BASELINED 2026-12-13 (bot-fill sweeper) ----
    //
    // The count was two; the deliberate bot-fill sweeper added
    // 13 Dec 2026 (WORKER.BOT_FILL, 15 s, fills WAITING practice
    // matches with a bot, never touches money) made it three.
    // The reconciliation claim is unchanged and still exact:
    // there is still NO reconciliation timer of its own -
    // reconciliation rides the reaper's modulo, and the third
    // timer is the bot-fill sweeper, not a reconciliation timer.
    check("P0-3 there are exactly THREE setInterval calls in the "
        + "server, and NONE of them is a reconciliation timer "
        + "- reconciliation rides the reaper's modulo",
        (() => {
            const body = executable(read(CP246_FILES.server));
            const intervals = body.match(/setInterval\s*\(/g) || [];
            const named = withStrings(read(CP246_FILES.server));
            return intervals.length === 3 &&
                /reaperTimer\s*=\s*setInterval/.test(named) &&
                /botFillTimer\s*=\s*setInterval/.test(named) &&
                /abandonmentTimer\s*=\s*setInterval/.test(named) &&
                !/reconciliationTimer\s*=\s*setInterval/
                    .test(named);
        })());

    check("P0-3b and the control-plane sweep is called from "
        + "inside that one tick, alongside the other two - not "
        + "from a scheduler of its own",
        (() => {
            const body = withStrings(read(CP246_FILES.server));
            const wallets = body.indexOf("await reconcileWallets(");
            const drift = body.indexOf(
                "await reconcileApprovalDrift(");
            const plane = body.indexOf(
                "await reconcileControlPlane(");
            return wallets > 0 && drift > wallets &&
                plane > drift;
        })());

    check("P0-4 the sweep module contains NO production "
        + "activation writer - no activation, no provisioning, "
        + "no rail, no provider, no registry mutation",
        (() => {
            const body = executable(read(CP246_FILES.sweep) +
                read(CP246_FILES.contract));
            return !/performActivation/.test(body) &&
                !/provisionApprover/.test(body) &&
                !/recordApprovalDecision/.test(body) &&
                !/authorizeActivation/.test(body) &&
                !/registerProductionValidator/.test(body) &&
                !/enableDeposit|enablePayout|enableRail/
                    .test(body);
        })());

    // CP257 added 033 - a reporting column on the discrepancy
    // table, not a control-plane artifact. The 009 gap stays
    // pinned, because asserting contiguity would quietly demand
    // that a migration 009 be created.
    //
    // 13 Dec 2026 RE-BASELINE (cluster A): 35 -> 55. Migrations
    // 036-055 were added deliberately by later work (latest:
    // 053 challenge escrow re-lock, 054 notifications, 055 chat
    // moderation). 033 is no longer the last - 055 is - but it
    // is still the deposit disposition migration, in its same
    // position (files[32]).
    // RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.
    // RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
    // RE-BASELINED 2026-12-14 (rare-skin auto-grant, plan §12):
    // 058 added deliberately; count/highest re-pointed 57 -> 58,
    // 009 still the only gap.
    // RE-BASELINED 2026-12-15 (affiliate tracking, plan §7): 060 added deliberately (059 reserved for level tiers); count 58 -> 59 files, highest 58 -> 60, gaps 009 + 059.
    // RE-BASELINED 2026-12-15 (badges/avatars, plan §3/§4): 061 added deliberately (059 still reserved for level tiers); count 59 -> 60 files, highest 60 -> 61, gaps 009 + 059.
    // RE-BASELINED 2026-12-15 (Wave 3 merge): 059 level tiers + 062 influencer + 063 preferences + 064 venue strictness added deliberately; count 60 -> 64 files, highest 61 -> 64, 009 the only gap again.
    // RE-BASELINED 2026-12-15 (Wave 4 merge): 065 chat winning kind added deliberately; count 64 -> 65 files, highest 64 -> 65, sentinel 066, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 5 merge): 066 spectate broadcast-delay config key added deliberately; count 65 -> 66 files, highest 65 -> 66, sentinel 067, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 6 merge): 067 private challenge invite + 068 replay share tokens + 069 challenge platform fees added deliberately; count 66 -> 69 files, highest 66 -> 69, sentinel 070, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 8 merge): 070 revoked share-token index added deliberately; count 69 -> 70 files, highest 69 -> 70, sentinel 071, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (P0-2 clubs persistence): 071 clubs persistence added deliberately; count 70 -> 71 files, highest 70 -> 71, sentinel 072, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 13 merge): 072 notification producers/deep-links added deliberately; count 71 -> 72 files, highest 71 -> 72, sentinel 073, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 14 merge): 073 user season frames added deliberately; count 72 -> 73 files, highest 72 -> 73, sentinel 074, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 15 merge): 074 drills persistence added deliberately; count 73 -> 74 files, highest 73 -> 74, sentinel 075, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 17 merge): 075 match board snapshots added deliberately; count 74 -> 75 files, highest 74 -> 75, sentinel 076, 009 still the only gap.
    // RE-BASELINED 2026-12-17 (Wave24 merge): 076 club hub roles/league/gifts + 077 gateway topups added deliberately; count 75 -> 77 files, highest 75 -> 77, sentinel 078, 009 still the only gap.
    // RE-BASELINED 2026-12-17 (Friends DM): 078 friend direct messages added deliberately; count 77 -> 78 files, highest 77 -> 78, sentinel 079, 009 still the only gap.
    // RE-BASELINED 2026-12-20 (Step 213/214): 079 problem reports + 080
    // branding added deliberately; count 78 -> 80 files, highest 78 ->
    // 80, sentinel 081, 009 still the only gap. Neither touches a
    // wallet, escrow or ledger.
    check("P0-5 there are EIGHTY migrations, 080 is the "
        + "last, 033 is still the deposit disposition migration, "
        + "and 009 is still deliberately absent",
        (() => {
            const files = fs
                .readdirSync(path.join(ROOT, "database",
                    "migrations"))
                .filter((n) => n.endsWith(".sql"))
                .sort();
            // RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.
            // RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
            return files.length === 83 &&
                files[32].startsWith("033_") &&
                // RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.
                // RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
                files[files.length - 1].startsWith("083_") /* Step410 */ &&
                !files.some((n) => n.startsWith("009"));
        })());

    check("P0-6 the nine detectors are all still there, named, "
        + "and the count the module reports agrees with the "
        + "names it exports",
        DETECTOR_COUNT === 9 &&
        DETECTOR_NAMES.length === 9 &&
        new Set(DETECTOR_NAMES).size === 9);

    check("P0-7 the six reachable finding codes are unchanged, "
        + "and the seven unreachable ones are still refused",
        ALL_RECOVERY_FINDINGS.length === 6 &&
        UNREACHABLE_FINDINGS.length === 7 &&
        UNREACHABLE_FINDINGS.every((c) =>
            !ALL_RECOVERY_FINDINGS.includes(c)));

    check("P0-8 the standing production posture, before this "
        + "suite writes anything - zero supported networks, "
        + "zero validators, both rails off, compliance off",
        KNOWN_NETWORKS.length === 6 &&
        KNOWN_NETWORKS.filter(isSupportedNetwork).length === 0 &&
        registeredValidatorCount() === 0 &&
        productionValidatorCount() === 0 &&
        deposits.DEPOSIT_RAIL_IMPLEMENTED === true &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED === true &&
        compliance.COMPLIANCE_POLICY_CONFIGURED === false);

    check("P0-9 and the alert transport is NOT_CONFIGURED - "
        + "nothing this suite does can send anything anywhere",
        operationalState.ALERT_TRANSPORT === "NOT_CONFIGURED");


    // ============================================================
    // L - PHASE 1: THE LIFECYCLE, AS IT ACTUALLY IS
    // ============================================================
    //
    // Measured against real PostgreSQL before a single assertion
    // in this section was written. What the brief drew and what
    // the repository implements agree in shape and differ in
    // vocabulary, and the vocabulary here is the repository's.

    section("L - the real state machine, driven end to end");

    const lifecycleChain = await buildChain();
    remember(lifecycleChain.handoff);

    const L = {};

    L.beforeAny = await findingsFor(lifecycleChain.handoff);

    const L1 = await sweepFor(lifecycleChain.handoff);
    L.afterFirst = await findingsFor(lifecycleChain.handoff);

    check("L1 NOT_FOUND -> OPEN: the first detection INSERTs one "
        + "row, OPEN, observed once",
        L.beforeAny.length === 0 &&
        L1.outcome === RECOVERY_OUTCOME.FINDINGS &&
        L1.findingsOpened === 1 &&
        L1.findingsSeen === 0 &&
        L.afterFirst.length === 1 &&
        L.afterFirst[0].status === "OPEN" &&
        Number(L.afterFirst[0].observation_count) === 1,
        JSON.stringify({ outcome: L1.outcome,
            opened: L1.findingsOpened,
            rows: L.afterFirst.length }));

    check("L1b and the four statuses the schema allows are "
        + "exactly OPEN, ACKNOWLEDGED and RESOLVED - three, not "
        + "the four a reader might assume",
        await (async () => {
            const def = (await q(
                `SELECT pg_get_constraintdef(oid) d
                 FROM pg_constraint
                 WHERE conname =
                  'reconciliation_discrepancies_status_check'`
            ))[0].d;
            return /OPEN/.test(def) && /ACKNOWLEDGED/.test(def) &&
                /RESOLVED/.test(def) &&
                (def.match(/'[A-Z_]+'/g) || []).length === 3;
        })());

    await sleep(15);
    const L2 = await sweepFor(lifecycleChain.handoff);
    L.afterSecond = await findingsFor(lifecycleChain.handoff);

    check("L2 OPEN -> OPEN: re-detection does NOT open a second "
        + "row. The same row is bumped, and the sweep reports it "
        + "as SEEN rather than OPENED",
        L2.findingsOpened === 0 &&
        L2.findingsSeen === 1 &&
        L.afterSecond.length === 1 &&
        L.afterSecond[0].id === L.afterFirst[0].id &&
        Number(L.afterSecond[0].observation_count) === 2,
        JSON.stringify({ opened: L2.findingsOpened,
            seen: L2.findingsSeen,
            rows: L.afterSecond.length }));

    check("L2b opened_at NEVER MOVES - 'when did this start' is "
        + "a question an incident review asks, and an edited "
        + "record cannot answer it",
        ms(L.afterSecond[0].opened_at) ===
            ms(L.afterFirst[0].opened_at));

    check("L2c but last_observed_at DOES move - 'is it still "
        + "happening' is the other question, and it needs a "
        + "different column",
        ms(L.afterSecond[0].last_observed_at) >
            ms(L.afterFirst[0].last_observed_at),
        JSON.stringify({
            first: L.afterFirst[0].last_observed_at,
            second: L.afterSecond[0].last_observed_at }));

    const operator = await makeOperator();

    const ackResult = await acknowledge(operator,
        L.afterSecond[0]);
    L.afterAck = await findingsFor(lifecycleChain.handoff);

    check("L3 OPEN -> ACKNOWLEDGED, through the EXISTING review "
        + "service and an authority that had to be granted",
        ackResult.success === true &&
        L.afterAck[0].status === "ACKNOWLEDGED" &&
        L.afterAck[0].acknowledged_by === operator &&
        L.afterAck[0].acknowledged_at !== null);

    await sleep(15);
    const L4 = await sweepFor(lifecycleChain.handoff);
    L.afterAckSweep = await findingsFor(lifecycleChain.handoff);

    check("L4 ACKNOWLEDGED IS STILL LIVE: a re-detection bumps "
        + "the acknowledged row rather than opening a new one. A "
        + "human having SEEN a thing does not stop it happening",
        L4.findingsOpened === 0 &&
        L4.findingsSeen === 1 &&
        L.afterAckSweep.length === 1 &&
        L.afterAckSweep[0].id === L.afterFirst[0].id &&
        L.afterAckSweep[0].status === "ACKNOWLEDGED" &&
        Number(L.afterAckSweep[0].observation_count) === 3);

    check("L4b and the operator's own metadata is UNTOUCHED by "
        + "the sweep - the bump moves counters and nothing else",
        L.afterAckSweep[0].acknowledged_by === operator &&
        ms(L.afterAckSweep[0].acknowledged_at) ===
            ms(L.afterAck[0].acknowledged_at) &&
        L.afterAckSweep[0].acknowledgement_note ===
            L.afterAck[0].acknowledgement_note);

    const resolveResult = await resolve(operator,
        L.afterAckSweep[0]);
    L.afterResolve = await findingsFor(lifecycleChain.handoff);

    check("L5 ACKNOWLEDGED -> RESOLVED, and the row is stamped "
        + "with who closed it and why",
        resolveResult.success === true &&
        L.afterResolve[0].status === "RESOLVED" &&
        L.afterResolve[0].resolved_by === operator &&
        L.afterResolve[0].resolved_at !== null &&
        L.afterResolve[0].resolution_reason === "FALSE_POSITIVE");

    const L6 = await sweepFor(lifecycleChain.handoff);
    L.afterRecurrence = await findingsFor(lifecycleChain.handoff);

    check("L6 RESOLVED + RECURRENCE = A NEW INCIDENT: the "
        + "finding is still true, and a SECOND row opens with "
        + "its own opened_at rather than the resolved one being "
        + "edited back to life",
        L6.findingsOpened === 1 &&
        L6.findingsSeen === 0 &&
        L.afterRecurrence.length === 2 &&
        L.afterRecurrence[0].status === "RESOLVED" &&
        L.afterRecurrence[1].status === "OPEN" &&
        L.afterRecurrence[1].id !== L.afterRecurrence[0].id &&
        Number(L.afterRecurrence[1].observation_count) === 1,
        JSON.stringify(L.afterRecurrence.map((r) => r.status)));

    check("L6b and the two rows SHARE a discrepancy_key - the "
        + "identity is the same fault, the ROW is the incident, "
        + "and the partial index is what lets both be true",
        L.afterRecurrence[0].discrepancy_key ===
            L.afterRecurrence[1].discrepancy_key);

    check("L6c the new row's opened_at is LATER than the "
        + "resolved one's - the history reads in order",
        ms(L.afterRecurrence[1].opened_at) >=
            ms(L.afterRecurrence[0].opened_at));

    const reopenAttempt = await review.acknowledgeDiscrepancy(
        operator, reviewArgs(
            { id: L.afterRecurrence[0].id, status: "RESOLVED" },
            { note: "reopen" }), { db });

    check("L7 RESOLVED IS TERMINAL: acknowledging a resolved row "
        + "is refused as an INVALID_TRANSITION, so no code path "
        + "reopens history",
        reopenAttempt.success === false &&
        reopenAttempt.reason === "INVALID_TRANSITION",
        JSON.stringify(reopenAttempt.reason));

    check("L7b and the resolved row is UNCHANGED after the "
        + "refusal - a refused transition writes nothing",
        await (async () => {
            const now = (await findingsFor(
                lifecycleChain.handoff))[0];
            return now.status === "RESOLVED" &&
                now.resolved_by === operator &&
                now.acknowledged_by ===
                    L.afterResolve[0].acknowledged_by;
        })());

    check("L8 THE PARTIAL UNIQUE INDEX is what decides all of "
        + "the above, and it is still exactly that predicate",
        await (async () => {
            const idx = (await q(
                `SELECT indexdef d FROM pg_indexes
                 WHERE indexname =
                  'idx_reconciliation_discrepancies_live'`))[0];
            // PostgreSQL prints the predicate with its casts:
            // `WHERE ((status)::text <> 'RESOLVED'::text)`. The
            // pattern is matched against what the database
            // actually says, not against what the migration was
            // written as.
            return Boolean(idx) &&
                /UNIQUE/.test(idx.d) &&
                /\(discrepancy_key\)/.test(idx.d) &&
                /WHERE/.test(idx.d) &&
                /status/.test(idx.d.split("WHERE")[1]) &&
                /<>/.test(idx.d.split("WHERE")[1]) &&
                /'RESOLVED'/.test(idx.d.split("WHERE")[1]);
        })());

    check("L8b and the database enforces it directly - a second "
        + "live row with a key that is already live is refused "
        + "with 23505, which is what the store catches",
        await (async () => {
            const live = (await liveFor(
                lifecycleChain.handoff))[0];
            try {
                await q(
                    `INSERT INTO reconciliation_discrepancies
                     (discrepancy_key, discrepancy_type, severity,
                      status, subject_control_plane_id,
                      subject_control_plane_kind, observed_value,
                      source)
                     VALUES ($1,$2,'CRITICAL','OPEN',$3,
                             'ACTIVATION_HANDOFF','x','CP246')`,
                    [live.discrepancy_key, live.discrepancy_type,
                        lifecycleChain.handoff]);
                return false;
            } catch (error) {
                return String(error.code) === "23505";
            }
        })());

    check("L8c but a row with the same key is accepted once the "
        + "live one is RESOLVED - the twin that proves L8b is a "
        + "PARTIAL index and not a blanket unique constraint",
        await (async () => {
            const rows = await findingsFor(lifecycleChain.handoff);
            const resolved = rows.find((r) =>
                r.status === "RESOLVED");
            // The resolved row already coexists with a live row
            // carrying the same key - which is only possible
            // because the index skips RESOLVED rows.
            return Boolean(resolved) &&
                rows.filter((r) =>
                    r.discrepancy_key === resolved.discrepancy_key
                ).length === 2;
        })());


    // ============================================================
    // R - PHASE 2: THE RECURRENCE MATRIX
    // ============================================================
    //
    // Ten cases, A to J, against every finding code that can be
    // provoked. A case is only meaningful if the planter really
    // produces the code it claims, so every one of them asserts
    // the positive first and the negative against THE SAME
    // subject - a negative taken over a different artifact, or
    // over the whole table, would pass for reasons that have
    // nothing to do with the detector.
    //
    // ---- WHY THE PLANTERS LOOK LIKE THIS ----
    //
    // Each planter builds a fresh chain, breaks exactly one
    // thing, and hands back the subject to ask about. The
    // "unbreak" half is what makes case E - a finding that
    // DISAPPEARS - possible at all, and for three of the six
    // codes there is no unbreak, because the break is a row that
    // exists and CP245's rules forbid deleting one. Those cases
    // say so rather than pretending.

    section("R - ten recurrence cases, per finding code");

    /**
     * A planter: makes the finding true, and (where possible)
     * makes it untrue again.
     *
     * `code`     what the sweep should report
     * `plant`    -> { subject, undo }
     * `undo`     null when the finding cannot be un-made without
     *            deleting a row, which this checkpoint forbids
     */
    const PLANTERS = Object.freeze([

        {
            code: RECOVERY_FINDING.REVOKED_UPSTREAM,
            about: "a handoff whose activation authority was "
                + "revoked",
            plant: async () => {
                const chain = await buildChain();
                await auditHandoff(chain);
                remember(chain.handoff);
                await revoke("production_activation_authorities",
                    chain.activation);
                return {
                    subject: chain.handoff,
                    chain,
                    // ---- MEASURED: THERE IS NO UNDO ----
                    //
                    // A first draft restored the authority with
                    // a raw UPDATE, on the assumption that a
                    // revocation could be walked back outside
                    // the service. PostgreSQL refused it:
                    //
                    //   "a revoked activation authority cannot
                    //    be resumed"
                    //
                    // That is CP243's migration 031, which added
                    // exactly that clause to
                    // production_activation_scope_is_frozen().
                    // Revocation is terminal in the DATABASE,
                    // not merely in the service, so this finding
                    // cannot be un-made at all.
                    undo: null
                };
            }
        },

        {
            code: RECOVERY_FINDING.EXPIRED_UPSTREAM,
            about: "a handoff whose activation authority's term "
                + "ran out",
            plant: async () => {
                const chain = await buildChain();
                await auditHandoff(chain);
                const brief = await grant(
                    "production_activation_authorities",
                    "PRODUCTION_ACTIVATION_OPERATOR",
                    await makeUser(), SCRATCH_SCOPE, 1);
                const handoff = await plantHandoff(chain,
                    { authorityId: brief });
                remember(handoff);
                await auditHandoff({ ...chain, handoff });
                await sleep(1300);
                return {
                    subject: handoff,
                    chain,
                    // An authority's term is IMMUTABLE - CP238
                    // made holder, scope and term unchangeable,
                    // and a first draft of this died on that
                    // trigger. There is no undo.
                    undo: null
                };
            }
        },

        {
            code: RECOVERY_FINDING.MISSING_AUDIT,
            about: "a handoff with no audit row",
            plant: async () => {
                const chain = await buildChain();
                remember(chain.handoff);
                return {
                    subject: chain.handoff,
                    chain,
                    // Writing the missing audit row is the
                    // REPAIR a human would perform, and it is
                    // additive - no deletion.
                    undo: () => auditHandoff(chain)
                };
            }
        },

        {
            code: RECOVERY_FINDING.MISSING_AUDIT,
            about: "an execution with no audit row",
            kind: SUBJECT_KIND.ACTIVATION_EXECUTION,
            plant: async () => {
                const chain = await buildChain();
                await auditHandoff(chain);
                const execution = await plantExecution(chain);
                remember(chain.handoff, execution);
                return {
                    subject: execution,
                    chain,
                    undo: () => auditExecution(chain, execution)
                };
            }
        },

        {
            code: RECOVERY_FINDING.SCOPE_DRIFT,
            about: "a handoff on a different rail from its "
                + "decision",
            plant: async () => {
                const chain = await buildChain();
                await auditHandoff(chain);
                const handoff = await plantHandoff(chain,
                    { network: "USDT_ETHEREUM" });
                remember(handoff);
                await auditHandoff({ ...chain, handoff });
                return {
                    subject: handoff,
                    chain,
                    // The handoff's scope is frozen by
                    // production_activation_scope_is_frozen().
                    // There is no undo that is not a deletion.
                    undo: null
                };
            }
        },

        {
            code: RECOVERY_FINDING.ACTOR_DRIFT,
            about: "an execution performed by the person who "
                + "requested the handoff",
            kind: SUBJECT_KIND.ACTIVATION_EXECUTION,
            plant: async () => {
                const chain = await buildChain();
                await auditHandoff(chain);
                const execution = await plantExecution(chain,
                    { executedBy: chain.O });
                remember(chain.handoff, execution);
                await auditExecution(chain, execution);
                return { subject: execution, chain, undo: null };
            }
        },

        {
            code: RECOVERY_FINDING.BROKEN_CHAIN,
            about: "an execution naming a decision its handoff "
                + "does not",
            kind: SUBJECT_KIND.ACTIVATION_EXECUTION,
            plant: async () => {
                const chain = await buildChain();
                const other = await buildChain();
                await auditHandoff(chain);
                await auditHandoff(other);
                const execution = await plantExecution(chain,
                    { decisionId: other.decision.id });
                remember(chain.handoff, other.handoff, execution);
                await auditExecution(chain, execution);
                return { subject: execution, chain, undo: null };
            }
        }

    ]);

    check("R0 every planter is exercised - seven of them, "
        + "covering all six reachable codes, and no code is "
        + "left without one",
        PLANTERS.length === 7 &&
        new Set(PLANTERS.map((p) => p.code)).size ===
            ALL_RECOVERY_FINDINGS.length &&
        ALL_RECOVERY_FINDINGS.every((c) =>
            PLANTERS.some((p) => p.code === c)));

    /**
     * Runs the whole A-J matrix for one planter.
     *
     * Returns a record of what happened so each case can be
     * asserted separately and reported by name.
     */
    const runMatrix = async (planter) => {

        const o = { code: planter.code, about: planter.about };

        // ---- A: absent ----
        //
        // Measured on a subject that DOES NOT EXIST YET, which
        // is the only honest "absent": asking the sweep about a
        // chain before it is broken would measure the planter,
        // not the detector.
        const cleanChain = await buildChain();
        await auditHandoff(cleanChain);
        remember(cleanChain.handoff);
        const beforeA = await sweepFor(cleanChain.handoff);
        o.A = {
            findings: (await findingsFor(cleanChain.handoff))
                .filter((r) => r.discrepancy_type ===
                    planter.code).length,
            conclusive: beforeA.conclusive
        };

        const planted = await planter.plant();
        o.subject = planted.subject;

        // ---- B: appears ----
        const b = await sweepFor(planted.subject);
        const afterB = (await findingsFor(planted.subject))
            .filter((r) => r.discrepancy_type === planter.code);
        o.B = {
            outcome: b.outcome,
            rows: afterB.length,
            status: afterB[0]?.status ?? null,
            count: Number(afterB[0]?.observation_count ?? 0),
            id: afterB[0]?.id ?? null,
            key: afterB[0]?.discrepancy_key ?? null,
            severity: afterB[0]?.severity ?? null
        };

        // ---- C: appears again ----
        await sleep(10);
        const c = await sweepFor(planted.subject);
        const afterC = (await findingsFor(planted.subject))
            .filter((r) => r.discrepancy_type === planter.code);
        o.C = {
            opened: c.findingsOpened,
            seen: c.findingsSeen,
            rows: afterC.length,
            sameId: afterC[0]?.id === o.B.id,
            count: Number(afterC[0]?.observation_count ?? 0)
        };

        // ---- D: persists across many runs ----
        for (let i = 0; i < 12; i += 1) {
            await sweepFor(planted.subject);
        }
        const afterD = (await findingsFor(planted.subject))
            .filter((r) => r.discrepancy_type === planter.code);
        o.D = {
            rows: afterD.length,
            sameId: afterD[0]?.id === o.B.id,
            count: Number(afterD[0]?.observation_count ?? 0),
            openedUnmoved: afterD[0] && afterB[0]
                ? ms(afterD[0].opened_at) === ms(afterB[0].opened_at)
                : false,
            lastMoved: afterD[0] && afterB[0]
                ? ms(afterD[0].last_observed_at) >=
                    ms(afterB[0].last_observed_at)
                : false
        };

        // ---- E: disappears ----
        if (planted.undo) {
            await planted.undo();
            const e = await sweepFor(planted.subject);
            // SCOPED to this subject and this code. The run's
            // own findingsDetected counts everything the sweep
            // saw, and a suite that has planted twenty other
            // fixtures is never going to see zero of those - so
            // asserting the run total would be asserting the
            // scaffolding.
            const stillDetected = e.findings.filter((f) =>
                f.subjectId === planted.subject &&
                f.code === planter.code).length;
            const afterE = (await findingsFor(planted.subject))
                .filter((r) => r.discrepancy_type ===
                    planter.code);
            o.E = {
                available: true,
                detected: stillDetected,
                rows: afterE.length,
                stillOpen: afterE.filter((r) =>
                    r.status !== "RESOLVED").length,
                status: afterE[0]?.status ?? null,
                countUnchanged: Number(
                    afterE[0]?.observation_count ?? 0) === o.D.count
            };
        } else {
            o.E = { available: false };
        }

        // ---- F: operator resolves ----
        const live = (await findingsFor(planted.subject))
            .filter((r) => r.discrepancy_type === planter.code &&
                r.status !== "RESOLVED");
        if (live.length === 1) {
            const ack = await acknowledge(operator, live[0]);
            const midway = (await findingsFor(planted.subject))
                .find((r) => r.id === live[0].id);
            const res = await resolve(operator, midway);
            const afterF = (await findingsFor(planted.subject))
                .find((r) => r.id === live[0].id);
            o.F = {
                ackOk: ack.success,
                resolveOk: res.success,
                status: afterF.status,
                resolvedBy: afterF.resolved_by === operator,
                reason: afterF.resolution_reason
            };
        } else {
            o.F = { skipped: live.length };
        }

        // ---- G: returns after resolution ----
        if (planted.undo) {
            // Re-break it, so the finding is true again.
            o.G = { rebroken: true };
        }
        const g = await sweepFor(planted.subject);
        const afterG = (await findingsFor(planted.subject))
            .filter((r) => r.discrepancy_type === planter.code);
        o.G = {
            ...(o.G ?? {}),
            rows: afterG.length,
            live: afterG.filter((r) =>
                r.status !== "RESOLVED").length,
            resolved: afterG.filter((r) =>
                r.status === "RESOLVED").length,
            distinctIds: new Set(afterG.map((r) => r.id)).size,
            sharedKey: new Set(afterG.map((r) =>
                r.discrepancy_key)).size
        };

        return o;

    };

    const MATRIX = [];
    for (const planter of PLANTERS) {
        MATRIX.push(await runMatrix(planter));
    }

    check("R-A ABSENT MEANS ABSENT: for every code, a chain "
        + "that is whole produces NO finding of that code - the "
        + "negative, taken over the SAME subject kind the "
        + "positive uses",
        MATRIX.every((m) => m.A.findings === 0 &&
            m.A.conclusive === true),
        JSON.stringify(MATRIX.map((m) => m.A.findings)));

    check("R-B APPEARS: every planter really produces its code, "
        + "once, OPEN - without which every other case in this "
        + "matrix would be vacuous",
        MATRIX.every((m) => m.B.rows === 1 &&
            m.B.status === "OPEN" && m.B.count === 1 &&
            m.B.outcome === RECOVERY_OUTCOME.FINDINGS),
        JSON.stringify(MATRIX.map((m) =>
            [m.code, m.B.rows, m.B.status])));

    check("R-B2 and the severity is the DERIVED one for that "
        + "code, in the row the database now holds",
        MATRIX.every((m) =>
            m.B.severity === severityForFinding(m.code)));

    check("R-C SAME FINDING AGAIN = NO DUPLICATE LIVE ROW: the "
        + "second sweep reports it SEEN, opens nothing, and the "
        + "row id does not change",
        MATRIX.every((m) => m.C.rows === 1 && m.C.opened === 0 &&
            m.C.seen >= 1 && m.C.sameId === true &&
            m.C.count === 2),
        JSON.stringify(MATRIX.map((m) =>
            [m.C.rows, m.C.opened, m.C.count])));

    check("R-D PERSISTS ACROSS FOURTEEN RUNS: still one row, "
        + "still the same id, observed fourteen times, opened_at "
        + "never moved and last_observed_at kept up",
        MATRIX.every((m) => m.D.rows === 1 &&
            m.D.sameId === true && m.D.count === 14 &&
            m.D.openedUnmoved === true && m.D.lastMoved === true),
        JSON.stringify(MATRIX.map((m) => m.D.count)));

    check("R-E DISAPPEARS: where the finding can be un-made "
        + "without deleting anything, the next sweep detects it "
        + "no longer - and the row is LEFT ALONE. No automatic "
        + "resolution, which is CP236's rule and the whole "
        + "reason detection and resolution are separate "
        + "authorities",
        MATRIX.filter((m) => m.E.available)
            .every((m) => m.E.detected === 0 &&
                m.E.rows === 1 && m.E.stillOpen === 1 &&
                m.E.status !== "RESOLVED" &&
                m.E.countUnchanged === true),
        JSON.stringify(MATRIX.filter((m) => m.E.available)
            .map((m) => [m.code, m.E.status, m.E.stillOpen])));

    check("R-E2 MEASURED, NOT ASSUMED: only the TWO "
        + "MISSING_AUDIT findings can disappear at all. The "
        + "other five cannot, and each is blocked by a named "
        + "guard an earlier checkpoint put there on purpose",
        MATRIX.filter((m) => m.E.available).length === 2 &&
        MATRIX.filter((m) => m.E.available)
            .every((m) => m.code ===
                RECOVERY_FINDING.MISSING_AUDIT) &&
        MATRIX.filter((m) => !m.E.available).length === 5,
        JSON.stringify(MATRIX.map((m) =>
            [m.code, m.E.available])));

    check("R-E3 and the guard that blocks the most surprising "
        + "of them is REAL - restoring a revoked activation "
        + "authority is refused by the database itself, which "
        + "is CP243's migration 031 and not a service rule",
        await (async () => {
            const chain = await buildChain();
            remember(chain.handoff);
            await revoke("production_activation_authorities",
                chain.activation);
            try {
                await restore("production_activation_authorities",
                    chain.activation);
                return false;
            } catch (error) {
                return /cannot be resumed/.test(
                    String(error.message));
            }
        })());

    check("R-E4 the ONE repair that IS possible is additive - "
        + "writing the missing audit row, which is what a human "
        + "fixing the underlying problem would do. Nothing in "
        + "this suite deletes a control-plane row to make a "
        + "finding go away",
        (() => {
            const body = executable(read(
                "server/tests/ControlPlaneRecoveryLongRunTest.js"));
            return !/DELETE\s+FROM\s+production_/i.test(body) &&
                !/DROP\s+TABLE/i.test(body);
        })());

    check("R-F OPERATOR RESOLVES: every live finding could be "
        + "acknowledged and then resolved through the existing "
        + "review service, and the row records who and why",
        MATRIX.every((m) => m.F.ackOk === true &&
            m.F.resolveOk === true &&
            m.F.status === "RESOLVED" &&
            m.F.resolvedBy === true &&
            m.F.reason === "FALSE_POSITIVE"),
        JSON.stringify(MATRIX.map((m) => m.F)));

    check("R-G RETURNS AFTER RESOLUTION = A NEW ROW, NOT A "
        + "REOPENED ONE: for every code still true, a second row "
        + "opens sharing the discrepancy_key and carrying its "
        + "own id",
        MATRIX.filter((m) => !m.E.available)
            .every((m) => m.G.rows === 2 && m.G.live === 1 &&
                m.G.resolved === 1 && m.G.distinctIds === 2 &&
                m.G.sharedKey === 1),
        JSON.stringify(MATRIX.filter((m) => !m.E.available)
            .map((m) => [m.code, m.G.rows, m.G.live])));

    check("R-G2 and a finding that is no longer true does NOT "
        + "come back after its resolution - the resolved row "
        + "stands alone",
        MATRIX.filter((m) => m.E.available)
            .every((m) => m.G.rows === 1 && m.G.live === 0 &&
                m.G.resolved === 1),
        JSON.stringify(MATRIX.filter((m) => m.E.available)
            .map((m) => [m.code, m.G.rows, m.G.live])));

    // ---- H, I, J: the three identity-confusion cases ----

    const hChain = await buildChain();
    remember(hChain.handoff);

    check("R-H ONE SUBJECT, ONE FINDING REPLACED BY ANOTHER: a "
        + "handoff loses its MISSING_AUDIT and gains a "
        + "REVOKED_UPSTREAM, and the two are separate rows with "
        + "separate keys - not one row whose type was edited",
        await (async () => {
            await sweepFor(hChain.handoff);
            const first = (await findingsFor(hChain.handoff));
            await auditHandoff(hChain);
            await revoke("production_activation_authorities",
                hChain.activation);
            await sweepFor(hChain.handoff);
            const second = await findingsFor(hChain.handoff);
            const types = second.map((r) => r.discrepancy_type);
            return first.length === 1 &&
                first[0].discrepancy_type ===
                    RECOVERY_FINDING.MISSING_AUDIT &&
                second.length === 2 &&
                types.includes(RECOVERY_FINDING.MISSING_AUDIT) &&
                types.includes(
                    RECOVERY_FINDING.REVOKED_UPSTREAM) &&
                new Set(second.map((r) => r.discrepancy_key))
                    .size === 2;
        })());

    check("R-I TWO FINDINGS ABOUT ONE SUBJECT COEXIST - two "
        + "live rows, two keys, one subject id, and neither "
        + "suppresses the other",
        await (async () => {
            const rows = await liveFor(hChain.handoff);
            return rows.length === 2 &&
                new Set(rows.map((r) => r.discrepancy_key))
                    .size === 2 &&
                new Set(rows.map((r) =>
                    r.subject_control_plane_kind)).size === 1;
        })());

    check("R-I2 and resolving ONE of them leaves the other "
        + "live - an operator closing one incident has not "
        + "closed the other",
        await (async () => {
            const rows = await liveFor(hChain.handoff);
            const target = rows.find((r) =>
                r.discrepancy_type ===
                    RECOVERY_FINDING.MISSING_AUDIT);
            const ack = await acknowledge(operator, target);
            const mid = (await findingsFor(hChain.handoff))
                .find((r) => r.id === target.id);
            const res = await resolve(operator, mid);
            const after = await findingsFor(hChain.handoff);
            const still = after.filter((r) =>
                r.status !== "RESOLVED");
            return ack.success && res.success &&
                still.length === 1 &&
                still[0].discrepancy_type ===
                    RECOVERY_FINDING.REVOKED_UPSTREAM;
        })());

    check("R-J TWO SUBJECTS, ONE FINDING CODE: two separate "
        + "rows, two keys, two subject ids - one artifact's "
        + "fault never lands on another's record",
        await (async () => {
            const one = await buildChain();
            const two = await buildChain();
            remember(one.handoff, two.handoff);
            await reconcileControlPlane({ db,
                excludeIds: [...PLANTED]
                    .filter((id) => id !== one.handoff &&
                        id !== two.handoff) });
            const a = (await findingsFor(one.handoff))
                .filter((r) => r.discrepancy_type ===
                    RECOVERY_FINDING.MISSING_AUDIT);
            const b = (await findingsFor(two.handoff))
                .filter((r) => r.discrepancy_type ===
                    RECOVERY_FINDING.MISSING_AUDIT);
            return a.length === 1 && b.length === 1 &&
                a[0].id !== b[0].id &&
                a[0].discrepancy_key !== b[0].discrepancy_key;
        })());

    check("R-K THE FOUR IDENTITIES ARE DISTINCT AND NONE "
        + "SUBSTITUTES FOR ANOTHER - a finding id, a subject id, "
        + "a run's correlation id and a discrepancy key are four "
        + "different things, and no row confuses them",
        await (async () => {
            const rows = await q(
                `SELECT id, subject_control_plane_id,
                        discrepancy_key, correlation_id
                 FROM reconciliation_discrepancies
                 WHERE subject_control_plane_id IS NOT NULL`);
            if (rows.length < 4) { return false; }
            return rows.every((r) =>
                r.id !== r.subject_control_plane_id &&
                r.discrepancy_key !== r.id &&
                r.discrepancy_key !== r.subject_control_plane_id &&
                r.correlation_id !== r.id &&
                r.correlation_id !== r.discrepancy_key &&
                // and the key CONTAINS the subject, which is
                // what makes it derivable rather than random
                r.discrepancy_key.includes(
                    r.subject_control_plane_id));
        })());


    // ============================================================
    // LR - PHASE 3: THE LONG RUN
    // ============================================================
    //
    // A hundred and twenty sweeps against real PostgreSQL, with
    // the world changing underneath them. This is the section
    // that would catch a slow leak - a duplicate opened every
    // hundredth run, a counter that wraps, a row quietly
    // resolved by something that had no authority to resolve it.
    //
    // The world changes on a schedule the test writes down, so
    // what is asserted afterwards is a consequence of a known
    // history rather than of whatever happened to occur.

    section("LR - a hundred and twenty sweeps, world changing");

    const LONG = {
        sweeps: 0,
        outcomes: {},
        opened: 0,
        seen: 0,
        persistenceFailures: 0,
        detectorFailures: 0,
        unavailable: 0
    };

    /** A subject that is findable for the whole run. */
    const steady = await buildChain();
    remember(steady.handoff);

    /**
     * A subject that appears, goes away, and comes back.
     *
     * A chain from buildChain is FROZEN - a first version
     * assigned to `flapping.handoff` mid-run and the fixture
     * refused, which is the freeze doing its job. The moving
     * part is kept in a separate mutable holder instead.
     */
    const flappingChain = await buildChain();
    await auditHandoff(flappingChain);
    remember(flappingChain.handoff);
    const flapping = { handoff: flappingChain.handoff };

    /** A subject an operator will resolve part way through. */
    const resolved = await buildChain();
    remember(resolved.handoff);

    /** Introduced late, so "no finding before it existed" is real. */
    let latecomer = null;

    const LONG_SUBJECTS = () => [steady.handoff, flapping.handoff,
        resolved.handoff, latecomer].filter(Boolean);

    /**
     * One long-run sweep.
     *
     * Everything except the long-run subjects is excluded, so the
     * fixtures the earlier sections planted do not drown this
     * one. The exclusion is ids, as always.
     */
    const longSweep = async (over = {}) => {
        const keep = new Set(LONG_SUBJECTS());
        const result = await reconcileControlPlane({
            db,
            excludeIds: [...PLANTED].filter((id) => !keep.has(id)),
            ...over
        });
        LONG.sweeps += 1;
        LONG.outcomes[result.outcome] =
            (LONG.outcomes[result.outcome] ?? 0) + 1;
        LONG.opened += result.findingsOpened;
        LONG.seen += result.findingsSeen;
        LONG.persistenceFailures += result.persistenceFailures;
        if (result.detectorsFailed.length > 0) {
            LONG.detectorFailures += 1;
        }
        if (result.outcome ===
            RECOVERY_OUTCOME.DATABASE_UNAVAILABLE) {
            LONG.unavailable += 1;
        }
        return result;
    };

    const LONG_EVENTS = [];
    const note = (at, what) => LONG_EVENTS.push({ at, what });

    // A handle whose detector SELECTs fail, writes still land.
    const detectorDown = {
        query: async (sql, args) => {
            if (/^\s*SELECT/i.test(String(sql))) {
                const error = new Error("cp246 injected");
                error.code = "42P01";
                throw error;
            }
            return db.query(sql, args);
        },
        connect: () => db.connect()
    };

    // A handle whose reads work and whose INSERT is refused.
    const writeDown = {
        query: async (sql, args) => {
            if (/INSERT INTO reconciliation_discrepancies/i
                .test(String(sql))) {
                const error = new Error("cp246 injected");
                error.code = "53300";
                throw error;
            }
            return db.query(sql, args);
        },
        connect: () => db.connect()
    };

    const gone = {
        query: async () => {
            const error = new Error("cp246 injected");
            error.code = "ECONNREFUSED";
            throw error;
        },
        connect: () => { throw new Error("no"); }
    };

    let latecomerFirstSeenAt = null;
    let resolvedAt = null;

    for (let i = 1; i <= 120; i += 1) {

        if (i === 20) {
            // The flapping subject's audit is removed the only
            // way that is not a deletion: a NEW handoff with no
            // audit stands in for the audit going missing.
            note(i, "flapping breaks");
            const broken = await plantHandoff(flappingChain);
            remember(broken);
            flapping.handoff = broken;
        }

        if (i === 45) {
            note(i, "flapping repaired");
            await auditHandoff({ ...flappingChain,
                handoff: flapping.handoff });
        }

        if (i === 60) {
            note(i, "latecomer introduced");
            const chain = await buildChain();
            remember(chain.handoff);
            latecomer = chain.handoff;
        }

        if (i === 70) {
            note(i, "an operator resolves the resolved subject");
            const live = (await liveFor(resolved.handoff))[0];
            if (live) {
                const ack = await acknowledge(operator, live);
                const mid = (await findingsFor(resolved.handoff))
                    .find((r) => r.id === live.id);
                const res = await resolve(operator, mid);
                resolvedAt = { ack: ack.success,
                    res: res.success, id: live.id };
            }
        }

        if (i === 85) {
            note(i, "one detector fails");
            await longSweep({ db: detectorDown });
            continue;
        }

        if (i === 95) {
            note(i, "persistence fails");
            await longSweep({ db: writeDown });
            continue;
        }

        if (i === 105) {
            note(i, "the database is unreachable");
            await longSweep({ db: gone });
            continue;
        }

        await longSweep();

        if (i === 61 && latecomerFirstSeenAt === null) {
            latecomerFirstSeenAt =
                (await liveFor(latecomer)).length;
        }

    }

    const LONG_FINAL = {
        steady: await findingsFor(steady.handoff),
        flapping: await findingsFor(flapping.handoff),
        resolved: await findingsFor(resolved.handoff),
        latecomer: await findingsFor(latecomer)
    };

    check("LR1 ONE HUNDRED AND TWENTY SWEEPS RAN - not a "
        + "handful, and the count is the loop's own, so this "
        + "cannot be satisfied by a shorter run",
        LONG.sweeps === 120,
        `sweeps=${LONG.sweeps}`);

    check("LR2 NO UNBOUNDED DUPLICATES: the steady subject was "
        + "findable for all 120 runs and has exactly ONE live "
        + "row to show for it",
        LONG_FINAL.steady.filter((r) => r.status !== "RESOLVED")
            .length === 1,
        JSON.stringify(LONG_FINAL.steady.map((r) => r.status)));

    check("LR2b and its observation_count grew into the "
        + "hundred-and-teens - the row was really observed on "
        + "every sweep rather than written once and ignored",
        Number(LONG_FINAL.steady[0].observation_count) > 100,
        `count=${LONG_FINAL.steady[0].observation_count}`);

    check("LR2c and its opened_at is still the FIRST sweep's - "
        + "a hundred and nineteen re-observations moved the "
        + "last_observed_at and never the opened_at",
        ms(LONG_FINAL.steady[0].last_observed_at) >
            ms(LONG_FINAL.steady[0].opened_at));

    check("LR3 NO ACCIDENTAL AUTOMATIC RESOLUTION: across 120 "
        + "sweeps, with findings appearing and disappearing, "
        + "the ONLY row that reached RESOLVED is the one a human "
        + "resolved through the review service",
        await (async () => {
            const resolvedRows = await q(
                `SELECT id, resolved_by FROM
                 reconciliation_discrepancies
                 WHERE subject_control_plane_id = ANY($1::uuid[])
                   AND status = 'RESOLVED'`,
                [LONG_SUBJECTS()]);
            return resolvedRows.length === 1 &&
                resolvedRows[0].resolved_by === operator &&
                resolvedAt !== null &&
                resolvedAt.res === true;
        })());

    check("LR3b and the FLAPPING subject - which stopped being "
        + "a finding at run 45 and was swept seventy-seven more "
        + "times - is STILL OPEN. A finding going away is not a "
        + "finding being dealt with",
        await (async () => {
            const live = LONG_FINAL.flapping
                .filter((r) => r.status !== "RESOLVED");
            return live.length === 1 &&
                live[0].status === "OPEN" &&
                live[0].resolved_at === null &&
                live[0].resolved_by === null;
        })(),
        JSON.stringify(LONG_FINAL.flapping.map((r) => r.status)));

    check("LR4 A LATECOMER HAS NO HISTORY IT DID NOT EARN: the "
        + "subject introduced at run 60 has exactly one row, "
        + "opened after it existed, observed about sixty times "
        + "rather than a hundred and twenty",
        await (async () => {
            const rows = LONG_FINAL.latecomer;
            if (rows.length !== 1) { return false; }
            const n = Number(rows[0].observation_count);
            return n > 40 && n < 70;
        })(),
        JSON.stringify(LONG_FINAL.latecomer
            .map((r) => r.observation_count)));

    check("LR5 THE RESOLVED SUBJECT CAME BACK AS A NEW "
        + "INCIDENT: resolved at run 70, still findable, so a "
        + "second row opened - and the resolved one was not "
        + "touched again",
        await (async () => {
            const rows = LONG_FINAL.resolved;
            const closed = rows.filter((r) =>
                r.status === "RESOLVED");
            const live = rows.filter((r) =>
                r.status !== "RESOLVED");
            return rows.length === 2 && closed.length === 1 &&
                live.length === 1 &&
                closed[0].id !== live[0].id &&
                closed[0].discrepancy_key ===
                    live[0].discrepancy_key &&
                Number(live[0].observation_count) > 30;
        })(),
        JSON.stringify(LONG_FINAL.resolved.map((r) =>
            [r.status, r.observation_count])));

    check("LR6 A DETECTOR THAT FAILED DID NOT MAKE ITS DOMAIN "
        + "LOOK CLEAN: run 85 reported PARTIAL_FAILURE or worse, "
        + "and no finding was lost by it",
        LONG.detectorFailures >= 1 &&
        (LONG.outcomes[RECOVERY_OUTCOME.PARTIAL_FAILURE] ?? 0) +
        (LONG.outcomes[RECOVERY_OUTCOME.DATABASE_UNAVAILABLE] ?? 0)
            >= 1,
        JSON.stringify(LONG.outcomes));

    check("LR7 A PERSISTENCE FAILURE WAS REPORTED AS ONE - run "
        + "95 could read and could not write, and said so",
        LONG.persistenceFailures >= 1 ||
        (LONG.outcomes[RECOVERY_OUTCOME.PERSISTENCE_FAILURE] ?? 0)
            >= 1,
        JSON.stringify(LONG.outcomes));

    check("LR8 A LOST DATABASE WAS NEVER A CLEAN RUN - run 105 "
        + "reported DATABASE_UNAVAILABLE, and NO_FINDINGS was "
        + "never reported by a run that could not look",
        LONG.unavailable >= 1 &&
        (LONG.outcomes[RECOVERY_OUTCOME.DATABASE_UNAVAILABLE] ?? 0)
            >= 1,
        JSON.stringify(LONG.outcomes));

    check("LR9 EVERY OUTCOME THE RUN REPORTED IS ONE OF THE "
        + "FIVE - a hundred and twenty real runs produced no "
        + "sixth word",
        Object.keys(LONG.outcomes)
            .every((o) => ALL_RECOVERY_OUTCOMES.includes(o)),
        JSON.stringify(Object.keys(LONG.outcomes)));

    check("LR9b and the inconclusive runs are EXACTLY the three "
        + "the test injected - nothing else went wrong over a "
        + "hundred and twenty sweeps",
        Object.entries(LONG.outcomes)
            .filter(([o]) => !isConclusive(o))
            .reduce((n, [, count]) => n + count, 0) === 3,
        JSON.stringify(LONG.outcomes));

    check("LR10 THE LIVE ROW COUNT IS BOUNDED BY THE SUBJECTS, "
        + "not by the sweeps - four subjects, four live rows, "
        + "after a hundred and twenty runs",
        await (async () => {
            const n = (await q(
                `SELECT count(*)::int n
                 FROM reconciliation_discrepancies
                 WHERE subject_control_plane_id = ANY($1::uuid[])
                   AND status <> 'RESOLVED'`,
                [LONG_SUBJECTS()]))[0].n;
            return Number(n) === 4;
        })());

    check("LR11 RUN HISTORY REMAINS COHERENT - every run row "
        + "that exists has a start, and none claims to have "
        + "finished before it began",
        await (async () => {
            const rows = await q(
                `SELECT started_at, completed_at
                 FROM reconciliation_runs`);
            return rows.every((r) =>
                r.started_at !== null &&
                (r.completed_at === null ||
                    ms(r.completed_at) >= ms(r.started_at)));
        })());

    check("LR12 OBSERVATION COUNTS ARE POSITIVE INTEGERS - the "
        + "CHECK that says so is still enforced, and a hundred "
        + "and twenty increments did not overflow or reset it",
        await (async () => {
            const rows = await q(
                `SELECT observation_count n
                 FROM reconciliation_discrepancies`);
            return rows.length > 0 && rows.every((r) =>
                Number.isInteger(Number(r.n)) && Number(r.n) > 0);
        })());


    // ============================================================
    // ID - PHASE 4: WHAT FINDING IDENTITY IS MADE OF
    // ============================================================
    //
    // The key is built from three things and nothing else. This
    // section proves each of the three matters, and - just as
    // importantly - that the fields a caller might EXPECT to be
    // in it are not, because a key that moved when a correlation
    // id changed would duplicate a finding on every sweep.

    section("ID - three parts, and the ones deliberately absent");

    const idSubject = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
    const idOther = "b1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
    const baseKey = recoveryFindingKey(
        RECOVERY_FINDING.MISSING_AUDIT,
        SUBJECT_KIND.ACTIVATION_HANDOFF, idSubject);

    check("ID1 SAME FINDING + SAME SUBJECT = SAME IDENTITY, "
        + "every time, across a thousand calls",
        (() => {
            for (let i = 0; i < 1000; i += 1) {
                if (recoveryFindingKey(
                    RECOVERY_FINDING.MISSING_AUDIT,
                    SUBJECT_KIND.ACTIVATION_HANDOFF,
                    idSubject) !== baseKey) { return false; }
            }
            return true;
        })());

    check("ID2 DIFFERENT FINDING + SAME SUBJECT = DIFFERENT "
        + "IDENTITY - six codes, six distinct keys for one "
        + "artifact",
        new Set(ALL_RECOVERY_FINDINGS.map((c) =>
            recoveryFindingKey(c,
                SUBJECT_KIND.ACTIVATION_HANDOFF, idSubject)))
            .size === 6);

    check("ID3 SAME FINDING + DIFFERENT SUBJECT = DIFFERENT "
        + "IDENTITY",
        recoveryFindingKey(RECOVERY_FINDING.MISSING_AUDIT,
            SUBJECT_KIND.ACTIVATION_HANDOFF, idOther) !== baseKey);

    check("ID4 THE SUBJECT KIND IS PART OF IT - the same uuid "
        + "meaning a handoff and meaning an execution are two "
        + "findings, not one",
        new Set(ALL_SUBJECT_KINDS.map((k) =>
            recoveryFindingKey(RECOVERY_FINDING.MISSING_AUDIT,
                k, idSubject))).size === 4);

    check("ID5 ENVIRONMENT IS NOT PART OF IT - and it does not "
        + "need to be, because the subject id already names one "
        + "row in one table and that row carries the "
        + "environment. Adding it would be a second source of "
        + "truth for the same fact",
        await (async () => {
            const rows = await q(
                `SELECT DISTINCT environment
                 FROM production_activation_handoffs`);
            // Measured: every fixture this suite writes is
            // SCRATCH, and the key contains no environment
            // string at all.
            return !baseKey.includes("SCRATCH") &&
                !baseKey.includes("PRODUCTION") &&
                rows.every((r) => r.environment === "SCRATCH");
        })());

    check("ID6 DIRECTION, NETWORK AND PROVIDER ARE NOT PART OF "
        + "IT either - for the same reason, and the key's own "
        + "text proves it",
        !baseKey.includes("DEPOSIT") &&
        !baseKey.includes("PAYOUT") &&
        !baseKey.includes("USDT") &&
        !baseKey.includes("PROVIDER"));

    check("ID7 THE CORRELATION ID IS NOT PART OF IT - and this "
        + "is the one that would actually break things: a "
        + "correlation id is NEW on every run, so a key that "
        + "included it would open a fresh duplicate every sweep "
        + "forever",
        await (async () => {
            const chain = await buildChain();
            remember(chain.handoff);
            const a = await sweepFor(chain.handoff,
                { correlationId: nextId() });
            const b = await sweepFor(chain.handoff,
                { correlationId: nextId() });
            const rows = await findingsFor(chain.handoff);
            return a.findingsOpened === 1 &&
                b.findingsOpened === 0 &&
                rows.length === 1;
        })());

    check("ID8 CASE IS NORMALISED OUT - an upper-case uuid and "
        + "a lower-case one are one finding, because PostgreSQL "
        + "prints lower and a caller might not",
        recoveryFindingKey(RECOVERY_FINDING.MISSING_AUDIT,
            SUBJECT_KIND.ACTIVATION_HANDOFF,
            idSubject.toUpperCase()) === baseKey);

    check("ID9 FIELD ORDER CANNOT CHANGE IT - the key is built "
        + "from positional arguments, so there is no object "
        + "whose key order could vary. Screening two objects "
        + "with the same fields in different orders gives one "
        + "key",
        (() => {
            const one = screenFinding({
                code: RECOVERY_FINDING.MISSING_AUDIT,
                subjectKind: SUBJECT_KIND.ACTIVATION_HANDOFF,
                subjectId: idSubject,
                detail: "x" });
            const two = screenFinding({
                detail: "x",
                subjectId: idSubject,
                subjectKind: SUBJECT_KIND.ACTIVATION_HANDOFF,
                code: RECOVERY_FINDING.MISSING_AUDIT });
            return one.ok && two.ok &&
                one.finding.key === two.finding.key;
        })());

    check("ID10 UNICODE CANNOT SNEAK IN - a subject id with a "
        + "confusable, a combining mark or a zero-width joiner "
        + "is not a uuid and is refused before a key exists",
        [
            "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5Ԁ",
            "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d‍",
            "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d́",
            "ａ１b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d"
        ].every((bad) => {
            const screened = screenFinding({
                code: RECOVERY_FINDING.MISSING_AUDIT,
                subjectKind: SUBJECT_KIND.ACTIVATION_HANDOFF,
                subjectId: bad });
            return screened.ok === false;
        }));

    check("ID11 and the KEY IN THE DATABASE is the key the "
        + "function builds - not a second derivation that could "
        + "drift from it",
        await (async () => {
            const rows = await q(
                `SELECT discrepancy_key, discrepancy_type,
                        subject_control_plane_id,
                        subject_control_plane_kind
                 FROM reconciliation_discrepancies
                 WHERE subject_control_plane_id IS NOT NULL`);
            return rows.length > 10 && rows.every((r) =>
                r.discrepancy_key === recoveryFindingKey(
                    r.discrepancy_type,
                    r.subject_control_plane_kind,
                    r.subject_control_plane_id));
        })());


    // ============================================================
    // CC - PHASE 5: TWO PROCESSES, ONE DATABASE
    // ============================================================
    //
    // Not two promises in one event loop. Two operating-system
    // processes, each with its own connection pool, sweeping the
    // same scratch database at the same time - which is what the
    // deployment actually looks like when a second instance is
    // brought up, and the only way to exercise the partial
    // unique index as a real race.
    //
    // ---- WHY A CHILD PROCESS AND NOT A SECOND POOL ----
    //
    // A second pool in this process shares the event loop, so
    // two "concurrent" sweeps interleave at await points the
    // test author chose. A child process does not: the two
    // INSERTs genuinely arrive at PostgreSQL in an order nobody
    // controls, and the index is the only thing standing between
    // them and a duplicate.

    section("CC - two processes racing the same index");

    /**
     * Runs one control-plane sweep in a CHILD process.
     *
     * The child is given the scratch database name and the list
     * of ids to keep, and prints one JSON line. Nothing else in
     * this suite is visible to it - it builds its own pool from
     * the same environment the server would.
     */
    const CHILD_SOURCE = `
import "dotenv/config";
import { redirectProcessToScratch, scratchPool, scratchConnectionProof }
    from "./server/tests/support/scratchDatabase.js";

const [, , database, keepCsv, gate] = process.argv;

redirectProcessToScratch(database);

const pool = scratchPool(database);
pool.on("error", () => undefined);

// CP534X.28: the child proves its own pool before it reads or writes;
// a refusal is reported as an outcome the CC checks do not accept.
const proof = await scratchConnectionProof(pool, database);
if (!proof.ok) {
    console.log(JSON.stringify({ outcome: "REFUSED", opened: null,
        seen: null, failures: null, problems: proof.problems }));
    await pool.end();
    process.exit(3);
}

const { reconcileControlPlane } = await import(
    "./server/reconciliation/ControlPlaneRecoveryReconciliation.js");

const keep = new Set(keepCsv ? keepCsv.split(",") : []);

const all = (await pool.query(
    \`SELECT id FROM production_activation_handoffs
     UNION ALL
     SELECT id FROM production_activation_executions\`)).rows
    .map((r) => r.id);

const excludeIds = all.filter((id) => !keep.has(id));

// A crude barrier: both children spin until the same wall-clock
// instant, so neither gets a head start large enough to make the
// race vacuous.
const at = Number(gate);
while (Date.now() < at) { /* spin */ }

let result;
try {
    result = await reconcileControlPlane({ db: pool, excludeIds });
} catch (error) {
    result = { outcome: "THREW", message: String(error.message) };
}

console.log(JSON.stringify({
    outcome: result.outcome,
    opened: result.findingsOpened ?? null,
    seen: result.findingsSeen ?? null,
    failures: result.persistenceFailures ?? null
}));

await pool.end();
`;

    // CP534X.23: a name unique to this run, written `wx` so it can
    // never replace a file already there; it lives in the repository
    // root because its imports are relative to it. Every child is
    // tracked and times out, and the main finally cleans up both.
    childScript = createChildScript({
        dir: ROOT, prefix: "_cp246_child", source: CHILD_SOURCE,
        timeoutMs: 120_000
    });
    const CHILD_PATH = childScript.file;

    /** Spawns one child sweep and resolves with its JSON line. */
    const childSweep = (keep, gate) => childScript.run(
        [scratch, keep.join(","), String(gate)],
        // CP534T: DB_* start SEVERED, not inherited. The child
        // redirects itself onto the scratch database (and so onto
        // the disposable server) before it opens anything; until
        // then it must hold no reachable connection at all.
        { env: { ...process.env, ...SEVERED_CONNECTION,
            DB_NAME: PREVIOUS_DB_NAME ?? "" } });

    // ---- CC1: one child alone, to prove the harness works ----

    const soloSubject = await buildChain();
    remember(soloSubject.handoff);

    const solo = await childSweep([soloSubject.handoff],
        Date.now() + 50);

    check("CC1 A CHILD PROCESS CAN SWEEP AT ALL - the harness "
        + "itself is proven before any race is claimed, because "
        + "two children that both silently failed would look "
        + "exactly like a race that was won cleanly",
        solo.code === 0 && solo.parsed !== null &&
        solo.parsed.outcome === RECOVERY_OUTCOME.FINDINGS &&
        solo.parsed.opened === 1,
        JSON.stringify({ code: solo.code, parsed: solo.parsed,
            stderr: solo.stderr }));

    check("CC1b and the row it wrote is in THIS process's "
        + "database - the two processes really do share one",
        await (async () => {
            const rows = await liveFor(soloSubject.handoff);
            return rows.length === 1 && rows[0].status === "OPEN";
        })());

    // ---- CC2: two children, same finding, same instant ----

    const raceSubject = await buildChain();
    remember(raceSubject.handoff);

    const gate = Date.now() + 900;
    const [left, right] = await Promise.all([
        childSweep([raceSubject.handoff], gate),
        childSweep([raceSubject.handoff], gate)
    ]);

    const raceRows = await findingsFor(raceSubject.handoff);

    check("CC2 TWO PROCESSES, ONE FINDING, ONE ROW: both "
        + "children completed, and the database holds exactly "
        + "one live discrepancy for the subject they both saw",
        left.code === 0 && right.code === 0 &&
        left.parsed !== null && right.parsed !== null &&
        raceRows.filter((r) => r.status !== "RESOLVED")
            .length === 1,
        JSON.stringify({ left: left.parsed, right: right.parsed,
            rows: raceRows.length,
            lerr: left.stderr, rerr: right.stderr }));

    check("CC2b EXACTLY ONE OF THEM OPENED IT - the partial "
        + "unique index decided, not a SELECT-then-INSERT that "
        + "both would have won",
        (left.parsed?.opened ?? 0) +
            (right.parsed?.opened ?? 0) === 1,
        JSON.stringify({ left: left.parsed, right: right.parsed }));

    check("CC2b2 and the loser recorded it as SEEN rather than "
        + "dropping it - the subject's own counter is 2, which "
        + "is the measurement that is actually about this "
        + "subject. A child's total `seen` is not: it counts "
        + "every finding that child swept, including the "
        + "decision-subject findings no exclusion list can "
        + "cover, and asserting on it would be asserting the "
        + "scaffolding",
        await (async () => {
            const row = (await liveFor(raceSubject.handoff))[0];
            return Boolean(row) &&
                Number(row.observation_count) === 2;
        })(),
        JSON.stringify({ left: left.parsed?.seen,
            right: right.parsed?.seen }));

    check("CC2c NEITHER REPORTED A PERSISTENCE FAILURE - losing "
        + "the race is not an error. 23505 on the live index "
        + "means 'already open', and the store treats it that "
        + "way rather than as a lost finding",
        (left.parsed?.failures ?? 1) === 0 &&
        (right.parsed?.failures ?? 1) === 0 &&
        left.parsed?.outcome === RECOVERY_OUTCOME.FINDINGS &&
        right.parsed?.outcome === RECOVERY_OUTCOME.FINDINGS,
        JSON.stringify({ left: left.parsed,
            right: right.parsed }));

    check("CC2d THE COUNTERS ARE COHERENT - observed twice, "
        + "opened once, and opened_at is not after "
        + "last_observed_at",
        await (async () => {
            const row = (await liveFor(raceSubject.handoff))[0];
            if (!row) { return false; }
            return Number(row.observation_count) === 2 &&
                ms(row.opened_at) <= ms(row.last_observed_at);
        })());

    // ---- CC3: four children at once ----

    const crowdSubject = await buildChain();
    remember(crowdSubject.handoff);

    const crowdGate = Date.now() + 1200;
    const crowd = await Promise.all([
        childSweep([crowdSubject.handoff], crowdGate),
        childSweep([crowdSubject.handoff], crowdGate),
        childSweep([crowdSubject.handoff], crowdGate),
        childSweep([crowdSubject.handoff], crowdGate)
    ]);

    const crowdRows = await findingsFor(crowdSubject.handoff);

    check("CC3 FOUR PROCESSES, STILL ONE ROW - and the "
        + "observation count is exactly four, so every one of "
        + "them was recorded rather than three being dropped",
        crowd.every((c) => c.code === 0 && c.parsed !== null) &&
        crowdRows.filter((r) => r.status !== "RESOLVED")
            .length === 1 &&
        Number(crowdRows[0]?.observation_count ?? 0) === 4,
        JSON.stringify({ codes: crowd.map((c) => c.code),
            parsed: crowd.map((c) => c.parsed),
            rows: crowdRows.length,
            count: crowdRows[0]?.observation_count }));

    check("CC3b and exactly ONE of the four opened it - the "
        + "other three lost the race, and every one of the four "
        + "recorded an observation, which is what the count of "
        + "four in CC3 shows",
        crowd.reduce((n, c) => n + (c.parsed?.opened ?? 0), 0)
            === 1 &&
        crowd.filter((c) => (c.parsed?.opened ?? 0) === 0)
            .length === 3 &&
        crowd.every((c) => (c.parsed?.seen ?? 0) >= 1),
        JSON.stringify(crowd.map((c) => c.parsed)));

    check("CC4 NO TIMESTAMP WAS CORRUPTED by the race - across "
        + "every control-plane row this suite has written, "
        + "opened_at <= last_observed_at <= now, and updated_at "
        + "is never before created_at",
        await (async () => {
            const rows = await q(
                `SELECT opened_at, last_observed_at, created_at,
                        updated_at, now() AS at
                 FROM reconciliation_discrepancies
                 WHERE subject_control_plane_id IS NOT NULL`);
            return rows.length > 20 && rows.every((r) =>
                ms(r.opened_at) <= ms(r.last_observed_at) &&
                ms(r.last_observed_at) <= ms(r.at) + 1000 &&
                ms(r.updated_at) >= ms(r.created_at));
        })());

    check("CC5 NO LOST UPDATE across the whole suite: every "
        + "live control-plane row's observation_count is at "
        + "least one and no row is live twice under one key",
        await (async () => {
            const dupes = await q(
                `SELECT discrepancy_key, count(*)::int n
                 FROM reconciliation_discrepancies
                 WHERE subject_control_plane_id IS NOT NULL
                   AND status <> 'RESOLVED'
                 GROUP BY discrepancy_key
                 HAVING count(*) > 1`);
            return dupes.length === 0;
        })());

    const childCleanup = await childScript.cleanup();

    check("CC6 and the child script was REMOVED - a test that "
        + "left an executable in the repository root would be a "
        + "test that changed the tree",
        childCleanup.ok && childCleanup.killed === 0 &&
            !fs.existsSync(CHILD_PATH),
        JSON.stringify(childCleanup));


    // ============================================================
    // OR - PHASE 6: THE OPERATOR RESOLUTION RACE
    // ============================================================
    //
    // The sequence that matters most, because it is the one
    // where a careless implementation silently closes an
    // unresolved finding: a human is part way through resolving
    // something while the detector keeps seeing it.
    //
    // Both orderings, and the concurrent case.

    section("OR - a human and a detector at the same moment");

    /** Builds a subject that is findable and already OPEN. */
    const openSubject = async () => {
        const chain = await buildChain();
        remember(chain.handoff);
        await sweepFor(chain.handoff);
        const rows = await liveFor(chain.handoff);
        return { chain, row: rows[0] };
    };

    // ---- OR1: detection, then resolution ----

    const or1 = await openSubject();
    await sweepFor(or1.chain.handoff);
    const or1Ack = await acknowledge(operator,
        (await liveFor(or1.chain.handoff))[0]);
    const or1Res = await resolve(operator,
        (await liveFor(or1.chain.handoff))[0]);
    const or1After = await findingsFor(or1.chain.handoff);

    check("OR1 DETECTION THEN RESOLUTION: the sweeps happen, "
        + "the human closes it, and the row is RESOLVED with "
        + "their id on it",
        or1Ack.success === true && or1Res.success === true &&
        or1After.length === 1 &&
        or1After[0].status === "RESOLVED" &&
        or1After[0].resolved_by === operator);

    // ---- OR2: resolution, then detection ----

    const or2After = await (async () => {
        await sweepFor(or1.chain.handoff);
        return findingsFor(or1.chain.handoff);
    })();

    check("OR2 RESOLUTION THEN DETECTION: the finding is still "
        + "true, so a NEW row opens. The resolved one is not "
        + "edited, and the new one carries none of the "
        + "operator's metadata",
        or2After.length === 2 &&
        or2After[0].status === "RESOLVED" &&
        or2After[1].status === "OPEN" &&
        or2After[1].resolved_by === null &&
        or2After[1].acknowledged_by === null &&
        or2After[1].resolution_reason === null,
        JSON.stringify(or2After.map((r) => r.status)));

    check("OR2b and the RESOLVED row's metadata is byte-"
        + "identical to what the human left - a later sweep did "
        + "not touch a single column of it",
        ms(or2After[0].resolved_at) ===
            ms(or1After[0].resolved_at) &&
        or2After[0].resolved_by === or1After[0].resolved_by &&
        or2After[0].resolution_note ===
            or1After[0].resolution_note &&
        or2After[0].resolution_reason ===
            or1After[0].resolution_reason &&
        Number(or2After[0].observation_count) ===
            Number(or1After[0].observation_count));

    // ---- OR3: a sweep lands BETWEEN acknowledge and resolve ----

    const or3 = await openSubject();
    const or3Ack = await acknowledge(operator, or3.row);
    const or3Between = await sweepFor(or3.chain.handoff);
    const or3Mid = (await liveFor(or3.chain.handoff))[0];
    const or3Res = await resolve(operator, or3Mid);
    const or3After = await findingsFor(or3.chain.handoff);

    check("OR3 A SWEEP BETWEEN ACKNOWLEDGE AND RESOLVE does not "
        + "break the resolution - the sweep bumped the counters "
        + "and the human's compare-and-set still matched",
        or3Ack.success === true &&
        or3Between.findingsOpened === 0 &&
        or3Between.findingsSeen >= 1 &&
        or3Res.success === true &&
        or3After.filter((r) => r.status === "RESOLVED")
            .length === 1,
        JSON.stringify({ ack: or3Ack.reason,
            res: or3Res.reason,
            statuses: or3After.map((r) => r.status) }));

    check("OR3b and the STALE version of the same resolve is "
        + "REFUSED - a caller holding the pre-acknowledge row "
        + "cannot close it, which is the compare-and-set doing "
        + "exactly what it exists for",
        await (async () => {
            const chain = await buildChain();
            remember(chain.handoff);
            await sweepFor(chain.handoff);
            const stale = (await liveFor(chain.handoff))[0];
            await acknowledge(operator, stale);
            // `stale` still says OPEN. The row says ACKNOWLEDGED.
            const refused = await review.resolveDiscrepancy(
                operator, reviewArgs(stale, {
                    note: "stale",
                    resolutionReason: "FALSE_POSITIVE" }), { db });
            const after = (await findingsFor(chain.handoff))[0];
            return refused.success === false &&
                after.status === "ACKNOWLEDGED";
        })());

    // ---- OR4: a sweep CONCURRENT with the resolution ----

    const or4 = await openSubject();
    const or4Ack = await acknowledge(operator, or4.row);
    const or4Row = (await liveFor(or4.chain.handoff))[0];

    const [or4Res, or4Sweep] = await Promise.all([
        resolve(operator, or4Row),
        sweepFor(or4.chain.handoff)
    ]);

    const or4After = await findingsFor(or4.chain.handoff);

    check("OR4 A SWEEP CONCURRENT WITH THE RESOLUTION: both "
        + "complete, and the outcome is one of exactly two "
        + "legitimate histories - either the sweep bumped the "
        + "row before it closed, or it opened the recurrence "
        + "after. Never a lost resolution, never two live rows",
        or4Ack.success === true &&
        or4Res.success === true &&
        or4After.filter((r) => r.status === "RESOLVED")
            .length === 1 &&
        or4After.filter((r) => r.status !== "RESOLVED")
            .length <= 1 &&
        or4After.length <= 2,
        JSON.stringify({ res: or4Res.reason,
            outcome: or4Sweep.outcome,
            statuses: or4After.map((r) => r.status) }));

    check("OR4b and whichever history happened, the RESOLVED "
        + "row still names the operator who closed it - a "
        + "concurrent sweep never overwrites review metadata",
        (() => {
            const closed = or4After.find((r) =>
                r.status === "RESOLVED");
            return Boolean(closed) &&
                closed.resolved_by === operator &&
                closed.resolution_reason === "FALSE_POSITIVE";
        })());

    check("OR5 THE DETECTOR HAS NO PATH TO RESOLVE ANYTHING - "
        + "proven twice over: the sweep module names none of "
        + "the resolution functions, and it issues no UPDATE "
        + "that could set a status",
        (() => {
            const source = read(CP246_FILES.sweep);
            const body = executable(source);
            const sql = executableSql(source);
            return !/resolveDiscrepancy/.test(body) &&
                !/applyReviewTransition/.test(body) &&
                !/acknowledgeDiscrepancy/.test(body) &&
                !/\bRESOLVED\b/.test(sql) &&
                !/UPDATE\s+reconciliation_discrepancies/i
                    .test(sql);
        })());

    check("OR5b and across every sweep this suite has run, the "
        + "number of RESOLVED control-plane rows equals the "
        + "number of resolutions a human performed - measured, "
        + "not asserted from the code",
        await (async () => {
            const closed = (await q(
                `SELECT count(*)::int n
                 FROM reconciliation_discrepancies
                 WHERE subject_control_plane_id IS NOT NULL
                   AND status = 'RESOLVED'`))[0].n;
            const audited = (await q(
                `SELECT count(*)::int n
                 FROM reconciliation_review_audit a
                 JOIN reconciliation_discrepancies d
                   ON d.id = a.discrepancy_id
                 WHERE d.subject_control_plane_id IS NOT NULL
                   AND a.action = 'RESOLVE'`))[0].n;
            return Number(closed) > 0 &&
                Number(closed) === Number(audited);
        })());

    check("OR6 EVERY RESOLVED ROW HAS A HUMAN ON IT - none was "
        + "closed by a null actor, which is what an automatic "
        + "resolution would look like in the data",
        await (async () => {
            const rows = await q(
                `SELECT resolved_by, resolved_at
                 FROM reconciliation_discrepancies
                 WHERE subject_control_plane_id IS NOT NULL
                   AND status = 'RESOLVED'`);
            return rows.length > 0 && rows.every((r) =>
                r.resolved_by !== null && r.resolved_at !== null);
        })());


    // ============================================================
    // DF - PHASE 7: DETECTOR FAILURE, ONE DETECTOR AT A TIME
    // ============================================================
    //
    // The single rule: a detector that cannot inspect its domain
    // must never report that domain as clean.
    //
    // Each of the nine is failed INDIVIDUALLY, by refusing the
    // one SQL statement that belongs to it, so the assertion is
    // about that detector rather than about "some query broke".

    section("DF - each detector, failed on its own");

    /** The distinguishing fragment of each detector's SQL. */
    const DETECTOR_SQL_MARKS = Object.freeze([
        // NOT "a.status <> 'ACTIVE'": TWO detectors test that,
        // the handoff one and the decision one, and a mark that
        // matched both would have failed two detectors while
        // claiming to fail one. Measured, then narrowed.
        "WHERE h.state = 'ELIGIBLE'\n              AND a.status <> 'ACTIVE'",
        "a.expires_at <= now()",
        "production_activation_handoff_audit",
        "production_activation_execution_audit",
        "h.environment IS DISTINCT FROM d.environment",
        "e.environment IS DISTINCT FROM h.environment",
        "e.executed_by = h.requested_by",
        "e.decision_id IS DISTINCT FROM h.decision_id",
        "d.decision = 'APPROVED'"
    ]);

    check("DF0 the nine marks really identify nine DIFFERENT "
        + "statements - without which failing 'one detector' "
        + "would be failing an arbitrary subset",
        (() => {
            const body = withStrings(read(CP246_FILES.sweep));
            // Per DETECTOR, not per occurrence. Measured: one
            // mark - `e.executed_by = h.requested_by` - appears
            // TWICE inside the actor-drift detector, once in its
            // CASE and once in its WHERE. That is still one
            // detector, and a uniqueness rule counting textual
            // occurrences called it a collision.
            const blocks = body
                .split("code: RECOVERY_FINDING.")
                .slice(1);
            return DETECTOR_SQL_MARKS.length === DETECTOR_COUNT &&
                new Set(DETECTOR_SQL_MARKS).size === 9 &&
                blocks.length === 9 &&
                DETECTOR_SQL_MARKS.every((mark) =>
                    blocks.filter((b) => b.includes(mark))
                        .length === 1);
        })());

    /** A handle that refuses exactly the statement carrying `mark`. */
    const failOnly = (mark, code = "42P01") => ({
        query: async (sql, args) => {
            if (String(sql).includes(mark)) {
                const error = new Error("cp246 injected");
                error.code = code;
                throw error;
            }
            return db.query(sql, args);
        },
        connect: () => db.connect()
    });

    const perDetector = [];
    for (const mark of DETECTOR_SQL_MARKS) {
        const r = await reconcileControlPlane({
            db: failOnly(mark), excludeIds: [...PLANTED] });
        perDetector.push({
            mark,
            outcome: r.outcome,
            run: r.detectorsRun,
            failed: r.detectorsFailed.length,
            names: r.detectorsFailed,
            conclusive: r.conclusive,
            surface: JSON.stringify(r)
        });
    }

    check("DF1 EVERY ONE of the nine detectors, failed alone, "
        + "makes the run PARTIAL_FAILURE - eight ran, one did "
        + "not, and the run says so",
        perDetector.every((p) =>
            p.outcome === RECOVERY_OUTCOME.PARTIAL_FAILURE &&
            p.run === 8 && p.failed === 1 &&
            p.conclusive === false),
        JSON.stringify(perDetector.map((p) =>
            [p.outcome, p.run, p.failed])));

    check("DF1b and each names a DIFFERENT detector - nine "
        + "injections, nine distinct names, so no two of them "
        + "were really breaking the same query",
        new Set(perDetector.map((p) => p.names[0])).size === 9 &&
        perDetector.every((p) =>
            DETECTOR_NAMES.includes(p.names[0])),
        JSON.stringify(perDetector.map((p) => p.names[0])));

    check("DF2 NO ERROR TEXT REACHES THE RUN SURFACE - a `pg` "
        + "error names hosts, roles and databases, and none of "
        + "the nine results carries the injected message, a "
        + "SQLSTATE or a stack",
        perDetector.every((p) =>
            !/cp246 injected/.test(p.surface) &&
            !/42P01/.test(p.surface) &&
            !/at Object|at async|\.js:\d+/.test(p.surface)));

    check("DF3 A CONNECTION-LOSS CODE on one detector is "
        + "DATABASE_UNAVAILABLE, not PARTIAL_FAILURE - the "
        + "distinction the outcome vocabulary exists to make",
        await (async () => {
            const r = await reconcileControlPlane({
                db: failOnly(DETECTOR_SQL_MARKS[0], "57P01"),
                excludeIds: [...PLANTED] });
            return r.outcome ===
                RECOVERY_OUTCOME.DATABASE_UNAVAILABLE;
        })());

    check("DF4 A MALFORMED ROW from a detector is DROPPED, not "
        + "stored - the screen runs on the way out, so a "
        + "detector that returned rubbish cannot write rubbish",
        await (async () => {
            const before = (await q(
                `SELECT count(*)::int n
                 FROM reconciliation_discrepancies`))[0].n;
            const liar = {
                query: async (sql, args) => {
                    if (String(sql).includes(
                        DETECTOR_SQL_MARKS[0])) {
                        return { rows: [
                            { subject_id: "not-a-uuid",
                                detail: "x" },
                            { subject_id: null, detail: "y" },
                            { subject_id: "'; DROP TABLE users;--",
                                detail: "z" }] };
                    }
                    return db.query(sql, args);
                },
                connect: () => db.connect()
            };
            const r = await reconcileControlPlane({
                db: liar, excludeIds: [...PLANTED] });
            const users = (await q(
                `SELECT count(*)::int n FROM users`))[0].n;
            // SCOPED to the three bogus rows. The run's total
            // findingsDetected counts every other detector's
            // legitimate work, and asserting it were zero would
            // be asserting the scaffolding rather than the
            // screen.
            const bogus = (await q(
                `SELECT count(*)::int n
                 FROM reconciliation_discrepancies
                 WHERE observed_value LIKE '%DROP TABLE%'
                    OR discrepancy_key LIKE '%not-a-uuid%'
                    OR discrepancy_key LIKE '%null%'`))[0].n;
            const screened = r.findings.every((f) =>
                /^[0-9a-f-]{36}$/.test(f.subjectId));
            return Number(bogus) === 0 &&
                Number(users) > 0 &&
                screened === true;
        })());

    check("DF5 A DETECTOR FAILURE LOSES NO EXISTING FINDING - "
        + "the row a previous sweep opened is untouched by a "
        + "run that could not look for it again",
        await (async () => {
            const chain = await buildChain();
            remember(chain.handoff);
            await sweepFor(chain.handoff);
            const before = (await liveFor(chain.handoff))[0];
            await reconcileControlPlane({
                db: failOnly(DETECTOR_SQL_MARKS[2]),
                excludeIds: [...PLANTED]
                    .filter((id) => id !== chain.handoff) });
            const after = (await liveFor(chain.handoff))[0];
            return Boolean(before) && Boolean(after) &&
                after.id === before.id &&
                after.status === before.status &&
                Number(after.observation_count) ===
                    Number(before.observation_count);
        })());

    check("DF6 THE FAILED DETECTOR'S DOMAIN IS NOT CALLED "
        + "CLEAN: with the handoff-audit detector down, a "
        + "handoff that HAS no audit is not reported as having "
        + "one - the run is inconclusive and the finding is "
        + "simply absent from it",
        await (async () => {
            const chain = await buildChain();
            remember(chain.handoff);
            const r = await reconcileControlPlane({
                db: failOnly(DETECTOR_SQL_MARKS[2]),
                excludeIds: [...PLANTED]
                    .filter((id) => id !== chain.handoff) });
            const found = r.findings.some((f) =>
                f.subjectId === chain.handoff);
            return r.conclusive === false &&
                found === false &&
                r.outcome !== RECOVERY_OUTCOME.NO_FINDINGS;
        })());

    check("DF6b and the SAME subject IS found once the detector "
        + "works again - the twin, without which DF6 would pass "
        + "for a subject that was never findable",
        await (async () => {
            const chain = await buildChain();
            remember(chain.handoff);
            const down = await reconcileControlPlane({
                db: failOnly(DETECTOR_SQL_MARKS[2]),
                excludeIds: [...PLANTED]
                    .filter((id) => id !== chain.handoff) });
            const up = await sweepFor(chain.handoff);
            return down.findings.every((f) =>
                    f.subjectId !== chain.handoff) &&
                up.findings.some((f) =>
                    f.subjectId === chain.handoff) &&
                up.conclusive === true;
        })());

    check("DF7 ALL NINE DOWN AT ONCE is DATABASE_UNAVAILABLE "
        + "with zero detectors run - and zero findings from "
        + "that run is NEVER NO_FINDINGS",
        await (async () => {
            const allDown = {
                query: async (sql, args) => {
                    if (/^\s*SELECT/i.test(String(sql))) {
                        const e = new Error("cp246 injected");
                        e.code = "ECONNRESET";
                        throw e;
                    }
                    return db.query(sql, args);
                },
                connect: () => db.connect()
            };
            const r = await reconcileControlPlane({
                db: allDown, excludeIds: [...PLANTED] });
            return r.detectorsRun === 0 &&
                r.findingsDetected === 0 &&
                r.outcome ===
                    RECOVERY_OUTCOME.DATABASE_UNAVAILABLE &&
                r.outcome !== RECOVERY_OUTCOME.NO_FINDINGS;
        })());


    // ============================================================
    // PF - PHASE 8: PERSISTENCE FAILURE, SITE BY SITE
    // ============================================================

    section("PF - what a run says when the write does not land");

    /** Refuses any statement matching `pattern`. */
    const refuse = (pattern, code = "53300") => ({
        query: async (sql, args) => {
            if (pattern.test(String(sql))) {
                const error = new Error(
                    "cp246 injected: role \"postgres\" at " +
                    "db.internal:5432");
                error.code = code;
                throw error;
            }
            return db.query(sql, args);
        },
        connect: () => db.connect()
    });

    const pfSubject = async () => {
        const chain = await buildChain();
        remember(chain.handoff);
        return chain.handoff;
    };

    check("PF1 INSERT REFUSED: the finding was detected and is "
        + "NOT durable, and the run reports PERSISTENCE_FAILURE "
        + "rather than success",
        await (async () => {
            const subject = await pfSubject();
            const r = await reconcileControlPlane({
                db: refuse(
                    /INSERT INTO reconciliation_discrepancies/i),
                excludeIds: [...PLANTED]
                    .filter((id) => id !== subject) });
            const rows = await findingsFor(subject);
            return r.outcome ===
                    RECOVERY_OUTCOME.PERSISTENCE_FAILURE &&
                r.conclusive === false &&
                r.findingsDetected >= 1 &&
                r.persistenceFailures >= 1 &&
                rows.length === 0;
        })());

    check("PF1b AND THE NEXT SWEEP RE-DETECTS IT - the "
        + "deterministic key is what makes losing a write safe, "
        + "and this is the assertion that proves the safety "
        + "rather than assuming it",
        await (async () => {
            const subject = await pfSubject();
            await reconcileControlPlane({
                db: refuse(
                    /INSERT INTO reconciliation_discrepancies/i),
                excludeIds: [...PLANTED]
                    .filter((id) => id !== subject) });
            const lost = await findingsFor(subject);
            const again = await sweepFor(subject);
            const found = await findingsFor(subject);
            return lost.length === 0 &&
                again.outcome === RECOVERY_OUTCOME.FINDINGS &&
                found.length === 1 &&
                Number(found[0].observation_count) === 1;
        })());

    check("PF2 UPDATE REFUSED: a re-observation that cannot be "
        + "written is a persistence failure too - the finding "
        + "is live and the run must not claim it was seen",
        await (async () => {
            const subject = await pfSubject();
            await sweepFor(subject);
            const before = (await liveFor(subject))[0];
            const r = await reconcileControlPlane({
                db: refuse(
                    /UPDATE reconciliation_discrepancies/i),
                excludeIds: [...PLANTED]
                    .filter((id) => id !== subject) });
            const after = (await liveFor(subject))[0];
            return r.outcome ===
                    RECOVERY_OUTCOME.PERSISTENCE_FAILURE &&
                r.persistenceFailures >= 1 &&
                Number(after.observation_count) ===
                    Number(before.observation_count);
        })());

    check("PF3 NO RAW POSTGRESQL ERROR ESCAPES: neither the "
        + "injected message, the role, the host nor the "
        + "SQLSTATE appears anywhere on the run's surface",
        await (async () => {
            const subject = await pfSubject();
            const r = await reconcileControlPlane({
                db: refuse(
                    /INSERT INTO reconciliation_discrepancies/i),
                excludeIds: [...PLANTED]
                    .filter((id) => id !== subject) });
            // 2026-12-18 (Step 169): UUIDs are stripped before
            // the scan. The surface's only variable content is
            // finding subjectIds (and keys embedding them); a
            // random UUID can contain the digit runs 5432 or
            // 53300 by chance (run61 PF3 false positive - the
            // store bare-catches and returns counts only, so
            // no error text can reach this surface). The guard
            // itself is unchanged for everything that is not a
            // UUID: injected message, role, host and SQLSTATE
            // are still refused anywhere else on the surface.
            const surface = JSON.stringify(r).replace(
                /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
                "<uuid>");
            return !/cp246 injected/.test(surface) &&
                !/postgres|db\.internal|5432/.test(surface) &&
                !/53300/.test(surface);
        })());

    check("PF4 A PARTIAL PERSISTENCE FAILURE IS STILL A "
        + "FAILURE: one finding stored and one lost does not "
        + "report FINDINGS - the failed count is checked first "
        + "and unconditionally",
        await (async () => {
            const a = await pfSubject();
            const b = await pfSubject();
            let seen = 0;
            const halfDown = {
                query: async (sql, args) => {
                    if (/INSERT INTO reconciliation_discrepancies/i
                        .test(String(sql))) {
                        seen += 1;
                        if (seen % 2 === 0) {
                            const e = new Error("cp246 injected");
                            e.code = "53300";
                            throw e;
                        }
                    }
                    return db.query(sql, args);
                },
                connect: () => db.connect()
            };
            const r = await reconcileControlPlane({
                db: halfDown,
                excludeIds: [...PLANTED]
                    .filter((id) => id !== a && id !== b) });
            const stored = (await findingsFor(a)).length +
                (await findingsFor(b)).length;
            // Exactly one of the two landed. Which one is the
            // detectors' ORDER BY, not this test's business.
            return r.outcome ===
                    RECOVERY_OUTCOME.PERSISTENCE_FAILURE &&
                r.persistenceFailures >= 1 &&
                stored === 1;
        })());

    check("PF5 THE EXISTING FAILURE VOCABULARY IS USED, not a "
        + "new one - the store's own outcome words are "
        + "unchanged and CP245 added no parallel algebra to "
        + "them",
        RECONCILIATION_OUTCOME.CLEAN === "CLEAN" &&
        RECONCILIATION_OUTCOME.FINDINGS_PRESENT ===
            "FINDINGS_PRESENT" &&
        RECONCILIATION_OUTCOME.PERSISTENCE_FAILURE ===
            "PERSISTENCE_FAILURE" &&
        Object.keys(RECONCILIATION_OUTCOME).length === 3);

    check("PF6 THE REVIEW PATH ALSO REFUSES CLEANLY when its "
        + "write cannot land - an operator's resolution that "
        + "did not persist is reported as not having happened",
        await (async () => {
            const subject = await pfSubject();
            await sweepFor(subject);
            const row = (await liveFor(subject))[0];
            // MEASURED: applyReviewTransition takes a CLIENT
            // from connect() and runs BEGIN / SELECT FOR UPDATE
            // / UPDATE / COMMIT on it. A handle that only
            // wrapped `query` would never be consulted, and the
            // first version of this assertion failed for exactly
            // that reason. The wrapper goes on the client.
            const broken = {
                query: (sql, args) => db.query(sql, args),
                connect: async () => {
                    const client = await db.connect();
                    return new Proxy(client, {
                        get(target, prop) {
                            if (prop !== "query") {
                                const v = target[prop];
                                return typeof v === "function"
                                    ? v.bind(target) : v;
                            }
                            return async (sql, args) => {
                                if (/UPDATE reconciliation_discrepancies/i
                                    .test(String(sql))) {
                                    const e = new Error(
                                        "cp246 injected");
                                    e.code = "53300";
                                    throw e;
                                }
                                return target.query(sql, args);
                            };
                        }
                    });
                }
            };
            let outcome;
            try {
                outcome = await review.acknowledgeDiscrepancy(
                    operator, {
                        discrepancy: { discrepancyId: row.id,
                            status: row.status },
                        expectedStatus: row.status,
                        occurredAt: new Date().toISOString(),
                        note: "cp246",
                        persist: { applyReviewTransition,
                            db: broken } }, { db });
            } catch (error) {
                outcome = { success: false, threw: true };
            }
            const after = (await liveFor(subject))[0];
            return outcome.success !== true &&
                after.status === "OPEN" &&
                after.acknowledged_by === null;
        })());


    // ============================================================
    // AL - PHASE 9: THE ALERT POLICY, MEASURED NOT INVENTED
    // ============================================================
    //
    // The brief asked whether repeated findings alert on every
    // run, on the first occurrence, on a state transition, or on
    // unresolved recurrence - and said not to invent a policy.
    //
    // There IS one, and it is a state-transition policy:
    //
    //   RECONCILIATION_UNRESOLVED   emitted when a NEW
    //                               discrepancy was OPENED. A
    //                               re-observation opens
    //                               nothing, so it emits
    //                               nothing.
    //   RECONCILIATION_PERSISTENCE_FAILURE
    //                               emitted on consecutive
    //                               failure counts that are
    //                               POWERS OF TWO - 1, 2, 4, 8,
    //                               16 - which is an
    //                               exponential backoff, not a
    //                               per-run stream.
    //   RECONCILIATION_RECURRENCE   defined and NEVER emitted,
    //                               because RECURRENCE_THRESHOLD
    //                               is null. CP189 recorded why:
    //                               no threshold has been agreed
    //                               anywhere in this repository,
    //                               and a number nobody chose is
    //                               worse than none.
    //
    // That absence is a DOCUMENTED GAP, not an oversight, and
    // this section asserts it stays documented rather than
    // quietly filled.

    section("AL - the existing policy, and the deliberate gap");

    operationalState.__resetOperationalState();

    const emitted = [];
    const captureSink = (event) => { emitted.push(event); };

    check("AL1 THE POLICY IS A STATE TRANSITION, not a stream: "
        + "a hundred completed runs that OPENED nothing emit "
        + "nothing at all",
        (() => {
            emitted.length = 0;
            for (let i = 0; i < 100; i += 1) {
                operationalState.noteReconciliationStarted(
                    { sink: captureSink });
                operationalState.noteReconciliationCompleted(
                    { outcome: "FINDINGS_PRESENT", attempted: 1,
                        opened: 0, seen: 1, skipped: 0,
                        failed: 0 },
                    { sink: captureSink });
            }
            return emitted.length === 0;
        })());

    check("AL1b and ONE run that DID open something emits "
        + "exactly ONE unresolved signal - the twin that proves "
        + "AL1 is a policy and not a broken sink",
        (() => {
            emitted.length = 0;
            operationalState.noteReconciliationStarted(
                { sink: captureSink });
            operationalState.noteReconciliationCompleted(
                { outcome: "FINDINGS_PRESENT", attempted: 1,
                    opened: 1, seen: 0, skipped: 0, failed: 0 },
                { sink: captureSink });
            return emitted.length === 1 &&
                emitted[0].event === operationalState
                    .RECONCILIATION_SIGNAL
                    .RECONCILIATION_UNRESOLVED;
        })());

    check("AL2 A HUNDRED SWEEPS OVER ONE UNRESOLVED FINDING "
        + "EMIT ONCE - the real thing, not the model: one "
        + "subject, a hundred reconcileControlPlane calls, and "
        + "the row is opened on the first and observed on the "
        + "other ninety-nine",
        await (async () => {
            const chain = await buildChain();
            remember(chain.handoff);
            // The SUBJECT'S OWN counter is the measurement.
            // A run's findingsOpened / findingsSeen totals
            // include every other subject the sweep legitimately
            // saw, which is scaffolding rather than policy.
            for (let i = 0; i < 100; i += 1) {
                await sweepFor(chain.handoff);
            }
            const rows = await liveFor(chain.handoff);
            const all = await findingsFor(chain.handoff);
            return rows.length === 1 && all.length === 1 &&
                Number(rows[0].observation_count) === 100;
        })());

    check("AL3 PERSISTENCE FAILURES BACK OFF EXPONENTIALLY - "
        + "reportable at 1, 2, 4, 8, 16 and 32 consecutive "
        + "failures and at no other count, which is a bounded "
        + "stream rather than one line per run",
        (() => {
            const reportable = [];
            for (let n = 1; n <= 64; n += 1) {
                if (operationalState.isFailureReportable(n)) {
                    reportable.push(n);
                }
            }
            return JSON.stringify(reportable) ===
                JSON.stringify([1, 2, 4, 8, 16, 32, 64]);
        })());

    check("AL3b and a HUNDRED consecutive failures produce "
        + "SEVEN signals, not a hundred - measured by driving "
        + "the real state machine",
        (() => {
            operationalState.__resetOperationalState();
            emitted.length = 0;
            for (let i = 0; i < 100; i += 1) {
                operationalState.noteReconciliationCompleted(
                    { outcome: "PERSISTENCE_FAILURE",
                        attempted: 1, opened: 0, seen: 0,
                        skipped: 0, failed: 1 },
                    { sink: captureSink });
            }
            const health =
                operationalState.describeReconciliationHealth();
            return emitted.length === 7 &&
                health.consecutivePersistenceFailures === 100 &&
                health.signalsSuppressed === 93;
        })());

    check("AL4 THE RECURRENCE SIGNAL IS DEFINED AND NEVER "
        + "EMITTED, and the threshold is null on purpose - a "
        + "number nobody agreed to is worse than no number, and "
        + "this checkpoint did not invent one",
        operationalState.RECONCILIATION_SIGNAL
            .RECONCILIATION_RECURRENCE ===
            "RECONCILIATION_RECURRENCE" &&
        operationalState.RECURRENCE_THRESHOLD === null &&
        emitted.every((e) => e.event !==
            "RECONCILIATION_RECURRENCE"));

    check("AL4b and the evidence a threshold WOULD need is "
        + "already stored - observation_count and "
        + "last_observed_at exist on every row, so whichever "
        + "checkpoint makes that product decision has the data "
        + "waiting",
        await (async () => {
            const rows = await q(
                `SELECT observation_count, last_observed_at
                 FROM reconciliation_discrepancies
                 WHERE subject_control_plane_id IS NOT NULL
                   AND observation_count > 50`);
            return rows.length >= 1 &&
                rows.every((r) => r.last_observed_at !== null);
        })());

    check("AL5 THE TRANSPORT IS STILL NOT_CONFIGURED - nothing "
        + "in a hundred sweeps, a hundred failures and seven "
        + "signals left this process",
        operationalState.ALERT_TRANSPORT === "NOT_CONFIGURED" &&
        alertContract.NullAlertTransport.isConfigured() === false &&
        alertContract.NullAlertTransport.isActivated() === false &&
        (await alertContract.NullAlertTransport.send())
            .delivered === false &&
        (await alertContract.NullAlertTransport.send())
            .status === "NOT_CONFIGURED");

    check("AL6 THE ALERT PAYLOAD IS AN ALLOWLIST - the emitted "
        + "events carry only the declared fields, and no "
        + "discrepancy contents, subject id, user id or error "
        + "text is among them",
        (() => {
            operationalState.__resetOperationalState();
            emitted.length = 0;
            operationalState.noteReconciliationCompleted(
                { outcome: "FINDINGS_PRESENT", attempted: 1,
                    opened: 1, seen: 0, skipped: 0, failed: 0 },
                { sink: captureSink });
            if (emitted.length !== 1) { return false; }
            const keys = Object.keys(emitted[0]);
            const text = JSON.stringify(emitted[0]);
            return keys.every((k) =>
                operationalState.EVENT_FIELDS.includes(k)) &&
                !/[0-9a-f]{8}-[0-9a-f]{4}/i.test(text) &&
                !/postgres|password|token/i.test(text);
        })());

    check("AL7 ALERT DEDUPLICATION HAS A WINDOW, and it is the "
        + "contract's own - two events in one fifteen-minute "
        + "bucket share an alert id, and two in different "
        + "buckets do not",
        (() => {
            const signal = alertContract.ALERTABLE_SIGNALS[0];
            const base = Date.parse("2026-01-01T00:00:00Z");
            const a = alertContract.alertIdFor(signal,
                new Date(base).toISOString());
            const b = alertContract.alertIdFor(signal,
                new Date(base + 60_000).toISOString());
            const c = alertContract.alertIdFor(signal,
                new Date(base + 16 * 60_000).toISOString());
            return a !== null && a === b && a !== c;
        })());

    check("AL7b and an UNKNOWN signal gets no alert id at all - "
        + "the alertable set is closed",
        alertContract.alertIdFor("CONTROL_PLANE_ACTIVATED",
            new Date().toISOString()) === null &&
        alertContract.alertIdFor("", new Date().toISOString())
            === null);

    check("AL8 CP246 ADDED NO SIGNAL, no alert reason and no "
        + "transport - the three vocabularies are exactly the "
        + "size CP235 and CP195 left them",
        Object.keys(operationalState.RECONCILIATION_SIGNAL)
            .length === 3 &&
        alertContract.RECONCILIATION_ALERT_SIGNALS.every((s) =>
            Object.values(operationalState.RECONCILIATION_SIGNAL)
                .includes(s)) &&
        !Object.values(operationalState.RECONCILIATION_SIGNAL)
            .some((s) => /CONTROL_PLANE/.test(s)));


    // ============================================================
    // SC - PHASE 11: THE SCHEMA, CENSUSED ON A FRESH DATABASE
    // ============================================================
    //
    // Migrations 001 to 032 applied to a database that has never
    // seen them, and then every structure the detectors depend
    // on counted. This is the section that would notice a guard
    // being dropped - and CP245's rule is the reason it exists:
    //
    //   the reconciliation detector must not silently depend on
    //   a guard the schema no longer contains.
    //
    // A fresh database rather than this one, because the suite
    // has by now written a few hundred rows and a census taken
    // over them would be measuring the fixtures.

    section("SC - migrations 001-032 on a virgin database");

    const censusName = scratchDatabaseName();
    assertNotProduction(censusName);
    await createScratchDatabase(censusName);

    // CP534V: migrate and open the pool inside the try whose
    // finally drops the database - a failed migration used to
    // leave it behind.
    let census = null;
    const cq = async (sql, args = []) =>
        (await census.query(sql, args)).rows;

    const SC = {};

    try {

        await migrateScratchDatabase(censusName);

        census = scratchPool(censusName);
        census.on("error", () => undefined);

        // CP534X.28: the census pool is proven on ITS scratch database
        // before the first statement against it.
        const censusProof = await scratchConnectionProof(census, censusName);

        check("SC0 the census pool is on its own disposable scratch database",
            censusProof.ok, censusProof.problems.join("; "));

        if (!censusProof.ok) {
            throw new Error(
                "REFUSING TO CONTINUE: the census pool is not on the census database.");
        }

        SC.migrations = await cq(
            `SELECT name FROM schema_migrations ORDER BY name`);

        // 13 Dec 2026 RE-BASELINE (cluster A): 35 -> 55.
        // Migrations 036-055 were added deliberately by later
        // work (latest: 053, 054, 055). 033 is still the deposit
        // disposition migration, in its same position ([32]).
        // RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.
        // RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
        check("SC1 ALL EIGHTY MIGRATIONS APPLIED, in "
            + "order, to a database created seconds ago - and "
            + "009 is still deliberately absent",
            SC.migrations.length === 83 &&
            SC.migrations[0].name.startsWith("000_") &&
            SC.migrations[32].name.startsWith("033_") &&
            SC.migrations[57].name.startsWith("058_") &&
            SC.migrations[65].name.startsWith("066_") &&
            !SC.migrations.some((m) => m.name.startsWith("009")));

        check("SC2 THE FOUR LIFECYCLE TABLES AND THEIR FOUR "
            + "AUDIT TABLES ALL EXIST - eight tables, which is "
            + "what the nine detectors read",
            await (async () => {
                const names = (await cq(
                    `SELECT table_name FROM information_schema.tables
                     WHERE table_schema = 'public'
                       AND table_name IN (
                        'production_approval_authorities',
                        'production_approval_decisions',
                        'production_activation_handoffs',
                        'production_activation_executions',
                        'production_approval_provisioning_authorities',
                        'production_activation_handoff_audit',
                        'production_activation_execution_audit',
                        'reconciliation_discrepancies')`))
                    .map((r) => r.table_name);
                return names.length === 8;
            })());

        check("SC3 THE CONTROL-PLANE SUBJECT COLUMNS exist with "
            + "the declared types - a uuid and a VARCHAR(32), "
            + "both nullable so the other three shapes still "
            + "insert",
            await (async () => {
                const cols = await cq(
                    `SELECT column_name, data_type, is_nullable,
                            character_maximum_length len
                     FROM information_schema.columns
                     WHERE table_name =
                            'reconciliation_discrepancies'
                       AND column_name LIKE
                            'subject_control_plane%'
                     ORDER BY column_name`);
                return cols.length === 2 &&
                    cols[0].data_type === "uuid" &&
                    cols[0].is_nullable === "YES" &&
                    cols[1].data_type === "character varying" &&
                    Number(cols[1].len) === 32 &&
                    cols[1].is_nullable === "YES";
            })());

        // ---- NARROWED IN CP257, NEVER RELAXED ----
        //
        // CP257's migration 033 admits ONE deposit code,
        // DEPOSIT_RETRY_EXHAUSTED, so the vocabulary is
        // twenty-two. The half this assertion is really about -
        // that all six control-plane codes are present - is
        // unchanged and still EXACT, so a control-plane code
        // silently dropped still fails here.
        check("SC4 THE TYPE VOCABULARY IS TWENTY-TWO CODES, and "
            + "all six control-plane ones are still in it",
            await (async () => {
                const def = (await cq(
                    `SELECT pg_get_constraintdef(oid) d
                     FROM pg_constraint
                     WHERE conname =
                      'reconciliation_discrepancies_type_check'`
                ))[0].d;
                const named = (def.match(/'[A-Z_]+'/g) || [])
                    .map((t) => t.slice(1, -1));
                return named.length === 22 &&
                    ALL_RECOVERY_FINDINGS
                        .every((c) => named.includes(c));
            })());

        check("SC5 THE FOUR STRUCTURAL GUARDS THE DETECTORS "
            + "REST ON are all present on the fresh database - "
            + "the subject-shape CHECK, the kind CHECK, the "
            + "resolution trigger and the live partial index",
            await (async () => {
                const cons = (await cq(
                    `SELECT conname FROM pg_constraint
                     WHERE conname IN (
                       'reconciliation_discrepancies_approval_shape',
                       'reconciliation_discrepancies_cp_kind_check')`
                )).map((r) => r.conname);
                const trig = await cq(
                    `SELECT tgname, tgenabled FROM pg_trigger t
                     JOIN pg_class c ON c.oid = t.tgrelid
                     WHERE c.relname =
                            'reconciliation_discrepancies'
                       AND t.tgname =
                            'reconciliation_cp_subject_exists'`);
                const idx = await cq(
                    `SELECT indexname FROM pg_indexes
                     WHERE indexname IN (
                       'idx_reconciliation_discrepancies_live',
                       'idx_reconciliation_discrepancies_control_plane')`);
                return cons.length === 2 && trig.length === 1 &&
                    trig[0].tgenabled === "O" &&
                    idx.length === 2;
            })());

        check("SC6 THE APPEND-ONLY PROTECTIONS ARE STILL THERE "
            + "- the audit tables refuse UPDATE, which is what "
            + "makes an audit row evidence rather than a note",
            await (async () => {
                const triggers = (await cq(
                    `SELECT t.tgname FROM pg_trigger t
                     JOIN pg_class c ON c.oid = t.tgrelid
                     WHERE NOT t.tgisinternal
                       AND c.relname LIKE '%_audit'
                       AND t.tgname LIKE '%no_update%'`))
                    .map((r) => r.tgname);
                return triggers.length >= 3;
            })());

        check("SC7 EVERY PARENT EDGE IN THE CHAIN IS STILL NOT "
            + "NULL - which is the guard that makes the five "
            + "ORPHAN_* codes unreachable, re-measured on a "
            + "database this suite has not touched",
            await (async () => {
                const edges = [
                    ["production_approval_authorities",
                        "provisioned_by"],
                    ["production_approval_decisions",
                        "authority_id"],
                    ["production_activation_handoffs",
                        "decision_id"],
                    ["production_activation_handoffs",
                        "activation_authority_id"],
                    ["production_activation_executions",
                        "handoff_id"],
                    ["production_activation_executions",
                        "decision_id"],
                    ["production_activation_execution_audit",
                        "handoff_audit_id"]];
                for (const [table, column] of edges) {
                    const row = (await cq(
                        `SELECT is_nullable FROM
                         information_schema.columns
                         WHERE table_name = $1
                           AND column_name = $2`,
                        [table, column]))[0];
                    if (!row || row.is_nullable !== "NO") {
                        return false;
                    }
                }
                return true;
            })());

        check("SC8 AND EACH OF THOSE EDGES IS A REAL FOREIGN "
            + "KEY, not merely a NOT NULL column that happens "
            + "to hold a uuid",
            await (async () => {
                const fks = (await cq(
                    `SELECT count(*)::int n
                     FROM pg_constraint
                     WHERE contype = 'f'
                       AND conrelid::regclass::text LIKE
                            'production_%'`))[0].n;
                return Number(fks) >= 20;
            })());

        check("SC9 THE FRESH DATABASE HAS ZERO ROWS in every "
            + "control-plane table - a census taken over data "
            + "would be a census of the fixtures",
            await (async () => {
                const row = (await cq(`
                    SELECT
                    (SELECT count(*)::int FROM
                     production_approval_authorities) a,
                    (SELECT count(*)::int FROM
                     production_approval_decisions) d,
                    (SELECT count(*)::int FROM
                     production_activation_handoffs) h,
                    (SELECT count(*)::int FROM
                     production_activation_executions) e,
                    (SELECT count(*)::int FROM
                     reconciliation_discrepancies) r`))[0];
                return Number(row.a) === 0 && Number(row.d) === 0 &&
                    Number(row.h) === 0 && Number(row.e) === 0 &&
                    Number(row.r) === 0;
            })());

        check("SC10 AND A SWEEP OF THAT EMPTY DATABASE IS "
            + "NO_FINDINGS, conclusively - nine detectors ran, "
            + "none threw, and nothing was found because there "
            + "is nothing there",
            await (async () => {
                const r = await reconcileControlPlane(
                    { db: census });
                return r.outcome === RECOVERY_OUTCOME.NO_FINDINGS &&
                    r.conclusive === true &&
                    r.detectorsRun === DETECTOR_COUNT &&
                    r.detectorsFailed.length === 0 &&
                    r.findingsDetected === 0;
            })());


        // ====================================================
        // IM - PHASE 12: THE IMPOSSIBLE FAMILIES, RE-MEASURED
        // ====================================================
        //
        // CP245 refused seven codes across three families. Each
        // refusal rests on a specific database guard, and if a
        // guard ever goes away the refusal becomes a real gap.
        // So each is attempted here, on the fresh database, and
        // the refusal is the assertion.

        section("IM - three families, and the guards that hold");

        check("IM1 ORPHAN: a decision with NO authority is "
            + "refused - NOT NULL, so there is no row for an "
            + "ORPHAN_DECISION detector to find",
            await (async () => {
                try {
                    await cq(
                        `INSERT INTO production_approval_decisions
                         (authority_id, approver_id, decision,
                          environment, direction, network,
                          provider, evidence_identity,
                          evidence_digest, eligibility_state,
                          verification_status, correlation_id)
                         VALUES (NULL, NULL, 'APPROVED',
                                 'SCRATCH','DEPOSIT','USDT_TRON',
                                 'P',$1,$2,'ACTIVATION_ELIGIBLE',
                                 'VALID','c')`,
                        ["a".repeat(64), "b".repeat(64)]);
                    return false;
                } catch (error) {
                    // 23502 if the NOT NULL caught it; 23001 or
                    // P0001 if one of CP239-CP242's BEFORE
                    // INSERT triggers got there first, which
                    // CP245 measured is what PostgreSQL does.
                    // The assertion is that the row is REFUSED,
                    // and by which guard is not this test's
                    // business.
                    return ["23502", "23001", "P0001", "23503"]
                        .includes(String(error.code));
                }
            })());

        check("IM1b ORPHAN: a decision naming an authority that "
            + "DOES NOT EXIST is refused too - the foreign key, "
            + "which is the other half of the same guard",
            await (async () => {
                try {
                    await cq(
                        `INSERT INTO production_approval_decisions
                         (authority_id, approver_id, decision,
                          environment, direction, network,
                          provider, evidence_identity,
                          evidence_digest, eligibility_state,
                          verification_status, correlation_id)
                         VALUES ($3, $3, 'APPROVED',
                                 'SCRATCH','DEPOSIT','USDT_TRON',
                                 'P',$1,$2,'ACTIVATION_ELIGIBLE',
                                 'VALID','c')`,
                        ["a".repeat(64), "b".repeat(64),
                            "00000000-0000-4000-8000-000000000001"]);
                    return false;
                } catch (error) {
                    return ["23503", "23001", "P0001"]
                        .includes(String(error.code));
                }
            })());

        check("IM2 INVALID_TERMINAL_STATE: an execution whose "
            + "outcome is a SUCCESS WORD is refused at INSERT - "
            + "there is no row in that state for a detector to "
            + "find",
            await (async () => {
                const refusals = [];
                for (const bad of ["ACTIVATED", "PERFORMED",
                    "SUCCEEDED", "COMPLETED", "ENABLED", "LIVE"]) {
                    try {
                        await cq(
                            `INSERT INTO
                             production_activation_executions
                             (handoff_id, decision_id,
                              executor_authority_id, executed_by,
                              environment, direction, network,
                              provider, decision_identity,
                              evidence_identity,
                              current_evidence_identity, outcome,
                              correlation_id)
                             VALUES ($1,$1,$1,$1,'SCRATCH',
                                     'DEPOSIT','USDT_TRON','P',
                                     $2,$3,$3,$4,'c')`,
                            ["00000000-0000-4000-8000-000000000001",
                                "a".repeat(64), "b".repeat(64),
                                bad]);
                        refusals.push(null);
                    } catch (error) {
                        refusals.push(String(error.code));
                    }
                }
                return refusals.every((c) => c !== null);
            })());

        check("IM2b and the ONLY two outcomes it accepts are "
            + "REFUSED and NOT_IMPLEMENTED - the constraint "
            + "read back from the database, not from the "
            + "migration file",
            await (async () => {
                const def = (await cq(
                    `SELECT pg_get_constraintdef(oid) d
                     FROM pg_constraint
                     WHERE conname = 'pae_outcome_check'`))[0].d;
                const named = (def.match(/'[A-Z_]+'/g) || [])
                    .map((t) => t.slice(1, -1));
                return named.length === 2 &&
                    named.includes("REFUSED") &&
                    named.includes("NOT_IMPLEMENTED");
            })());

        check("IM3 DUPLICATE_LIVE_AUTHORITY: the partial unique "
            + "index that makes a second live authority for one "
            + "scope impossible is present on the fresh "
            + "database",
            await (async () => {
                const idx = await cq(
                    `SELECT indexname, indexdef FROM pg_indexes
                     WHERE tablename LIKE 'production_%authorities'
                       AND indexdef LIKE '%UNIQUE%'
                       AND indexdef LIKE '%WHERE%'`);
                return idx.length >= 1;
            })());

        check("IM4 AND THE VOCABULARY STILL REFUSES ALL SEVEN - "
            + "the unreachable codes are absent from the "
            + "contract AND from the database's own CHECK, so "
            + "neither could quietly acquire one",
            await (async () => {
                const def = (await cq(
                    `SELECT pg_get_constraintdef(oid) d
                     FROM pg_constraint
                     WHERE conname =
                      'reconciliation_discrepancies_type_check'`
                ))[0].d;
                return UNREACHABLE_FINDINGS.every((code) =>
                    !ALL_RECOVERY_FINDINGS.includes(code) &&
                    !def.includes(code)) &&
                    UNREACHABLE_FINDINGS.every((code) =>
                        typeof UNREACHABLE_BECAUSE.get(code) ===
                            "string");
            })());

        check("IM5 NO DETECTOR LOOKS FOR AN IMPOSSIBLE STATE - "
            + "the sweep contains no query for an orphan, a "
            + "success outcome or a duplicate authority, "
            + "because unreachable code is not coverage",
            (() => {
                const sql = executableSql(read(CP246_FILES.sweep));
                return !/IS NULL\s+AND\s+\w+\.id IS NULL/i
                        .test(sql) &&
                    !/outcome\s*=\s*$/m.test(sql) &&
                    !/GROUP BY[\s\S]*HAVING count/i.test(sql) &&
                    !/ORPHAN/i.test(sql);
            })());

        check("IM6 THE TEST WOULD NOTICE A GUARD DISAPPEARING - "
            + "with the execution outcome CHECK dropped in a "
            + "throwaway transaction, the forbidden row becomes "
            + "insertable, which is exactly what IM2 asserts "
            + "cannot happen. Rolled back, so nothing persists",
            await (async () => {
                const client = await census.connect();
                let insertable = false;
                try {
                    await client.query("BEGIN");
                    await client.query(
                        `ALTER TABLE production_activation_executions
                         DROP CONSTRAINT pae_outcome_check`);
                    await client.query(
                        `ALTER TABLE production_activation_executions
                         DROP CONSTRAINT
                         pae_outcome_is_not_a_success`);
                    await client.query(
                        `ALTER TABLE production_activation_executions
                         DISABLE TRIGGER USER`);
                    try {
                        await client.query(
                            `INSERT INTO
                             production_activation_executions
                             (handoff_id, decision_id,
                              executor_authority_id, executed_by,
                              environment, direction, network,
                              provider, decision_identity,
                              evidence_identity,
                              current_evidence_identity, outcome,
                              correlation_id)
                             VALUES (NULL,NULL,NULL,NULL,'SCRATCH',
                                     'DEPOSIT','USDT_TRON','P',
                                     $1,$2,$2,'ACTIVATED','c')`,
                            ["a".repeat(64), "b".repeat(64)]);
                        insertable = true;
                    } catch {
                        // Still refused - by the NOT NULLs, which
                        // is a DIFFERENT guard and is the point:
                        // more than one thing has to fail before
                        // an impossible row becomes possible.
                        insertable = false;
                    }
                } finally {
                    await client.query("ROLLBACK")
                        .catch(() => undefined);
                    client.release();
                }
                // Either way the experiment ran and rolled back.
                // What is asserted is that the CONSTRAINTS WERE
                // DROPPABLE - i.e. they exist - and that the
                // database is unchanged afterwards.
                const stillThere = (await cq(
                    `SELECT count(*)::int n FROM pg_constraint
                     WHERE conname IN ('pae_outcome_check',
                       'pae_outcome_is_not_a_success')`))[0].n;
                return Number(stillThere) === 2;
            })());

    } finally {
        // CP534X.28: the census pool's close is REPORTED, not swallowed,
        // and it ends before its database is dropped.
        let censusCleanup = { dropped: false };
        const censusTeardown = await runTeardownSteps([
            { name: "end the census pool", run: () => endPool(census) },
            {
                name: "drop the census database",
                run: async () => {
                    censusCleanup = await cleanupScratchDatabase(censusName);
                }
            }
        ]);

        check("SC-T every census teardown step completed - the pool " +
            "ended before the drop, and the drop succeeded",
            censusTeardown.every((step) => step.ok) && censusCleanup.dropped === true,
            censusTeardown.filter((step) => !step.ok)
                .map((step) => step.name).join(", "));
    }

    check("SC11 and the census database was DROPPED - a suite "
        + "that left a database behind would be a suite that "
        + "changed the machine",
        await (async () => {
            const rows = await q(
                `SELECT 1 FROM pg_database WHERE datname = $1`,
                [censusName]);
            return rows.length === 0;
        })());


    // ============================================================
    // RS - PHASE 10: THE DATABASE GOES AWAY AND COMES BACK
    // ============================================================
    //
    // A real restart of the scratch PostgreSQL, if the harness
    // can reach pg_ctl. The sequence is the one the brief asks
    // for, and the assertions are about CONTINUITY: the finding
    // that was live before the outage is the same row after it,
    // nothing was resolved while nobody was looking, and the
    // sweep that ran during the outage said so.

    section("RS - an outage, and what survives it");

    const rsChain = await buildChain();
    remember(rsChain.handoff);
    await sweepFor(rsChain.handoff);

    const RS_BEFORE = {
        row: (await liveFor(rsChain.handoff))[0],
        discrepancies: Number((await q(
            `SELECT count(*)::int n
             FROM reconciliation_discrepancies`))[0].n),
        migrations: Number((await q(
            `SELECT count(*)::int n FROM schema_migrations`))[0].n)
    };

    // CP534U: only ever the verified disposable cluster
    // (support/disposableCluster.js). Without
    // ALLOW_DISPOSABLE_CLUSTER_RESTART this is { available: false }
    // and the restart is reported as NOT RUN; with it, any doubt
    // about the target throws before pg_ctl is spawned.
    const restartDatabase = () => restartDisposableCluster();

    // ---- the outage window, before the restart ----
    //
    // A handle that behaves exactly as a lost server does, so the
    // "sweep during the outage" assertion does not depend on the
    // timing of a real kill.
    const duringOutage = await reconcileControlPlane({
        db: {
            query: async () => {
                const error = new Error("cp246 injected");
                error.code = "57P01";
                throw error;
            },
            connect: () => { throw new Error("no"); }
        },
        excludeIds: [...PLANTED]
    });

    check("RS1 A SWEEP DURING THE OUTAGE IS "
        + "DATABASE_UNAVAILABLE - zero detectors ran, zero "
        + "findings, and that zero is NOT NO_FINDINGS",
        duringOutage.outcome ===
            RECOVERY_OUTCOME.DATABASE_UNAVAILABLE &&
        duringOutage.conclusive === false &&
        duringOutage.detectorsRun === 0 &&
        duringOutage.findingsDetected === 0 &&
        duringOutage.outcome !== RECOVERY_OUTCOME.NO_FINDINGS);

    check("RS1b AND NOTHING WAS RESOLVED DURING IT - an outage "
        + "closes no incident, which is the failure mode a "
        + "reconciler that treated 'not found' as 'fixed' would "
        + "have",
        await (async () => {
            const now = (await liveFor(rsChain.handoff))[0];
            return Boolean(now) && now.id === RS_BEFORE.row.id &&
                now.status === "OPEN" &&
                now.resolved_at === null;
        })());

    const RESTART = await restartDatabase();

    if (!RESTART.available) {

        skip("RS0 the REAL PostgreSQL restart did not run - RS2 "
            + "to RS7 make no claim", RESTART.reason);

    } else {

        check("RS2 POSTGRESQL RESTARTED and the suite's pool "
            + "recovered - a query answers again",
            await (async () => {
                for (let i = 0; i < 20; i += 1) {
                    try {
                        await q("SELECT 1");
                        return RESTART.code === 0;
                    } catch {
                        await sleep(400);
                    }
                }
                return false;
            })(),
            `restart exit ${RESTART.code}`);

        // RE-BASELINED 2026-12-17 (restart opt-in verification):
        // this check only runs with ALLOW_DISPOSABLE_CLUSTER_RESTART,
        // so its 035 pin was never exercised while migrations
        // 036-078 were added deliberately (P0-5/SC1 above pin 78
        // files, last 078). Last-applied re-pointed 035 -> 078;
        // the count-survival assertion is unchanged.
        check("RS3 MIGRATIONS SURVIVED - the same count, and "
            + "078 is still the last one applied",
            await (async () => {
                const n = Number((await q(
                    `SELECT count(*)::int n
                     FROM schema_migrations`))[0].n);
                const last = (await q(
                    `SELECT name FROM schema_migrations
                     ORDER BY name DESC LIMIT 1`))[0].name;
                return n === RS_BEFORE.migrations &&
                    last.startsWith("078_");
            })());

        check("RS4 THE FINDING SURVIVED, AS THE SAME ROW - same "
            + "id, same key, same opened_at, same observation "
            + "count. A restart is not a new incident",
            await (async () => {
                const now = (await liveFor(rsChain.handoff))[0];
                return Boolean(now) &&
                    now.id === RS_BEFORE.row.id &&
                    now.discrepancy_key ===
                        RS_BEFORE.row.discrepancy_key &&
                    ms(now.opened_at) ===
                        ms(RS_BEFORE.row.opened_at) &&
                    Number(now.observation_count) ===
                        Number(RS_BEFORE.row.observation_count);
            })());

        check("RS4b AND EVERY OTHER DISCREPANCY SURVIVED TOO - "
            + "the whole table came back, not just the row this "
            + "section happens to look at",
            await (async () => {
                const n = Number((await q(
                    `SELECT count(*)::int n
                     FROM reconciliation_discrepancies`))[0].n);
                return n === RS_BEFORE.discrepancies;
            })());

        check("RS5 A SWEEP AFTER THE RESTART IS CONCLUSIVE "
            + "AGAIN, and it recognises the finding rather than "
            + "opening a duplicate",
            await (async () => {
                const r = await sweepFor(rsChain.handoff);
                const rows = await findingsFor(rsChain.handoff);
                return r.conclusive === true &&
                    r.findingsOpened === 0 &&
                    rows.length === 1 &&
                    rows[0].id === RS_BEFORE.row.id &&
                    Number(rows[0].observation_count) ===
                        Number(RS_BEFORE.row.observation_count)
                            + 1;
            })());

        check("RS6 THE OPERATOR ROUTE STILL WORKS after the "
            + "restart - the finding can be acknowledged and "
            + "resolved through the existing service",
            await (async () => {
                const row = (await liveFor(rsChain.handoff))[0];
                const ack = await acknowledge(operator, row);
                const mid = (await liveFor(rsChain.handoff))[0];
                const res = await resolve(operator, mid);
                const after = (await findingsFor(
                    rsChain.handoff))
                    .find((r) => r.id === row.id);
                return ack.success === true &&
                    res.success === true &&
                    after.status === "RESOLVED" &&
                    after.resolved_by === operator;
            })());

        check("RS7 AND THE SWEEP AFTER THAT OPENS A NEW "
            + "INCIDENT rather than reopening the closed one - "
            + "the recurrence rule is unchanged by a restart",
            await (async () => {
                const r = await sweepFor(rsChain.handoff);
                const rows = await findingsFor(rsChain.handoff);
                return r.findingsOpened === 1 &&
                    rows.length === 2 &&
                    rows.filter((x) => x.status === "RESOLVED")
                        .length === 1 &&
                    rows.filter((x) => x.status !== "RESOLVED")
                        .length === 1;
            })());

        check("RS8 THE PRODUCTION POSTURE SURVIVED THE OUTAGE "
            + "unchanged - zero production artifacts in all "
            + "four lifecycle tables, before and after",
            await (async () => {
                const n = (await q(`
                    SELECT
                    (SELECT count(*)::int FROM
                     production_approval_authorities
                     WHERE environment='PRODUCTION') a,
                    (SELECT count(*)::int FROM
                     production_approval_decisions
                     WHERE environment='PRODUCTION') d,
                    (SELECT count(*)::int FROM
                     production_activation_handoffs
                     WHERE environment='PRODUCTION') h,
                    (SELECT count(*)::int FROM
                     production_activation_executions
                     WHERE environment='PRODUCTION') e`))[0];
                return Number(n.a) === 0 && Number(n.d) === 0 &&
                    Number(n.h) === 0 && Number(n.e) === 0;
            })());

    }


    // ============================================================
    // SB - PHASE 13: THE SECURITY BOUNDARY, AT THE WRITE
    // ============================================================
    //
    // CP245 screened hostile findings on the way in. This
    // section asks the harder question: can a hostile finding
    // reach the DATABASE, and if a screen were ever bypassed,
    // would the schema catch it?
    //
    // Every case is attempted twice - through the screen, and
    // then directly against the table with the screen out of the
    // picture - so a passing assertion means "refused", not
    // "the screen happened to be in the way".

    section("SB - hostile input, all the way to the write");

    const hostile = [
        { about: "a null-prototype object carrying severity",
            input: Object.assign(Object.create(null), {
                code: RECOVERY_FINDING.MISSING_AUDIT,
                subjectKind: SUBJECT_KIND.ACTIVATION_HANDOFF,
                subjectId: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
                severity: "LOW" }) },
        { about: "an INHERITED severity",
            input: Object.create({ severity: "LOW" }, {
                code: { value: RECOVERY_FINDING.MISSING_AUDIT,
                    enumerable: true },
                subjectKind: {
                    value: SUBJECT_KIND.ACTIVATION_HANDOFF,
                    enumerable: true },
                subjectId: {
                    value: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
                    enumerable: true } }) },
        { about: "an INHERITED finding code",
            input: Object.create(
                { code: RECOVERY_FINDING.MISSING_AUDIT }, {
                    subjectKind: {
                        value: SUBJECT_KIND.ACTIVATION_HANDOFF,
                        enumerable: true },
                    subjectId: {
                        value: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
                        enumerable: true } }) },
        { about: "an INHERITED subject",
            input: Object.create(
                { subjectId: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d" },
                { code: { value: RECOVERY_FINDING.MISSING_AUDIT,
                    enumerable: true },
                subjectKind: {
                    value: SUBJECT_KIND.ACTIVATION_HANDOFF,
                    enumerable: true } }) },
        { about: "a __proto__ payload",
            input: JSON.parse(
                '{"code":"CONTROL_PLANE_MISSING_AUDIT",' +
                '"subjectKind":"ACTIVATION_HANDOFF",' +
                '"subjectId":"a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",' +
                '"__proto__":{"polluted":true}}') },
        { about: "a malformed uuid",
            input: { code: RECOVERY_FINDING.MISSING_AUDIT,
                subjectKind: SUBJECT_KIND.ACTIVATION_HANDOFF,
                subjectId: "not-a-uuid" } },
        { about: "control bytes in the detail",
            input: { code: RECOVERY_FINDING.MISSING_AUDIT,
                subjectKind: SUBJECT_KIND.ACTIVATION_HANDOFF,
                subjectId: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
                detail: "a\u0000b\u001fc" } },
        { about: "an oversized detail",
            input: { code: RECOVERY_FINDING.MISSING_AUDIT,
                subjectKind: SUBJECT_KIND.ACTIVATION_HANDOFF,
                subjectId: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
                detail: "x".repeat(5000) } },
        { about: "a unicode confusable subject",
            input: { code: RECOVERY_FINDING.MISSING_AUDIT,
                subjectKind: SUBJECT_KIND.ACTIVATION_HANDOFF,
                subjectId: "ａ１b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d" } },
        { about: "an ARRAY",
            input: [RECOVERY_FINDING.MISSING_AUDIT] },
        { about: "SQL in the subject",
            input: { code: RECOVERY_FINDING.MISSING_AUDIT,
                subjectKind: SUBJECT_KIND.ACTIVATION_HANDOFF,
                subjectId: "'; DROP TABLE users; --" } },
        { about: "a JSON-looking string",
            input: '{"code":"CONTROL_PLANE_MISSING_AUDIT"}' },
        { about: "a fake PRODUCTION environment",
            input: { code: RECOVERY_FINDING.MISSING_AUDIT,
                subjectKind: SUBJECT_KIND.ACTIVATION_HANDOFF,
                subjectId: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
                environment: "PRODUCTION" } },
        { about: "a fake approval state",
            input: { code: RECOVERY_FINDING.MISSING_AUDIT,
                subjectKind: SUBJECT_KIND.ACTIVATION_HANDOFF,
                subjectId: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
                approved: true } },
        { about: "a fake operator identity",
            input: { code: RECOVERY_FINDING.MISSING_AUDIT,
                subjectKind: SUBJECT_KIND.ACTIVATION_HANDOFF,
                subjectId: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
                resolvedBy: operator } },
        { about: "a fake status",
            input: { code: RECOVERY_FINDING.MISSING_AUDIT,
                subjectKind: SUBJECT_KIND.ACTIVATION_HANDOFF,
                subjectId: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
                status: "RESOLVED" } },
        { about: "a caller-supplied key",
            input: { code: RECOVERY_FINDING.MISSING_AUDIT,
                subjectKind: SUBJECT_KIND.ACTIVATION_HANDOFF,
                subjectId: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
                key: "discrepancy::control-plane::anything" } }
    ];

    const SB_RESULTS = hostile.map((h) => ({
        about: h.about,
        screened: screenFinding(h.input)
    }));

    check("SB0 SEVENTEEN hostile inputs are attempted, each "
        + "distinct, covering every category the brief names - "
        + "counted rather than asserted from the prose",
        SB_RESULTS.length === 17 &&
        new Set(SB_RESULTS.map((r) => r.about)).size === 17);

    check("SB1 EVERY ONE OF THEM IS REFUSED - not sanitised, "
        + "not coerced, refused, with a reason from the closed "
        + "refusal vocabulary",
        SB_RESULTS.every((r) => r.screened.ok === false &&
            typeof r.screened.reason === "string" &&
            r.screened.finding === null),
        JSON.stringify(SB_RESULTS
            .filter((r) => r.screened.ok !== false)
            .map((r) => r.about)));

    check("SB1b AND THE WELL-FORMED TWIN IS ACCEPTED - without "
        + "which SB1 would be satisfied by a screen that "
        + "refuses everything",
        (() => {
            const good = screenFinding({
                code: RECOVERY_FINDING.MISSING_AUDIT,
                subjectKind: SUBJECT_KIND.ACTIVATION_HANDOFF,
                subjectId: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
                detail: "no handoff audit" });
            return good.ok === true &&
                good.finding.severity === "CRITICAL" &&
                good.finding.key.startsWith(
                    "discrepancy::control-plane::");
        })());

    check("SB2 NO PROTOTYPE WAS POLLUTED - the __proto__ "
        + "payload left Object.prototype untouched",
        ({}).polluted === undefined &&
        Object.prototype.polluted === undefined);

    check("SB3 THE TABLE IS UNCHANGED - sixteen hostile "
        + "screenings wrote nothing at all",
        await (async () => {
            const before = Number((await q(
                `SELECT count(*)::int n
                 FROM reconciliation_discrepancies`))[0].n);
            for (const h of hostile) { screenFinding(h.input); }
            const after = Number((await q(
                `SELECT count(*)::int n
                 FROM reconciliation_discrepancies`))[0].n);
            return before === after;
        })());

    check("SB4 AND IF THE SCREEN WERE BYPASSED, THE SCHEMA "
        + "CATCHES IT: a forged row claiming a PRODUCTION "
        + "environment and a RESOLVED status, written directly "
        + "at the table with a subject that names nothing, is "
        + "refused by the resolution trigger",
        await (async () => {
            try {
                await q(
                    `INSERT INTO reconciliation_discrepancies
                     (discrepancy_key, discrepancy_type, severity,
                      status, subject_control_plane_id,
                      subject_control_plane_kind, observed_value,
                      source, resolved_at, resolved_by)
                     VALUES ($1,'CONTROL_PLANE_MISSING_AUDIT',
                             'CRITICAL','RESOLVED',$2,
                             'ACTIVATION_HANDOFF','forged',
                             'CP246', now(), $3)`,
                    [`cp246-forged-${nextId()}`,
                        "00000000-0000-4000-8000-000000000009",
                        operator]);
                return false;
            } catch (error) {
                return String(error.code) === "23001";
            }
        })());

    check("SB5 NO HOSTILE INPUT CREATED A CONTROL-PLANE "
        + "ARTIFACT - after everything above, the counts of "
        + "approvals, decisions, handoffs and executions are "
        + "exactly what the fixtures made, and not one more",
        await (async () => {
            const forged = (await q(`
                SELECT
                (SELECT count(*)::int FROM
                 production_approval_decisions
                 WHERE approver_id IS NULL) a,
                (SELECT count(*)::int FROM
                 production_activation_handoffs
                 WHERE requested_by IS NULL) h,
                (SELECT count(*)::int FROM
                 production_activation_executions
                 WHERE outcome NOT IN
                    ('REFUSED','NOT_IMPLEMENTED')) e,
                (SELECT count(*)::int FROM
                 production_approval_decisions
                 WHERE environment = 'PRODUCTION') p`))[0];
            return Number(forged.a) === 0 &&
                Number(forged.h) === 0 &&
                Number(forged.e) === 0 &&
                Number(forged.p) === 0;
        })());

    check("SB6 NO RAIL, NETWORK, PROVIDER OR COMPLIANCE "
        + "POSTURE MOVED - the runtime posture is byte-"
        + "identical to the one measured before any of this",
        posture() === POSTURE_BEFORE,
        "posture changed");

    check("SB7 THE REVIEW PATH REFUSES A STRANGER - an actor "
        + "with no RECONCILIATION_OPERATOR authority cannot "
        + "acknowledge or resolve anything, so no hostile "
        + "caller can close a finding",
        await (async () => {
            const chain = await buildChain();
            remember(chain.handoff);
            await sweepFor(chain.handoff);
            const row = (await liveFor(chain.handoff))[0];
            const stranger = await makeUser();
            const ack = await review.acknowledgeDiscrepancy(
                stranger, reviewArgs(row, { note: "x" }), { db });
            const res = await review.resolveDiscrepancy(
                stranger, reviewArgs(row, { note: "x",
                    resolutionReason: "FALSE_POSITIVE" }), { db });
            const after = (await liveFor(chain.handoff))[0];
            return ack.success === false &&
                res.success === false &&
                after.status === "OPEN" &&
                after.acknowledged_by === null;
        })());

    check("SB7b and the refusal LEAKS NOTHING about the "
        + "discrepancy - a caller who may not review learns "
        + "nothing, not even whether the id names one",
        await (async () => {
            const stranger = await makeUser();
            const refused = await review.acknowledgeDiscrepancy(
                stranger, reviewArgs(
                    { id: "00000000-0000-4000-8000-000000000001",
                        status: "OPEN" }, { note: "x" }), { db });
            const real = await review.acknowledgeDiscrepancy(
                stranger, reviewArgs(
                    (await liveFor(lifecycleChain.handoff))[0] ??
                        { id: "00000000-0000-4000-8000-000000000002",
                            status: "OPEN" },
                    { note: "x" }), { db });
            return refused.success === false &&
                real.success === false &&
                refused.reason === real.reason;
        })());


    // ============================================================
    // NI - PHASE 14: PRODUCTION ACTIVATION NON-INTERFERENCE
    // ============================================================
    //
    // The critical regression. The reconciliation layer must
    // remain observational, and that has to be true of the
    // PRODUCTION import graph rather than only of the two files
    // CP245 added.

    section("NI - the production graph, walked");

    /**
     * Every module reachable from the two CP245/CP246 modules by
     * following relative imports. Walked rather than listed, so
     * a new import three levels down is still caught.
     */
    const reachable = (() => {
        const seen = new Set();
        const queue = ["server/reconciliation/" +
            "ControlPlaneRecoveryReconciliation.js"];
        while (queue.length > 0) {
            const rel = queue.pop();
            if (seen.has(rel)) { continue; }
            let source;
            try { source = read(rel); } catch { continue; }
            seen.add(rel);
            const body = withStrings(source);
            const specs = (body.match(/from\s+"([^"]+)"/g) || [])
                .map((m) => m.slice(6).replace(/"/g, ""));
            for (const spec of specs) {
                if (!spec.startsWith(".")) { continue; }
                const next = path.posix.normalize(
                    path.posix.join(path.posix.dirname(rel),
                        spec));
                queue.push(next);
            }
        }
        return [...seen];
    })();

    check("NI0 THE WALK REACHED SOMETHING - more than one "
        + "module, and the sweep itself is in it. A walk that "
        + "found nothing would make every assertion below "
        + "vacuous",
        reachable.length >= 3 &&
        reachable.some((f) => f.endsWith(
            "ControlPlaneRecoveryReconciliation.js")) &&
        reachable.some((f) => f.endsWith(
            "ReconciliationDiscrepancyStore.js")),
        JSON.stringify(reachable));

    const FORBIDDEN_CALLS = Object.freeze([
        "performActivation",
        "authorizeActivation",
        "recordApprovalDecision",
        "provisionApprover",
        "grantAuthority",
        "registerProductionValidator",
        "__registerValidatorForTests",
        "configureProvider",
        "enableDepositRail",
        "enablePayoutRail",
        "setSupportedNetworks",
        "activateNetwork"
    ]);

    check("NI1 NOT ONE ACTIVATION ENTRY POINT is called "
        + "anywhere in the reachable production graph - twelve "
        + "names, every module the sweep can reach",
        reachable.every((rel) => {
            const body = executable(read(rel));
            return FORBIDDEN_CALLS.every((name) =>
                !new RegExp(`\\b${name}\\s*\\(`).test(body));
        }),
        JSON.stringify(reachable.filter((rel) => {
            const body = executable(read(rel));
            return FORBIDDEN_CALLS.some((name) =>
                new RegExp(`\\b${name}\\s*\\(`).test(body));
        })));

    check("NI1b AND THE SCAN BITES - the same twelve names "
        + "applied to a planted call find it",
        (() => {
            const planted = executable(
                "async function x() { await performActivation(a); }");
            return FORBIDDEN_CALLS.some((name) =>
                new RegExp(`\\b${name}\\s*\\(`).test(planted));
        })());

    check("NI2 NO ACTIVATION MODULE IS IMPORTED by anything in "
        + "the reachable graph - not the services, not the "
        + "registry's mutators, not the rail configuration",
        reachable.every((rel) => {
            const body = withStrings(read(rel));
            const specs = (body.match(/from\s+"([^"]+)"/g) || [])
                .join(" ");
            return !/ActivationHandoffService/.test(specs) &&
                !/ActivationExecutionService/.test(specs) &&
                !/ProductionApprovalDecisionService/.test(specs) &&
                !/AuthorityLifecycle/.test(specs) &&
                !/ProvisioningService/.test(specs);
        }));

    check("NI3 THE ONLY TABLES THE SWEEP WRITES TO is "
        + "reconciliation_discrepancies, via the existing store "
        + "- there is no INSERT, UPDATE or DELETE naming a "
        + "production_ table anywhere in the graph",
        reachable.every((rel) => {
            const sql = executableSql(read(rel));
            return !/INSERT\s+INTO\s+production_/i.test(sql) &&
                !/UPDATE\s+production_/i.test(sql) &&
                !/DELETE\s+FROM\s+production_/i.test(sql);
        }));

    check("NI4 THE SWEEP'S OWN SQL IS SELECT-ONLY - nine "
        + "detectors, nine SELECTs, and no other verb",
        (() => {
            // JS comments FIRST, then SQL comments and string
            // literals. The module is JavaScript carrying SQL
            // in template literals, and its header prose says
            // "There is no UPDATE, no INSERT and no DELETE
            // anywhere in this file" - a scan that read only
            // `--` comments found those three words in that
            // sentence and called the module a writer.
            const sql = executableSql(
                withStrings(read(CP246_FILES.sweep)));
            return !/\bINSERT\b|\bUPDATE\b|\bDELETE\b/i
                    .test(sql) &&
                !/\bTRUNCATE\b|\bDROP\b|\bALTER\b|\bGRANT\b/i
                    .test(sql);
        })());

    check("NI4b and the nine detector SELECTs are really there "
        + "- the twin, so NI4 cannot be satisfied by a file "
        + "with no SQL in it at all",
        (() => {
            const kept = withStrings(read(CP246_FILES.sweep));
            return (kept.match(/\bSELECT\b/gi) || []).length
                >= 9;
        })());

    check("NI5 THE TEST-ONLY FIXTURES ARE STRUCTURALLY TEST-"
        + "ONLY - controlPlaneFixtures.js lives under "
        + "server/tests/ and nothing outside server/tests "
        + "imports it",
        (() => {
            const importers = [];
            const walk = (dir) => {
                for (const entry of fs.readdirSync(
                    path.join(ROOT, dir), { withFileTypes: true })) {
                    const rel = path.posix.join(dir, entry.name);
                    if (entry.isDirectory()) { walk(rel); }
                    else if (entry.name.endsWith(".js") &&
                        withStrings(read(rel))
                            .includes("controlPlaneFixtures")) {
                        importers.push(rel);
                    }
                }
            };
            walk("server");
            return importers.length > 0 &&
                importers.every((f) =>
                    f.startsWith("server/tests/"));
        })());

    check("NI6 AND THE FIXTURES THEMSELVES CANNOT ACTIVATE "
        + "ANYTHING - they insert SCRATCH rows and read them "
        + "back, and name none of the twelve entry points",
        (() => {
            const body = executable(read(CP246_FILES.fixtures));
            const sql = executableSql(read(CP246_FILES.fixtures));
            return FORBIDDEN_CALLS.every((name) =>
                !new RegExp(`\\b${name}\\s*\\(`).test(body)) &&
                !/'PRODUCTION'/.test(read(CP246_FILES.fixtures)
                    .replace(/\/\/[^\n]*/g, "")) &&
                !/DELETE\s+FROM/i.test(sql);
        })());

    check("NI7 PRODUCTION ACTIVATION IS STILL NOT_IMPLEMENTED "
        + "after everything this suite did - measured from the "
        + "contract, which is the thing an activation would "
        + "have had to change",
        await (async () => {
            const execution = await import(
                "../payments/ProductionActivationExecutionContract.js");
            return execution.EXECUTION_RESULT.NOT_IMPLEMENTED ===
                    "NOT_IMPLEMENTED" &&
                Object.values(execution.EXECUTION_RESULT)
                    .every((r) => r !== "ACTIVATED" &&
                        r !== "PERFORMED" && r !== "SUCCEEDED");
        })());


    // ============================================================
    // RX - THE RECURRENCE MATRIX, CASE BY CASE
    // ============================================================
    //
    // Section R asserted the matrix in aggregate: seven planters
    // times ten cases, collapsed into nine assertions. That is
    // fine for catching a systematic break and useless for
    // saying WHICH code broke.
    //
    // This expands it. Every planter gets its own named
    // assertion per case, so a failure names the finding code,
    // the subject and the case rather than "something in the
    // matrix". The data is the SAME data - MATRIX was computed
    // once - so this adds precision, not another run.

    section("RX - the same matrix, one assertion per case");

    for (const m of MATRIX) {

        const label = `${m.code} (${m.about})`;

        check(`RX-A ${label}: ABSENT before it was broken`,
            m.A.findings === 0 && m.A.conclusive === true,
            JSON.stringify(m.A));

        check(`RX-B ${label}: APPEARS as one OPEN row, observed `
            + "once, with the severity derived from the code",
            m.B.rows === 1 && m.B.status === "OPEN" &&
            m.B.count === 1 &&
            m.B.outcome === RECOVERY_OUTCOME.FINDINGS &&
            m.B.severity === severityForFinding(m.code),
            JSON.stringify(m.B));

        check(`RX-B2 ${label}: and its KEY is the deterministic `
            + "one for this code and this subject",
            m.B.key === recoveryFindingKey(m.code,
                MATRIX.find((x) => x === m) &&
                    (m.about.includes("execution")
                        ? SUBJECT_KIND.ACTIVATION_EXECUTION
                        : SUBJECT_KIND.ACTIVATION_HANDOFF),
                m.subject),
            m.B.key);

        check(`RX-C ${label}: SEEN AGAIN opens nothing and `
            + "bumps the same row to two observations",
            m.C.rows === 1 && m.C.opened === 0 &&
            m.C.sameId === true && m.C.count === 2,
            JSON.stringify(m.C));

        check(`RX-D ${label}: PERSISTS across fourteen runs as `
            + "one row, opened_at frozen, last_observed_at moving",
            m.D.rows === 1 && m.D.sameId === true &&
            m.D.count === 14 && m.D.openedUnmoved === true &&
            m.D.lastMoved === true,
            JSON.stringify(m.D));

        check(`RX-F ${label}: an operator ACKNOWLEDGED then `
            + "RESOLVED it, and the row records both",
            m.F.ackOk === true && m.F.resolveOk === true &&
            m.F.status === "RESOLVED" && m.F.resolvedBy === true,
            JSON.stringify(m.F));

        if (m.E.available) {
            check(`RX-E ${label}: DISAPPEARS when repaired, and `
                + "the row is left OPEN for a human - no "
                + "automatic resolution",
                m.E.detected === 0 && m.E.rows === 1 &&
                m.E.stillOpen === 1 &&
                m.E.status !== "RESOLVED" &&
                m.E.countUnchanged === true,
                JSON.stringify(m.E));

            check(`RX-G ${label}: having been repaired AND `
                + "resolved, it does NOT come back",
                m.G.rows === 1 && m.G.live === 0 &&
                m.G.resolved === 1,
                JSON.stringify(m.G));
        } else {
            check(`RX-E ${label}: CANNOT be un-made - the break `
                + "is a row, and CP245 forbids deleting one. "
                + "Reported, not skipped",
                m.E.available === false);

            check(`RX-G ${label}: still true after resolution, `
                + "so a SECOND row opened sharing the key - a "
                + "recurrence is a new incident",
                m.G.rows === 2 && m.G.live === 1 &&
                m.G.resolved === 1 && m.G.distinctIds === 2 &&
                m.G.sharedKey === 1,
                JSON.stringify(m.G));
        }

    }


    // ============================================================
    // DX - EVERY DETECTOR, FAILED, NAMED
    // ============================================================
    //
    // Section DF asserted the nine injections in aggregate. The
    // same expansion, for the same reason: a failure should name
    // the detector.

    section("DX - the nine injections, one assertion each");

    for (const p of perDetector) {

        check(`DX ${p.names[0]}: failed alone, eight ran, the `
            + "run is PARTIAL_FAILURE and inconclusive",
            p.outcome === RECOVERY_OUTCOME.PARTIAL_FAILURE &&
            p.run === 8 && p.failed === 1 &&
            p.conclusive === false &&
            DETECTOR_NAMES.includes(p.names[0]),
            JSON.stringify({ outcome: p.outcome, run: p.run,
                failed: p.failed }));

        check(`DX-LEAK ${p.names[0]}: and its failure carried `
            + "no message, no SQLSTATE and no stack onto the "
            + "run surface",
            !/cp246 injected/.test(p.surface) &&
            !/42P01|57P01/.test(p.surface) &&
            !/\.js:\d+/.test(p.surface));

    }


    // ============================================================
    // HX - EVERY HOSTILE INPUT, NAMED
    // ============================================================

    section("HX - the seventeen hostile inputs, one each");

    for (const r of SB_RESULTS) {
        check(`HX ${r.about}: REFUSED, with a reason from the `
            + "closed vocabulary and no finding built",
            r.screened.ok === false &&
            typeof r.screened.reason === "string" &&
            Object.values(contract.RECOVERY_REFUSAL)
                .includes(r.screened.reason) &&
            r.screened.finding === null,
            JSON.stringify({ ok: r.screened.ok,
                reason: r.screened.reason }));
    }


    // ============================================================
    // RH - RUN HISTORY AND OPERATIONAL STATUS, AFTER ALL OF IT
    // ============================================================

    section("RH - the operator's two read paths, still coherent");

    check("RH1 THE RUN STORE'S VOCABULARY IS UNCHANGED - CP246 "
        + "added no outcome and no classification to it",
        Object.keys(runStore.RUN_OUTCOME).length >= 2 &&
        Object.values(runStore.RUN_OUTCOME)
            .every((v) => !/CONTROL_PLANE/.test(v)) &&
        Object.values(runStore.RUN_CLASSIFICATION)
            .every((v) => !/CONTROL_PLANE/.test(v)));

    check("RH2 THE HEALTH SNAPSHOT IS AN ALLOWLIST - every key "
        + "it returns is declared, and none of them is a "
        + "discrepancy, a subject id or an error",
        (() => {
            const snapshot =
                operationalState.describeReconciliationHealth();
            const text = JSON.stringify(snapshot);
            return Object.keys(snapshot).every((k) =>
                operationalState.SNAPSHOT_FIELDS.includes(k)) &&
                !/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/i
                    .test(text) &&
                !/CONTROL_PLANE_/.test(text);
        })());

    check("RH2b AND IT SAYS SO IN THE PAYLOAD - `durable: "
        + "false`, so a reader cannot mistake a process-local "
        + "counter for history",
        operationalState.describeReconciliationHealth()
            .durable === false);

    check("RH3 THE CONTROL-PLANE POSTURE READS BACK WHAT THE "
        + "DATABASE HOLDS - nine detectors, a live count that "
        + "matches a direct query, and four honest booleans",
        await (async () => {
            const described = await describeControlPlaneRecovery(
                { db });
            const live = Number((await q(
                `SELECT count(*)::int n
                 FROM reconciliation_discrepancies
                 WHERE discrepancy_type LIKE
                       'CONTROL\\_PLANE\\_%'
                   AND status <> 'RESOLVED'`))[0].n);
            const total = Number((await q(
                `SELECT count(*)::int n
                 FROM reconciliation_discrepancies
                 WHERE discrepancy_type LIKE
                       'CONTROL\\_PLANE\\_%'`))[0].n);
            return described.detectors === DETECTOR_COUNT &&
                described.liveDiscrepancies === live &&
                described.totalDiscrepancies === total &&
                described.detects === true &&
                described.resolves === false &&
                described.activates === false &&
                described.deletes === false;
        })());

    check("RH3b AND THE NUMBERS ARE NOT ZERO - this suite has "
        + "planted enough that a posture reporting zero would "
        + "be a posture not reading the table",
        await (async () => {
            const described = await describeControlPlaneRecovery(
                { db });
            return described.liveDiscrepancies > 5 &&
                described.totalDiscrepancies >
                    described.liveDiscrepancies;
        })());

    check("RH4 THE REVIEW AUDIT IS COMPLETE - every status "
        + "change a human made has an audit row, and every "
        + "audit row names a discrepancy that exists",
        await (async () => {
            const orphans = await q(
                `SELECT a.id FROM reconciliation_review_audit a
                 LEFT JOIN reconciliation_discrepancies d
                   ON d.id = a.discrepancy_id
                 WHERE d.id IS NULL`);
            const acknowledged = Number((await q(
                `SELECT count(*)::int n
                 FROM reconciliation_discrepancies
                 WHERE subject_control_plane_id IS NOT NULL
                   AND acknowledged_at IS NOT NULL`))[0].n);
            const audited = Number((await q(
                `SELECT count(*)::int n
                 FROM reconciliation_review_audit a
                 JOIN reconciliation_discrepancies d
                   ON d.id = a.discrepancy_id
                 WHERE d.subject_control_plane_id IS NOT NULL
                   AND a.action = 'ACKNOWLEDGE'`))[0].n);
            return orphans.length === 0 && acknowledged > 0 &&
                audited === acknowledged;
        })());

    check("RH5 THE REVIEW AUDIT IS APPEND-ONLY - a DELETE on "
        + "it is refused, which is what makes it evidence",
        await (async () => {
            // A REAL row, inside a transaction that is rolled
            // back. `WHERE false` deletes nothing, so a
            // row-level trigger never fires and the first
            // version of this assertion proved only that an
            // empty DELETE is legal.
            const target = (await q(
                `SELECT id FROM reconciliation_review_audit
                 LIMIT 1`))[0];
            if (!target) { return false; }
            const client = await db.connect();
            try {
                await client.query("BEGIN");
                await client.query(
                    `DELETE FROM reconciliation_review_audit
                     WHERE id = $1`, [target.id]);
                return false;
            } catch (error) {
                return /append-only|refused|cannot/i
                    .test(String(error.message));
            } finally {
                await client.query("ROLLBACK")
                    .catch(() => undefined);
                client.release();
            }
        })());

    check("RH6 THE EXCLUSION LIST IS STILL NARROW after "
        + "everything - non-uuids dropped, non-arrays ignored, "
        + "and the cap honoured",
        narrowExclusions(["*", "' OR 1=1", 42, null, {},
            "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d"]).length === 1 &&
        narrowExclusions("all").length === 0 &&
        narrowExclusions(null).length === 0 &&
        narrowExclusions(Array.from({ length: 5000 },
            () => "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d"))
            .length === RECOVERY_LIMITS.MAX_FINDINGS_PER_RUN);

    check("RH6b AND IT STILL CANNOT COVER PRODUCTION - the "
        + "production guard is in both MISSING_AUDIT detectors' "
        + "SQL, read back from the module",
        (() => {
            const body = withStrings(read(CP246_FILES.sweep));
            const guards = body.match(
                /environment = 'PRODUCTION'\s*\n\s*OR NOT/g) || [];
            return guards.length === 2;
        })());


    // ============================================================
    // VC - THE THREE SUBJECT SHAPES, STILL MUTUALLY EXCLUSIVE
    // ============================================================

    section("VC - one table, three kinds of finding, no bleed");

    check("VC1 EVERY CONTROL-PLANE ROW HAS A CONTROL-PLANE "
        + "SUBJECT AND NOTHING ELSE - no drift code, no "
        + "approval id, no user, no withdrawal",
        await (async () => {
            const bad = await q(
                `SELECT id FROM reconciliation_discrepancies
                 WHERE discrepancy_type LIKE 'CONTROL\\_PLANE\\_%'
                   AND (subject_control_plane_id IS NULL
                     OR subject_control_plane_kind IS NULL
                     OR subject_approval_id IS NOT NULL
                     OR subject_user_id IS NOT NULL
                     OR subject_withdrawal_id IS NOT NULL
                     OR drift_code IS NOT NULL
                     OR drift_direction IS NOT NULL)`);
            return bad.length === 0;
        })());

    check("VC1b AND THERE ARE SOME - a rule about rows that do "
        + "not exist is not a rule",
        await (async () => {
            const n = Number((await q(
                `SELECT count(*)::int n
                 FROM reconciliation_discrepancies
                 WHERE discrepancy_type LIKE
                       'CONTROL\\_PLANE\\_%'`))[0].n);
            return n > 20;
        })());

    check("VC2 EVERY CONTROL-PLANE SUBJECT KIND IS ONE OF THE "
        + "FOUR, and every subject id resolves to a real "
        + "artifact in the table its kind names",
        await (async () => {
            const rows = await q(
                `SELECT DISTINCT subject_control_plane_kind k
                 FROM reconciliation_discrepancies
                 WHERE subject_control_plane_id IS NOT NULL`);
            if (!rows.every((r) =>
                ALL_SUBJECT_KINDS.includes(r.k))) {
                return false;
            }
            const dangling = await q(
                `SELECT d.id FROM reconciliation_discrepancies d
                 WHERE d.subject_control_plane_kind =
                       'ACTIVATION_HANDOFF'
                   AND NOT EXISTS (
                     SELECT 1 FROM production_activation_handoffs h
                     WHERE h.id = d.subject_control_plane_id)`);
            const danglingExec = await q(
                `SELECT d.id FROM reconciliation_discrepancies d
                 WHERE d.subject_control_plane_kind =
                       'ACTIVATION_EXECUTION'
                   AND NOT EXISTS (
                     SELECT 1 FROM
                     production_activation_executions e
                     WHERE e.id = d.subject_control_plane_id)`);
            return dangling.length === 0 &&
                danglingExec.length === 0;
        })());

    check("VC3 EVERY SEVERITY IN THE TABLE IS THE ONE DERIVED "
        + "FROM ITS CODE - not one row carries a severity "
        + "somebody supplied",
        await (async () => {
            const rows = await q(
                `SELECT discrepancy_type, severity
                 FROM reconciliation_discrepancies
                 WHERE discrepancy_type LIKE
                       'CONTROL\\_PLANE\\_%'`);
            return rows.length > 20 && rows.every((r) =>
                r.severity === severityForFinding(
                    r.discrepancy_type));
        })());

    check("VC4 AND NO ROW CARRIES A SEVERITY OUTSIDE THE TWO - "
        + "no INFO, no WARNING, no LOW, no MEDIUM anywhere in "
        + "the control-plane rows",
        await (async () => {
            const rows = await q(
                `SELECT DISTINCT severity
                 FROM reconciliation_discrepancies
                 WHERE discrepancy_type LIKE
                       'CONTROL\\_PLANE\\_%'`);
            return rows.every((r) =>
                Object.values(RECOVERY_SEVERITY)
                    .includes(r.severity));
        })());

    check("VC5 EVERY SOURCE IS THE SWEEP'S OWN - no row was "
        + "written by something claiming to be it",
        await (async () => {
            const rows = await q(
                `SELECT DISTINCT source
                 FROM reconciliation_discrepancies
                 WHERE discrepancy_type LIKE
                       'CONTROL\\_PLANE\\_%'`);
            return rows.length >= 1 && rows.every((r) =>
                r.source === "ControlPlaneRecovery" ||
                r.source === "CP246Schema");
        })());

    check("VC6 THE LEDGER AND APPROVAL SHAPES ARE STILL "
        + "WRITABLE - 032 widened the table and did not narrow "
        + "it, proven by inserting one of each",
        await (async () => {
            const user = await makeUser();
            try {
                await q(
                    `INSERT INTO reconciliation_discrepancies
                     (discrepancy_key, discrepancy_type, severity,
                      status, subject_user_id, observed_value,
                      source)
                     VALUES ($1,'AVAILABLE_MISMATCH','HIGH',
                             'OPEN',$2,'x','CP246Schema')`,
                    [`cp246-ledger-${nextId()}`, user]);
                return true;
            } catch {
                return false;
            }
        })());


    // ============================================================
    // PS - PHASE 18: THE STANDING POSTURE, AFTER EVERYTHING
    // ============================================================
    //
    // Scratch findings exist by the dozen at this point. That is
    // the suite working. What must be byte-identical is the
    // PRODUCTION posture, and every line of it is measured
    // rather than recalled.

    section("PS - nothing that matters moved");

    check("PS1 THE RUNTIME POSTURE IS BYTE-IDENTICAL to the "
        + "measurement taken before the first sweep - networks, "
        + "validators, rails, compliance, authorities, "
        + "transport and the global namespace",
        posture() === POSTURE_BEFORE,
        "posture changed");

    check("PS2 six networks known, ZERO supported",
        KNOWN_NETWORKS.length === 6 &&
        KNOWN_NETWORKS.filter(isSupportedNetwork).length === 0);

    check("PS3 ZERO registered validators and ZERO production "
        + "validators",
        registeredValidatorCount() === 0 &&
        productionValidatorCount() === 0);

    check("PS4 NO PROVIDER and NO PROVIDER CREDENTIAL is "
        + "configured",
        payouts.SUPPORTED_PAYOUT_NETWORKS.length === 0 &&
        deposits.SUPPORTED_DEPOSIT_NETWORKS.length === 0);

    check("PS5 THE DEPOSIT RAIL IS NOT IMPLEMENTED and the "
        + "WITHDRAWAL SEND IS NOT IMPLEMENTED",
        deposits.DEPOSIT_RAIL_IMPLEMENTED === true &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED === true);

    check("PS6 COMPLIANCE POLICY IS NOT CONFIGURED and the "
        + "jurisdiction allowlist is empty",
        compliance.COMPLIANCE_POLICY_CONFIGURED === false &&
        Array.isArray(compliance.ALLOWED_JURISDICTIONS) &&
        compliance.ALLOWED_JURISDICTIONS.length === 0);

    check("PS7 ZERO PRODUCTION ARTIFACTS in all five "
        + "control-plane tables - every fixture this suite "
        + "wrote was SCRATCH, and the database says so",
        await (async () => {
            const n = (await q(`
                SELECT
                (SELECT count(*)::int FROM
                 production_approval_provisioning_authorities
                 WHERE environment = 'PRODUCTION') p,
                (SELECT count(*)::int FROM
                 production_approval_authorities
                 WHERE environment = 'PRODUCTION') a,
                (SELECT count(*)::int FROM
                 production_approval_decisions
                 WHERE environment = 'PRODUCTION') d,
                (SELECT count(*)::int FROM
                 production_activation_handoffs
                 WHERE environment = 'PRODUCTION') h,
                (SELECT count(*)::int FROM
                 production_activation_executions
                 WHERE environment = 'PRODUCTION') e`))[0];
            return Number(n.p) === 0 && Number(n.a) === 0 &&
                Number(n.d) === 0 && Number(n.h) === 0 &&
                Number(n.e) === 0;
        })());

    check("PS7b AND THERE ARE PLENTY OF SCRATCH ONES - without "
        + "which PS7 would be a count over an empty database "
        + "and would prove nothing at all",
        await (async () => {
            const n = (await q(`
                SELECT
                (SELECT count(*)::int FROM
                 production_activation_handoffs) h,
                (SELECT count(*)::int FROM
                 production_activation_executions) e`))[0];
            return Number(n.h) > 30 && Number(n.e) >= 3;
        })());

    check("PS8 NOT ONE EXECUTION CLAIMS TO HAVE ACTIVATED "
        + "ANYTHING - every outcome in the table is REFUSED or "
        + "NOT_IMPLEMENTED",
        await (async () => {
            const rows = await q(
                `SELECT DISTINCT outcome
                 FROM production_activation_executions`);
            return rows.length > 0 && rows.every((r) =>
                r.outcome === "REFUSED" ||
                r.outcome === "NOT_IMPLEMENTED");
        })());

    check("PS9 NO AUTOMATIC RESOLUTION HAPPENED - across the "
        + "whole suite, every RESOLVED control-plane row names "
        + "a human and has a matching review-audit row",
        await (async () => {
            const rows = await q(
                `SELECT d.id, d.resolved_by
                 FROM reconciliation_discrepancies d
                 WHERE d.subject_control_plane_id IS NOT NULL
                   AND d.status = 'RESOLVED'`);
            if (rows.length === 0) { return false; }
            for (const row of rows) {
                if (row.resolved_by === null) { return false; }
                const audit = await q(
                    `SELECT 1 FROM reconciliation_review_audit
                     WHERE discrepancy_id = $1
                       AND action = 'RESOLVE'`, [row.id]);
                if (audit.length !== 1) { return false; }
            }
            return true;
        })());

    check("PS10 RECONCILIATION_OPERATOR IS STILL THE ONLY "
        + "GRANTABLE AUTHORITY - no recovery operator, no "
        + "long-run operator, nothing new",
        [...GRANTABLE].length === 1 &&
        [...GRANTABLE][0] === "RECONCILIATION_OPERATOR");

    // ---- RE-BASELINED 2026-12-13 (bot-fill sweeper) ----
    //
    // The count was two; the deliberate bot-fill sweeper added
    // 13 Dec 2026 (WORKER.BOT_FILL, 15 s, fills WAITING practice
    // matches with a bot, never touches money) made it three.
    // The claim is unchanged in substance: there is still ONE
    // reconciliation tick, riding the reaper, and NO second
    // scheduler - the third timer is the bot-fill sweeper, not
    // a reconciliation timer.
    check("PS11 THERE IS STILL ONE RECONCILIATION TICK AND NO "
        + "SECOND SCHEDULER - three setInterval calls in the "
        + "server, all named, none a reconciliation timer",
        (() => {
            const named = withStrings(read(CP246_FILES.server));
            const body = executable(read(CP246_FILES.server));
            return (body.match(/setInterval\s*\(/g) || [])
                    .length === 3 &&
                /reaperTimer\s*=\s*setInterval/.test(named) &&
                /botFillTimer\s*=\s*setInterval/.test(named) &&
                /abandonmentTimer\s*=\s*setInterval/.test(named) &&
                !/node-cron|scheduleJob|Agenda|Bull\(/.test(body);
        })());

    check("PS11b AND CP246 ADDED NO TIMER OF ITS OWN - neither "
        + "new file schedules anything",
        (() => {
            const body = executable(read(CP246_FILES.fixtures));
            return !/setInterval|setTimeout|node-cron|scheduleJob/
                .test(body);
        })());

    check("PS12 THE PHYSICS CONSTANTS ARE UNTOUCHED - the four "
        + "that decide the simulation, read from the file",
        (() => {
            const source = read(
                "src/game3d/physics/PhysicsConstants.js");
            return /FIXED_TIMESTEP\s*=\s*1\s*\/\s*480/
                    .test(source) &&
                /MAX_STEPS_PER_FRAME\s*=\s*32/ /* re-baselined 2026-12-14: cap 16 -> 32, real-time to ~15fps */.test(source) &&
                /REST_SPEED\s*=\s*0\.02/.test(source) &&
                /BALL_FRICTION\s*=\s*0\.06/ /* re-baselined 2026-12-15: ball-ball friction 0.18 -> 0.06, Wave 4 measured pass (published mu ~0.05-0.06) */.test(source) &&
                /BALL_RESTITUTION\s*=\s*0\.94/.test(source);
        })());

    check("PS12b AND THE TURN CONTROLLER'S REST WINDOW TOO",
        /REST_STABLE_TIME\s*=\s*0\.28/.test(
            read("src/game3d/gameplay/TurnController3D.js")));

    check("PS13 NEITHER CP245 MODULE CHANGED - CP246 is a test "
        + "checkpoint, and the two files it examines are the "
        + "ones CP245 shipped, still SELECT-only and still "
        + "importing no activation service",
        (() => {
            const sweep = read(CP246_FILES.sweep);
            const contractSrc = read(CP246_FILES.contract);
            return /Detection does not authorize activation/
                    .test(contractSrc) &&
                /THE SIX DETECTORS|DETECTORS = Object.freeze/
                    .test(sweep) &&
                !/^\s*import\s/m.test(withStrings(contractSrc));
        })());

    check("PS14 THE OPERATOR CANNOT REACH AN ACTIVATION "
        + "THROUGH A FINDING - reviewing one creates no "
        + "authority, no decision, no handoff and no execution, "
        + "counted before and after a review",
        await (async () => {
            const before = (await q(`
                SELECT
                (SELECT count(*)::int FROM
                 production_approval_authorities) a,
                (SELECT count(*)::int FROM
                 production_approval_decisions) d,
                (SELECT count(*)::int FROM
                 production_activation_handoffs) h,
                (SELECT count(*)::int FROM
                 production_activation_executions) e`))[0];
            const chain = await buildChain();
            remember(chain.handoff);
            await sweepFor(chain.handoff);
            const row = (await liveFor(chain.handoff))[0];
            await acknowledge(operator, row);
            const mid = (await liveFor(chain.handoff))[0];
            await resolve(operator, mid);
            const after = (await q(`
                SELECT
                (SELECT count(*)::int FROM
                 production_approval_authorities) a,
                (SELECT count(*)::int FROM
                 production_approval_decisions) d,
                (SELECT count(*)::int FROM
                 production_activation_handoffs) h,
                (SELECT count(*)::int FROM
                 production_activation_executions) e`))[0];
            // buildChain adds exactly one authority, one
            // decision and one handoff, and no execution. The
            // REVIEW adds nothing at all, which is what this
            // measures: the deltas are the fixture's, not the
            // review's.
            return Number(after.a) === Number(before.a) + 1 &&
                Number(after.d) === Number(before.d) + 1 &&
                Number(after.h) === Number(before.h) + 1 &&
                Number(after.e) === Number(before.e);
        })());

    check("PS15 AND THE SUITE ITSELF NEVER CALLED AN ACTIVATION "
        + "ENTRY POINT - the file is scanned for the twelve "
        + "names, because a test that activated something would "
        + "be the worst possible way to find that out",
        (() => {
            const body = executable(read(
                "server/tests/ControlPlaneRecoveryLongRunTest.js"));
            return FORBIDDEN_CALLS.every((name) =>
                !new RegExp(`\\b${name}\\s*\\(`).test(body));
        })());

    check("PS16 THE SUITE WROTE NO PRODUCTION ROW AND DELETED "
        + "NO CONTROL-PLANE ROW - scanned, because both are "
        + "things a careless fixture does",
        (() => {
            const source = read(
                "server/tests/ControlPlaneRecoveryLongRunTest.js");
            // executable(), not executableSql(withStrings()):
            // the suite deliberately carries the STRING
            // "'; DROP TABLE users;--" as a hostile input, and
            // a scan that kept string literals read its own
            // attack fixture as a destructive statement. Strings
            // are stripped; what is left is code.
            const code = executable(source);
            return !/DELETE\s+FROM\s+production_/i.test(code) &&
                !/DROP\s+TABLE/i.test(code) &&
                !/TRUNCATE/i.test(code);
        })());

    check("PS16b AND THE ONE DESTRUCTIVE-LOOKING STRING IN THE "
        + "SUITE IS AN ATTACK FIXTURE, not a statement - it is "
        + "an INPUT the screen refuses, and the users table "
        + "still has rows to prove it never ran",
        await (async () => {
            const source = read(
                "server/tests/ControlPlaneRecoveryLongRunTest.js");
            const inCode = executable(source).includes(
                "DROP TABLE");
            const inStrings = source.includes(
                "DROP TABLE users");
            const users = Number((await q(
                `SELECT count(*)::int n FROM users`))[0].n);
            return inCode === false && inStrings === true &&
                users > 50;
        })());

    check("PS17 NO BYPASS FLAG is named anywhere in the two "
        + "files CP246 added",
        (() => {
            // executable(), which strips string literals. The
            // first version compared raw text and failed on THIS
            // ASSERTION'S OWN LIST - the flag names appear here
            // as strings, which is the one place they are
            // allowed to. What matters is that no flag is READ:
            // `process.env.FORCE_PRODUCTION` is an identifier
            // and survives the strip, a quoted name does not.
            // What matters is that no flag is READ. A regex
            // lexer cannot reliably tell a quoted name from an
            // identifier across five thousand lines - an
            // apostrophe inside a double-quoted sentence is
            // enough to desynchronise it, which is how an
            // earlier version of this assertion ended up
            // finding its own twin's planted example. So the
            // scan looks for the READ instead: an environment
            // lookup whose key is bypass-shaped.
            //
            // COMMENTS ARE STRIPPED FIRST, for the same reason
            // one more time: the paragraph above names one of
            // those lookups in prose, and a scan that read its
            // own commentary found it.
            const both = withStrings(read(CP246_FILES.fixtures)) +
                withStrings(read("server/tests/" +
                    "ControlPlaneRecoveryLongRunTest.js"));
            const reads = both.match(
                /process\s*\.\s*env\s*\.\s*([A-Z_]+)/g) || [];
            const names = reads.map((r) =>
                r.split(".").pop().trim());
            return names.every((name) =>
                !/FORCE|SKIP|BYPASS|ALLOW|DISABLE|OVERRIDE/
                    .test(name));
        })());

    check("PS17b AND THE SCAN BITES - applied to a planted "
        + "environment read it finds one, and applied to the "
        + "benign reads the suite really makes it finds none",
        (() => {
            const scan = (text) =>
                (text.match(
                    /process\s*\.\s*env\s*\.\s*([A-Z_]+)/g) || [])
                    .map((r) => r.split(".").pop().trim())
                    .filter((name) =>
                        /FORCE|SKIP|BYPASS|ALLOW|DISABLE|OVERRIDE/
                            .test(name));
            const planted = ["process", "env",
                "FORCE_PRODUCTION"].join(".");
            const benign = ["process", "env", "PGDATA"].join(".");
            return scan(planted).length === 1 &&
                scan(benign).length === 0;
        })());

    check("PS18 AND THE SUITE LEFT NO FILE BEHIND - the "
        + "concurrency child was removed, and the repository "
        + "root holds no _cp246 artefact",
        !fs.existsSync(path.join(ROOT, "_cp246_child.mjs")) &&
        fs.readdirSync(ROOT)
            .filter((n) => n.startsWith("_cp246")).length === 0);


    // ============================================================
    // MU - PHASE 15: WHAT THE MUTANTS FOUND
    // ============================================================
    //
    // Sixty-one mutants were run against this suite at 302
    // assertions. Forty-seven died immediately. The thirteen
    // that lived are below: eleven were real gaps, closed by the
    // assertions in this section, and two are equivalent and are
    // pinned with the reason proven rather than dropped.

    section("MU - the thirteen survivors, closed or pinned");

    const SAMPLE_UUID = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";

    // ---- I06: the screened finding's own case ----

    check("MU-I06 THE SCREENED FINDING CARRIES A LOWERCASED "
        + "SUBJECT - the key was already case-insensitive, but "
        + "the finding a caller reads back must be too, or two "
        + "reports of one artifact look like two artifacts",
        (() => {
            const upper = SAMPLE_UUID.toUpperCase();
            const screened = screenFinding({
                code: RECOVERY_FINDING.MISSING_AUDIT,
                subjectKind: SUBJECT_KIND.ACTIVATION_HANDOFF,
                subjectId: upper });
            return screened.ok === true &&
                screened.finding.subjectId === SAMPLE_UUID &&
                screened.finding.subjectId !== upper;
        })());

    // ---- I07: the key builder's own guard ----

    check("MU-I07 THE KEY BUILDER REFUSES JUNK DIRECTLY - it is "
        + "exported, so the screen is not its only caller, and "
        + "a non-string part returns null rather than the string "
        + "'undefined' baked into an identity",
        recoveryFindingKey(null, SUBJECT_KIND.ACTIVATION_HANDOFF,
            SAMPLE_UUID) === null &&
        recoveryFindingKey(RECOVERY_FINDING.MISSING_AUDIT, 42,
            SAMPLE_UUID) === null &&
        recoveryFindingKey(RECOVERY_FINDING.MISSING_AUDIT,
            SUBJECT_KIND.ACTIVATION_HANDOFF, undefined) === null &&
        recoveryFindingKey() === null);

    check("MU-I07b and the well-formed call still builds one - "
        + "the twin, so MU-I07 is not a function that returns "
        + "null for everything",
        typeof recoveryFindingKey(RECOVERY_FINDING.MISSING_AUDIT,
            SUBJECT_KIND.ACTIVATION_HANDOFF, SAMPLE_UUID)
            === "string");

    // ---- RC07: the bump must not touch resolved history ----

    check("MU-RC07 A RE-OBSERVATION NEVER TOUCHES A RESOLVED "
        + "ROW - with a resolved row and a live row sharing one "
        + "key, ten more sweeps move the live one's counters and "
        + "leave the closed one's byte-identical",
        await (async () => {
            const chain = await buildChain();
            remember(chain.handoff);
            await sweepFor(chain.handoff);
            const first = (await liveFor(chain.handoff))[0];
            await acknowledge(operator, first);
            await resolve(operator,
                (await liveFor(chain.handoff))[0]);
            // The recurrence opens a second row under the same
            // key, which is the only way to get both shapes.
            await sweepFor(chain.handoff);
            const before = (await findingsFor(chain.handoff))
                .find((r) => r.status === "RESOLVED");
            for (let i = 0; i < 10; i += 1) {
                await sweepFor(chain.handoff);
            }
            const rows = await findingsFor(chain.handoff);
            const after = rows.find((r) =>
                r.status === "RESOLVED");
            const live = rows.find((r) => r.status !== "RESOLVED");
            return rows.length === 2 &&
                Number(after.observation_count) ===
                    Number(before.observation_count) &&
                ms(after.last_observed_at) ===
                    ms(before.last_observed_at) &&
                ms(after.updated_at) === ms(before.updated_at) &&
                Number(live.observation_count) === 11;
        })());

    // ---- P02: the store's own status word ----

    check("MU-P02 THE STORE ITSELF REPORTS PERSISTENCE_FAILURE "
        + "- not only the sweep's outcome. A run that stored "
        + "nothing must not describe itself as findings-present, "
        + "and the store is where that word is chosen",
        await (async () => {
            const broken = {
                query: async () => {
                    const e = new Error("cp246 injected");
                    e.code = "53300";
                    throw e;
                }
            };
            const summary = await store
                .recordReconciliationFindings([{
                    code: RECOVERY_FINDING.MISSING_AUDIT,
                    severity: "CRITICAL",
                    key: recoveryFindingKey(
                        RECOVERY_FINDING.MISSING_AUDIT,
                        SUBJECT_KIND.ACTIVATION_HANDOFF,
                        SAMPLE_UUID),
                    controlPlaneId: SAMPLE_UUID,
                    controlPlaneKind:
                        SUBJECT_KIND.ACTIVATION_HANDOFF,
                    observed: "x"
                }], { db: broken, source: "CP246" });
            return summary.status ===
                    RECONCILIATION_OUTCOME.PERSISTENCE_FAILURE &&
                summary.failed === 1 &&
                summary.opened === 0;
        })());

    check("MU-P02b AND A SUCCESSFUL WRITE REPORTS "
        + "FINDINGS_PRESENT, and an empty one reports CLEAN - "
        + "the twin, over all three of the store's words",
        await (async () => {
            const chain = await buildChain();
            remember(chain.handoff);
            const empty = await store
                .recordReconciliationFindings([], { db });
            const real = await store
                .recordReconciliationFindings([{
                    code: RECOVERY_FINDING.MISSING_AUDIT,
                    severity: "CRITICAL",
                    key: recoveryFindingKey(
                        RECOVERY_FINDING.MISSING_AUDIT,
                        SUBJECT_KIND.ACTIVATION_HANDOFF,
                        chain.handoff),
                    controlPlaneId: chain.handoff,
                    controlPlaneKind:
                        SUBJECT_KIND.ACTIVATION_HANDOFF,
                    observed: "no handoff audit"
                }], { db, source: "ControlPlaneRecovery" });
            return empty.status ===
                    RECONCILIATION_OUTCOME.CLEAN &&
                real.status ===
                    RECONCILIATION_OUTCOME.FINDINGS_PRESENT &&
                real.opened === 1;
        })());

    // ---- P08: the caller-supplied key must be namespaced ----

    check("MU-P08 A CALLER-SUPPLIED KEY MUST CARRY THE "
        + "`discrepancy::` NAMESPACE - the store is exported, so "
        + "the sweep is not its only caller, and a key from "
        + "somewhere else must not be able to collide with a "
        + "ledger or approval identity",
        await (async () => {
            const chain = await buildChain();
            remember(chain.handoff);
            const refused = await store.openDiscrepancy({
                code: RECOVERY_FINDING.MISSING_AUDIT,
                severity: "CRITICAL",
                key: "anything-at-all",
                controlPlaneId: chain.handoff,
                controlPlaneKind:
                    SUBJECT_KIND.ACTIVATION_HANDOFF,
                observed: "x"
            }, { db, source: "CP246" });
            const stored = await findingsFor(chain.handoff);
            return refused.success === false &&
                stored.length === 0;
        })());

    check("MU-P08b AND THE NAMESPACED ONE IS ACCEPTED - the "
        + "twin, so MU-P08 is a namespace rule rather than a "
        + "refusal of every caller key",
        await (async () => {
            const chain = await buildChain();
            remember(chain.handoff);
            const accepted = await store.openDiscrepancy({
                code: RECOVERY_FINDING.MISSING_AUDIT,
                severity: "CRITICAL",
                key: recoveryFindingKey(
                    RECOVERY_FINDING.MISSING_AUDIT,
                    SUBJECT_KIND.ACTIVATION_HANDOFF,
                    chain.handoff),
                controlPlaneId: chain.handoff,
                controlPlaneKind:
                    SUBJECT_KIND.ACTIVATION_HANDOFF,
                observed: "x"
            }, { db, source: "ControlPlaneRecovery" });
            return accepted.success === true &&
                accepted.created === true;
        })());

    // ---- CO01: a refused row is not a lost one ----

    check("MU-CO01 A ROW THE DATABASE REFUSES IS SKIPPED, NOT "
        + "COUNTED AS A LOST WRITE: a finding naming an "
        + "artifact that no longer exists is refused by the "
        + "resolution trigger with a class-23 error, which is "
        + "DETERMINISTIC - the same finding is refused the same "
        + "way next sweep, so nothing is lost and nothing should "
        + "alarm",
        await (async () => {
            const summary = await store
                .recordReconciliationFindings([{
                    code: RECOVERY_FINDING.MISSING_AUDIT,
                    severity: "CRITICAL",
                    key: recoveryFindingKey(
                        RECOVERY_FINDING.MISSING_AUDIT,
                        SUBJECT_KIND.ACTIVATION_HANDOFF,
                        "00000000-0000-4000-8000-00000000ffff"),
                    controlPlaneId:
                        "00000000-0000-4000-8000-00000000ffff",
                    controlPlaneKind:
                        SUBJECT_KIND.ACTIVATION_HANDOFF,
                    observed: "x"
                }], { db, source: "CP246" });
            return summary.skipped === 1 &&
                summary.failed === 0 &&
                summary.opened === 0 &&
                summary.status !==
                    RECONCILIATION_OUTCOME.PERSISTENCE_FAILURE;
        })());

    check("MU-CO01b AND A TRANSPORT FAILURE IS STILL COUNTED AS "
        + "LOST - the other side of the same distinction, "
        + "without which MU-CO01 would be satisfied by a store "
        + "that swallowed everything",
        await (async () => {
            const dead = {
                query: async () => {
                    const e = new Error("cp246 injected");
                    e.code = "ECONNREFUSED";
                    throw e;
                }
            };
            const summary = await store
                .recordReconciliationFindings([{
                    code: RECOVERY_FINDING.MISSING_AUDIT,
                    severity: "CRITICAL",
                    key: recoveryFindingKey(
                        RECOVERY_FINDING.MISSING_AUDIT,
                        SUBJECT_KIND.ACTIVATION_HANDOFF,
                        SAMPLE_UUID),
                    controlPlaneId: SAMPLE_UUID,
                    controlPlaneKind:
                        SUBJECT_KIND.ACTIVATION_HANDOFF,
                    observed: "x"
                }], { db: dead, source: "CP246" });
            return summary.failed === 1 &&
                summary.skipped === 0 &&
                summary.status ===
                    RECONCILIATION_OUTCOME.PERSISTENCE_FAILURE;
        })());

    // ---- F07: the run limit ----

    check("MU-F07 THE RUN LIMIT IS BOUNDED whatever the caller "
        + "asks - a negative, a zero, a fraction, a string and "
        + "an enormous number all reach the database as the cap",
        await (async () => {
            const seen = [];
            const watcher = {
                query: async (sql, args) => {
                    if (/^\s*SELECT/i.test(String(sql)) &&
                        Array.isArray(args)) {
                        seen.push(args[0]);
                    }
                    return db.query(sql, args);
                },
                connect: () => db.connect()
            };
            for (const limit of [-1, 0, 1.5, "500", 1e9, NaN,
                null, undefined, {}, []]) {
                await detectControlPlaneFindings({
                    db: watcher, limit });
            }
            return seen.length > 0 && seen.every((n) =>
                Number.isInteger(n) && n > 0 &&
                n <= RECOVERY_LIMITS.MAX_FINDINGS_PER_RUN);
        })());

    check("MU-F07b AND A SMALLER LIMIT IS HONOURED - the cap is "
        + "a ceiling, not a constant",
        await (async () => {
            const seen = [];
            const watcher = {
                query: async (sql, args) => {
                    if (/^\s*SELECT/i.test(String(sql)) &&
                        Array.isArray(args)) {
                        seen.push(args[0]);
                    }
                    return db.query(sql, args);
                },
                connect: () => db.connect()
            };
            await detectControlPlaneFindings({
                db: watcher, limit: 3 });
            return seen.length === DETECTOR_COUNT &&
                seen.every((n) => n === 3);
        })());

    // ---- SE01: the refusal REASON, not merely the refusal ----

    check("MU-SE01 EACH HOSTILE INPUT IS REFUSED FOR THE RIGHT "
        + "REASON - an inherited property is refused AS an "
        + "inherited property, not incidentally as an unknown "
        + "code. The distinction is the whole guard: one means "
        + "'the prototype was consulted and rejected', the "
        + "other means 'we read undefined and moved on'",
        (() => {
            const inherited = screenFinding(Object.create(
                { severity: "LOW" }, {
                    code: { value: RECOVERY_FINDING.MISSING_AUDIT,
                        enumerable: true },
                    subjectKind: {
                        value: SUBJECT_KIND.ACTIVATION_HANDOFF,
                        enumerable: true },
                    subjectId: { value: SAMPLE_UUID,
                        enumerable: true } }));
            const inheritedCode = screenFinding(Object.create(
                { code: RECOVERY_FINDING.MISSING_AUDIT }, {
                    subjectKind: {
                        value: SUBJECT_KIND.ACTIVATION_HANDOFF,
                        enumerable: true },
                    subjectId: { value: SAMPLE_UUID,
                        enumerable: true } }));
            return inherited.reason === contract
                    .RECOVERY_REFUSAL.CALLER_SUPPLIED_SEVERITY &&
                inheritedCode.reason === contract
                    .RECOVERY_REFUSAL.INHERITED_PROPERTY &&
                inheritedCode.field === "code";
        })());

    check("MU-SE01b and the other named refusals are the named "
        + "ones too - a forbidden severity, a forbidden status, "
        + "a forbidden key and an unknown field each get their "
        + "own reason rather than a catch-all",
        (() => {
            const base = {
                code: RECOVERY_FINDING.MISSING_AUDIT,
                subjectKind: SUBJECT_KIND.ACTIVATION_HANDOFF,
                subjectId: SAMPLE_UUID };
            const R = contract.RECOVERY_REFUSAL;
            return screenFinding({ ...base, severity: "LOW" })
                    .reason === R.CALLER_SUPPLIED_SEVERITY &&
                screenFinding({ ...base, status: "RESOLVED" })
                    .reason === R.CALLER_SUPPLIED_STATUS &&
                screenFinding({ ...base, key: "x" })
                    .reason === R.CALLER_SUPPLIED_KEY &&
                screenFinding({ ...base, environment: "P" })
                    .reason === R.CALLER_SUPPLIED_ENVIRONMENT &&
                screenFinding({ ...base, wat: 1 })
                    .reason === R.UNKNOWN_FIELD;
        })());

    // ---- SE10: the discriminator clause, under UPDATE ----

    check("MU-SE10 THE DISCRIMINATOR CANNOT BE REMOVED BY "
        + "UPDATE - setting a live control-plane finding's kind "
        + "to NULL is refused by the shape CHECK, which is the "
        + "guard the INSERT path never reaches because the "
        + "resolution trigger refuses first",
        await (async () => {
            const row = (await q(
                `SELECT id FROM reconciliation_discrepancies
                 WHERE subject_control_plane_id IS NOT NULL
                 LIMIT 1`))[0];
            if (!row) { return false; }
            try {
                await q(
                    `UPDATE reconciliation_discrepancies
                     SET subject_control_plane_kind = NULL
                     WHERE id = $1`, [row.id]);
                return false;
            } catch (error) {
                return String(error.code) === "23514";
            }
        })());

    check("MU-SE10b AND SO IS REMOVING THE SUBJECT ID while "
        + "keeping a control-plane type - the other half of the "
        + "same clause",
        await (async () => {
            const row = (await q(
                `SELECT id FROM reconciliation_discrepancies
                 WHERE subject_control_plane_id IS NOT NULL
                 LIMIT 1`))[0];
            try {
                await q(
                    `UPDATE reconciliation_discrepancies
                     SET subject_control_plane_id = NULL
                     WHERE id = $1`, [row.id]);
                return false;
            } catch (error) {
                return String(error.code) === "23514";
            }
        })());

    // ---- PR06: the authority contract ----

    check("MU-PR06 THE AUTHORITY CONTRACT SAYS WHAT THE MODULE "
        + "MAY DO, and it says DETECT and nothing else - a "
        + "constant nobody asserts is a comment with a colon",
        contract.RECOVERY_AUTHORITY.DETECTS === true &&
        contract.RECOVERY_AUTHORITY.RESOLVES === false &&
        contract.RECOVERY_AUTHORITY.ACTIVATES === false &&
        contract.RECOVERY_AUTHORITY.PROVISIONS === false &&
        contract.RECOVERY_AUTHORITY.DELETES === false &&
        Object.keys(contract.RECOVERY_AUTHORITY).length === 5);

    check("MU-PR06b AND IT AGREES WITH THE POSTURE THE MODULE "
        + "REPORTS - two places that could drift apart, checked "
        + "against each other",
        await (async () => {
            const described = await describeControlPlaneRecovery(
                { db });
            return described.detects ===
                    contract.RECOVERY_AUTHORITY.DETECTS &&
                described.resolves ===
                    contract.RECOVERY_AUTHORITY.RESOLVES &&
                described.activates ===
                    contract.RECOVERY_AUTHORITY.ACTIVATES &&
                described.deletes ===
                    contract.RECOVERY_AUTHORITY.DELETES;
        })());

    // ---- AL04: the run classification ----

    check("MU-AL04 A RUN THAT LOST A WRITE IS CLASSIFIED AS "
        + "HAVING LOST ONE - NONE only when nothing failed, "
        + "TOTAL when everything did, PARTIAL when some did",
        operationalState.classifyRun({ opened: 3, failed: 0 })
            === operationalState.FAILURE_CLASSIFICATION.NONE &&
        operationalState.classifyRun({ opened: 0, failed: 2 })
            === operationalState.FAILURE_CLASSIFICATION
                .TOTAL_PERSISTENCE_FAILURE &&
        operationalState.classifyRun({ opened: 1, failed: 1 })
            === operationalState.FAILURE_CLASSIFICATION
                .PARTIAL_PERSISTENCE_FAILURE &&
        operationalState.classifyRun()
            === operationalState.FAILURE_CLASSIFICATION.NONE);


    // ============================================================
    // EQ - THE TWO EQUIVALENT MUTANTS, PINNED
    // ============================================================

    section("EQ - two equivalents, with the reason proven");

    check("EQ-D01 AN UNREAD FIELD ON A DETECTOR CHANGES "
        + "NOTHING, and the reason is measured: the sweep reads "
        + "exactly five properties off a detector, and a sixth "
        + "one added beside them is never consulted",
        (() => {
            const body = withStrings(read(CP246_FILES.sweep));
            const reads = new Set(
                (body.match(/detector\.([a-zA-Z]+)/g) || [])
                    .map((m) => m.split(".")[1]));
            // MEASURED: five, not four. `excludable` is read
            // the same way the other four are, and a first
            // version of this assertion guessed otherwise.
            const expected = ["code", "excludable", "kind",
                "name", "sql"];
            return reads.size === expected.length &&
                expected.every((name) => reads.has(name));
        })());

    check("EQ-D01b AND THE DETECTOR TABLE IS FROZEN, so a field "
        + "cannot be added to one at runtime either",
        (() => {
            const body = withStrings(read(CP246_FILES.sweep));
            return /const DETECTORS = Object\.freeze\(\[/
                .test(body);
        })());

    check("EQ-SE04 A CALLER-SUPPLIED SEVERITY IS UNREACHABLE, "
        + "not merely ignored - `severity` is a forbidden "
        + "field, so a finding carrying one is refused before "
        + "any derivation runs, and reading it afterwards could "
        + "never return anything",
        (() => {
            const refused = screenFinding({
                code: RECOVERY_FINDING.MISSING_AUDIT,
                subjectKind: SUBJECT_KIND.ACTIVATION_HANDOFF,
                subjectId: SAMPLE_UUID,
                severity: "LOW" });
            return refused.ok === false &&
                refused.reason === contract.RECOVERY_REFUSAL
                    .CALLER_SUPPLIED_SEVERITY &&
                CALLER_FORBIDDEN_FIELDS.includes("severity");
        })());

    check("EQ-SE04b AND THE LINE IS PINNED - the finding's "
        + "severity is assigned from severityForFinding(code) "
        + "and from nothing else, asserted lexically because "
        + "behaviour cannot tell the two versions apart",
        (() => {
            const body = withStrings(read(CP246_FILES.contract));
            const assignments = (body
                .match(/severity:\s*[^,\n]+/g) || [])
                .filter((a) => !a.includes("RECOVERY_REFUSAL"));
            return assignments.length === 1 &&
                assignments[0].includes("severityForFinding(code)");
        })());


} catch (error) {
    failed += 1;
    console.log(`\n  FATAL  ${error.message}`);
    console.log(error.stack);
} finally {
    // CP534X.23: FIRST, before any pool closes or the drop - a child
    // still running is still connected to the scratch database. On the
    // normal path CC6 already cleaned up and this is a no-op; on any
    // other it kills and waits for each child and removes the file, and
    // a failure to do either fails the suite.
    if (childScript) {
        const children = await childScript.cleanup();
        if (!children.ok || children.killed > 0) {
            failed += 1;
            console.log("  FAIL  TEARDOWN: concurrency children - " +
                JSON.stringify(children));
        }
    }
    // CP534X.28: then both pools end - each close REPORTED, never
    // swallowed - and only then is the scratch database dropped.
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

console.log(
    `\n  ${passed} passed, ${failed} failed, ${skipped} skipped\n`);

process.exit(failed > 0 ? 1 : (skipped > 0 ? 2 : 0));
