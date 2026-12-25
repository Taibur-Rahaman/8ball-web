// ============================================================
// WITHDRAWAL RELEASE + REPORT-ONLY SWEEP - REAL POSTGRESQL
// ============================================================
//
// Phase 011 Stage 5. releaseWithdrawal returns reserved funds to
// spendable and closes the request; reapWithdrawals reports
// long-lived reservations and changes nothing.
//
// ---- THE CLAIM THAT MATTERS MOST ----
// Funds come back EXACTLY ONCE. Two simultaneous releases of one
// withdrawal produce one balance reversal, not two, and the
// second is a harmless refusal rather than a second refund.
//
// ---- THE SECOND CLAIM ----
// locked_balance is fully explained:
//
//     locked_balance = SUM(live LOCKED escrow amounts)
//                    + SUM(RESERVED withdrawal amounts)
//
// Proved against real rows, not against SQL text, with a genuine
// LOCKED escrow fixture - and proved LOAD-BEARING by showing the
// withdrawals-only formula REJECTS a wallet the complete formula
// accepts.
//
// ============================================================
// THE RECONCILIATION GAP - CLOSED BY STAGE 6A
// ============================================================
//
// HISTORY, kept because the shape of the defect is the reason
// section G exists and is worth understanding before changing it.
//
// Through Stage 5, server/wallet/LedgerReconciliation.js derived
// expected locked_balance from ESCROWS ALONE. A CORRECTLY
// RESERVED withdrawal therefore made locked_balance exceed the
// escrow sum, and reconcileWallets reported LOCKED_MISMATCH
// against a wallet that was in fact perfectly consistent - a
// false positive on sound state, on a detector wired live in
// server.js and running every fifteenth reaper tick.
//
// Stage 5 deferred the fix deliberately rather than smuggling it
// in, because closing it meant editing a file that
// ReconciliationWiringTest E7 then forbade from containing the
// word "withdraw" at all. The fix and the assertion had to move
// together, as their own reviewed change.
//
// ---- STAGE 6A DID THAT ----
// The reconciler now computes
//
//     expected locked = SUM(escrow.amount - released_amount)
//                       over LOCKED escrows
//                     + SUM(withdrawal.amount)
//                       over RESERVED withdrawals
//
// and E7 was re-pointed from "contains no withdrawal concept" to
// "may read withdrawals, may never act on one".
//
// G5 and G6 below are KEPT. They no longer describe a live
// defect; they demonstrate, against real rows, why the escrow-
// only formula was insufficient and by exactly how much - which
// is what stops the second term being dropped by someone who
// cannot see what it was for. H29/H29b assert the shipped
// reconciler agrees with the complete formula.
//
// Stage 6B - mounting the route - remains a separate decision and
// is NOT unblocked by this alone.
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
// Run: node server/tests/WithdrawalReleaseTest.js

import "dotenv/config";

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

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

const ONE_USDT = 1_000_000;
const START = 50 * ONE_USDT;

console.log("\nWITHDRAWAL RELEASE + REPORT-ONLY SWEEP\n");

// ============================================================
// H. STATIC - RUNS WITHOUT A DATABASE, ON PURPOSE
// ============================================================
//
// These read source files. Behind the PostgreSQL gate a skipped
// run would verify nothing at all; in front of it, a skipped run
// still proves the SHAPE of the code. It proves nothing about
// what it does - that is what section A-G is for.

function staticAssertions() {

    section("H. static: release and the sweep stay in their lanes");

    const raw = read("server/payments/WithdrawalService.js");

    const source = raw
        .replace(/\/\*[\s\S]*?\*\//g, "\n")
        .split("\n")
        .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
        .join("\n");

    check("H0 the comment stripper did real work",
        raw.length > source.length);

    // ---- THE RELEASE BODY, EXTRACTED SYNTACTICALLY ----
    //
    // Sliced from its own declaration to the next top-level
    // export, so every scanner below reads RELEASE and not the
    // reservation above it or the sweep below it. Scanning the
    // whole file would let reserveWithdrawal's wallet lock
    // satisfy an assertion about release's.
    const releaseStart =
        source.indexOf("export async function releaseWithdrawal");

    const sweepStart =
        source.indexOf("export async function reapWithdrawals");

    const releaseBody = source.slice(releaseStart, sweepStart);
    const sweepBody = source.slice(sweepStart);

    check("H1 the two bodies were found and are disjoint",
        releaseStart > 0 && sweepStart > releaseStart &&
        releaseBody.length > 500 && sweepBody.length > 200 &&
        !releaseBody.includes("reapWithdrawals") &&
        !sweepBody.includes("releaseWithdrawal("),
        `release=${releaseBody.length} sweep=${sweepBody.length}`);

    // ---- lock acquisition and ORDER ----
    const withdrawalLock = releaseBody.search(
        /FROM withdrawals\s*\n\s*WHERE id = \$1\s*\n\s*FOR UPDATE/i);

    const walletLock = releaseBody.search(
        /FROM wallets\s*\n\s*WHERE user_id = \$1\s*\n\s*FOR UPDATE/i);

    check("H2 release locks the withdrawal row FOR UPDATE",
        withdrawalLock > -1);

    check("H3 release locks the wallet row FOR UPDATE",
        walletLock > -1);

    check("H4 the withdrawal lock PRECEDES the wallet lock",
        withdrawalLock > -1 && walletLock > -1 &&
        withdrawalLock < walletLock,
        `withdrawal@${withdrawalLock} wallet@${walletLock}`);

    check("H5 release never uses SKIP LOCKED - a second release " +
        "must wait and observe, not step over",
        !/SKIP\s+LOCKED/i.test(releaseBody));

    // ---- the guarded transition ----
    check("H6 the status transition is guarded by RESERVED",
        /UPDATE withdrawals[\s\S]{0,400}WHERE id = \$1\s*\n\s*AND status = 'RESERVED'/i
            .test(releaseBody));

    check("H7 exactly one updated row is required",
        /rowCount !== 1/.test(releaseBody) &&
        /throw new Error/.test(releaseBody),
        "a row count that is not one must destroy the transaction");

    check("H8 the balance move is relative, not computed",
        /available_balance = available_balance \+ \$2/
            .test(releaseBody) &&
        /locked_balance = locked_balance - \$2/
            .test(releaseBody));

    check("H9 money is compared as BigInt, never as a float",
        /BigInt\(/.test(releaseBody) &&
        !/parseFloat|toFixed|Math\.round|\* *1\.0/
            .test(releaseBody));

    // ---- the owner is checked, never used to locate ----
    check("H10 the wallet is derived from the withdrawal row",
        /\[withdrawal\.user_id\]/.test(releaseBody),
        "the wallet must not be found by the caller's argument");

    check("H11 the supplied userId is only ever COMPARED",
        /withdrawal\.user_id !== userId/.test(releaseBody) &&
        !/WHERE user_id = \$1[\s\S]{0,80}\[userId\]/
            .test(releaseBody));

    check("H12 no walletId, destination or provider is accepted",
        !/walletId|destination|iban|payout|provider|network|chain/i
            .test(releaseBody));

    // ---- what release must never touch ----
    check("H13 release writes no ledger row",
        !/wallet_transactions/i.test(releaseBody));

    check("H14 release touches no escrow, match, tournament, " +
        "payment event or deposit intent",
        !/escrow|matches|tournament|payment_events|deposit_intent/i
            .test(releaseBody));

    check("H15 release calls no WalletService method",
        !/WalletService|\.debit\(|\.credit\(|lockFunds/
            .test(releaseBody));

    check("H16 release contacts no provider",
        !/fetch\(|axios|http\.request|https\.request/
            .test(releaseBody));

    check("H17 release introduces no forbidden send state",
        !/'SENDING'|'SENT'|'SETTLED'|'FAILED'|'UNKNOWN'/
            .test(releaseBody));

    check("H18 the transaction is owned and unwound",
        /BEGIN/.test(releaseBody) &&
        /COMMIT/.test(releaseBody) &&
        /ROLLBACK/.test(releaseBody) &&
        /finally\s*\{[\s\S]{0,120}client\.release\(\)/
            .test(releaseBody));

    // ---- the sweep reports and does nothing else ----
    check("H19 the sweep performs no mutation of any kind",
        !/\bUPDATE\s+\w+\s+SET\b|\bINSERT\s+INTO\b|\bDELETE\s+FROM\b/i
            .test(sweepBody));

    check("H20 the sweep takes no row lock",
        !/FOR\s+UPDATE/i.test(sweepBody));

    check("H21 the sweep opens no transaction merely to report",
        !/BEGIN|COMMIT|ROLLBACK|\.connect\(\)/.test(sweepBody));

    check("H22 the sweep never releases anything automatically",
        !/releaseWithdrawal\s*\(/.test(sweepBody),
        "detection must not become action");

    check("H23 the sweep reports its own inertness in the data",
        /mutated:\s*false/.test(sweepBody));

    check("H24 the sweep selects only RESERVED rows past a grace",
        /status = 'RESERVED'/.test(sweepBody) &&
        /reserved_at\s*<[\s\S]{0,120}INTERVAL/i.test(sweepBody));

    check("H25 the sweep leaks no owner or key",
        !/user_id|idempotency_key/.test(
            sweepBody.slice(0, sweepBody.indexOf("return"))
                .replace(/[\s\S]*?`([\s\S]*?)`/, "$1")) &&
        !/console\s*\./.test(sweepBody));

    // ---- Stage 5 stayed unwired ----
    const serverSource = read("server/server.js")
        .replace(/\/\*[\s\S]*?\*\//g, "\n")
        .split("\n")
        .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
        .join("\n");

    check("H26 server.js wires neither release nor the sweep - " +
        "Stage 5 ships dormant",
        !/releaseWithdrawal|reapWithdrawals/.test(serverSource) &&
        !/WithdrawalService/.test(serverSource));

    // ---- H27 RE-BASED BY MIGRATION 012 ----
    //
    // "no migration was added by Stage 5" was a true claim about
    // Stage 5, expressed as a count of eleven. Phase 012 then
    // legitimately added one, and a count cannot tell an addition
    // from an addition plus a rename or a deletion - so the claim
    // is restated as the exact inventory rather than nudged to 12.
    //
    // 009 IS DELIBERATELY ABSENT and stays absent: renumbering
    // would rewrite the applied-migration history of every
    // existing database.
    const RELEASE_EXPECTED_MIGRATIONS = [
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
        // withdrawals.destination_id. Release is untouched: this
        // suite's subject is the RESERVED -> CANCELLED inverse,
        // and 013 adds no column that path reads or writes.
        "013_withdrawal_destinations.sql",

        // CP182a. Drops the CHECK that would have refused a
        // CANCELLED row carrying a destination - which is this
        // suite's own subject, since release IS the RESERVED ->
        // CANCELLED move. Section DD below exercises it.
        "014_cancelled_withdrawal_destination.sql",

        // CP188. An authorization table. Release is untouched.
        "015_user_authorities.sql",

        // CP189. A reconciliation report table. Release is
        // untouched.
        "016_reconciliation_discrepancies.sql",

        // CP192. Durable reconciliation RUN history. Release is
        // untouched.
        "017_reconciliation_runs.sql",

        // CP195. Append-only reconciliation review audit.
        // Release is untouched.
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

        // CP233. Adds production_approval_audit. CP160's release
        // accounting cannot see it: no amount, no locked
        // balance, no wallet_transactions row, and no path from
        // an approval record to a ledger write. Recording that a
        // rail was approved releases nothing.
        "022_production_approval_audit.sql",

        // CP235. Approval drift findings. CP160's release
        // accounting cannot see them: no amount, no locked
        // balance, no wallet_transactions row, and no path from
        // a drift finding to a ledger write.
        "023_approval_drift_findings.sql",

        // CP236. Why an operator closed one of those findings, in
        // one nullable column on the same table. CP160's release
        // accounting still cannot see it: no amount, no locked
        // balance, no wallet_transactions row, and no path from a
        // resolution reason to a ledger write. RESOLVED is not
        // APPROVED and neither one releases anything.
        "024_resolution_reason.sql",

        // CP238. Durable scoped approval authority. CP160's
        // release accounting cannot see it: no amount, no locked
        // balance, no wallet_transactions row, and no path from
        // an authority row to a ledger write.
        "025_production_approval_authorities.sql",

        // CP239. CP160's release accounting cannot see it: no
        // amount, no locked balance, no wallet_transactions row,
        // and no path from a provisioning record to a ledger
        // write.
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

    const releaseMigrations =
        fs.readdirSync(path.join(REPO_ROOT, "database/migrations"))
            .filter((name) => name.endsWith(".sql"))
            .sort();

    check("H27 the migration inventory is exactly the expected " +
        "set - Stage 5 added none of it",
        releaseMigrations.length ===
            RELEASE_EXPECTED_MIGRATIONS.length &&
        RELEASE_EXPECTED_MIGRATIONS.every(
            (name, i) => releaseMigrations[i] === name),
        `on disk: ${JSON.stringify(releaseMigrations)}`);

    check("H28 WalletService.debit() is still untouched - " +
        "Stage 2 remains deferred to Phase 012",
        !/static async debit\([\s\S]{0,600}externalClient/
            .test(read("server/services/WalletService.js")));

    // ---- H29 RE-POINTED BY STAGE 6A ----
    //
    // This asserted the reconciler contained no withdrawal
    // concept, which was how Stage 5 proved it had NOT quietly
    // closed the gap it had chosen to defer. Stage 6A closed it
    // deliberately, so the assertion now guards the other side of
    // the same boundary: the reconciler knows about reserved
    // withdrawals, and still cannot touch one.
    const reconciler = read("server/wallet/LedgerReconciliation.js")
        .replace(/\/\*[\s\S]*?\*\//g, "\n")
        .split("\n")
        .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
        .join("\n");

    // ---- H29 WIDENED BY MIGRATION 012 ----
    //
    // Stage 6A made the reconciler recognise RESERVED
    // withdrawals, and this matched that literal. 012 added three
    // more states that also hold locked funds, so recognising only
    // RESERVED would again report real reservations as false
    // LOCKED_MISMATCHes - the identical gap, one lifecycle later.
    const reconcilerWithdrawalRead = (reconciler.match(
        /FROM withdrawals[\s\S]{0,400}?GROUP BY/i) || [""])[0];

    check("H29 the reconciler RECOGNISES every fund-holding " +
        "withdrawal state",
        reconcilerWithdrawalRead.length > 0 &&
        ["RESERVED", "SUBMITTING", "SUBMITTED", "REVIEW_REQUIRED"]
            .every((state) =>
                reconcilerWithdrawalRead.includes(`'${state}'`)) &&
        ["PAID", "FAILED", "CANCELLED"]
            .every((state) =>
                !reconcilerWithdrawalRead.includes(`'${state}'`)),
        reconcilerWithdrawalRead.slice(0, 300) ||
            "Stage 6A must have closed the escrow-only gap");

    check("H29b and remains strictly read-only - it cannot " +
        "release, mutate or lock anything",
        !/releaseWithdrawal\s*\(|reapWithdrawals\s*\(/
            .test(reconciler) &&
        !/\b(UPDATE|INSERT\s+INTO|DELETE\s+FROM)\s+\w+/i
            .test(reconciler) &&
        !/FOR\s+UPDATE/i.test(reconciler) &&
        !/["'`]\s*(BEGIN|COMMIT|ROLLBACK)\s*["'`]|\.connect\(\)/
            .test(reconciler),
        "reading is the whole permission");

    // ========================================================
    // NON-VACUITY - every scanner above, paired with a violation
    // ========================================================

    section("H-NV. each scanner is proved able to fail");

    const nv = (name, condition) => check(name, condition);

    nv("NV1 H4 would catch the lock order reversed",
        (() => {
            const flipped =
                "FROM wallets\n WHERE user_id = $1\n FOR UPDATE\n" +
                "FROM withdrawals\n WHERE id = $1\n FOR UPDATE";
            const w = flipped.search(
                /FROM withdrawals\s*\n\s*WHERE id = \$1\s*\n\s*FOR UPDATE/i);
            const a = flipped.search(
                /FROM wallets\s*\n\s*WHERE user_id = \$1\s*\n\s*FOR UPDATE/i);
            return !(w > -1 && a > -1 && w < a);
        })());

    nv("NV2 H2 would catch a missing withdrawal lock",
        releaseBody
            .replace(/FROM withdrawals\s*\n\s*WHERE id = \$1\s*\n\s*FOR UPDATE/i,
                "FROM withdrawals\n WHERE id = $1")
            .search(
                /FROM withdrawals\s*\n\s*WHERE id = \$1\s*\n\s*FOR UPDATE/i)
        === -1);

    nv("NV3 H5 would catch SKIP LOCKED on release",
        /SKIP\s+LOCKED/i.test(
            `${releaseBody}\nFOR UPDATE SKIP LOCKED`));

    nv("NV4 H6 would catch an unguarded transition",
        !/UPDATE withdrawals[\s\S]{0,400}WHERE id = \$1\s*\n\s*AND status = 'RESERVED'/i
            .test("`UPDATE withdrawals SET status = 'CANCELLED' " +
                "WHERE id = $1`"));

    nv("NV5 H8 would catch computed absolute arithmetic",
        !/available_balance = available_balance \+ \$2/
            .test("`UPDATE wallets SET available_balance = $2`"));

    nv("NV6 H13 would catch an injected ledger write",
        /wallet_transactions/i.test(
            `${releaseBody}\n\`INSERT INTO wallet_transactions (id)\``));

    nv("NV7 H14 would catch an injected escrow write",
        /escrow|matches|tournament|payment_events|deposit_intent/i
            .test(`${releaseBody}\n\`UPDATE escrows SET status=$1\``));

    nv("NV8 H15 would catch an injected debit call",
        /WalletService|\.debit\(|\.credit\(|lockFunds/
            .test(`${releaseBody}\nawait WalletService.debit(u, a);`));

    nv("NV9 H16 would catch a provider call",
        /fetch\(|axios|http\.request|https\.request/
            .test(`${releaseBody}\nawait fetch(payoutUrl);`));

    nv("NV10 H10/H11 would catch the wallet being found by the " +
        "caller's argument",
        /WHERE user_id = \$1[\s\S]{0,80}\[userId\]/
            .test("`SELECT * FROM wallets WHERE user_id = $1 " +
                "FOR UPDATE`,\n [userId]"));

    nv("NV11 H19 would catch a mutation in the sweep",
        /\bUPDATE\s+\w+\s+SET\b|\bINSERT\s+INTO\b|\bDELETE\s+FROM\b/i
            .test(`${sweepBody}\n\`UPDATE withdrawals SET status=$1\``));

    nv("NV12 H20 would catch a row lock in the sweep",
        /FOR\s+UPDATE/i.test(`${sweepBody}\nFOR UPDATE SKIP LOCKED`));

    nv("NV13 H21 would catch a transaction in the sweep",
        /BEGIN|COMMIT|ROLLBACK|\.connect\(\)/
            .test(`${sweepBody}\nconst c = await db.connect();`));

    nv("NV14 H22 would catch the sweep releasing a withdrawal",
        /releaseWithdrawal\s*\(/.test(
            `${sweepBody}\nawait releaseWithdrawal(u, w);`));

    nv("NV15 H26 would catch server.js wiring the sweep",
        /releaseWithdrawal|reapWithdrawals/.test(
            `${serverSource}\nawait reapWithdrawals();`));

    // ---- NV16 REBUILT FOR THE RE-POINTED H29 ----
    //
    // The old proof appended the word "withdrawals" to a file
    // that did not contain it. Stage 6A put it there legitimately,
    // so that form would now pass against an unmodified file and
    // prove nothing. H29b forbids ACTIONS, so the injections are
    // actions - one per prohibited form.
    for (const [label, injection] of [
        ["a release call", "await releaseWithdrawal(uid, id);"],
        ["the withdrawal sweep", "await reapWithdrawals({ db });"],
        ["an UPDATE of withdrawals",
            "await db.query(`UPDATE withdrawals SET status = $1`);"],
        ["an INSERT into withdrawals",
            "await db.query(`INSERT INTO withdrawals (id) VALUES ($1)`);"],
        ["a DELETE from withdrawals",
            "await db.query(`DELETE FROM withdrawals WHERE id = $1`);"],
        ["a wallet mutation",
            "await db.query(`UPDATE wallets SET locked_balance = $1`);"],
        ["a row lock",
            "await db.query(`SELECT 1 FROM wallets FOR UPDATE`);"],
        ["a transaction", "const c = await db.connect();"]
    ]) {

        const poisoned = `${reconciler}\n${injection}`;

        nv(`NV16 H29b would catch ${label}`,
            !(!/releaseWithdrawal\s*\(|reapWithdrawals\s*\(/
                .test(poisoned) &&
              !/\b(UPDATE|INSERT\s+INTO|DELETE\s+FROM)\s+\w+/i
                .test(poisoned) &&
              !/FOR\s+UPDATE/i.test(poisoned) &&
              !/["'`]\s*(BEGIN|COMMIT|ROLLBACK)\s*["'`]|\.connect\(\)/
                .test(poisoned)));

    }

    // ---- NV17 REBUILT FOR THE WIDENED H29 ----
    //
    // The old form deleted the phrase "FROM withdrawals" and
    // checked that a RESERVED-only regex stopped matching. Against
    // the widened predicate that regex no longer matches EITHER
    // WAY, so the proof would have passed while proving nothing.
    //
    // Two injections now, one per half of H29: the term removed
    // entirely, and a single holding state quietly dropped - which
    // is the likelier real-world regression and the one a looser
    // assertion would sail past.
    for (const [label, poisoned] of [
        ["the withdrawals term being removed again",
            reconciler.replace(/FROM withdrawals/g, "FROM escrows")],
        ["one holding state being dropped",
            reconciler.replace(/'SUBMITTED',?/g, "")],
        ["a terminal state creeping in",
            reconciler.replace(/'RESERVED'/g,
                "'RESERVED', 'CANCELLED'")]
    ]) {

        const slice = (poisoned.match(
            /FROM withdrawals[\s\S]{0,400}?GROUP BY/i) || [""])[0];

        nv(`NV17 H29 would catch ${label}`,
            !(slice.length > 0 &&
              ["RESERVED", "SUBMITTING", "SUBMITTED",
                  "REVIEW_REQUIRED"]
                  .every((s) => slice.includes(`'${s}'`)) &&
              ["PAID", "FAILED", "CANCELLED"]
                  .every((s) => !slice.includes(`'${s}'`))));

    }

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
        "  NO database assertion ran. No release was performed,\n" +
        "  no balance was read, no race was run.\n\n" +
        "  This is SKIPPED, not PASS. Release semantics,\n" +
        "  concurrency, rollback, the report-only sweep and the\n" +
        "  conservation invariant are all UNVERIFIED by this run.\n");

    process.exit(staticFailed === 0 ? 2 : 1);

}

const scratch = scratchDatabaseName();

assertNotProduction(scratch);

console.log(`\n  scratch database : ${scratch}`);
console.log("  production       : REFUSED\n");

await createScratchDatabase(scratch);

let db = null;
let appPool = null;

try {

    await migrateScratchDatabase(scratch);

    // MUST precede every application import below.
    redirectProcessToScratch(scratch);

    const {
        reserveWithdrawal,
        releaseWithdrawal,
        reapWithdrawals,
        WITHDRAWAL_ERROR
    } = await import("../payments/WithdrawalService.js");

    appPool = (await import("../config/database.js")).default;

    db = scratchPool(scratch);

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];

    const num = async (sql, params) =>
        Number((await one(sql, params)).n);

    let seq = 0;

    async function makeUser(balance = START) {

        seq += 1;

        const tag = `wrl_${seq}_${Date.now()}`;

        const created = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [tag, `${tag}@test.invalid`]);

        const id = created.rows[0].id;

        await db.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, $2)`, [id, balance]);

        return id;

    }

    let keySeq = 0;

    const nextKey = () => {
        keySeq += 1;
        return `rk_${keySeq}_${Date.now()}`;
    };

    const reserve = async (userId, amount) => {

        const outcome = await reserveWithdrawal(
            userId, { amount, idempotencyKey: nextKey() }, { db });

        if (!outcome.success) {
            throw new Error(
                `fixture could not reserve: ${outcome.reason}`);
        }

        return outcome.withdrawal;

    };

    const walletOf = (userId) =>
        one(`SELECT available_balance, locked_balance, updated_at
             FROM wallets WHERE user_id = $1`, [userId]);

    const rowOf = (id) =>
        one(`SELECT * FROM withdrawals WHERE id = $1`, [id]);

    const big = (v) => BigInt(v);

    section("0. the service is pointed at the scratch database");

    check("0a the application Pool is on the scratch database",
        (await appPool.query("SELECT current_database() AS db"))
            .rows[0].db === scratch);

    check("0b it is NOT the configured production database",
        (await appPool.query("SELECT current_database() AS db"))
            .rows[0].db !== productionName);

    // ========================================================
    section("A. a successful release");
    // ========================================================

    const alice = await makeUser();

    const w1 = await reserve(alice, 12 * ONE_USDT);

    const beforeWallet = await walletOf(alice);
    const beforeRow = await rowOf(w1.id);

    check("A0 the fixture reserved as expected",
        String(beforeWallet.available_balance) ===
            String(START - 12 * ONE_USDT) &&
        String(beforeWallet.locked_balance) ===
            String(12 * ONE_USDT) &&
        beforeRow.status === "RESERVED" &&
        beforeRow.released_at === null);

    // A timestamp resolution guard: updated_at must be able to
    // differ, so the assertion below is about the write and not
    // about the clock.
    await new Promise((resolve) => setTimeout(resolve, 15));

    const released = await releaseWithdrawal(alice, w1.id, { db });

    const afterWallet = await walletOf(alice);
    const afterRow = await rowOf(w1.id);

    check("A1 release succeeds",
        released.success === true, JSON.stringify(released));

    check("A2 the status is CANCELLED",
        afterRow.status === "CANCELLED", afterRow.status);

    check("A3 released_at is stamped",
        afterRow.released_at !== null);

    check("A4 updated_at moved forward",
        new Date(afterRow.updated_at).getTime() >=
            new Date(beforeRow.updated_at).getTime() &&
        new Date(afterWallet.updated_at).getTime() >
            new Date(beforeWallet.updated_at).getTime(),
        `${beforeWallet.updated_at} -> ${afterWallet.updated_at}`);

    check("A5 available INCREASED by exactly the amount",
        big(afterWallet.available_balance) -
            big(beforeWallet.available_balance) ===
            big(12 * ONE_USDT));

    check("A6 locked DECREASED by exactly the amount",
        big(beforeWallet.locked_balance) -
            big(afterWallet.locked_balance) ===
            big(12 * ONE_USDT));

    check("A7 available + locked is conserved across the release",
        big(afterWallet.available_balance) +
            big(afterWallet.locked_balance) ===
        big(beforeWallet.available_balance) +
            big(beforeWallet.locked_balance));

    check("A8 the wallet is back exactly where it started",
        String(afterWallet.available_balance) === String(START) &&
        String(afterWallet.locked_balance) === "0");

    check("A9 no ledger row was written",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions`)
        === 0);

    check("A10 no escrow was created",
        await num(`SELECT COUNT(*)::int AS n FROM escrows`) === 0);

    check("A11 the returned row carries no destination or " +
        "provider field",
        !("destination" in released.withdrawal) &&
        !("provider" in released.withdrawal) &&
        !("address" in released.withdrawal),
        JSON.stringify(Object.keys(released.withdrawal)));

    // ========================================================
    section("B. ownership and state");
    // ========================================================

    const bob = await makeUser();
    const mallory = await makeUser();

    const w2 = await reserve(bob, 5 * ONE_USDT);

    const malloryBefore = await walletOf(mallory);
    const bobBefore = await walletOf(bob);

    const stolen = await releaseWithdrawal(mallory, w2.id, { db });

    check("B1 a non-owner is refused",
        stolen.success === false &&
        stolen.reason === WITHDRAWAL_ERROR.NOT_WITHDRAWAL_OWNER,
        JSON.stringify(stolen));

    check("B2 the refusal reveals no amount, balance or owner",
        JSON.stringify(stolen) === JSON.stringify({
            success: false,
            reason: WITHDRAWAL_ERROR.NOT_WITHDRAWAL_OWNER
        }),
        JSON.stringify(stolen));

    check("B3 the owner's wallet is untouched",
        JSON.stringify(await walletOf(bob)) ===
            JSON.stringify(bobBefore));

    check("B4 the non-owner's wallet is untouched",
        JSON.stringify(await walletOf(mallory)) ===
            JSON.stringify(malloryBefore));

    check("B5 the withdrawal is still RESERVED and unstamped",
        (await rowOf(w2.id)).status === "RESERVED" &&
        (await rowOf(w2.id)).released_at === null);

    const missing = await releaseWithdrawal(
        bob, crypto.randomUUID(), { db });

    check("B6 a non-existent withdrawal is refused",
        missing.success === false &&
        missing.reason === WITHDRAWAL_ERROR.WITHDRAWAL_NOT_FOUND,
        JSON.stringify(missing));

    const malformed = await releaseWithdrawal(
        bob, "not-a-uuid", { db });

    check("B7 a malformed id is refused, not raised",
        malformed.success === false &&
        malformed.reason ===
            WITHDRAWAL_ERROR.INVALID_WITHDRAWAL_ID,
        JSON.stringify(malformed));

    // ---- already CANCELLED ----
    const secondOnW1 = await releaseWithdrawal(alice, w1.id, { db });

    check("B8 an already-CANCELLED withdrawal cannot be released " +
        "again",
        secondOnW1.success === false &&
        secondOnW1.reason ===
            WITHDRAWAL_ERROR.WITHDRAWAL_NOT_RESERVED,
        JSON.stringify(secondOnW1));

    check("B9 and no funds moved a second time",
        String((await walletOf(alice)).available_balance) ===
            String(START) &&
        String((await walletOf(alice)).locked_balance) === "0");

    check("B10 released_at was not re-stamped",
        String((await rowOf(w1.id)).released_at) ===
            String(afterRow.released_at));

    check("B11 a CANCELLED withdrawal contributes zero to the " +
        "RESERVED total",
        await num(
            `SELECT COALESCE(SUM(amount),0)::int AS n
             FROM withdrawals
             WHERE user_id = $1 AND status = 'RESERVED'`,
            [alice]) === 0);

    // ========================================================
    section("C. concurrency - funds come back exactly once");
    // ========================================================

    const carol = await makeUser();

    const w3 = await reserve(carol, 7 * ONE_USDT);

    const carolBefore = await walletOf(carol);

    // A genuine race: both calls are in flight before either
    // resolves. One blocks on the withdrawal row until the other
    // commits, then observes CANCELLED.
    const racers = await Promise.all([
        releaseWithdrawal(carol, w3.id, { db }),
        releaseWithdrawal(carol, w3.id, { db })
    ]);

    const winners = racers.filter((r) => r.success === true);
    const losers = racers.filter((r) => r.success === false);

    check("C1 EXACTLY ONE release succeeded",
        winners.length === 1,
        JSON.stringify(racers));

    check("C2 the other observed CANCELLED and refused",
        losers.length === 1 &&
        losers[0].reason ===
            WITHDRAWAL_ERROR.WITHDRAWAL_NOT_RESERVED,
        JSON.stringify(losers));

    const carolAfter = await walletOf(carol);

    check("C3 the balance reversed exactly ONCE - no double refund",
        big(carolAfter.available_balance) -
            big(carolBefore.available_balance) ===
            big(7 * ONE_USDT));

    check("C4 locked fell exactly once",
        big(carolBefore.locked_balance) -
            big(carolAfter.locked_balance) ===
            big(7 * ONE_USDT));

    check("C5 conservation held across the race",
        big(carolAfter.available_balance) +
            big(carolAfter.locked_balance) === big(START));

    check("C6 the final state is CANCELLED, stamped once",
        (await rowOf(w3.id)).status === "CANCELLED" &&
        (await rowOf(w3.id)).released_at !== null);

    // ---- five at once, for good measure ----
    const dave = await makeUser();

    const w4 = await reserve(dave, 3 * ONE_USDT);

    const fiveWay = await Promise.all(
        [1, 2, 3, 4, 5].map(() =>
            releaseWithdrawal(dave, w4.id, { db })));

    check("C7 five simultaneous releases produce exactly one " +
        "success",
        fiveWay.filter((r) => r.success).length === 1,
        JSON.stringify(fiveWay.map((r) => r.success)));

    check("C8 and exactly one reversal",
        String((await walletOf(dave)).available_balance) ===
            String(START) &&
        String((await walletOf(dave)).locked_balance) === "0");

    // ---- release racing a NEW reservation on the same wallet ----
    const erin = await makeUser();

    const w5 = await reserve(erin, 4 * ONE_USDT);

    const [releasedW5, newReservation] = await Promise.all([
        releaseWithdrawal(erin, w5.id, { db }),
        reserveWithdrawal(
            erin, { amount: 6 * ONE_USDT, idempotencyKey: nextKey() },
            { db })
    ]);

    const erinWallet = await walletOf(erin);

    check("C9 a release racing a new reservation is serialised - " +
        "both succeed",
        releasedW5.success === true &&
        newReservation.success === true,
        JSON.stringify([releasedW5.success, newReservation.success]));

    check("C10 and the wallet reflects exactly one of each",
        String(erinWallet.locked_balance) ===
            String(6 * ONE_USDT) &&
        String(erinWallet.available_balance) ===
            String(START - 6 * ONE_USDT),
        JSON.stringify(erinWallet));

    check("C11 conservation held",
        big(erinWallet.available_balance) +
            big(erinWallet.locked_balance) === big(START));

    // ========================================================
    section("D. rollback leaves nothing behind");
    // ========================================================

    const frank = await makeUser();

    const w6 = await reserve(frank, 9 * ONE_USDT);

    const frankBefore = await walletOf(frank);
    const w6Before = await rowOf(w6.id);

    let thrown = null;

    try {

        // The seam runs INSIDE the transaction, after the wallet
        // has been written and before the guarded status update.
        // This is the exact window in which a partial release
        // would survive if the rollback were wrong.
        await releaseWithdrawal(frank, w6.id, {
            db,
            afterBalanceMove: async () => {
                throw new Error("injected failure");
            }
        });

    } catch (error) {

        thrown = error;

    }

    check("D1 the injected failure propagated",
        thrown !== null && thrown.message === "injected failure",
        String(thrown));

    const frankAfter = await walletOf(frank);
    const w6After = await rowOf(w6.id);

    check("D2 the wallet is byte-for-byte unchanged",
        String(frankAfter.available_balance) ===
            String(frankBefore.available_balance) &&
        String(frankAfter.locked_balance) ===
            String(frankBefore.locked_balance),
        `${JSON.stringify(frankBefore)} -> ` +
        `${JSON.stringify(frankAfter)}`);

    check("D3 no partial release survived - locked still holds it",
        String(frankAfter.locked_balance) ===
            String(9 * ONE_USDT));

    check("D4 the withdrawal is still RESERVED",
        w6After.status === "RESERVED");

    check("D5 released_at is still NULL",
        w6After.released_at === null);

    check("D6 the row is otherwise untouched",
        String(w6After.updated_at) === String(w6Before.updated_at));

    check("D7 the connection was returned to the pool - a " +
        "subsequent release still works",
        (await releaseWithdrawal(frank, w6.id, { db }))
            .success === true);

    check("D8 and that one DID move the money",
        String((await walletOf(frank)).available_balance) ===
            String(START));

    // ========================================================
    section("DD. CP182a - rollback with a destination attached");
    // ========================================================
    //
    // Section D above proves a failure mid-release leaves nothing
    // behind. 014 dropped a constraint on the withdrawals table,
    // and the question this section answers is narrow: does the
    // rollback still cover EVERY column, now that one more of
    // them carries meaning?
    //
    // ---- WHY THE LEGACY SEAM ----
    //
    // afterBalanceMove lives in releaseWithdrawal, which CP180.5c
    // retired from the route and CP180.5d-alt deliberately did
    // NOT delete - precisely so this window stays reachable. It
    // runs INSIDE the transaction, after the wallet has been
    // written and before the guarded status update: the exact
    // window in which a partial release would survive if the
    // rollback were wrong. The canonical path has no equivalent
    // seam, which is why the retained one still earns its keep.
    //
    // What is proved here is a property of the TRANSACTION, and
    // the transaction is the same shape either way.

    const iris = await makeUser();

    const w7 = await reserve(iris, 9 * ONE_USDT);

    // Placeholder chain name: no network has been selected, 013
    // deliberately CHECKs nothing on this column, and CP182a is
    // explicitly not the checkpoint that chooses one.
    const irisDestination = (await db.query(
        `INSERT INTO withdrawal_destinations
             (user_id, network, address)
         VALUES ($1, 'CHAIN_A', $2)
         RETURNING id`,
        [iris, `addr_rb_${Date.now()}`])).rows[0].id;

    await db.query(
        `UPDATE withdrawals SET destination_id = $2 WHERE id = $1`,
        [w7.id, irisDestination]);

    const irisBefore = await walletOf(iris);
    const w7Before = await rowOf(w7.id);
    const destBefore = await one(
        `SELECT * FROM withdrawal_destinations WHERE id = $1`,
        [irisDestination]);

    check("DD0 the fixture is real - RESERVED, funds locked, and " +
        "a destination named",
        w7Before.status === "RESERVED" &&
        w7Before.destination_id === irisDestination &&
        String(irisBefore.locked_balance) ===
            String(9 * ONE_USDT),
        JSON.stringify({ status: w7Before.status,
            destination_id: w7Before.destination_id }));

    let ddThrown = null;

    try {

        await releaseWithdrawal(iris, w7.id, {
            db,
            afterBalanceMove: async () => {
                throw new Error("injected failure");
            }
        });

    } catch (error) {

        ddThrown = error;

    }

    const irisAfter = await walletOf(iris);
    const w7After = await rowOf(w7.id);

    check("DD1 the injected failure propagated",
        ddThrown !== null &&
        ddThrown.message === "injected failure",
        String(ddThrown));

    check("DD2 the withdrawal is still RESERVED",
        w7After.status === "RESERVED", w7After.status);

    check("DD3 destination_id is unchanged - a rollback that " +
        "cleared it would be as wrong as one that kept a " +
        "partial balance move",
        w7After.destination_id === irisDestination,
        `${w7Before.destination_id} -> ${w7After.destination_id}`);

    check("DD4 available is unchanged",
        String(irisAfter.available_balance) ===
            String(irisBefore.available_balance),
        `${irisBefore.available_balance} -> ` +
        `${irisAfter.available_balance}`);

    check("DD5 locked is unchanged - no partial release survived",
        String(irisAfter.locked_balance) ===
            String(irisBefore.locked_balance) &&
        String(irisAfter.locked_balance) ===
            String(9 * ONE_USDT));

    check("DD6 released_at is still NULL",
        w7After.released_at === null);

    check("DD7 the row is otherwise untouched",
        String(w7After.updated_at) === String(w7Before.updated_at));

    check("DD8 no ledger row was created anywhere",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions`)
        === 0);

    check("DD9 the destination row is byte-for-byte unchanged - " +
        "a failed release does not archive or edit it",
        JSON.stringify(await one(
            `SELECT * FROM withdrawal_destinations WHERE id = $1`,
            [irisDestination])) === JSON.stringify(destBefore));

    // ---- AND THE RETRY STILL WORKS ----
    //
    // D7/D8 make this point for the plain row: the connection was
    // returned to the pool and the rollback left the row
    // releasable. Repeated here because the whole reason 014
    // exists is that a destination-carrying row could NOT be
    // cancelled at all.

    const retried = await releaseWithdrawal(iris, w7.id, { db });

    const w7Final = await rowOf(w7.id);

    check("DD10 a subsequent release succeeds and DOES move the " +
        "money",
        retried.success === true &&
        String((await walletOf(iris)).available_balance) ===
            String(START),
        JSON.stringify(retried));

    check("DD11 it reached CANCELLED while KEEPING the " +
        "destination - which migration 013 would have refused",
        w7Final.status === "CANCELLED" &&
        w7Final.destination_id === irisDestination &&
        w7Final.released_at !== null,
        `${w7Final.status} / ${w7Final.destination_id}`);

    check("DD12 and still no ledger row - the accounting model " +
        "is unchanged by any of this",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions`)
        === 0);

    // ========================================================
    section("E. isolation");
    // ========================================================

    const grace = await makeUser();
    const heidi = await makeUser();

    const wG = await reserve(grace, 2 * ONE_USDT);

    const heidiBefore = await walletOf(heidi);

    await releaseWithdrawal(grace, wG.id, { db });

    check("E1 releasing one user's withdrawal does not touch " +
        "another user's wallet",
        JSON.stringify(await walletOf(heidi)) ===
            JSON.stringify(heidiBefore));

    check("E2 no ledger row exists anywhere in the database",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions`)
        === 0);

    check("E3 no payment event or deposit intent was created",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events`) === 0 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM deposit_intents`) === 0);

    check("E4 no match or tournament was created",
        await num(`SELECT COUNT(*)::int AS n FROM matches`) === 0 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM tournaments`) === 0);

    check("E5 no wallet is negative in either column",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallets
             WHERE available_balance < 0 OR locked_balance < 0`)
        === 0);

    // ========================================================
    section("F. the sweep reports and changes nothing");
    // ========================================================

    const ivan = await makeUser();

    const wOld = await reserve(ivan, 8 * ONE_USDT);

    // Backdated rather than waited for. reserved_at is the
    // column the sweep filters on, so moving it is the honest
    // way to make a row "old" without a sleep.
    await db.query(
        `UPDATE withdrawals
         SET reserved_at = NOW() - INTERVAL '30 days'
         WHERE id = $1`, [wOld.id]);

    const ivanBefore = await walletOf(ivan);
    const oldBefore = await rowOf(wOld.id);

    const ledgerBefore = await num(
        `SELECT COUNT(*)::int AS n FROM wallet_transactions`);

    const report = await reapWithdrawals({ db });

    check("F1 the sweep DETECTED the old reservation",
        report.scanned >= 1, JSON.stringify(report));

    check("F2 it reported the amount and the oldest timestamp",
        report.totalAmount === String(8 * ONE_USDT) &&
        report.oldestReservedAt !== null,
        JSON.stringify(report));

    check("F3 it declares itself non-mutating in the data",
        report.mutated === false);

    check("F4 it did NOT release the withdrawal",
        (await rowOf(wOld.id)).status === "RESERVED");

    check("F5 released_at is still NULL",
        (await rowOf(wOld.id)).released_at === null);

    check("F6 the row is byte-for-byte unchanged",
        JSON.stringify(await rowOf(wOld.id)) ===
            JSON.stringify(oldBefore));

    check("F7 the wallet is unchanged",
        JSON.stringify(await walletOf(ivan)) ===
            JSON.stringify(ivanBefore));

    check("F8 no ledger row appeared",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions`)
        === ledgerBefore);

    // The grace must actually filter, or F1 is just "count the
    // RESERVED rows" wearing a threshold. With a year's grace the
    // same thirty-day-old row must disappear from the report.
    check("F9 the grace period is load-bearing - a year's grace " +
        "reports nothing",
        (await reapWithdrawals({
            db, graceMs: 365 * 24 * 60 * 60_000
        })).scanned === 0,
        "the threshold is decorative if this fails");

    const wFresh = await reserve(ivan, ONE_USDT);

    check("F10 a just-created reservation is below the grace",
        (await reapWithdrawals({ db })).scanned === report.scanned,
        "a fresh row must not be reported");

    check("F11 releasing the old one removes it from the report",
        (await releaseWithdrawal(ivan, wOld.id, { db }))
            .success === true &&
        (await reapWithdrawals({ db })).scanned ===
            report.scanned - 1);

    check("F12 running the sweep twice changes nothing either time",
        JSON.stringify(await reapWithdrawals({ db })) ===
            JSON.stringify(await reapWithdrawals({ db })));

    // Clean up so section G starts from a known wallet.
    await releaseWithdrawal(ivan, wFresh.id, { db });

    // ========================================================
    section("G. the complete conservation invariant");
    // ========================================================
    //
    //     locked_balance = SUM(live LOCKED escrow amounts)
    //                    + SUM(RESERVED withdrawal amounts)
    //
    // Proved against real rows. See this file's header for the
    // The escrow-only helper below is the formula the reconciler
    // used THROUGH STAGE 5. Stage 6A replaced it with the
    // complete one. It is kept here as a foil: G2 and G5 use it
    // to show that each term is genuinely load-bearing, which a
    // test written only against the corrected formula could not
    // demonstrate.

    /** The complete rule. */
    const completeExpectedLocked = async (userId) => {

        const escrow = await one(
            `SELECT COALESCE(
                 SUM(amount - released_amount), 0)::text AS t
             FROM escrows
             WHERE user_id = $1 AND status = 'LOCKED'`, [userId]);

        const reserved = await one(
            `SELECT COALESCE(SUM(amount), 0)::text AS t
             FROM withdrawals
             WHERE user_id = $1 AND status = 'RESERVED'`, [userId]);

        return big(escrow.t) + big(reserved.t);

    };

    /** What LedgerReconciliation.js does today: escrow only. */
    const escrowOnlyExpectedLocked = async (userId) =>
        big((await one(
            `SELECT COALESCE(
                 SUM(amount - released_amount), 0)::text AS t
             FROM escrows
             WHERE user_id = $1 AND status = 'LOCKED'`,
            [userId])).t);

    /** Withdrawals only - the other half, to prove both matter. */
    const withdrawalOnlyExpectedLocked = async (userId) =>
        big((await one(
            `SELECT COALESCE(SUM(amount), 0)::text AS t
             FROM withdrawals
             WHERE user_id = $1 AND status = 'RESERVED'`,
            [userId])).t);

    const lockedOf = async (userId) =>
        big((await walletOf(userId)).locked_balance);

    // ---- a genuine LOCKED escrow fixture ----
    //
    // escrows_single_owner requires a match_id OR a
    // tournament_id, so a real match row is created - the same
    // shape CancelWaitingMatchTest uses.
    const judy = await makeUser();

    const ESCROW_STAKE = 6 * ONE_USDT;

    const matchId = crypto.randomUUID();

    await db.query(
        `INSERT INTO matches (id, mode, entry_fee, pot_amount, status)
         VALUES ($1, '1V1', $2, $3, 'WAITING')`,
        [matchId, ESCROW_STAKE, ESCROW_STAKE]);

    await db.query(
        `INSERT INTO match_players
             (match_id, user_id, seat_number, status)
         VALUES ($1, $2, 1, 'JOINED')`, [matchId, judy]);

    // The escrow and the balance move together, exactly as
    // EscrowService would leave them.
    await db.query(
        `UPDATE wallets
         SET available_balance = available_balance - $1,
             locked_balance = locked_balance + $1
         WHERE user_id = $2`, [ESCROW_STAKE, judy]);

    await db.query(
        `INSERT INTO escrows (match_id, user_id, amount, status)
         VALUES ($1, $2, $3, 'LOCKED')`,
        [matchId, judy, ESCROW_STAKE]);

    check("G0 the escrow fixture is real and LOCKED",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE user_id = $1 AND status = 'LOCKED'`,
            [judy]) === 1 &&
        String(await lockedOf(judy)) === String(ESCROW_STAKE));

    // ---- 1. escrow only ----
    check("G1 a wallet locked purely by escrow satisfies the " +
        "COMPLETE invariant",
        await lockedOf(judy) === await completeExpectedLocked(judy),
        `${await lockedOf(judy)} vs ` +
        `${await completeExpectedLocked(judy)}`);

    check("G2 the withdrawals-only formula REJECTS that same " +
        "wallet - the escrow term is load-bearing",
        await lockedOf(judy) !==
            await withdrawalOnlyExpectedLocked(judy),
        "if this passes, the escrow term proves nothing");

    // ---- 3. escrow AND a reserved withdrawal ----
    const wJudy = await reserve(judy, 5 * ONE_USDT);

    check("G3 a wallet holding BOTH still satisfies the complete " +
        "invariant",
        await lockedOf(judy) === await completeExpectedLocked(judy),
        `${await lockedOf(judy)} vs ` +
        `${await completeExpectedLocked(judy)}`);

    check("G4 locked is now the SUM of both terms, not either one",
        await lockedOf(judy) ===
            big(ESCROW_STAKE) + big(5 * ONE_USDT) &&
        await lockedOf(judy) !==
            await escrowOnlyExpectedLocked(judy) &&
        await lockedOf(judy) !==
            await withdrawalOnlyExpectedLocked(judy));

    // ---- THE LATENT GAP, DEMONSTRATED ----
    check("G5 THE GAP STAGE 6A CLOSED: the escrow-only formula " +
        "DISAGREES with this correct wallet",
        await lockedOf(judy) !==
            await escrowOnlyExpectedLocked(judy),
        "this was the false LOCKED_MISMATCH; if this ever passes, " +
        "the withdrawal term has stopped being load-bearing");

    check("G6 and the size of the disagreement is exactly the " +
        "reserved withdrawal",
        await lockedOf(judy) - await escrowOnlyExpectedLocked(judy)
            === big(5 * ONE_USDT));

    // ---- 4. release removes it from the RESERVED term ----
    const lockedBeforeRelease = await lockedOf(judy);

    await releaseWithdrawal(judy, wJudy.id, { db });

    const lockedAfterRelease = await lockedOf(judy);

    check("G7 releasing drops locked_balance by exactly the " +
        "withdrawal amount",
        lockedBeforeRelease - lockedAfterRelease ===
            big(5 * ONE_USDT));

    check("G8 and removes it from the RESERVED term by exactly " +
        "the same amount",
        await withdrawalOnlyExpectedLocked(judy) === 0n);

    check("G9 the complete invariant still holds after release",
        await lockedOf(judy) === await completeExpectedLocked(judy));

    // ---- 5. CANCELLED contributes zero ----
    check("G10 the CANCELLED withdrawal contributes zero to the " +
        "RESERVED term",
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE user_id = $1 AND status = 'CANCELLED'`,
            [judy]) === 1 &&
        await withdrawalOnlyExpectedLocked(judy) === 0n);

    check("G11 with the withdrawal gone, escrow alone explains " +
        "the wallet again",
        await lockedOf(judy) ===
            await escrowOnlyExpectedLocked(judy) &&
        await lockedOf(judy) === big(ESCROW_STAKE));

    // ---- 6. the invariant holds for EVERY wallet, in SQL ----
    check("G12 the complete invariant holds for every wallet in " +
        "the database",
        await num(
            `SELECT COUNT(*)::int AS n
             FROM wallets w
             WHERE w.locked_balance <> (
                 COALESCE((
                     SELECT SUM(e.amount - e.released_amount)
                     FROM escrows e
                     WHERE e.user_id = w.user_id
                     AND e.status = 'LOCKED'), 0)
                 +
                 COALESCE((
                     SELECT SUM(x.amount)
                     FROM withdrawals x
                     WHERE x.user_id = w.user_id
                     AND x.status = 'RESERVED'), 0)
             )`) === 0);

    check("G13 that sweep is not vacuous - it examined every " +
        "wallet created here",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallets`) >= 10);

    // ---- 6. escrow fixture cleaned up ----
    await db.query(
        `DELETE FROM escrows WHERE match_id = $1`, [matchId]);

    await db.query(
        `UPDATE wallets
         SET available_balance = available_balance + $1,
             locked_balance = locked_balance - $1
         WHERE user_id = $2`, [ESCROW_STAKE, judy]);

    await db.query(
        `DELETE FROM match_players WHERE match_id = $1`, [matchId]);

    await db.query(`DELETE FROM matches WHERE id = $1`, [matchId]);

    check("G14 the escrow fixture was removed exactly, and the " +
        "wallet restored",
        await num(`SELECT COUNT(*)::int AS n FROM escrows`) === 0 &&
        await num(`SELECT COUNT(*)::int AS n FROM matches`) === 0 &&
        String((await walletOf(judy)).available_balance) ===
            String(START) &&
        String((await walletOf(judy)).locked_balance) === "0");

    check("G15 global conservation: every wallet still totals " +
        "what it was funded with",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallets
             WHERE available_balance + locked_balance <> ${START}`)
        === 0);

    // ========================================================
    section("I. production was never reachable");
    // ========================================================

    check("I1 every query ran on the scratch database",
        (await one("SELECT current_database() AS db")).db ===
            scratch);

    check("I2 the scratch name is not production",
        scratch !== productionName);

    check("I3 the application Pool never left it either",
        (await appPool.query("SELECT current_database() AS db"))
            .rows[0].db === scratch);

    check("I4 the harness still refuses production outright",
        (() => {
            try {
                assertNotProduction("pool_platform");
                return false;
            } catch {
                return true;
            }
        })());

} finally {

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
    `(${staticPassed} static, ${passed - staticPassed} against ` +
    "real PostgreSQL)\n");

process.exitCode = failed === 0 ? 0 : 1;
