// ============================================================
// OWNER CANCELLATION OVER HTTP - REAL POSTGRESQL
// ============================================================
//
// Phase 011 Stage 6B. POST /api/payments/withdrawals/:id/cancel
// releases the caller's OWN reservation, and the router is
// mounted in server.js for the first time.
//
// ---- THE CLAIM THAT MATTERS MOST ----
// The funds come back EXACTLY ONCE, to EXACTLY the owner. Two
// simultaneous cancellations produce one reversal; a stranger
// holding a valid withdrawal id produces none.
//
// ---- WHY THIS MOUNT WAITED THREE STAGES ----
// Stage 4 wrote the router and left it unwired on purpose. Two
// things had to be true before a real user could reach it:
//
//   1. Stage 6A taught LedgerReconciliation that locked_balance
//      has two sources. Mounting before that would have made
//      every reservation report a false LOCKED_MISMATCH from the
//      audit running in the reaper.
//
//   2. Stage 6B - this stage - gave the money a way back. Until
//      the cancellation route existed, releaseWithdrawal had no
//      caller anywhere in the repository, so mounting the
//      reservation endpoint alone would have let a user lock
//      their own funds with nothing able to unlock them.
//
// ---- A REPEATED CANCEL IS 409, NOT A NO-OP ----
// MatchmakingService.cancelWaitingMatch treats a retried cancel
// as success. This does not, because releaseWithdrawal already
// defines CANCELLED as WITHDRAWAL_NOT_RESERVED and Stage 5
// verified that refusal. The divergence is deliberate and
// recorded here rather than reconciled inside a route handler.
//
// ---- DATABASE SAFETY ----
// Disposable scratch database via the existing harness.
// redirectProcessToScratch runs before any application import.
// Dropped in `finally`, pass or fail.
//
// ---- SKIP IS NOT PASS ----
// With no PostgreSQL reachable this exits 2 having run only the
// static section, and says so.
//
// Run: node server/tests/WithdrawalCancelTest.js

import "dotenv/config";

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

import express from "express";

import {
    assertNotProduction,
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    dropScratchDatabase,
    redirectProcessToScratch,
    scratchPool,
    originalDatabaseName,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {

    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(
            `  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }

}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const read = (relative) =>
    fs.readFileSync(path.join(REPO_ROOT, relative), "utf8");

const strip = (source) => source
    .replace(/\/\*[\s\S]*?\*\//g, "\n")
    .split("\n")
    .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
    .join("\n");

const ONE_USDT = 1_000_000;
const START = 50 * ONE_USDT;

console.log("\nOWNER CANCELLATION OVER HTTP\n");

// ============================================================
// Z. STATIC - RUNS WITHOUT A DATABASE, ON PURPOSE
// ============================================================

function staticAssertions() {

    section("Z. static: the cancellation route and the mount");

    const raw = read("server/routes/withdrawals.routes.js");
    const source = strip(raw);

    check("Z0 the comment stripper did real work",
        raw.length > source.length);

    // ---- the two handlers, sliced apart ----
    //
    // Scanned separately so the reservation above cannot satisfy
    // an assertion about cancellation. Scanning the whole file
    // would let reserveWithdrawal's req.userId stand in for the
    // cancel handler's.
    const cancelAt = source.indexOf('"/withdrawals/:id/cancel"');
    const reserveAt = source.indexOf('router.post("/withdrawals"');

    const cancelBody = source.slice(cancelAt);

    check("Z1 both handlers exist and cancellation comes after " +
        "the reservation",
        reserveAt > -1 && cancelAt > reserveAt &&
        cancelBody.length > 400,
        `reserve@${reserveAt} cancel@${cancelAt}`);

    check("Z2 exactly ONE cancellation route is declared",
        (source.match(/"\/withdrawals\/:id\/cancel"/g) || [])
            .length === 1);

    check("Z3 it uses POST - the repository declares no DELETE " +
        "route anywhere, and names POST /:id/cancel as the " +
        "cancellation shape",
        /router\.post\(\s*\n?\s*"\/withdrawals\/:id\/cancel"/
            .test(source) &&
        !/router\.delete\(/.test(source));

    check("Z4 authenticate is the FIRST middleware on it",
        /"\/withdrawals\/:id\/cancel",\s*\n?\s*authenticate\s*,/
            .test(source),
        "anything before authenticate runs unauthenticated");

    // ---- Z5 RE-POINTED AT THE CP179 BOUNDARY ----
    //
    // This pinned the reservation route as
    // `authenticate, async` - the literal shape it had when
    // Stage 6B added cancellation, asserting that the
    // cancellation work had not disturbed it.
    //
    // CP179 disturbs it deliberately: creation now passes through
    // requireSendCapability, which refuses in production while no
    // subsystem exists that can complete a reservation (CP178
    // finding WD-1). Z5's CLAIM is unchanged - authenticate is
    // still first on the reservation route - and pinning two
    // middlewares in order is strictly stronger than pinning one,
    // because it would now also catch the gate being removed,
    // reordered ahead of authentication, or quietly dropped from
    // creation while the import stayed behind.
    //
    // Cancellation is verified NOT to carry the gate by Z5b. The
    // way back must never depend on it.
    const flatRoute = source.replace(/\s+/g, " ");

    check("Z5 the reservation route authenticates FIRST, then " +
        "passes through the CP179 creation gate",
        /router\.post\("\/withdrawals", authenticate, requireSendCapability, async/
            .test(flatRoute),
        flatRoute.slice(
            flatRoute.indexOf('router.post("/withdrawals"'), 120));

    check("Z5b cancellation does NOT carry the gate - an owner " +
        "can always get their funds back",
        /"\/withdrawals\/:id\/cancel", authenticate, async/
            .test(flatRoute) &&
        !/"\/withdrawals\/:id\/cancel", authenticate, requireSendCapability/
            .test(flatRoute),
        "gating release would strand the funds the gate protects");

    check("Z5c the gate is a real middleware, not a name",
        /function requireSendCapability\(/.test(source) &&
        /WITHDRAWALS_UNAVAILABLE/.test(source),
        "Z5 would pass against an identifier that does nothing");

    // ---- ownership ----
    // ---- Z6 RE-POINTED AT THE CP180.5c BOUNDARY ----
    //
    // This pinned `releaseWithdrawal(req.userId, req.params.id)`
    // - the legacy call, with the owner passed separately so no
    // body field could nominate one.
    //
    // CP180.5c redirects the route at the canonical adapter. The
    // CLAIM is unchanged and is what is re-asserted: the owner
    // still comes from req.userId and the id still from the path,
    // now as named properties. Naming them is if anything
    // stricter - a positional swap was possible before and is not
    // now - and Z8 below still forbids req.body entirely.
    check("Z6 it calls the canonical adapter with the owner from " +
        "req.userId and the id from the PATH",
        /cancelWithdrawalForOwner\(\{ withdrawalId: req\.params\.id, ownerId: req\.userId \}\)/
            .test(cancelBody.replace(/\s+/g, " ")),
        cancelBody.replace(/\s+/g, " ").slice(0, 200));

    check("Z6b and the legacy implementation is no longer the " +
        "live caller",
        !/await releaseWithdrawal\(/.test(cancelBody),
        "CP180.5c moved the route; CP180.5d removes the duplicate");

    check("Z7 the withdrawal id comes from the PATH",
        /req\.params\.id/.test(cancelBody));

    check("Z8 the body is never read at all - there is no field " +
        "a caller could add to redirect ownership",
        !/req\.body/.test(cancelBody));

    check("Z9 no user or wallet selector appears anywhere in the " +
        "handler",
        !/userId\s*:|user_id|walletId|email|username/
            .test(cancelBody.replace(/req\.userId/g, "")));

    // ---- no second implementation ----
    check("Z10 the handler contains NO SQL - release is not " +
        "reimplemented here",
        !/INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|SELECT\s+|FOR\s+UPDATE/i
            .test(cancelBody));

    check("Z11 it calls no WalletService method",
        !/WalletService|\.debit\(|\.credit\(|lockFunds/
            .test(cancelBody));

    check("Z12 it contacts no provider",
        !/fetch\(|axios|http\.request|https\.request/
            .test(cancelBody));

    check("Z13 it accepts no destination, payout or provider data",
        !/destination|address|iban|payout|provider|network|chain|externalId/i
            .test(cancelBody));

    check("Z14 it mutates no ledger, escrow, payment event or " +
        "deposit intent",
        !/wallet_transactions|escrow|payment_events|deposit_intent/i
            .test(cancelBody));

    check("Z15 it introduces no new withdrawal state",
        !/'SENDING'|'SENT'|'SETTLED'|'FAILED'|'UNKNOWN'|'REQUESTED'/
            .test(cancelBody));

    check("Z16 the log carries no request data",
        [...cancelBody.matchAll(/console\.\w+\(([^;]*)\)/g)]
            .every((match) =>
                !/req\.|amount|\bid\b|user/i.test(match[1])),
        JSON.stringify([...cancelBody
            .matchAll(/console\.\w+\(([^;]*)\)/g)]
            .map((m) => m[1])));

    check("Z17 no PostgreSQL error text can reach the client",
        !/error\.detail|error\.constraint|error\.code/
            .test(cancelBody) &&
        /error: "WITHDRAWAL_CANCEL_FAILED"/.test(cancelBody));

    // ---- the mount ----
    const serverSource = strip(read("server/server.js"));
    const flat = serverSource.replace(/\s+/g, " ");

    const MOUNT =
        /app\.use\(\s*"\/api\/payments",\s*withdrawalRoutes\s*\);/;

    check("Z18 server.js mounts the reviewed router EXACTLY once",
        (flat.match(new RegExp(MOUNT.source, "g")) || []).length
        === 1 &&
        (serverSource.match(/withdrawalRoutes/g) || []).length === 2,
        "one import binding, one mount");

    check("Z19 it is mounted below express.json() and below the " +
        "more specific raw-body path",
        flat.search(MOUNT) >
            flat.indexOf("app.use(express.json());") &&
        flat.search(MOUNT) >
            flat.indexOf("app.use(RAW_BODY_PATH, rawBody());"));

    check("Z20 server.js moves no withdrawal money itself",
        !/locked_balance/i.test(serverSource) &&
        !/releaseWithdrawal|reserveWithdrawal/.test(serverSource) &&
        !/(INSERT\s+INTO|UPDATE)\s+withdrawals/i.test(serverSource));

    check("Z21 reapWithdrawals remains DORMANT - Phase 011 has no " +
        "expiry decision for an operator to act on",
        !/reapWithdrawals/.test(serverSource));

    // Stage 6B mounts a router; it schedules nothing. The three
    // timers are the pre-existing matchmaking reaper, the
    // bot-fill sweeper (deliberate, 13 Dec 2026, WORKER.BOT_FILL)
    // and the abandonment sweep, and none mentions withdrawals.
    // A fixed window after each setInterval( rather than an
    // attempt to balance parentheses - a lazy match to the first
    // ")" stops inside the arrow function and reads almost
    // nothing.
    const timerBodies = (source) =>
        [...source.matchAll(/setInterval\(/g)]
            .map((m) => source.slice(m.index, m.index + 200));

    const timers = timerBodies(serverSource);

    // ---- RE-BASELINED 2026-12-13 (bot-fill sweeper) ----
    //
    // The count was two; the deliberate bot-fill sweeper added
    // 13 Dec 2026 (WORKER.BOT_FILL, 15 s, fills WAITING practice
    // matches with a bot, never touches money) made it three.
    // The guard is unchanged: NO timer was added for
    // withdrawals - the third timer is the bot-fill sweeper,
    // and no timer body mentions withdrawals.
    check("Z22 no scheduler or timer was added for withdrawals",
        timers.length === 3 &&
        timers.every((body) => !/[Ww]ithdraw/.test(body)),
        JSON.stringify(timers.map((t) =>
            t.replace(/\s+/g, " ").slice(0, 60))));

    check("Z22b that scan is not vacuous - it would catch a " +
        "withdrawal timer",
        timerBodies(
            `${serverSource}\nsetInterval(() => reapWithdrawals(), 60000);`)
            .some((body) => /[Ww]ithdraw/.test(body)));

    // ---- nothing else moved ----
    check("Z23 releaseWithdrawal semantics are untouched - a " +
        "CANCELLED withdrawal is still NOT_RESERVED",
        /WITHDRAWAL_NOT_RESERVED/.test(
            read("server/payments/WithdrawalService.js")));

    check("Z24 WalletService.debit() is still untouched",
        !/static async debit\([\s\S]{0,600}externalClient/
            .test(read("server/services/WalletService.js")));

    // ---- Z25 RE-BASED BY MIGRATION 012 ----
    //
    // Stage 6B added no migration and still adds none. The claim
    // was expressed as "eleven"; 012 legitimately made it twelve,
    // so it is restated as the exact inventory - which also
    // catches a rename or a deletion hiding behind a correct
    // count, and records that 009 is deliberately absent.
    const CANCEL_EXPECTED_MIGRATIONS = [
        "000_baseline_users.sql",
        "001_auth.sql",
        "002_money_tables.sql",
        "003_player_progression.sql",
        "004_tournament_escrow.sql",
        "005_tournament_match_invariant.sql",
        "006_match_activity.sql",
        "007_wallet_external_identity.sql",
        "008_payment_events.sql",
        "010_deposit_intents.sql",
        "011_withdrawals.sql",
        "012_withdrawal_payout.sql",

        // CP180.1. Adds withdrawal_destinations and the nullable
        // withdrawals.destination_id, plus a CHECK saying a
        // CANCELLED row carries no destination.
        //
        // ---- THAT CHECK WAS THIS SUITE'S SUBJECT, INVERTED ----
        // The note here used to call it "this suite's own subject
        // stated in SQL". It was the opposite: it made this
        // suite's subject impossible the moment a reservation
        // carried a destination, because cancellation sets status
        // and released_at and clears nothing. 014 drops it, and
        // section DD below is the regression that proves the
        // owner's way back survives a destination being present.
        "013_withdrawal_destinations.sql",

        // CP182a. The drop. Adds no table, column or index.
        "014_cancelled_withdrawal_destination.sql",

        // CP188. An authorization table. Cancellation neither
        // reads nor needs it.
        "015_user_authorities.sql",

        // CP189. A reconciliation report table. Cancellation
        // neither reads nor writes it.
        "016_reconciliation_discrepancies.sql",

        // CP192. Durable reconciliation RUN history. Cancellation
        // neither reads nor writes it.
        "017_reconciliation_runs.sql",

        // CP195. Append-only reconciliation review audit.
        // Cancellation neither reads nor writes it.
        "018_reconciliation_review_audit.sql",

        // CP218. Adds the provider observation columns
        // (network, finality, authentication) to
        // payment_events so the deposit contract can be
        // re-checked at the durable credit boundary. No
        // new table and no money column.
        "019_payment_event_observation.sql",

        // CP219. Requires a PAID withdrawal to carry the
        // rail's provider and transaction id. One CHECK,
        // no new table, no new column.
        "020_paid_withdrawal_needs_evidence.sql",

        // CP220. Freezes withdrawal_destinations: the
        // address, network, asset and owner of a
        // destination cannot be changed once written.
        // A trigger, no new table, no new column.
        "021_immutable_withdrawal_destinations.sql",

        // CP233. Adds production_approval_audit. Cancellation
        // cannot reach it and it cannot reach cancellation:
        // there is no withdrawal id, amount or state column, and
        // CP179's rule that a RESERVATION never depended on the
        // payout rail is untouched - an approval record does not
        // gate a cancel, and a cancel writes no approval.
        "022_production_approval_audit.sql",

        // CP235. Approval drift findings, in the existing
        // discrepancy table. Cancellation cannot reach them: no
        // withdrawal id, no amount, no state column, and a
        // finding records that a rail drifted rather than
        // anything about a withdrawal.
        "023_approval_drift_findings.sql",

        // CP236. One nullable column on the same discrepancy
        // table: why an OPERATOR closed a finding, from a closed
        // vocabulary. Cancellation cannot reach it either - no
        // withdrawal id, no amount, no state column - and it
        // reaches nothing in return, because nothing branches on
        // it. CP179's rule stands untouched: a reservation is
        // released by CP160's accounting, never by a word an
        // operator typed on a reconciliation report.
        "024_resolution_reason.sql",

        // CP238. Durable scoped approval authority, in its own
        // table. Cancellation cannot reach it - no withdrawal
        // id, no amount, no state column - and CP179's rule that
        // a RESERVATION never depended on the payout rail is
        // untouched: who may approve a rail does not gate a
        // cancel, and a cancel grants nobody anything.
        "025_production_approval_authorities.sql",

        // CP239. Provisioning authority and its audit.
        // Cancellation cannot reach either - no withdrawal id,
        // no amount, no state column - and CP179's rule stands:
        // who may appoint an approver does not gate a cancel.
        "026_production_approval_provisioning.sql",

    // CP240. The approval DECISION and its append-only
    // audit: what an authorized approver decided about one
    // exact rail, recorded as an immutable historical fact.
    //
    // It creates no withdrawal, no destination, no deposit
    // intent, no payment event and no ledger row, and it
    // adds no column to any table that holds one. Its two
    // tables reference only CP238's authority table and
    // `users`.
    //
    // It has no activation column, so a decision recorded
    // here cannot turn a rail on. Listed because it was
    // reviewed, not to make the test pass.
    "027_production_approval_decisions.sql",
    // CP241. The activation HANDOFF: an activation
    // authority nobody holds, an immutable record binding
    // one exact APPROVED decision to one re-examination,
    // and an append-only audit naming all three people.
    //
    // ---- IT ACTIVATES NOTHING ----
    //
    // It has no `active`, `enabled` or `allowlisted`
    // column; its state vocabulary is ELIGIBLE|REFUSED and
    // a separately named CHECK refuses the word ACTIVATED
    // outright. It creates no withdrawal, no destination,
    // no deposit intent, no payment event and no ledger
    // row, and adds no column to any table that holds one.
    //
    // ---- CONCURRENCY-RELEVANT, AND SAFE ----
    //
    // Its idempotency index is UNIQUE on the three columns
    // that define one act, so a retry produces one row. The
    // handoff path reads the operator's authority FOR
    // SHARE inside the same transaction as the INSERT, and
    // the row is completely immutable - UPDATE, DELETE and
    // TRUNCATE all refused - so there is no lost-update
    // window to reason about.
    //
    // Listed because it was reviewed, not to make the test
    // pass.
    "028_production_activation_handoff.sql",
    // CP242. The activation EXECUTION: a fifth capability
    // nobody holds, an immutable record of one attempt,
    // and an audit JOINED to CP241's chain by a NOT NULL
    // foreign key rather than duplicated beside it.
    //
    // ---- IT EXECUTES NOTHING ----
    //
    // Its outcome vocabulary is REFUSED|NOT_IMPLEMENTED and
    // has no success value; a separately named CHECK
    // refuses PERFORMED, SUCCEEDED, ACTIVATED and the rest
    // outright. There is no `activated` column. Recording
    // an attempt mutates no allowlist, no rail flag, no
    // validator registry, no credential and no compliance
    // setting.
    //
    // ---- CONCURRENCY-RELEVANT, AND SAFE ----
    //
    // Its idempotency index is UNIQUE on the three columns
    // that define one attempt, so a retry produces one row.
    // The execution path reads the executor's authority FOR
    // SHARE inside the same transaction as the INSERT, and
    // the row is completely immutable - UPDATE, DELETE and
    // TRUNCATE all refused.
    //
    // Listed because it was reviewed, not to make the test
    // pass.
    "029_production_activation_execution.sql",

    // ---- CP243 ----
    //
    // Two migrations from the chain-integrity audit, each
    // reviewed before being listed here.
    //
    // 030 closes the ONE relationship in the whole activation
    // chain that was carried by convention rather than by the
    // database: the provisioning audit's authority_id was a
    // bare nullable UUID. It is now NOT NULL with a foreign
    // key. No table, no row, no capability.
    //
    // 031 gives the two newest authority tables the revocation
    // rules the two oldest already had: a REVOKED status must
    // name who revoked it and when, and a revoked authority
    // cannot be resumed. Two CHECKs and two clauses inside
    // existing triggers, on tables holding zero rows.
    //
    // Neither touches wallets, escrow, settlement, withdrawals
    // or anything a payment path reads.
    "030_provisioning_audit_authority_link.sql",
    "031_activation_authority_revocation_parity.sql",

    // ---- CP245 ----
    //
    // Two nullable columns, a widened type CHECK, a
    // rewritten subject-shape CHECK, one BEFORE INSERT
    // trigger and one partial index, all on
    // `reconciliation_discrepancies` - the operator's
    // findings queue. Reviewed before being listed here: it
    // names no wallet, escrow, settlement, withdrawal or
    // deposit table, and the new columns are nullable so
    // every shape that inserted before still inserts.
    "032_control_plane_discrepancies.sql",
    // CP257. A fifth SUBJECT column on the reporting table
    // reconciliation_discrepancies, so an exhausted-deposit
    // finding can be stored and reviewed. It touches no
    // withdrawal, no wallet and no ledger row.
    "033_deposit_disposition_subject.sql",
    // CP631. The deposit incident store: two reporting tables, no
    // change to any existing table.
    "034_deposit_incidents.sql",
    // CP639. Removes three user-evidence foreign keys from
    // deposit_incidents only; adds nothing.
    "035_deposit_incident_user_fk_relax.sql",
    "036_deposit_intent_provider.sql",
    "037_platform_fees.sql",
    "038_platform_admin_authority.sql",
    "039_withdrawal_review.sql",
    // The player's own deposit limit (ResponsiblePlayService):
    // one new table, deposit_limits; no money table is touched.
    "040_deposit_limits.sql",
    // Account recovery (AccountRecoveryService): password reset
    // links and email verification codes, stored as hashes, and
    // two timestamps on users. No money table is touched.
    "041_account_recovery.sql",
    // ---- RE-BASELINED 2026-12-13 (Worker B) ----
    //
    // Migrations 042-052 arrived legitimately after this pin was
    // written, each from a verified feature. The inventory is
    // still exact: a new file still fails here with its name.
    // 042 friendships; 043 Facebook sign-in; 044 18+ confirmation;
    // 045 cue skins; 046 fair play; 047 league/streak; 048 Google
    // sign-in; 049 challenges; 050 hidden skill point; 051 global
    // chat; 052 rewards economy.
    "042_friendships.sql",
    "043_facebook_login.sql",
    "044_age_confirmation.sql",
    "045_cue_skins.sql",
    "046_fair_play.sql",
    "047_league_streak.sql",
    "048_google_login.sql",
    "049_challenges.sql",
    "050_skill_point.sql",
    "051_global_chat.sql",
    "052_rewards_economy.sql",
    // RE-BASELINED 2026-12-13 (rating movement, plan P4):
    // 053 challenge escrow re-lock - a King second defence
    // re-locks the champion fee, so the 049 unique index on
    // escrows (challenge_id, user_id) becomes LOCKED-only.
    // One file; no money table touched.
    "053_challenge_escrow_relock.sql",
// RE-BASELINED 2026-12-13 (notifications, plan P5):
    // 054 in-app notifications - one table (notifications:
    // kind, title, body, challenge/match ids, dedupe key,
    // read_at). No money table touched, no column added to
    // an existing table.
    "054_notifications.sql",
    // RE-BASELINED 2026-12-13 (chat moderation, plan P5):
    // 055 chat reporting / blocking / admin mute - two tables
    // (chat_reports: one report per reporter per message,
    // auto-hide at 3 distinct reporters; chat_blocks: one row
    // per blocker + blocked pair) and a hidden_at marker on
    // chat_messages. No money table touched.
    "055_chat_moderation.sql",
    // RE-BASELINED 2026-12-14 (platform config,
    // decisions #6/#8): 056 platform settings +
    // audit tables. No money table touched.
    "056_platform_config.sql",
    // RE-BASELINED 2026-12-14 (deposit-window
    // skins, decision #13): 057 claim table +
    // temporary_skins source. No money table touched.
    "057_deposit_window_skins.sql",
    // RE-BASELINED 2026-12-14 (rare-skin auto-grant, plan §12):
    // 058 claim table + temporary_skins source. No money table.
    "058_rare_skin_auto_grant.sql",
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
    "059_level_tier_config.sql",
    "060_affiliate_tracking.sql",
    "061_badges_avatars.sql",
    "062_influencer_accounts.sql",
    "063_user_preferences.sql",
    "064_venue_strictness_config.sql",
    "065_chat_winning_kind.sql",
    "066_spectate_broadcast_delay_config.sql",
    "067_private_challenge_invite.sql",
    "068_replay_share_tokens.sql",
    "069_challenge_platform_fees.sql",
    "070_revoked_share_token_index.sql",
    "071_clubs_persistence.sql",
    "072_notification_producers_deep_links.sql",
    "073_user_season_frames.sql",
    "074_drills_persistence.sql",
    "075_match_board_snapshots.sql",
    "076_club_hub_roles_league_gifts.sql",
    "077_gateway_topups.sql",
    "078_friend_direct_messages.sql",
    // RE-BASELINED 2026-12-20 (Step 213/214): 079 problem
    // reports + 080 branding, deliberate; neither moves money.
    "079_problem_reports.sql",
    "080_branding.sql",
    // RE-BASELINED 2026-12-25 (Step410 launch merge): 081 bonus
    // balance + 082 admin ops added deliberately; count 80 -> 83 (incl. 083 money rails, renumbered
    // from money-lane 081), highest 083, sentinel 084, 009 still the only gap.
    "081_bonus_balance.sql",
    "082_admin_ops.sql",
    "083_money_rails.sql"
    ]

    const cancelMigrations =
        fs.readdirSync(path.join(REPO_ROOT, "database/migrations"))
            .filter((name) => name.endsWith(".sql"))
            .sort();

    check("Z25 the migration inventory is exactly the expected " +
        "set - Stage 6B added none of it",
        cancelMigrations.length ===
            CANCEL_EXPECTED_MIGRATIONS.length &&
        CANCEL_EXPECTED_MIGRATIONS.every(
            (name, i) => cancelMigrations[i] === name),
        `on disk: ${JSON.stringify(cancelMigrations)}`);

    // ---- Z26 WIDENED BY MIGRATION 012 ----
    //
    // The read-only half is untouched and is the half that
    // matters. The recognition half named RESERVED alone; 012
    // added three more states that hold locked funds, and a
    // reconciler blind to them reports real reservations as false
    // LOCKED_MISMATCHes.
    const cancelReconciler =
        read("server/wallet/LedgerReconciliation.js");

    const cancelWithdrawalRead = (cancelReconciler.match(
        /FROM withdrawals[\s\S]{0,400}?GROUP BY/i) || [""])[0];

    check("Z26 LedgerReconciliation still reads every " +
        "fund-holding withdrawal state and still mutates nothing",
        cancelWithdrawalRead.length > 0 &&
        ["RESERVED", "SUBMITTING", "SUBMITTED", "REVIEW_REQUIRED"]
            .every((state) =>
                cancelWithdrawalRead.includes(`'${state}'`)) &&
        ["PAID", "FAILED"].every((state) =>
            !cancelWithdrawalRead.includes(`'${state}'`)) &&
        !/\b(UPDATE|INSERT\s+INTO|DELETE\s+FROM)\s+\w+/i
            .test(strip(cancelReconciler)),
        cancelWithdrawalRead.slice(0, 300));

    // ========================================================
    section("Z-NV. each scanner is proved able to fail");
    // ========================================================

    const nv = (name, condition) => check(name, condition);

    nv("NV1 Z4 would catch middleware before authenticate",
        !/"\/withdrawals\/:id\/cancel",\s*\n?\s*authenticate\s*,/
            .test('router.post("/withdrawals/:id/cancel", ' +
                "logger, authenticate, handler);"));

    nv("NV2 Z6 would catch the owner taken from the body",
        !/cancelWithdrawalForOwner\(\{ withdrawalId: req\.params\.id, ownerId: req\.userId \}\)/
            .test("await cancelWithdrawalForOwner({ " +
                "withdrawalId: req.params.id, " +
                "ownerId: req.body.userId })"));

    nv("NV3 Z8 would catch the body being read",
        /req\.body/.test(`${cancelBody}\nconst x = req.body.userId;`));

    nv("NV4 Z10 would catch duplicated release SQL",
        /INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|SELECT\s+|FOR\s+UPDATE/i
            .test(`${cancelBody}\n\`UPDATE wallets SET x = $1\``));

    nv("NV5 Z11 would catch a WalletService call",
        /WalletService|\.debit\(|\.credit\(|lockFunds/
            .test(`${cancelBody}\nawait WalletService.credit(u, a);`));

    nv("NV6 Z12 would catch a provider call",
        /fetch\(|axios|http\.request|https\.request/
            .test(`${cancelBody}\nawait fetch(payoutUrl);`));

    nv("NV7 Z13 would catch a destination field",
        /destination|address|iban|payout|provider/i
            .test(`${cancelBody}\nconst to = req.body.destination;`));

    nv("NV8 Z14 would catch a ledger write",
        /wallet_transactions|escrow|payment_events|deposit_intent/i
            .test(`${cancelBody}\n\`INSERT INTO wallet_transactions\``));

    nv("NV9 Z18 would catch a SECOND mount",
        ((`${flat} app.use("/api/payments", withdrawalRoutes);`)
            .match(new RegExp(MOUNT.source, "g")) || []).length
        !== 1);

    nv("NV10 Z18 would catch the mount disappearing",
        ((flat.replace(MOUNT, "")).match(
            new RegExp(MOUNT.source, "g")) || []).length !== 1);

    nv("NV11 Z21 would catch the sweep being wired",
        /reapWithdrawals/.test(
            `${serverSource}\nawait reapWithdrawals();`));

    nv("NV12 Z2 would catch a second cancellation route",
        (`${source}\nrouter.post("/withdrawals/:id/cancel", h);`
            .match(/"\/withdrawals\/:id\/cancel"/g) || []).length
        !== 1);

}

staticAssertions();

const staticPassed = passed;
const staticFailed = failed;

// ============================================================
// PRE-FLIGHT
// ============================================================

const productionName = originalDatabaseName();

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`\n  SKIPPED - ${permission.reason}\n`);
    console.log(
        `  ${staticPassed} static assertions ran, ` +
        `${staticFailed} failed.\n` +
        "  NO HTTP assertion ran. No cancellation was performed,\n" +
        "  no balance was read, no race was run.\n\n" +
        "  This is SKIPPED, not PASS. Ownership, status codes,\n" +
        "  conservation, concurrency and reachability of the\n" +
        "  mounted endpoint are all UNVERIFIED by this run.\n");

    process.exit(staticFailed === 0 ? 2 : 1);

}

const scratch = scratchDatabaseName();

assertNotProduction(scratch);

console.log(`\n  scratch database : ${scratch}`);
console.log("  production       : REFUSED\n");

await createScratchDatabase(scratch);

let db = null;
let appPool = null;
let server = null;

try {

    await migrateScratchDatabase(scratch);

    // MUST precede every application import below.
    redirectProcessToScratch(scratch);

    // CP222. The eligibility boundary now guards every real-money
    // action and the production policy refuses every account. This
    // suite exercises the ACCEPTANCE paths, so it installs an
    // approved policy for its own process only - see
    // support/compliancePolicy.js.
    await (await import("./support/compliancePolicy.js"))
        .allowRealMoneyForTests();

    const withdrawalRoutes =
        (await import("../routes/withdrawals.routes.js")).default;

    const AuthService =
        (await import("../services/AuthService.js")).default;

    appPool = (await import("../config/database.js")).default;

    db = scratchPool(scratch);

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];

    const num = async (sql, params) =>
        Number((await one(sql, params)).n);

    // Mounted on the SAME prefix server.js uses, so the paths
    // exercised here are the paths production exposes.
    const app = express();

    app.use(express.json());
    app.use("/api/payments", withdrawalRoutes);

    server = app.listen(0);

    await new Promise((resolve) => server.once("listening", resolve));

    const base = `http://127.0.0.1:${server.address().port}`;

    let seq = 0;

    async function makeUser(balance = START) {

        seq += 1;

        const tag = `wc_${seq}_${Date.now()}`;

        const created = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [tag, `${tag}@test.invalid`]);

        const id = created.rows[0].id;

        await db.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, $2)`, [id, balance]);

        return {
            id,
            token: AuthService._signAccessToken({
                id, username: tag })
        };

    }

    const request = async (method, url, body, token) => {

        const headers = { "content-type": "application/json" };

        if (token) {
            headers.authorization = `Bearer ${token}`;
        }

        const response = await fetch(`${base}${url}`, {
            method,
            headers,
            body: body === undefined
                ? undefined : JSON.stringify(body)
        });

        return {
            status: response.status,
            json: await response.json().catch(() => null)
        };

    };

    let keySeq = 0;

    const reserve = async (user, amount) => {

        keySeq += 1;

        const outcome = await request(
            "POST", "/api/payments/withdrawals",
            {
                amount,
                idempotencyKey: `ck_${keySeq}_${Date.now()}`
            },
            user.token);

        if (outcome.status !== 201) {
            throw new Error(
                `fixture reserve failed: ${JSON.stringify(outcome)}`);
        }

        return outcome.json;

    };

    const cancel = (user, id, body) =>
        request("POST",
            `/api/payments/withdrawals/${id}/cancel`,
            body, user && user.token);

    const walletOf = (userId) =>
        one(`SELECT available_balance, locked_balance
             FROM wallets WHERE user_id = $1`, [userId]);

    const rowOf = (id) =>
        one(`SELECT * FROM withdrawals WHERE id = $1`, [id]);

    const big = (v) => BigInt(v);

    section("0. pointed at the scratch database");

    check("0a the application Pool is on the scratch database",
        (await appPool.query("SELECT current_database() AS db"))
            .rows[0].db === scratch);

    check("0b it is NOT the configured production database",
        (await appPool.query("SELECT current_database() AS db"))
            .rows[0].db !== productionName);

    // ========================================================
    section("A-G. the owner cancels, and the money comes back");
    // ========================================================

    const alice = await makeUser();

    const initial = await walletOf(alice.id);

    const w1 = await reserve(alice, 12 * ONE_USDT);

    const reserved = await walletOf(alice.id);

    check("W1 the RESERVATION route still works after mounting",
        String(reserved.available_balance) ===
            String(START - 12 * ONE_USDT) &&
        String(reserved.locked_balance) === String(12 * ONE_USDT),
        JSON.stringify(reserved));

    check("X1 the MOUNTED cancellation endpoint is reachable - " +
        "it is not a 404 from an unmounted router",
        (await cancel(alice, w1.withdrawalId)).status !== 404);

    // The first cancel above already succeeded, so this run uses
    // a fresh reservation to observe the transition cleanly.
    const w2 = await reserve(alice, 8 * ONE_USDT);

    const beforeCancel = await walletOf(alice.id);
    const rowBefore = await rowOf(w2.withdrawalId);

    await new Promise((resolve) => setTimeout(resolve, 15));

    const cancelled = await cancel(alice, w2.withdrawalId);

    const afterCancel = await walletOf(alice.id);
    const rowAfter = await rowOf(w2.withdrawalId);

    check("A1 the owner's cancellation answers 200",
        cancelled.status === 200, JSON.stringify(cancelled));

    check("A2 the response carries the contracted fields",
        cancelled.json.success === true &&
        cancelled.json.withdrawalId === w2.withdrawalId &&
        cancelled.json.amount === String(8 * ONE_USDT) &&
        cancelled.json.currency === "USDT" &&
        cancelled.json.status === "CANCELLED" &&
        typeof cancelled.json.releasedAt === "string",
        JSON.stringify(cancelled.json));

    check("A3 and no sensitive field - no balance, no owner id, " +
        "no key, no destination",
        !("userId" in cancelled.json) &&
        !("availableBalance" in cancelled.json) &&
        !("idempotencyKey" in cancelled.json) &&
        !JSON.stringify(cancelled.json).includes(alice.id),
        JSON.stringify(Object.keys(cancelled.json)));

    check("B1 the withdrawal is CANCELLED",
        rowAfter.status === "CANCELLED", rowAfter.status);

    check("C1 released_at is stamped",
        rowAfter.released_at !== null &&
        rowBefore.released_at === null);

    check("D1 available INCREASED by exactly the amount",
        big(afterCancel.available_balance) -
            big(beforeCancel.available_balance) ===
            big(8 * ONE_USDT));

    check("E1 locked DECREASED by exactly the amount",
        big(beforeCancel.locked_balance) -
            big(afterCancel.locked_balance) ===
            big(8 * ONE_USDT));

    check("F1 available + locked is conserved across the cancel",
        big(afterCancel.available_balance) +
            big(afterCancel.locked_balance) ===
        big(beforeCancel.available_balance) +
            big(beforeCancel.locked_balance));

    check("G1 and U1 reserve -> cancel returned the wallet " +
        "EXACTLY to its initial state",
        String(afterCancel.available_balance) ===
            String(initial.available_balance) &&
        String(afterCancel.locked_balance) ===
            String(initial.locked_balance),
        `${JSON.stringify(initial)} -> ` +
        `${JSON.stringify(afterCancel)}`);

    // ========================================================
    section("H-J. a stranger cannot cancel, or move anything");
    // ========================================================

    const bob = await makeUser();
    const mallory = await makeUser();

    const wBob = await reserve(bob, 5 * ONE_USDT);

    const bobBefore = await walletOf(bob.id);
    const malloryBefore = await walletOf(mallory.id);
    const bobRowBefore = await rowOf(wBob.withdrawalId);

    const stolen = await cancel(mallory, wBob.withdrawalId);

    check("H1 a non-owner receives 403",
        stolen.status === 403, JSON.stringify(stolen));

    check("H2 with the fixed error body and nothing else",
        JSON.stringify(stolen.json) === JSON.stringify({
            success: false, error: "NOT_WITHDRAWAL_OWNER"
        }),
        JSON.stringify(stolen.json));

    check("I1 the owner's wallet is untouched",
        JSON.stringify(await walletOf(bob.id)) ===
            JSON.stringify(bobBefore));

    check("I2 the stranger's wallet is untouched",
        JSON.stringify(await walletOf(mallory.id)) ===
            JSON.stringify(malloryBefore));

    check("J1 the withdrawal is byte-for-byte unchanged",
        JSON.stringify(await rowOf(wBob.withdrawalId)) ===
            JSON.stringify(bobRowBefore));

    check("S1 a body naming the owner cannot redirect ownership",
        (await cancel(mallory, wBob.withdrawalId, {
            userId: bob.id,
            user_id: bob.id,
            walletId: bob.id,
            username: "bob",
            email: "bob@test.invalid"
        })).status === 403);

    check("S2 and still moved nothing",
        JSON.stringify(await walletOf(bob.id)) ===
            JSON.stringify(bobBefore) &&
        JSON.stringify(await rowOf(wBob.withdrawalId)) ===
            JSON.stringify(bobRowBefore));

    check("T1 destination, provider and payout fields are neither " +
        "accepted nor persisted - the owner's own cancel with " +
        "them present behaves identically",
        (await cancel(bob, wBob.withdrawalId, {
            destination: "0xdeadbeef",
            address: "0xdeadbeef",
            payoutAddress: "0xdeadbeef",
            provider: "TESTRAIL",
            network: "TRC20",
            chain: "tron",
            amount: 999_000_000
        })).status === 200);

    // ---- T2 RE-POINTED BY MIGRATION 012 ----
    //
    // "the table has no column for any of it" was proof by
    // structural impossibility, and it was the right proof while
    // the table had nowhere to put a provider. 012 legitimately
    // added provider and provider_tx_id, so that sentence stopped
    // being true - but the property T2 exists to defend did not
    // change at all, and is now simply harder to satisfy: the
    // columns are there, the cancel body named them, and the
    // cancelled row carries neither.
    //
    // 012:59-66 is the reason this matters more here than
    // anywhere: `withdrawals_cancelled_never_sent` makes a
    // CANCELLED row with a provider_tx_id a database-level
    // impossibility, "the exact mistake that would strand a real
    // transfer". T2b and T2e assert the application never even
    // tries.
    const CANCEL_POISON = [
        "0xdeadbeef", "TESTRAIL", "TRC20", "tron", "999000000"
    ];

    const bobRowAfter = await rowOf(wBob.withdrawalId);

    check("T2 provider and provider_tx_id DO exist - 012 added " +
        "them, so T2b is about emptiness, not absence",
        await num(
            `SELECT COUNT(*)::int AS n
             FROM information_schema.columns
             WHERE table_name = 'withdrawals'
             AND column_name IN ('provider','provider_tx_id')`)
        === 2,
        "if this is not 2, T2b would pass against missing columns");

    check("T2b and BOTH are NULL on the cancelled row - the body " +
        "named a provider and the route ignored it",
        bobRowAfter.provider === null &&
        bobRowAfter.provider_tx_id === null,
        JSON.stringify({
            provider: bobRowAfter.provider,
            provider_tx_id: bobRowAfter.provider_tx_id
        }));

    check("T2c there is still no destination column at all - " +
        "011:17-27 and 012:55-68 both refused one",
        await num(
            `SELECT COUNT(*)::int AS n
             FROM information_schema.columns
             WHERE table_name = 'withdrawals'
             AND column_name IN
                 ('destination','address','payout_address','iban',
                  'network','chain','external_id')`) === 0);

    check("T2d NOT ONE submitted value reached the stored row",
        !CANCEL_POISON.some((value) =>
            JSON.stringify(bobRowAfter).includes(value)),
        JSON.stringify(bobRowAfter));

    check("T2e the cancel is CANCELLED and released, and touched " +
        "no payout field - a cancelled withdrawal was never sent",
        bobRowAfter.status === "CANCELLED" &&
        bobRowAfter.released_at !== null &&
        bobRowAfter.submitted_at === null &&
        bobRowAfter.paid_at === null &&
        bobRowAfter.failed_at === null &&
        bobRowAfter.review_required_at === null &&
        bobRowAfter.last_attempt_at === null &&
        Number(bobRowAfter.attempt_count) === 0,
        JSON.stringify(bobRowAfter));

    check("T2f and no row anywhere in the table carries provider " +
        "data - cancellation contacted nobody",
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE provider IS NOT NULL
             OR provider_tx_id IS NOT NULL
             OR submitted_at IS NOT NULL
             OR attempt_count <> 0`) === 0);

    check("T3 the amount in the body did not alter the refund",
        String((await walletOf(bob.id)).available_balance) ===
            String(START) &&
        String((await walletOf(bob.id)).locked_balance) === "0");

    // ---- unauthenticated ----
    const wBob2 = await reserve(bob, 2 * ONE_USDT);

    check("H3 an unauthenticated cancel is 401",
        (await request("POST",
            `/api/payments/withdrawals/${wBob2.withdrawalId}/cancel`,
            {}, null)).status === 401);

    check("H4 and moved nothing",
        String((await walletOf(bob.id)).locked_balance) ===
            String(2 * ONE_USDT));

    // ========================================================
    section("K-N. malformed, missing and repeated");
    // ========================================================

    const bobBeforeMalformed = await walletOf(bob.id);

    const withdrawalsBeforeMalformed = await num(
        `SELECT COUNT(*)::int AS n FROM withdrawals`);

    const malformed = await cancel(bob, "not-a-uuid");

    check("K1 a malformed id is 400",
        malformed.status === 400 &&
        malformed.json.error === "INVALID_WITHDRAWAL_ID",
        JSON.stringify(malformed));

    // ---- K1b-K1d: CP180.5c.1 ----
    //
    // CP180.5c redirected this route at the canonical adapter and
    // dropped one thing with it: the legacy path checked the id's
    // SHAPE before querying, and transitionWithdrawal does not. A
    // malformed id reached `WHERE id = $1`, PostgreSQL raised
    // 22P02, and the route's catch answered 500.
    //
    // The refusal is back, and these pin the three things that
    // make it a refusal rather than a swallowed error: nothing was
    // created, nothing moved, and the client learned nothing about
    // the database.
    check("K1b the refusal leaked NO database detail - no syntax "
        + "error, no type name, no SQLSTATE, no query, no stack",
        !/invalid input syntax|uuid|22P02|SELECT|FROM |syntax|stack|at \w+ \(/i
            .test(JSON.stringify(malformed.json)) &&
        JSON.stringify(Object.keys(malformed.json).sort()) ===
            JSON.stringify(["error", "success"]),
        JSON.stringify(malformed.json));

    check("K1c it created nothing",
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals`) ===
            withdrawalsBeforeMalformed);

    check("K1d and moved no money - no balance change, no ledger "
        + "row",
        JSON.stringify(await walletOf(bob.id)) ===
            JSON.stringify(bobBeforeMalformed) &&
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = $1`, [bob.id]) === 0,
        `${JSON.stringify(bobBeforeMalformed)} -> `
        + `${JSON.stringify(await walletOf(bob.id))}`);

    // ---- K1e: NON-VACUITY ----
    //
    // K1 would pass against a route that answered 400 for every
    // reason, and it would stop being about the shape guard at
    // all if that guard were deleted - the id would reach
    // PostgreSQL again and the answer would be 500. This asserts
    // the guard is what produces the 400: it exists in the
    // adapter, it refuses before any query, and a well-formed id
    // is NOT caught by it.
    {
        const { cancelWithdrawalForOwner: guard, CANCEL_ERROR: codes } =
            await import(
                "../wallet/WithdrawalCancellationAdapter.js");

        const exploding = {
            connect: async () => {
                throw new Error("EXPLODING_POOL: connect");
            }
        };

        const refusedEarly = await guard({
            withdrawalId: "not-a-uuid",
            ownerId: bob.id,
            db: exploding });

        let wellFormedReached = false;

        try {

            await guard({
                withdrawalId: crypto.randomUUID(),
                ownerId: bob.id,
                db: exploding });

        } catch (error) {

            wellFormedReached =
                String(error.message).includes("EXPLODING_POOL");

        }

        check("K1e the shape guard is what produces the 400 - it "
            + "refuses before any database contact, and does not "
            + "catch a well-formed id",
            refusedEarly.success === false &&
            refusedEarly.reason === codes.INVALID_WITHDRAWAL_ID &&
            wellFormedReached === true,
            JSON.stringify({ refusedEarly, wellFormedReached }));
    }

    const missing = await cancel(bob, crypto.randomUUID());

    check("L1 a well-formed but unknown id is 404",
        missing.status === 404 &&
        missing.json.error === "WITHDRAWAL_NOT_FOUND",
        JSON.stringify(missing));

    const beforeRepeat = await walletOf(bob.id);
    const stampBeforeRepeat =
        String((await rowOf(wBob.withdrawalId)).released_at);

    const repeat = await cancel(bob, wBob.withdrawalId);

    check("M1 an already-CANCELLED withdrawal is 409, NOT a " +
        "successful no-op",
        repeat.status === 409 &&
        repeat.json.error === "WITHDRAWAL_NOT_RESERVED",
        JSON.stringify(repeat));

    check("N1 and no second balance reversal occurred",
        JSON.stringify(await walletOf(bob.id)) ===
            JSON.stringify(beforeRepeat));

    check("N2 released_at was not re-stamped by the refused " +
        "repeat",
        String((await rowOf(wBob.withdrawalId)).released_at) ===
            stampBeforeRepeat,
        `${stampBeforeRepeat} -> ` +
        `${(await rowOf(wBob.withdrawalId)).released_at}`);

    check("K2 none of the rejected calls created a row or moved " +
        "money",
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE user_id = $1 AND status = 'RESERVED'`,
            [bob.id]) === 1);

    // ========================================================
    section("O, V. concurrency - exactly one reversal");
    // ========================================================

    const carol = await makeUser();

    const wCarol = await reserve(carol, 7 * ONE_USDT);

    const carolBefore = await walletOf(carol.id);

    const racers = await Promise.all([
        cancel(carol, wCarol.withdrawalId),
        cancel(carol, wCarol.withdrawalId)
    ]);

    const won = racers.filter((r) => r.status === 200);
    const lost = racers.filter((r) => r.status === 409);

    check("O1 EXACTLY ONE cancellation succeeded",
        won.length === 1,
        JSON.stringify(racers.map((r) => r.status)));

    check("O2 the other observed CANCELLED and answered 409",
        lost.length === 1 &&
        lost[0].json.error === "WITHDRAWAL_NOT_RESERVED");

    const carolAfter = await walletOf(carol.id);

    check("O3 the balance reversed exactly ONCE",
        big(carolAfter.available_balance) -
            big(carolBefore.available_balance) ===
            big(7 * ONE_USDT));

    check("O4 conservation held across the race",
        big(carolAfter.available_balance) +
            big(carolAfter.locked_balance) === big(START));

    // ---- five at once ----
    const dave = await makeUser();

    const wDave = await reserve(dave, 3 * ONE_USDT);

    const fiveWay = await Promise.all(
        [1, 2, 3, 4, 5].map(() =>
            cancel(dave, wDave.withdrawalId)));

    check("O5 five simultaneous cancellations produce exactly one " +
        "200",
        fiveWay.filter((r) => r.status === 200).length === 1,
        JSON.stringify(fiveWay.map((r) => r.status)));

    check("O6 and exactly one reversal",
        String((await walletOf(dave.id)).available_balance) ===
            String(START) &&
        String((await walletOf(dave.id)).locked_balance) === "0");

    // ---- V: cancel racing a NEW reservation ----
    const erin = await makeUser();

    const wErin = await reserve(erin, 4 * ONE_USDT);

    keySeq += 1;

    const [cancelled2, newReservation] = await Promise.all([
        cancel(erin, wErin.withdrawalId),
        request("POST", "/api/payments/withdrawals", {
            amount: 6 * ONE_USDT,
            idempotencyKey: `race_${Date.now()}`
        }, erin.token)
    ]);

    const erinWallet = await walletOf(erin.id);

    check("V1 a cancellation racing a new reservation is " +
        "serialised - both succeed",
        cancelled2.status === 200 && newReservation.status === 201,
        JSON.stringify([cancelled2.status, newReservation.status]));

    check("V2 the wallet reflects exactly one of each",
        String(erinWallet.locked_balance) ===
            String(6 * ONE_USDT) &&
        String(erinWallet.available_balance) ===
            String(START - 6 * ONE_USDT),
        JSON.stringify(erinWallet));

    check("V3 conservation held",
        big(erinWallet.available_balance) +
            big(erinWallet.locked_balance) === big(START));

    // ========================================================
    section("CC. the cancellation contract, pinned");
    // ========================================================
    //
    // CP180.5a. Everything below already worked; what was missing
    // was a statement of WHAT it answers, in a form a replacement
    // path has to reproduce exactly.
    //
    // ---- WHY THIS SECTION EXISTS ----
    // CP180.5 established that redirecting this route at
    // transitionWithdrawal would change four behaviours, and that
    // one of them fails SILENTLY: the settlement service reports a
    // repeated cancellation as { success: true, moved: false },
    // which this route's `if (!outcome.success)` branch would let
    // through as a 200 claiming a cancellation that did not
    // happen - on the one endpoint that returns a player's money.
    //
    // M1 and O2 below already forbid that. This section adds the
    // three refusals nothing pinned - wallet missing, locked below
    // the amount, and a non-RESERVED state that is not already
    // CANCELLED - plus the reconciliation checks the suite never
    // made. Together they are the contract CP180.5b must map onto
    // before CP180.5c moves anything.
    //
    // ---- WHAT IS DELIBERATELY NOT REPEATED HERE ----
    // The normal cancellation (A1-G1), the repeat (M1, N1, N2) and
    // the race (O1-O4) are already exact. Re-asserting them would
    // be duplication, and a second copy of a contract is a second
    // contract. Only their two genuine gaps are added: CC1
    // (reconciliation after a normal cancel) and CC9 (released_at
    // survives the losing racer).

    const { reconcileWallets } =
        await import("../wallet/LedgerReconciliation.js");

    /**
     * The discrepancy set for one user, as the reconciler sees it.
     *
     * Compared BEFORE and AFTER a refusal rather than asserted
     * empty. Two of the fixtures below are deliberately corrupt -
     * a wallet that does not exist, and a locked balance smaller
     * than the withdrawal holding it - so a global "clean" claim
     * would be false by construction. What must be true is that
     * the REFUSAL introduced nothing new, and that is the stronger
     * statement anyway.
     */
    const driftFor = async (userId) =>
        JSON.stringify((await reconcileWallets()).discrepancies
            .filter((d) => d.userId === userId)
            .map((d) => d.code)
            .sort());

    // ---- CC1: the gap in A1-G1 ----
    {
        const user = await makeUser();
        const w = await reserve(user, 6 * ONE_USDT);

        const done = await cancel(user, w.withdrawalId);

        check("CC1 a normal cancellation leaves the wallet "
            + "reconciling against its own ledger",
            done.status === 200 &&
            await driftFor(user.id) === "[]",
            `${done.status} ${await driftFor(user.id)}`);
    }

    // ========================================================
    // CC2-CC4: THE WALLET IS GONE
    // ========================================================
    //
    // The real database condition, not a stubbed error: a user
    // with a withdrawal and no wallet row. reserveWithdrawal
    // cannot produce it - it refuses WALLET_NOT_FOUND at
    // reservation - so the row is INSERTed directly, which is the
    // only way this state arises and therefore the only honest
    // fixture for it.
    {
        seq += 1;

        const tag = `wc_nowallet_${seq}_${Date.now()}`;

        const created = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [tag, `${tag}@test.invalid`]);

        const orphanId = created.rows[0].id;

        const orphan = {
            id: orphanId,
            token: AuthService._signAccessToken({
                id: orphanId, username: tag })
        };

        keySeq += 1;

        const inserted = await db.query(
            `INSERT INTO withdrawals
                 (user_id, amount, currency, status, idempotency_key)
             VALUES ($1, $2, 'USDT', 'RESERVED', $3)
             RETURNING id`,
            [orphanId, 5 * ONE_USDT,
                `cc_nowallet_${keySeq}_${Date.now()}`]);

        const orphanWithdrawal = inserted.rows[0].id;

        check("CC2 the fixture is real - a RESERVED withdrawal "
            + "whose owner has no wallet row",
            (await rowOf(orphanWithdrawal)).status === "RESERVED" &&
            await num(
                `SELECT COUNT(*)::int AS n FROM wallets
                 WHERE user_id = $1`, [orphanId]) === 0);

        const refused = await cancel(orphan, orphanWithdrawal);

        check("CC3 a missing wallet is 404 WALLET_NOT_FOUND",
            refused.status === 404 &&
            refused.json.error === "WALLET_NOT_FOUND" &&
            refused.json.success === false,
            JSON.stringify(refused));

        check("CC4 and the withdrawal is untouched - no partial "
            + "mutation, no stamp",
            (await rowOf(orphanWithdrawal)).status === "RESERVED" &&
            (await rowOf(orphanWithdrawal)).released_at === null &&
            await num(
                `SELECT COUNT(*)::int AS n FROM wallets
                 WHERE user_id = $1`, [orphanId]) === 0);
    }

    // ========================================================
    // CC5-CC6: LOCKED IS BELOW THE AMOUNT
    // ========================================================
    //
    // Reserved legitimately, then the wallet is corrupted
    // directly. This cannot happen through any service - the
    // reservation put the amount there - so the fixture reaches
    // past the API on purpose, to exercise the solvency guard
    // that exists precisely for the case where the logic above it
    // is ever wrong.
    {
        const user = await makeUser();
        const w = await reserve(user, 9 * ONE_USDT);

        await db.query(
            `UPDATE wallets SET locked_balance = $2
             WHERE user_id = $1`,
            [user.id, 9 * ONE_USDT - 1]);

        const before = await walletOf(user.id);
        const driftBefore = await driftFor(user.id);

        const refused = await cancel(user, w.withdrawalId);

        const after = await walletOf(user.id);

        check("CC5 locked below the amount is 409 "
            + "INSUFFICIENT_LOCKED_FUNDS",
            refused.status === 409 &&
            refused.json.error === "INSUFFICIENT_LOCKED_FUNDS" &&
            refused.json.success === false,
            JSON.stringify(refused));

        check("CC6 the withdrawal stays RESERVED and NOTHING "
            + "moved - available, locked and the ledger",
            (await rowOf(w.withdrawalId)).status === "RESERVED" &&
            (await rowOf(w.withdrawalId)).released_at === null &&
            big(after.available_balance) ===
                big(before.available_balance) &&
            big(after.locked_balance) ===
                big(before.locked_balance) &&
            await num(
                `SELECT COUNT(*)::int AS n FROM wallet_transactions
                 WHERE user_id = $1`, [user.id]) === 0,
            `${before.available_balance}/${before.locked_balance} `
            + `-> ${after.available_balance}/`
            + `${after.locked_balance}`);

        check("CC7 and the refusal introduced no NEW drift - the "
            + "fixture's own corruption is all that is reported",
            await driftFor(user.id) === driftBefore,
            `${driftBefore} -> ${await driftFor(user.id)}`);

        // Left corrupt deliberately would poison R4-R6 below, so
        // the fixture is put back the way the reservation made it.
        await db.query(
            `UPDATE wallets SET locked_balance = $2
             WHERE user_id = $1`, [user.id, 9 * ONE_USDT]);
    }

    // ========================================================
    // CC8: A NON-RESERVED STATE THAT IS NOT CANCELLED
    // ========================================================
    //
    // M1 already pins the CANCELLED case. This is the other half:
    // a withdrawal the payout path has claimed. The state is
    // reached through the real state machine rather than an
    // UPDATE, so the fixture is a legitimate SUBMITTED row and not
    // a hand-written one.
    {
        const { transitionWithdrawal } = await import(
            "../wallet/WithdrawalSettlementService.js");

        const user = await makeUser();
        const w = await reserve(user, 4 * ONE_USDT);

        await transitionWithdrawal({
            withdrawalId: w.withdrawalId, to: "SUBMITTING" });

        await transitionWithdrawal({
            withdrawalId: w.withdrawalId, to: "SUBMITTED" });

        const before = await walletOf(user.id);

        const refused = await cancel(user, w.withdrawalId);

        const after = await walletOf(user.id);

        check("CC8 a SUBMITTED withdrawal is 409 "
            + "WITHDRAWAL_NOT_RESERVED - cancellation is only "
            + "reachable from RESERVED",
            refused.status === 409 &&
            refused.json.error === "WITHDRAWAL_NOT_RESERVED" &&
            refused.json.success === false,
            JSON.stringify(refused));

        check("CC8b the state is unchanged and no money moved",
            (await rowOf(w.withdrawalId)).status === "SUBMITTED" &&
            (await rowOf(w.withdrawalId)).released_at === null &&
            big(after.available_balance) ===
                big(before.available_balance) &&
            big(after.locked_balance) ===
                big(before.locked_balance) &&
            await num(
                `SELECT COUNT(*)::int AS n FROM wallet_transactions
                 WHERE user_id = $1`, [user.id]) === 0);

        // ---- THE FIXTURE CLEARS UP AFTER ITSELF ----
        //
        // R2 below asserts NO withdrawal is in a state other than
        // RESERVED or CANCELLED, and R6 derives locked_balance
        // from RESERVED withdrawals alone. A SUBMITTED row left
        // lying here would fail both - correctly, because this
        // suite's subject is cancellation and a payout-path row is
        // not part of it.
        //
        // Removed rather than transitioned: SUBMITTED has no way
        // back to RESERVED (by design), and driving it to FAILED
        // would leave a FAILED row that R2 rejects just as firmly.
        // The wallet is put back to what the reservation made it,
        // so R4-R6 see exactly the state they were written for.
        //
        // Weakening R2 or R6 to accommodate a fixture would be the
        // wrong way round: they are the accounting sweep, and this
        // is a fixture.
        await db.query(
            `DELETE FROM withdrawals WHERE id = $1`,
            [w.withdrawalId]);

        await db.query(
            `UPDATE wallets
             SET available_balance = available_balance + $2,
                 locked_balance = locked_balance - $2
             WHERE user_id = $1`,
            [user.id, 4 * ONE_USDT]);

        check("CC8c the fixture left no residue for the sweeps "
            + "below - no stray state, and the wallet is whole",
            await num(
                `SELECT COUNT(*)::int AS n FROM withdrawals
                 WHERE user_id = $1`, [user.id]) === 0 &&
            big((await walletOf(user.id)).available_balance) ===
                big(START) &&
            big((await walletOf(user.id)).locked_balance) === 0n,
            JSON.stringify(await walletOf(user.id)));
    }

    // ---- CC9: the gap in O1-O4 ----
    //
    // O3 proves the balance reversed once. This proves the LOSER
    // wrote nothing: a second cancellation that re-stamped
    // released_at would be invisible to a balance check and would
    // falsify the audit record of when the money went back.
    {
        const user = await makeUser();
        const w = await reserve(user, 3 * ONE_USDT);

        const racers = await Promise.all([
            cancel(user, w.withdrawalId),
            cancel(user, w.withdrawalId)
        ]);

        const stamp = String((await rowOf(w.withdrawalId))
            .released_at);

        await new Promise((resolve) => setTimeout(resolve, 5));

        const late = await cancel(user, w.withdrawalId);

        check("CC9 the losing racer and a later repeat leave "
            + "released_at exactly as the winner stamped it",
            racers.filter((r) => r.status === 200).length === 1 &&
            racers.filter((r) => r.status === 409).length === 1 &&
            late.status === 409 &&
            String((await rowOf(w.withdrawalId)).released_at) ===
                stamp,
            `${stamp} -> `
            + `${String((await rowOf(w.withdrawalId)).released_at)}`);

        check("CC10 and the wallet reconciles after the race",
            await driftFor(user.id) === "[]",
            await driftFor(user.id));
    }

    // ========================================================
    // CC11: THE CONTRACT, AS ONE STATEMENT
    // ========================================================
    //
    // The five outcomes this endpoint has, asserted together so
    // the replacement path has a single place to be measured
    // against. Every value here is the CURRENT live behaviour -
    // this table describes the route, it does not propose one.
    //
    // A no-op MUST NOT be a success. That is the line
    // CP180.5b/5c must not cross.
    const CANCEL_CONTRACT = Object.freeze({
        CANCEL_SUCCESS: { status: 200, error: null, moved: true },
        CANCEL_ALREADY_CANCELLED: {
            status: 409, error: "WITHDRAWAL_NOT_RESERVED",
            moved: false },
        CANCEL_NON_RESERVED: {
            status: 409, error: "WITHDRAWAL_NOT_RESERVED",
            moved: false },
        CANCEL_WALLET_MISSING: {
            status: 404, error: "WALLET_NOT_FOUND", moved: false },
        CANCEL_INSUFFICIENT_LOCKED: {
            status: 409, error: "INSUFFICIENT_LOCKED_FUNDS",
            moved: false }
    });

    {
        const user = await makeUser();
        const w = await reserve(user, 2 * ONE_USDT);

        const ok = await cancel(user, w.withdrawalId);
        const repeat = await cancel(user, w.withdrawalId);

        check("CC11 the live contract is exactly the five "
            + "outcomes, and only ONE of them is a success",
            ok.status === CANCEL_CONTRACT.CANCEL_SUCCESS.status &&
            ok.json.success === true &&
            repeat.status ===
                CANCEL_CONTRACT.CANCEL_ALREADY_CANCELLED.status &&
            repeat.json.error ===
                CANCEL_CONTRACT.CANCEL_ALREADY_CANCELLED.error &&
            repeat.json.success === false &&
            Object.values(CANCEL_CONTRACT)
                .filter((c) => c.moved === true).length === 1,
            JSON.stringify({ ok: ok.status, repeat: repeat.status }));

        check("CC12 and no refusal in that table is a 2xx - a "
            + "cancellation that did not happen can never be "
            + "reported as one",
            Object.values(CANCEL_CONTRACT)
                .filter((c) => c.moved === false)
                .every((c) => c.status >= 400 && c.error !== null),
            JSON.stringify(CANCEL_CONTRACT));
    }

    // ========================================================
    section("BB. the canonical path speaks the same contract");
    // ========================================================
    //
    // CP180.5b. CC above pins what the LIVE route answers. This
    // pins that the canonical path - transitionWithdrawal ->
    // WalletService.releaseLockedWithdrawal - produces the same
    // vocabulary through the adapter, so CP180.5c can switch the
    // caller and change nothing a client can observe.
    //
    // ---- THE ROUTE IS NOT REDIRECTED ----
    // Every call below goes to the adapter directly. The live
    // endpoint still calls releaseWithdrawal, CC1-CC12 still
    // exercise it, and both remain green side by side. That is
    // the point of doing this in two checkpoints.
    //
    // ---- WHY THESE ASSERT CODES, NOT STATUSES ----
    // The adapter returns a reason; the route owns the status
    // table. BB9 closes that gap by asserting the route maps each
    // of these five codes to the status CC proved, so the pair
    // together cover the end-to-end contract without moving it.

    const { cancelWithdrawalForOwner, CANCEL_ERROR } =
        await import("../wallet/WithdrawalCancellationAdapter.js");

    // ---- B1: the success case ----
    {
        const user = await makeUser();
        const w = await reserve(user, 6 * ONE_USDT);

        const before = await walletOf(user.id);

        const done = await cancelWithdrawalForOwner({
            withdrawalId: w.withdrawalId, ownerId: user.id });

        const after = await walletOf(user.id);
        const row = await rowOf(w.withdrawalId);

        check("BB1 the canonical path cancels - CANCELLED, funds "
            + "back, no ledger row",
            done.success === true &&
            row.status === "CANCELLED" &&
            row.released_at !== null &&
            big(after.available_balance) ===
                big(before.available_balance) + big(6 * ONE_USDT) &&
            big(after.locked_balance) ===
                big(before.locked_balance) - big(6 * ONE_USDT) &&
            await num(
                `SELECT COUNT(*)::int AS n FROM wallet_transactions
                 WHERE user_id = $1`, [user.id]) === 0,
            JSON.stringify({ done: done.success,
                status: row.status }));

        check("BB1b and it reconciles",
            await driftFor(user.id) === "[]",
            await driftFor(user.id));
    }

    // ---- B5: the repeat. The one that used to be a 200. ----
    {
        const user = await makeUser();
        const w = await reserve(user, 5 * ONE_USDT);

        await cancelWithdrawalForOwner({
            withdrawalId: w.withdrawalId, ownerId: user.id });

        const after = await walletOf(user.id);
        const stamp = String((await rowOf(w.withdrawalId))
            .released_at);

        const repeat = await cancelWithdrawalForOwner({
            withdrawalId: w.withdrawalId, ownerId: user.id });

        check("BB5 a repeat is a REFUSAL, never a success - "
            + "moved:false can no longer reach the client as 200",
            repeat.success === false &&
            repeat.reason === CANCEL_ERROR.WITHDRAWAL_NOT_RESERVED &&
            repeat.withdrawal === undefined,
            JSON.stringify(repeat));

        check("BB5b nothing moved a second time, and released_at "
            + "still belongs to the first cancellation",
            JSON.stringify(await walletOf(user.id)) ===
                JSON.stringify(after) &&
            String((await rowOf(w.withdrawalId)).released_at) ===
                stamp,
            `${stamp} -> `
            + `${String((await rowOf(w.withdrawalId)).released_at)}`);
    }

    // ---- B2: wallet missing ----
    {
        seq += 1;

        const tag = `bb_nowallet_${seq}_${Date.now()}`;

        const created = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [tag, `${tag}@test.invalid`]);

        const orphanId = created.rows[0].id;

        keySeq += 1;

        const inserted = await db.query(
            `INSERT INTO withdrawals
                 (user_id, amount, currency, status, idempotency_key)
             VALUES ($1, $2, 'USDT', 'RESERVED', $3)
             RETURNING id`,
            [orphanId, 5 * ONE_USDT,
                `bb_nowallet_${keySeq}_${Date.now()}`]);

        const refused = await cancelWithdrawalForOwner({
            withdrawalId: inserted.rows[0].id, ownerId: orphanId });

        check("BB2 a missing wallet is WALLET_NOT_FOUND - the code "
            + "CP180.5b added, not a message match",
            refused.success === false &&
            refused.reason === CANCEL_ERROR.WALLET_NOT_FOUND,
            JSON.stringify(refused));

        check("BB2b and the withdrawal is untouched",
            (await rowOf(inserted.rows[0].id)).status === "RESERVED" &&
            (await rowOf(inserted.rows[0].id)).released_at === null &&
            await num(
                `SELECT COUNT(*)::int AS n FROM wallets
                 WHERE user_id = $1`, [orphanId]) === 0);
    }

    // ---- B3: locked below the amount ----
    {
        const user = await makeUser();
        const w = await reserve(user, 9 * ONE_USDT);

        await db.query(
            `UPDATE wallets SET locked_balance = $2
             WHERE user_id = $1`,
            [user.id, 9 * ONE_USDT - 1]);

        const before = await walletOf(user.id);
        const driftBefore = await driftFor(user.id);

        const refused = await cancelWithdrawalForOwner({
            withdrawalId: w.withdrawalId, ownerId: user.id });

        check("BB3 locked below the amount is "
            + "INSUFFICIENT_LOCKED_FUNDS",
            refused.success === false &&
            refused.reason ===
                CANCEL_ERROR.INSUFFICIENT_LOCKED_FUNDS,
            JSON.stringify(refused));

        check("BB3b the transaction rolled back whole - RESERVED, "
            + "unstamped, wallet and ledger untouched",
            (await rowOf(w.withdrawalId)).status === "RESERVED" &&
            (await rowOf(w.withdrawalId)).released_at === null &&
            JSON.stringify(await walletOf(user.id)) ===
                JSON.stringify(before) &&
            await num(
                `SELECT COUNT(*)::int AS n FROM wallet_transactions
                 WHERE user_id = $1`, [user.id]) === 0);

        check("BB3c and the refusal added no new drift",
            await driftFor(user.id) === driftBefore);

        await db.query(
            `UPDATE wallets SET locked_balance = $2
             WHERE user_id = $1`, [user.id, 9 * ONE_USDT]);
    }

    // ---- B4: a non-RESERVED state ----
    {
        const { transitionWithdrawal } = await import(
            "../wallet/WithdrawalSettlementService.js");

        const user = await makeUser();
        const w = await reserve(user, 4 * ONE_USDT);

        await transitionWithdrawal({
            withdrawalId: w.withdrawalId, to: "SUBMITTING" });

        await transitionWithdrawal({
            withdrawalId: w.withdrawalId, to: "SUBMITTED" });

        const before = await walletOf(user.id);

        const refused = await cancelWithdrawalForOwner({
            withdrawalId: w.withdrawalId, ownerId: user.id });

        check("BB4 a SUBMITTED withdrawal is "
            + "WITHDRAWAL_NOT_RESERVED",
            refused.success === false &&
            refused.reason === CANCEL_ERROR.WITHDRAWAL_NOT_RESERVED,
            JSON.stringify(refused));

        check("BB4b state and wallet unchanged",
            (await rowOf(w.withdrawalId)).status === "SUBMITTED" &&
            JSON.stringify(await walletOf(user.id)) ===
                JSON.stringify(before));

        // Same reasoning as CC8c: R2 and R6 below do not admit a
        // payout-path row, and a fixture must not rewrite the
        // sweep it runs under.
        await db.query(
            `DELETE FROM withdrawals WHERE id = $1`,
            [w.withdrawalId]);

        await db.query(
            `UPDATE wallets
             SET available_balance = available_balance + $2,
                 locked_balance = locked_balance - $2
             WHERE user_id = $1`, [user.id, 4 * ONE_USDT]);
    }

    // ---- ownership and unknown id, through the adapter ----
    {
        const owner = await makeUser();
        const stranger = await makeUser();
        const w = await reserve(owner, 3 * ONE_USDT);

        const before = await walletOf(owner.id);

        const wrongOwner = await cancelWithdrawalForOwner({
            withdrawalId: w.withdrawalId, ownerId: stranger.id });

        check("BB6 a stranger is NOT_WITHDRAWAL_OWNER, and moves "
            + "nothing",
            wrongOwner.success === false &&
            wrongOwner.reason === CANCEL_ERROR.NOT_WITHDRAWAL_OWNER &&
            JSON.stringify(await walletOf(owner.id)) ===
                JSON.stringify(before) &&
            (await rowOf(w.withdrawalId)).status === "RESERVED");

        const unknown = await cancelWithdrawalForOwner({
            withdrawalId: "99999999-9999-4999-8999-999999999999",
            ownerId: owner.id });

        check("BB6b an unknown id is WITHDRAWAL_NOT_FOUND",
            unknown.success === false &&
            unknown.reason === CANCEL_ERROR.WITHDRAWAL_NOT_FOUND);

        // Tidy: leave it CANCELLED so R2/R3/R6 see a settled row.
        await cancelWithdrawalForOwner({
            withdrawalId: w.withdrawalId, ownerId: owner.id });
    }

    // ---- B7: the race, through the canonical path ----
    {
        const user = await makeUser();
        const w = await reserve(user, 7 * ONE_USDT);

        const before = await walletOf(user.id);

        const racers = await Promise.all([
            cancelWithdrawalForOwner({
                withdrawalId: w.withdrawalId, ownerId: user.id }),
            cancelWithdrawalForOwner({
                withdrawalId: w.withdrawalId, ownerId: user.id })
        ]);

        const after = await walletOf(user.id);

        check("BB7 exactly ONE succeeded and exactly one refused",
            racers.filter((r) => r.success === true).length === 1 &&
            racers.filter((r) => r.success === false).length === 1 &&
            racers.filter((r) => r.success === false)[0].reason ===
                CANCEL_ERROR.WITHDRAWAL_NOT_RESERVED,
            JSON.stringify(racers.map((r) =>
                r.success ? "ok" : r.reason)));

        check("BB7b the funds came back exactly once",
            big(after.available_balance) ===
                big(before.available_balance) + big(7 * ONE_USDT) &&
            big(after.locked_balance) ===
                big(before.locked_balance) - big(7 * ONE_USDT) &&
            big(after.locked_balance) >= 0n,
            `${before.available_balance}/${before.locked_balance} `
            + `-> ${after.available_balance}/`
            + `${after.locked_balance}`);

        check("BB7c no ledger row, final state CANCELLED, clean",
            await num(
                `SELECT COUNT(*)::int AS n FROM wallet_transactions
                 WHERE user_id = $1`, [user.id]) === 0 &&
            (await rowOf(w.withdrawalId)).status === "CANCELLED" &&
            await driftFor(user.id) === "[]");
    }

    // ---- B9: the route's status table covers every code ----
    //
    // The adapter returns names; the route turns them into
    // statuses. This asserts the existing table already handles
    // all five, at the values CC proved - so CP180.5c is a
    // one-line change of callee and not a change of contract.
    {
        const routeSource = read("server/routes/withdrawals.routes.js")
            .replace(/\/\*[\s\S]*?\*\//g, "\n")
            .split("\n")
            .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
            .join("\n");

        const cancelHandler = routeSource.slice(
            routeSource.indexOf('"/withdrawals/:id/cancel"'));

        // ---- BB9 CORRECTED BY CP180.5c.2 ----
        //
        // The route maps its reasons two ways, and the first
        // version of this assertion only modelled one of them.
        //
        // Five codes are NAMED in the status ladder. The sixth -
        // INVALID_WITHDRAWAL_ID, added by CP180.5c.1 - is handled
        // by the ladder's trailing `: 400`, so the string never
        // appears in the route at all. That is not a gap: K1
        // proves live that a malformed id answers 400 with exactly
        // that code.
        //
        // BB9 failed on its count guard, 6 === 5, while its detail
        // printed the filter over the NAMED codes - which was
        // empty, because all five still matched. `[]` was the
        // assertion reporting the wrong half of itself.
        //
        // Both kinds of mapping are now modelled explicitly, and
        // the detail names whichever half failed.
        const MAPPED = [
            ["NOT_WITHDRAWAL_OWNER", "403"],
            ["WITHDRAWAL_NOT_FOUND", "404"],
            ["WALLET_NOT_FOUND", "404"],
            ["WITHDRAWAL_NOT_RESERVED", "409"],
            ["INSUFFICIENT_LOCKED_FUNDS", "409"]
        ];

        // Codes the ladder answers through its default rather than
        // by name. The status is still pinned - to the default's
        // literal - so changing 400 to anything else fails here.
        const DEFAULTED = [
            ["INVALID_WITHDRAWAL_ID", "400"]
        ];

        const unmapped = MAPPED.filter(([code, status]) =>
            !new RegExp(`${code}[\\s\\S]{0,80}\\? ${status}`)
                .test(cancelHandler));

        const ladderDefault = /:\s*400;/.test(cancelHandler);

        const defaulted = DEFAULTED.filter(([code]) =>
            new RegExp(code).test(cancelHandler));

        const covered = MAPPED.length + DEFAULTED.length;

        check("BB9 the live route maps every code the adapter can "
            + "return - five by name, one by the ladder default",
            unmapped.length === 0 &&
            ladderDefault === true &&
            defaulted.length === 0 &&
            Object.keys(CANCEL_ERROR).length === covered,
            JSON.stringify({
                unmappedByName: unmapped.map(([c]) => c),
                ladderDefaultPresent: ladderDefault,
                unexpectedlyNamed: defaulted.map(([c]) => c),
                codes: Object.keys(CANCEL_ERROR).length,
                covered
            }));

        // ---- BB9c: NON-VACUITY ----
        //
        // BB9 must still fail if a mapping is removed, a status is
        // changed, the default disappears, or the adapter grows a
        // reason the route has not been taught. Each is exercised
        // against a mutated copy of the handler rather than
        // trusted.
        {
            const withoutOwner = cancelHandler
                .replace(/NOT_WITHDRAWAL_OWNER/g, "SOMETHING_ELSE");

            const wrongStatus = cancelHandler
                .replace(/\? 403/, "? 418");

            const noDefault = cancelHandler.replace(/:\s*400;/, ": 0;");

            check("BB9c the check would catch a removed mapping, a "
                + "changed status, a missing default, or a new "
                + "adapter code",
                MAPPED.some(([code, status]) =>
                    !new RegExp(`${code}[\\s\\S]{0,80}\\? ${status}`)
                        .test(withoutOwner)) &&
                MAPPED.some(([code, status]) =>
                    !new RegExp(`${code}[\\s\\S]{0,80}\\? ${status}`)
                        .test(wrongStatus)) &&
                /:\s*400;/.test(noDefault) === false &&
                (Object.keys(CANCEL_ERROR).length + 1) !== covered,
                "BB9 would pass against a broken route");
        }

        // ---- BB9b INVERTED BY CP180.5c ----
        //
        // This asserted the route was NOT yet redirected, which
        // was the correct claim while CP180.5b built the adapter
        // beside the live path. CP180.5c is the act that changes
        // it, so the guard turns around: the route must now reach
        // the adapter and must no longer call the legacy
        // implementation.
        //
        // Both halves, because either alone would pass a
        // half-migration - an import added and never used, or the
        // legacy call deleted with nothing put in its place.
        check("BB9b the route IS redirected - it reaches the "
            + "adapter and no longer calls the legacy path",
            /cancelWithdrawalForOwner/.test(cancelHandler) &&
            /from "\.\.\/wallet\/WithdrawalCancellationAdapter\.js"/
                .test(routeSource) &&
            !/await releaseWithdrawal\(/.test(routeSource),
            "CP180.5c redirects; CP180.5d removes the duplicate");
    }

    // ========================================================
    section("CP180.5c - live route uses canonical cancellation "
        + "adapter");
    // ========================================================
    //
    // CC pinned what the LIVE route answered while it called the
    // legacy implementation. BB pinned that the canonical path
    // produced the same vocabulary. This section is the join:
    // every assertion below goes over real HTTP, through the
    // redirected route, into the adapter, into
    // transitionWithdrawal, into
    // WalletService.releaseLockedWithdrawal, against the scratch
    // database. Nothing is mocked and nothing is stubbed.
    //
    // If CC and this section both pass, the contract survived the
    // move - which is the only thing CP180.5c claims.

    // ---- C1: the success case, end to end ----
    {
        const user = await makeUser();
        const w = await reserve(user, 6 * ONE_USDT);

        const before = await walletOf(user.id);

        const done = await cancel(user, w.withdrawalId);
        const row = await rowOf(w.withdrawalId);
        const after = await walletOf(user.id);

        check("C1 a normal cancellation over HTTP still answers "
            + "200 with the contracted body",
            done.status === 200 &&
            done.json.success === true &&
            done.json.status === "CANCELLED" &&
            done.json.withdrawalId === w.withdrawalId &&
            done.json.releasedAt !== null &&
            done.json.releasedAt !== undefined,
            JSON.stringify(done.json));

        check("C1b the wallet released exactly once and the row "
            + "is stamped",
            row.status === "CANCELLED" &&
            row.released_at !== null &&
            big(after.available_balance) ===
                big(before.available_balance) + big(6 * ONE_USDT) &&
            big(after.locked_balance) ===
                big(before.locked_balance) - big(6 * ONE_USDT));

        check("C8 reconciliation is clean after the redirected "
            + "cancellation",
            await driftFor(user.id) === "[]",
            await driftFor(user.id));

        check("C9 and no ledger row was written by it",
            await num(
                `SELECT COUNT(*)::int AS n FROM wallet_transactions
                 WHERE user_id = $1`, [user.id]) === 0);
    }

    // ---- C2: wallet missing, over HTTP ----
    {
        seq += 1;

        const tag = `c5c_nowallet_${seq}_${Date.now()}`;

        const created = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [tag, `${tag}@test.invalid`]);

        const orphanId = created.rows[0].id;

        const orphan = {
            id: orphanId,
            token: AuthService._signAccessToken({
                id: orphanId, username: tag })
        };

        keySeq += 1;

        const inserted = await db.query(
            `INSERT INTO withdrawals
                 (user_id, amount, currency, status, idempotency_key)
             VALUES ($1, $2, 'USDT', 'RESERVED', $3)
             RETURNING id`,
            [orphanId, 5 * ONE_USDT,
                `c5c_nowallet_${keySeq}_${Date.now()}`]);

        const refused = await cancel(orphan, inserted.rows[0].id);

        check("C2 a missing wallet is still 404 WALLET_NOT_FOUND "
            + "through the redirected route",
            refused.status === 404 &&
            refused.json.error === "WALLET_NOT_FOUND" &&
            refused.json.success === false,
            JSON.stringify(refused));

        check("C2b and nothing was mutated",
            (await rowOf(inserted.rows[0].id)).status ===
                "RESERVED" &&
            (await rowOf(inserted.rows[0].id)).released_at === null);
    }

    // ---- C3: locked below the amount, over HTTP ----
    {
        const user = await makeUser();
        const w = await reserve(user, 9 * ONE_USDT);

        await db.query(
            `UPDATE wallets SET locked_balance = $2
             WHERE user_id = $1`,
            [user.id, 9 * ONE_USDT - 1]);

        const before = await walletOf(user.id);

        const refused = await cancel(user, w.withdrawalId);

        check("C3 insufficient locked is still 409 "
            + "INSUFFICIENT_LOCKED_FUNDS",
            refused.status === 409 &&
            refused.json.error === "INSUFFICIENT_LOCKED_FUNDS" &&
            refused.json.success === false,
            JSON.stringify(refused));

        check("C3b the withdrawal stays RESERVED and the wallet "
            + "is untouched",
            (await rowOf(w.withdrawalId)).status === "RESERVED" &&
            (await rowOf(w.withdrawalId)).released_at === null &&
            JSON.stringify(await walletOf(user.id)) ===
                JSON.stringify(before) &&
            await num(
                `SELECT COUNT(*)::int AS n FROM wallet_transactions
                 WHERE user_id = $1`, [user.id]) === 0);

        await db.query(
            `UPDATE wallets SET locked_balance = $2
             WHERE user_id = $1`, [user.id, 9 * ONE_USDT]);
    }

    // ---- C4: a non-RESERVED state, over HTTP ----
    {
        const { transitionWithdrawal } = await import(
            "../wallet/WithdrawalSettlementService.js");

        const user = await makeUser();
        const w = await reserve(user, 4 * ONE_USDT);

        await transitionWithdrawal({
            withdrawalId: w.withdrawalId, to: "SUBMITTING" });

        await transitionWithdrawal({
            withdrawalId: w.withdrawalId, to: "SUBMITTED" });

        const before = await walletOf(user.id);

        const refused = await cancel(user, w.withdrawalId);

        check("C4 a SUBMITTED withdrawal is still 409 "
            + "WITHDRAWAL_NOT_RESERVED",
            refused.status === 409 &&
            refused.json.error === "WITHDRAWAL_NOT_RESERVED" &&
            refused.json.success === false,
            JSON.stringify(refused));

        check("C4b state and wallet unchanged",
            (await rowOf(w.withdrawalId)).status === "SUBMITTED" &&
            JSON.stringify(await walletOf(user.id)) ===
                JSON.stringify(before));

        // Same reasoning as CC8c and BB4: R2 and R6 below do not
        // admit a payout-path row.
        await db.query(
            `DELETE FROM withdrawals WHERE id = $1`,
            [w.withdrawalId]);

        await db.query(
            `UPDATE wallets
             SET available_balance = available_balance + $2,
                 locked_balance = locked_balance - $2
             WHERE user_id = $1`, [user.id, 4 * ONE_USDT]);
    }

    // ---- C5/C6: the repeat. The silent-200 candidate. ----
    {
        const user = await makeUser();
        const w = await reserve(user, 5 * ONE_USDT);

        const first = await cancel(user, w.withdrawalId);

        const afterFirst = await walletOf(user.id);
        const stamp = String((await rowOf(w.withdrawalId))
            .released_at);

        const repeat = await cancel(user, w.withdrawalId);

        check("C5 an already-CANCELLED withdrawal is still 409 "
            + "WITHDRAWAL_NOT_RESERVED - moved:false never became "
            + "a 200",
            first.status === 200 &&
            repeat.status === 409 &&
            repeat.json.error === "WITHDRAWAL_NOT_RESERVED" &&
            repeat.json.success === false,
            JSON.stringify(repeat));

        check("C6 the repeat changed no balance a second time, "
            + "and released_at still belongs to the first",
            JSON.stringify(await walletOf(user.id)) ===
                JSON.stringify(afterFirst) &&
            String((await rowOf(w.withdrawalId)).released_at) ===
                stamp,
            `${stamp} -> `
            + `${String((await rowOf(w.withdrawalId)).released_at)}`);
    }

    // ---- C7: ownership and not-found, over HTTP ----
    {
        const owner = await makeUser();
        const stranger = await makeUser();
        const w = await reserve(owner, 3 * ONE_USDT);

        const before = await walletOf(owner.id);

        const wrong = await cancel(stranger, w.withdrawalId);

        check("C7 a stranger is still 403 NOT_WITHDRAWAL_OWNER, "
            + "and moves nothing",
            wrong.status === 403 &&
            wrong.json.error === "NOT_WITHDRAWAL_OWNER" &&
            JSON.stringify(await walletOf(owner.id)) ===
                JSON.stringify(before) &&
            (await rowOf(w.withdrawalId)).status === "RESERVED",
            JSON.stringify(wrong));

        const unknown = await cancel(owner,
            "99999999-9999-4999-8999-999999999999");

        check("C7b an unknown id is still 404 "
            + "WITHDRAWAL_NOT_FOUND",
            unknown.status === 404 &&
            unknown.json.error === "WITHDRAWAL_NOT_FOUND",
            JSON.stringify(unknown));

        const anonymous = await cancel(null, w.withdrawalId);

        check("C7c an unauthenticated request is still 401 - the "
            + "redirect did not move authentication",
            anonymous.status === 401);

        await cancel(owner, w.withdrawalId);
    }

    // ---- C10: the route source ----
    {
        const routeRaw = read("server/routes/withdrawals.routes.js");

        const routeSrc = routeRaw
            .replace(/\/\*[\s\S]*?\*\//g, "\n")
            .split("\n")
            .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
            .join("\n");

        check("C10 the route no longer invokes releaseWithdrawal",
            !/await releaseWithdrawal\(/.test(routeSrc) &&
            !/releaseWithdrawal,/.test(routeSrc),
            "the legacy call and its import are both gone");

        check("C10b and it references the canonical adapter",
            /cancelWithdrawalForOwner/.test(routeSrc) &&
            /from "\.\.\/wallet\/WithdrawalCancellationAdapter\.js"/
                .test(routeSrc));

        check("C10c the handler still implements no cancellation "
            + "logic of its own - no SQL, no arithmetic, no "
            + "WalletService",
            !/INSERT\s+INTO|UPDATE\s+\w+\s+SET|SELECT\s+|FOR\s+UPDATE/i
                .test(routeSrc) &&
            !/available_balance|locked_balance|WalletService/
                .test(routeSrc));

        check("C10d and no raw error text can reach a client",
            !/error\.message\s*\}\)|error:\s*error\.message/
                .test(routeSrc),
            "the catch answers a fixed code; the detail is logged");
    }

    // ========================================================
    // D1-D5: THE LEGACY PATH IS RETIRED, NOT DELETED
    // ========================================================
    //
    // CP180.5d-alt. CP180.5c moved the route; CP180.5d found that
    // deleting releaseWithdrawal would delete WithdrawalRelease
    // section D with it - seven assertions that throw inside the
    // open transaction through the afterBalanceMove seam and prove
    // the rollback leaves nothing behind. The canonical path has
    // no equivalent seam, so the function stays.
    //
    // Staying unused is only safe if it STAYS unused. These pin
    // that: zero production callers, the route on the adapter, and
    // the retirement marker attached to the declaration itself
    // rather than floating somewhere in the file.
    {
        const strip = (source) => source
            .replace(/\/\*[\s\S]*?\*\//g, "\n")
            .split("\n")
            .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
            .join("\n");

        // ---- D1: zero executable production callers ----
        //
        // Walks the production tree, comments stripped, and counts
        // invocations while excluding the declaration itself. Test
        // references are deliberately NOT scanned: the seam in
        // WithdrawalReleaseTest is the reason this function still
        // exists.
        const productionFiles = [];

        const walk = (dir) => {

            let entries;

            try {
                entries = fs.readdirSync(
                    path.join(REPO_ROOT, dir),
                    { withFileTypes: true });
            } catch {
                return;
            }

            for (const entry of entries) {

                const relative = `${dir}/${entry.name}`;

                if (entry.isDirectory()) {

                    if (entry.name === "tests" ||
                        entry.name === "node_modules") {
                        continue;
                    }

                    walk(relative);
                    continue;

                }

                if (/\.(js|mjs)$/.test(entry.name)) {
                    productionFiles.push(relative);
                }

            }

        };

        for (const root of
            ["server", "src", "shared", "scripts", "database"]) {
            walk(root);
        }

        // ---- COUNTING CALLS, NOT THE DECLARATION ----
        //
        // `[^.\w]releaseWithdrawal\s*\(` captures the character
        // BEFORE the name, so match.index lands on that character
        // and a preamble slice ending there stops at "function"
        // with no trailing space - which is why an earlier form of
        // this scanner counted the declaration as its own caller.
        //
        // The declaration is removed from the source first
        // instead. What remains is calls, or nothing.
        const callersOf = (source) => {

            const executable = strip(source).replace(
                /export\s+async\s+function\s+releaseWithdrawal\s*\(/g,
                "");

            return [...executable.matchAll(
                /(^|[^.\w])releaseWithdrawal\s*\(/g)];

        };

        const callers = productionFiles
            .map((file) => [file, callersOf(read(file)).length])
            .filter(([, n]) => n > 0);

        check("D1 NO production file calls releaseWithdrawal - the "
            + "legacy implementation is unreachable from the app",
            callers.length === 0 && productionFiles.length > 50,
            JSON.stringify(callers));

        // ---- D2: non-vacuity ----
        check("D2 that scan would catch a caller returning",
            callersOf(
                "const r = await releaseWithdrawal(u, id);").length
                === 1 &&
            callersOf(
                "export async function releaseWithdrawal(a, b) {}")
                .length === 0,
            "D1 must distinguish a call from the declaration");

        // ---- D3: the declaration is still there ----
        const serviceRaw = read("server/payments/WithdrawalService.js");

        check("D3 the legacy function still EXISTS - retirement is "
            + "not deletion, and section D of WithdrawalReleaseTest "
            + "still needs its afterBalanceMove seam",
            /export async function releaseWithdrawal\(/
                .test(serviceRaw) &&
            /afterBalanceMove/.test(serviceRaw));

        // ---- D4: the marker is attached to the declaration ----
        //
        // Not "the file mentions RETIRED somewhere". The JSDoc
        // block IMMEDIATELY preceding the declaration must carry
        // it - found by taking the last `/**` before the
        // declaration - so a marker cannot drift onto another
        // function or survive the declaration being moved away
        // from it.
        //
        // A fixed-size window was tried and was wrong: the marker
        // sits 1,865 characters above the declaration, and a
        // window guessed smaller than the comment it is looking
        // for tests nothing.
        const declaration = serviceRaw.indexOf(
            "export async function releaseWithdrawal(");

        const blockStart = serviceRaw.lastIndexOf("/**", declaration);

        const preamble = blockStart > -1
            ? serviceRaw.slice(blockStart, declaration)
            : "";

        check("D4 the retirement marker is attached to the "
            + "declaration itself, not floating in the file",
            declaration > 0 &&
            /RETIRED/.test(preamble) &&
            /@deprecated/.test(preamble) &&
            /WithdrawalCancellationAdapter/.test(preamble),
            preamble.slice(-160).replace(/\s+/g, " "));

        check("D4b and it says what must not happen next",
            /NEW CALLER|new caller/i.test(preamble),
            "the marker must warn against re-acquiring a caller");

        // ---- D5: the live route cannot regress ----
        const liveRoute = strip(
            read("server/routes/withdrawals.routes.js"));

        check("D5 the live cancel route uses the adapter and "
            + "cannot silently fall back to the legacy path",
            /cancelWithdrawalForOwner\s*\(/.test(liveRoute) &&
            !/releaseWithdrawal\s*\(/.test(liveRoute) &&
            !/releaseWithdrawal/.test(liveRoute),
            "executable route source, comments stripped");
    }

    // ========================================================
    section("DD. CP182a - cancelling a withdrawal that names a " +
        "destination");
    // ========================================================
    //
    // Migration 013 section 4 added:
    //
    //     CHECK (status <> 'CANCELLED' OR destination_id IS NULL)
    //
    // and it was correct for a table where nothing wrote
    // destination_id. The moment a reservation carries one it
    // becomes a trap on the single most important route in this
    // subsystem: WithdrawalSettlementService stamps released_at
    // and sets status, and clears nothing, so RESERVED(dest=X) ->
    // CANCELLED(dest=X) would raise 23514. That escapes
    // transitionWithdrawal, is not a code
    // WithdrawalCancellationAdapter recognises, so it is rethrown
    // rather than guessed at, and reaches the route's catch as a
    // 500 - with the money still LOCKED.
    //
    // 014 drops the constraint. This is the regression that says
    // so in behaviour: a REAL row, a REAL destination, and the
    // REAL owner cancellation route.
    //
    // ---- WHY THE destination_id IS SET BY UPDATE HERE ----
    //
    // Because nothing else can set it yet, and deliberately so.
    // CP182a does not integrate destinations into
    // reserveWithdrawal - that is CP182c - and
    // WithdrawalRouteTest Q5 pins that this route declares no
    // destination handling at all. So the fixture puts the
    // column into the state a future reservation will produce,
    // and then exercises the UNMODIFIED cancellation path
    // against it. The subject under test is the constraint, not
    // the writer.

    const ida = await makeUser();

    const wIda = await reserve(ida, 11 * ONE_USDT);

    // Placeholder chain name. No network has been selected - 013
    // deliberately puts no CHECK on this column and CP182a is
    // explicitly not the checkpoint that chooses one - so the
    // fixture uses a name that could not be mistaken for a
    // decision.
    const idaDestination = (await db.query(
        `INSERT INTO withdrawal_destinations
             (user_id, network, address)
         VALUES ($1, 'CHAIN_A', $2)
         RETURNING id`,
        [ida.id, `addr_dd_${Date.now()}`])).rows[0].id;

    await db.query(
        `UPDATE withdrawals SET destination_id = $2 WHERE id = $1`,
        [wIda.withdrawalId, idaDestination]);

    const idaBefore = await walletOf(ida.id);
    const idaRowBefore = await rowOf(wIda.withdrawalId);

    check("DD0 the fixture is real - a RESERVED withdrawal that "
        + "names a destination, which is what 013 forbade "
        + "cancelling",
        idaRowBefore.status === "RESERVED" &&
        idaRowBefore.destination_id === idaDestination &&
        idaRowBefore.released_at === null,
        JSON.stringify({ status: idaRowBefore.status,
            destination_id: idaRowBefore.destination_id }));

    const idaCancel = await cancel(ida, wIda.withdrawalId);

    const idaAfter = await walletOf(ida.id);
    const idaRowAfter = await rowOf(wIda.withdrawalId);

    check("DD1 the owner's cancellation answers 200 - NOT the 500 "
        + "the constraint would have produced",
        idaCancel.status === 200,
        JSON.stringify(idaCancel));

    check("DD2 and the existing response contract is byte-for-byte "
        + "what section A pins - a destination changes nothing a "
        + "client can see",
        idaCancel.json.success === true &&
        idaCancel.json.withdrawalId === wIda.withdrawalId &&
        idaCancel.json.amount === String(11 * ONE_USDT) &&
        idaCancel.json.currency === "USDT" &&
        idaCancel.json.status === "CANCELLED" &&
        typeof idaCancel.json.releasedAt === "string" &&
        !("destinationId" in idaCancel.json) &&
        !JSON.stringify(idaCancel.json).includes(idaDestination),
        JSON.stringify(Object.keys(idaCancel.json)));

    check("DD3 the withdrawal is CANCELLED",
        idaRowAfter.status === "CANCELLED", idaRowAfter.status);

    check("DD4 released_at is stamped",
        idaRowAfter.released_at !== null);

    check("DD5 destination_id is UNCHANGED - the record of where "
        + "a payout would have gone survives cancellation",
        idaRowAfter.destination_id === idaDestination,
        `${idaRowBefore.destination_id} -> ` +
        `${idaRowAfter.destination_id}`);

    check("DD6 available INCREASED by exactly the amount",
        big(idaAfter.available_balance) -
            big(idaBefore.available_balance) ===
            big(11 * ONE_USDT));

    check("DD7 locked DECREASED by exactly the amount",
        big(idaBefore.locked_balance) -
            big(idaAfter.locked_balance) === big(11 * ONE_USDT));

    check("DD8 conservation held, and the wallet is back where it "
        + "started",
        big(idaAfter.available_balance) +
            big(idaAfter.locked_balance) === big(START) &&
        String(idaAfter.available_balance) === String(START));

    check("DD9 NO ledger row was written - cancellation is a "
        + "column move, not a transaction, and a destination "
        + "does not make it one",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = $1`, [ida.id]) === 0);

    check("DD10 the destination row itself is untouched - "
        + "cancellation does not archive or edit it",
        (await one(
            `SELECT archived_at, network, address
             FROM withdrawal_destinations WHERE id = $1`,
            [idaDestination])).archived_at === null);

    // ---- REPEATED CANCELLATION ----
    //
    // CC12 already pins that a refusal never carries a 2xx. The
    // question here is narrower: a second attempt must not be the
    // thing that finally erases destination_id.

    const idaAgain = await cancel(ida, wIda.withdrawalId);

    check("DD11 a repeated cancellation is still 409, and still "
        + "does not touch the destination",
        idaAgain.status === 409 &&
        idaAgain.json.error === "WITHDRAWAL_NOT_RESERVED" &&
        (await rowOf(wIda.withdrawalId)).destination_id ===
            idaDestination,
        JSON.stringify(idaAgain));

    check("DD12 and no second reversal happened",
        String((await walletOf(ida.id)).available_balance) ===
            String(START));

    // ---- CONCURRENCY, REUSING SECTION O's SHAPE ----
    //
    // Not a redesign: the same five-way race section O already
    // runs, with a destination attached. What is new is only the
    // destination assertions - that the winner keeps it and the
    // four losers do not erase it.

    const jade = await makeUser();

    const wJade = await reserve(jade, 6 * ONE_USDT);

    const jadeDestination = (await db.query(
        `INSERT INTO withdrawal_destinations
             (user_id, network, address)
         VALUES ($1, 'CHAIN_A', $2)
         RETURNING id`,
        [jade.id, `addr_race_${Date.now()}`])).rows[0].id;

    await db.query(
        `UPDATE withdrawals SET destination_id = $2 WHERE id = $1`,
        [wJade.withdrawalId, jadeDestination]);

    const jadeRace = await Promise.all(
        [1, 2, 3, 4, 5].map(() =>
            cancel(jade, wJade.withdrawalId)));

    const jadeRow = await rowOf(wJade.withdrawalId);

    check("DD13 exactly ONE of five cancellations moved the money",
        jadeRace.filter((r) => r.status === 200).length === 1,
        JSON.stringify(jadeRace.map((r) => r.status)));

    check("DD14 the losers kept the existing 409 contract",
        jadeRace.filter((r) => r.status === 409).length === 4 &&
        jadeRace.filter((r) => r.status === 409)
            .every((r) => r.json.error === "WITHDRAWAL_NOT_RESERVED"),
        JSON.stringify(jadeRace.map((r) =>
            r.json && r.json.error)));

    check("DD15 the winner's destination_id is intact and the " +
        "losers erased nothing",
        jadeRow.status === "CANCELLED" &&
        jadeRow.destination_id === jadeDestination,
        `${jadeRow.status} / ${jadeRow.destination_id}`);

    check("DD16 and exactly one reversal",
        String((await walletOf(jade.id)).available_balance) ===
            String(START) &&
        String((await walletOf(jade.id)).locked_balance) === "0");

    // ---- A STRANGER STILL CANNOT ----
    //
    // H-J already prove this without a destination. Re-proved
    // with one, because 014 touched the table these rows live in
    // and "the constraint is gone" must not quietly mean
    // "something else is gone too".

    const kai = await makeUser();
    const mallory2 = await makeUser();

    const wKai = await reserve(kai, 4 * ONE_USDT);

    const kaiDestination = (await db.query(
        `INSERT INTO withdrawal_destinations
             (user_id, network, address)
         VALUES ($1, 'CHAIN_A', $2)
         RETURNING id`,
        [kai.id, `addr_kai_${Date.now()}`])).rows[0].id;

    await db.query(
        `UPDATE withdrawals SET destination_id = $2 WHERE id = $1`,
        [wKai.withdrawalId, kaiDestination]);

    const kaiBefore = await walletOf(kai.id);

    const stranger = await cancel(mallory2, wKai.withdrawalId);

    check("DD17 a stranger is still refused 403",
        stranger.status === 403 &&
        stranger.json.error === "NOT_WITHDRAWAL_OWNER",
        JSON.stringify(stranger));

    check("DD18 and moved nothing - the row, the wallet and the " +
        "destination are all as they were",
        JSON.stringify(await walletOf(kai.id)) ===
            JSON.stringify(kaiBefore) &&
        (await rowOf(wKai.withdrawalId)).status === "RESERVED" &&
        (await rowOf(wKai.withdrawalId)).destination_id ===
            kaiDestination);

    check("DD19 the stranger's own wallet is untouched too",
        String((await walletOf(mallory2.id)).available_balance) ===
            String(START));

    // ---- THE OTHER INVARIANT SURVIVED ----
    //
    // E23/E24 in WithdrawalSchemaTest prove this at the schema
    // level. Proved here too, because this is the suite that owns
    // cancellation: 014 must have dropped ONE constraint, not
    // loosened the table.

    const sentAnyway = await (async () => {
        try {
            await db.query(
                `UPDATE withdrawals
                 SET provider = 'CHAIN_A', provider_tx_id = $2
                 WHERE id = $1`,
                [wIda.withdrawalId, `tx_dd_${Date.now()}`]);
            return null;
        } catch (error) {
            return error;
        }
    })();

    check("DD20 a CANCELLED row STILL cannot be given a provider "
        + "transaction - 012 section 10 is the invariant that "
        + "survives, and it is what makes DD5 safe",
        sentAnyway !== null &&
        sentAnyway.constraint === "withdrawals_cancelled_never_sent",
        sentAnyway
            ? String(sentAnyway.constraint)
            : "the UPDATE was ACCEPTED - 014 dropped too much");

    // ---- RECONCILIATION ----

    {
        const { reconcileWallets } =
            await import("../wallet/LedgerReconciliation.js");

        const audit = await reconcileWallets();

        // makeUser funds a wallet by INSERTing a balance rather
        // than through credit(), so these wallets have no ledger
        // rows and LedgerReconciliation records that as a NOTE
        // rather than a discrepancy - the AVAILABLE half of the
        // audit is skipped here, and this must not be read as
        // covering it.
        //
        // The LOCKED half runs regardless, for every wallet:
        // locked_balance against LOCKED escrow plus withdrawals
        // in the holding states. Cancellation is exactly what
        // moves a row OUT of that set, so it is the half worth
        // asserting here. R5 and R6 below carry the rest.
        check("DD21 reconciliation reports NO discrepancy - the "
            + "locked equation still balances after cancelling "
            + "withdrawals that name a destination",
            audit.discrepancies.length === 0,
            JSON.stringify(audit.discrepancies.slice(0, 3)));

        check("DD21b and it really examined these wallets",
            audit.checked >= 5,
            `checked=${audit.checked} balanced=${audit.balanced}`);
    }

    // ========================================================
    section("P-R. nothing else moved");
    // ========================================================

    check("P1 no ledger row was created by any cancellation",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions`)
        === 0);

    check("Q1 no escrow was created",
        await num(`SELECT COUNT(*)::int AS n FROM escrows`) === 0);

    check("Q2 no match or tournament was created",
        await num(`SELECT COUNT(*)::int AS n FROM matches`) === 0 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM tournaments`) === 0);

    check("R1 no payment event or deposit intent was involved - " +
        "no provider was contacted, because none exists",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events`) === 0 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM deposit_intents`) === 0);

    check("R2 every withdrawal is RESERVED or CANCELLED - no new " +
        "state appeared",
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE status NOT IN ('RESERVED','CANCELLED')`) === 0);

    check("R3 every CANCELLED withdrawal is stamped, every " +
        "RESERVED one is not",
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE (status = 'CANCELLED' AND released_at IS NULL)
             OR (status = 'RESERVED' AND released_at IS NOT NULL)`)
        === 0);

    check("R4 no wallet is negative in either column",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallets
             WHERE available_balance < 0 OR locked_balance < 0`)
        === 0);

    check("R5 every wallet still totals what it was funded with",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallets
             WHERE available_balance + locked_balance <> ${START}`)
        === 0);

    // The Stage 6A invariant, still holding after a stage that
    // moves locked balance both ways over HTTP.
    check("R6 locked_balance = LOCKED escrow + RESERVED " +
        "withdrawals, for every wallet",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallets w
             WHERE w.locked_balance <> (
                 COALESCE((SELECT SUM(e.amount - e.released_amount)
                           FROM escrows e
                           WHERE e.user_id = w.user_id
                           AND e.status = 'LOCKED'), 0)
                 + COALESCE((SELECT SUM(x.amount)
                             FROM withdrawals x
                             WHERE x.user_id = w.user_id
                             AND x.status = 'RESERVED'), 0))`)
        === 0);

    // ========================================================
    section("Y. production was never reachable");
    // ========================================================

    check("Y1 every query ran on the scratch database",
        (await one("SELECT current_database() AS db")).db ===
            scratch);

    check("Y2 the scratch name is not production",
        scratch !== productionName);

    check("Y3 the application Pool never left it either",
        (await appPool.query("SELECT current_database() AS db"))
            .rows[0].db === scratch);

    check("Y4 the harness still refuses production outright",
        (() => {
            try {
                assertNotProduction("pool_platform");
                return false;
            } catch {
                return true;
            }
        })());

} finally {

    if (server) {
        await new Promise((resolve) => server.close(resolve));
    }

    if (db) {
        await db.end().catch(() => {});
    }

    if (appPool) {
        await appPool.end().catch(() => {});
    }

    await cleanupScratchDatabase(scratch);

}

console.log(
    `\n  ${passed} passed, ${failed} failed ` +
    `(${staticPassed} static, ${passed - staticPassed} over HTTP ` +
    "against real PostgreSQL)\n");

process.exitCode = failed === 0 ? 0 : 1;
