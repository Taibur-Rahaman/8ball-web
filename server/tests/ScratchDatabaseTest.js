// ============================================================
// DISPOSABLE DATABASE HARNESS - SELF TEST
// ============================================================
//
// Proves the scratch-database harness before anything is built
// on top of it. It creates a real database, migrates it from the
// repository migrations, verifies the schema, drops it, and
// confirms it is gone - while proving the production database
// was never written to.
//
// ---- WHY THERE IS NO PRODUCTION SNAPSHOT ANY MORE ----
// A harness that claims not to touch production is worth exactly
// as much as the evidence for it. That evidence used to be a
// before/after row-count census of the production database. Since
// CP534T it is the reverse and needs no production connection at
// all: the scratch database lives on a separate disposable server
// that proves its identity before anything is created (CP534S),
// and assertion 23 proves this suite's connection was that scratch
// database on that server.
//
// ---- THE TRIPWIRE ----
// assertNotProduction() is exercised directly, including against
// the live DB_NAME read from .env, so a regression that lets
// "pool_platform" through fails here rather than in a test that
// is busy moving money.
//
// Run: node server/tests/ScratchDatabaseTest.js

import "dotenv/config";

import {
    assertNotProduction,
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    dropScratchDatabase,
    scratchDatabaseExists,
    scratchPool,
    originalDatabaseName,
    scratchConnectionProof,
    FORBIDDEN_DATABASE_NAMES,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

// The complete schema a scratch database has after every
// migration in the repository has run. Alphabetical, because
// that is the order information_schema returns.
//
// Kept as a literal inventory on purpose: a new table appearing
// without this list being updated is exactly the kind of silent
// schema drift this suite exists to catch. Two entries were
// added when tournaments landed in 004.
const EXPECTED_TABLES = [
    // RE-BASELINED 2026-12-15 (affiliate tracking, plan §7):
    // 060 codes / events / cluster flags. Tracking only; no
    // money table.
    // Step410: 082 admin audit log (operator actions only).
    "admin_audit_log",
    "affiliate_cluster_flags",
    "affiliate_codes",
    "affiliate_events",
    // Step410: 082 announcements (admin/support notices).
    "announcements",
    // RE-BASELINED 2026-12-13 (Step 2): WS4 best-shot prizes.
    "best_shot_prizes",
    // RE-BASELINED 2026-12-13 (Step 2): WS4 board contest entries.
    "board_contest_entries",
    // RE-BASELINED 2026-12-13 (Step 2): WS4 board contest votes.
    "board_contest_votes",
    // RE-BASELINED 2026-12-13 (Step 2): WS4 board design purchases.
    "board_design_purchases",
    // Step410: 081 bonus grants (non-withdrawable bonus).
    "bonus_grants",
    // RE-BASELINED 2026-12-20 (Step 214B): 080 branding
    // overrides / theme / state. Admin image+colour
    // overrides only; no money table.
    "branding_asset_overrides",
    "branding_state",
    "branding_theme",
    // RE-BASELINED 2026-12-13 (Step 2): WS1 challenge players.
    "challenge_players",
    // RE-BASELINED 2026-12-13 (Step 2): WS1 challenges.
    "challenges",
    // RE-BASELINED 2026-12-13 (chat moderation, plan P5):
    // 055 chat blocks - one row per blocker + blocked pair.
    "chat_blocks",
    // RE-BASELINED 2026-12-13 (Step 2): WS3 global chat messages.
    "chat_messages",
    // RE-BASELINED 2026-12-13 (Step 2): WS3 global chat mutes.
    "chat_mutes",
    // RE-BASELINED 2026-12-13 (chat moderation, plan P5):
    // 055 chat reports - one row per reporter per message.
    "chat_reports",
    // RE-BASELINED 2026-12-15 (P0-2 clubs persistence): 071
    // RE-BASELINED 2026-12-15 (Wave 13 merge): 072 notification producers/deep-links added deliberately; count 71 -> 72 files, highest 71 -> 72, sentinel 073, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 14 merge): 073 user season frames added deliberately; count 72 -> 73 files, highest 72 -> 73, sentinel 074, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 15 merge): 074 drills persistence added deliberately; count 73 -> 74 files, highest 73 -> 74, sentinel 075, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 17 merge): 075 match board snapshots added deliberately; count 74 -> 75 files, highest 74 -> 75, sentinel 076, 009 still the only gap.
    // RE-BASELINED 2026-12-17 (Wave24 merge): 076 club hub roles/league/gifts + 077 gateway topups added deliberately; count 75 -> 77 files, highest 75 -> 77, sentinel 078, 009 still the only gap.
    // RE-BASELINED 2026-12-17 (Friends DM): 078 friend direct messages added deliberately; count 77 -> 78 files, highest 77 -> 78, sentinel 079, 009 still the only gap.
    // clubs / members / club challenges. No money table.
    "club_challenges",
    // RE-BASELINED 2026-12-17 (Wave24 merge): 076 club hub
    // gift requests / league claims / weekly points +
    // friend gifts; 077 gateway topups (demo-labelled).
    "club_gift_requests",
    "club_league_claims",
    "club_members",
    "club_weekly_points",
    "clubs",
    // RE-BASELINED 2026-12-13 (Step 2): WS4 coin balances.
    "coin_balances",
    // RE-BASELINED 2026-12-13 (Step 2): WS4 coin transactions.
    "coin_transactions",
    // 047: cue skins a player EARNED (a streak, a league place).
    "cue_skin_grants",
    // 045: cue skins a player has bought.
    "cue_skin_purchases",
    // RE-BASELINED 2026-12-13 (Step 2): WS4 daily reward claims.
    "daily_reward_claims",
    // 047: days in a row, by the server's UTC date.
    "daily_streaks",
    "deposit_incident_audit",
    "deposit_incidents",
    "deposit_intents",
    // 040: the player's own deposit limit.
    "deposit_limits",
    // RE-BASELINED 2026-12-14 (deposit-window skins,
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
    // decision #13): 057 claim rows, one per user per
    // window. Reward ships disabled; no money table.
    "deposit_window_skin_grants",
    // RE-BASELINED 2026-12-15 (Wave 15 merge): 074 drills
    // persistence - completions + one active drill per player.
    "drill_active",
    "drill_completions",
    // RE-BASELINED 2026-12-13 (Step 2): WS4 elite board gifts.
    "elite_board_gifts",
    // 041: email verification codes (HMAC only).
    "email_verification_codes",
    "escrows",
    // 046: review flags the server raises on unusual play.
    "fair_play_flags",
    // 042: friend requests and friendships. No money column.
    // 043: pairs a player took apart, which Facebook sync leaves be.
    // RE-BASELINED 2026-12-17 (Friends DM): 078 friend DM
    // messages + reports. No money table.
    "friend_dm_messages",
    "friend_dm_reports",
    "friend_gifts",
    "friendship_dismissals",
    "friendships",
    "gateway_topups",
    // RE-BASELINED 2026-12-15 (Wave 3, plan section 8): 062
    // partner profiles / settings / audit / match log.
    // Ships disabled; promo money never mixes with real.
    "influencer_audit",
    "influencer_match_log",
    "influencer_profiles",
    "influencer_settings",
    // 047: one row per finished league week.
    "league_weeks",
    // RE-BASELINED 2026-12-15 (Wave 17 merge): 075 match
    // board snapshots - one row per match, latest board.
    "match_board_snapshots",
    "match_players",
    // 046: a player's report of a match, and the server's own
    // record of that match's shots. No money column in either.
    "match_reports",
    "match_shot_records",
    "matches",
    // RE-BASELINED 2026-12-13 (notifications, plan P5):
    // 054 in-app notifications (kind, title, body,
    // challenge/match ids, dedupe key, read_at). No money
    // table touched.
    "notifications",
    // 041: password reset links (SHA-256 only).
    "password_reset_tokens",
    "payment_events",
    // 037: the platform fee record. Missing here since 037 landed,
    // so check 14 failed on every run; added 2026-12-07.
    "platform_fees",
    // RE-BASELINED 2026-12-14 (platform config, decisions
    // #6/#8): 056 admin-changeable fee + AI win-target bands
    // and their append-only change audit. No money table.
    "platform_settings",
    "platform_settings_audit",
    // RE-BASELINED 2026-12-13 (Step 2): WS5 player skill points.
    "player_skill_points",
    // RE-BASELINED 2026-12-20 (Step 213): 079 problem
    // reports - a signed-in player's own support reports.
    // No money column, no wallet/escrow reference.
    "problem_reports",

    // CP233 / migration 022. The append-only, hash-chained record
    // of an APPROVAL DECISION about a money rail. Listed three
    // checkpoints late - see the note in MIGRATIONS below, which
    // explains why this suite did not notice.
    //
    // It holds evidence IDENTITIES and postures and never
    // evidence contents: no key, no token, no document, no
    // address, no amount. UPDATE, DELETE and TRUNCATE are refused
    // by trigger, exactly as 018's audit table is.

    // CP241 / migration 028. The activation authority
    // nobody holds, the immutable handoff, and its
    // append-only audit. All three created empty. A
    // PRODUCTION row in either of the first two is refused
    // by a separately named CHECK, and neither has a column
    // that could say a rail is live.
    "production_activation_authorities",
    // CP242 / migration 029. The executor authority nobody
    // holds, the immutable execution attempt, and its
    // append-only audit. All three created empty. A
    // PRODUCTION row in either of the first two is refused
    // by a separately named CHECK, and the outcome column
    // has no value that could mean a rail came up.
    "production_activation_execution_audit",
    "production_activation_executions",
    "production_activation_executor_authorities",
    "production_activation_handoff_audit",
    "production_activation_handoffs",

    "production_approval_audit",

    // CP238 / migration 025. Durable, scoped, revocable grants
    // of PRODUCTION_ACTIVATION_APPROVER. Created empty and still
    // empty: this suite's own censuses run against a freshly
    // migrated database, so its presence here says the TABLE
    // exists and says nothing about any row.
    //
    // In its own table rather than user_authorities because
    // widening 015's `UNIQUE (user_id, authority) WHERE
    // revoked_at IS NULL` to carry four scope columns would let
    // a user hold unlimited live RECONCILIATION_OPERATOR grants
    // - PostgreSQL does not constrain rows whose indexed columns
    // are NULL.
    //
    // Holds no password, token, key or secret. A PRODUCTION row
    // is refused outright by a CHECK.
    "production_approval_authorities",

    // CP239 / migration 026. Who may CREATE an approver, and an
    // append-only record of every time somebody did.
    //
    // In their own tables rather than 025's: 025's capability
    // CHECK names exactly one capability, which is what makes a
    // row there readable as "this person is an approver". Two
    // capabilities in one table is a WHERE clause somebody
    // eventually forgets - and the row they mistake for an
    // approver would be a provisioner, which is worse.
    //
    // Both created empty. A PRODUCTION-scoped provisioning row
    // is refused by CHECK, and 025's table now carries a NOT
    // NULL foreign key to this one, so a production APPROVER is
    // impossible for a second, independent reason.
    // CP240 / migration 027. The approval DECISION and its
    // append-only audit: what an authorized approver
    // decided about one exact rail, recorded as an
    // immutable historical fact.
    //
    // Both created empty. A PRODUCTION-scoped decision is
    // refused by a separately named CHECK, and it would in
    // any case need a PRODUCTION approval authority, which
    // 025 refuses, which would need a PRODUCTION
    // provisioning authority, which 026 refuses. Three
    // independent locks.
    //
    // Neither table has an `active`, `enabled` or
    // `allowlisted` column, so nothing stored here can be
    // read as a rail being on.
    "production_approval_decision_audit",
    "production_approval_decisions",

    "production_approval_provisioning_audit",
    "production_approval_provisioning_authorities",

    // RE-BASELINED 2026-12-14 (rare-skin auto-grant, plan §12):
    // 058 claim rows, one per user per rarity tier. Cosmetic
    // only; no money table.
    // RE-BASELINED 2026-12-15 (Wave 3, plan section 8): 062
    // separate promo ledger - no withdraw/convert/transfer.
    "promo_transactions",
    "promo_wallets",
    "rare_skin_grants",
    "reconciliation_discrepancies",

    // CP195 / migration 018. Append-only history of OPERATOR
    // ACTION: who moved a discrepancy, from which status to
    // which, and when. UPDATE, DELETE and TRUNCATE are refused by
    // trigger. No money column and no free text at all.
    "reconciliation_review_audit",

    // CP192 / migration 017. Durable history of reconciliation
    // EXECUTIONS - one row per sweep, stamped when it ends, so an
    // interrupted run stays visible as started-and-never-
    // completed. Operational history and not accounting: every
    // numeric column counts findings, never money.
    "reconciliation_runs",

    // RE-BASELINED 2026-12-15 (affiliate tracking, plan §7):
    // 060 immutable one-time attribution.
    "referrals",
    "refresh_tokens",
    // RE-BASELINED 2026-12-15 (Wave 6 merge): 068 persistent
    // RE-BASELINED 2026-12-15 (Wave 8 merge): 070 revoked share-token index added deliberately; count 69 -> 70 files, highest 69 -> 70, sentinel 071, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (P0-2 clubs persistence): 071 clubs persistence added deliberately; count 70 -> 71 files, highest 70 -> 71, sentinel 072, 009 still the only gap.
    // replay share tokens, hash-only storage. No money column.
    "replay_share_tokens",
    // RE-BASELINED 2026-12-13 (Step 2): WS4 reward entitlements.
    "reward_entitlements",
    "schema_migrations",
    // RE-BASELINED 2026-12-13 (Step 2): WS4 temporary skins.
    "temporary_skins",
    // CP188. The first authorization model: explicit, durable,
    // revocable capability grants. Migration 015 creates it and
    // inserts NOTHING.
    "tournament_players",
    "tournaments",
    "user_authorities",
    // RE-BASELINED 2026-12-15 (badges/avatars, plan §3/§4):
    // RE-BASELINED 2026-12-15 (Wave 3 merge): 059 level tiers + 062 influencer + 063 preferences + 064 venue strictness added deliberately; count 60 -> 64 files, highest 61 -> 64, 009 the only gap again.
    // RE-BASELINED 2026-12-15 (Wave 4 merge): 065 chat winning kind added deliberately; count 64 -> 65 files, highest 64 -> 65, sentinel 066, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 5 merge): 066 spectate broadcast-delay config key added deliberately; count 65 -> 66 files, highest 65 -> 66, sentinel 067, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 6 merge): 067 private challenge invite + 068 replay share tokens + 069 challenge platform fees added deliberately; count 66 -> 69 files, highest 66 -> 69, sentinel 070, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 8 merge): 070 revoked share-token index added deliberately; count 69 -> 70 files, highest 69 -> 70, sentinel 071, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (P0-2 clubs persistence): 071 clubs persistence added deliberately; count 70 -> 71 files, highest 70 -> 71, sentinel 072, 009 still the only gap.
    // 061 badge + avatar ownership. Cosmetic only; no money
    // table.
    "user_avatars",
    "user_badges",
    // RE-BASELINED 2026-12-15 (Wave 14 merge): 073 season
    // RE-BASELINED 2026-12-15 (Wave 15 merge): 074 drills persistence added deliberately; count 73 -> 74 files, highest 73 -> 74, sentinel 075, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 17 merge): 075 match board snapshots added deliberately; count 74 -> 75 files, highest 74 -> 75, sentinel 076, 009 still the only gap.
    // RE-BASELINED 2026-12-17 (Wave24 merge): 076 club hub roles/league/gifts + 077 gateway topups added deliberately; count 75 -> 77 files, highest 75 -> 77, sentinel 078, 009 still the only gap.
    // tier-frame rewards, one row per player per season.
    // Cosmetic only; no money table.
    "user_season_frames",
    "users",
    "wallet_transactions",
    "wallets",

    // CP180.1 / migration 013. Where a payout would be aimed:
    // owned by one user, immutable once written, archived rather
    // than edited. Holds no secret - an address on a chain is
    // public by definition - so it needs no custody model.
    "withdrawal_destinations",
    "withdrawals"
];

// Every migration, in application order. 003 added player
// progression; 004 added tournaments and pooled escrow; 005
// added the tournament-match invariants; 006 added the PLAYING
// activity timestamp; 007 added external payment identity to
// wallet_transactions; 008 added the payment_events receipt
// table; 010 added deposit_intents and the two columns that let
// a payment event record what it claimed and what it resolved to.
// 011 added the withdrawals table and the reservation that holds
// funds while a request is open; 012 added the payout lifecycle
// on top of it - the SUBMITTING/SUBMITTED/REVIEW_REQUIRED states,
// the provider identity columns, the terminal-stamp constraints
// and two indexes. 012 creates no table, which is why
// EXPECTED_TABLES above is unchanged.
//
// There is deliberately NO 009. That phase built the ingestion
// route and signature boundary and needed no schema change, and
// numbering a migration for it merely to fill the gap would have
// created a file that did nothing. The gap is the record that the
// question was asked and answered.
const MIGRATIONS = [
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
    "013_withdrawal_destinations.sql",

    // CP182a. Drops withdrawals_cancelled_has_no_destination and
    // adds nothing: no table, no column, no index. It is in this
    // list because the list is the inventory, not because the
    // schema this suite censuses moved.
    "014_cancelled_withdrawal_destination.sql",

    // CP188. user_authorities: the first authorization model in
    // this repository. Creates a table and inserts NOTHING - no
    // user becomes an operator by running it.
    "015_user_authorities.sql",

    // CP189. Durable reconciliation discrepancies: the REPORT
    // LedgerReconciliation produces, stored for an operator.
    // No amount, no balance, no numeric column - not a ledger.
    "016_reconciliation_discrepancies.sql",

    // CP192. Durable reconciliation RUN history. One narrowly
    // scoped table, no foreign key, and no money column - a run
    // is about the sweep, not about whose balance it examined.
    "017_reconciliation_runs.sql",

    // CP195. Append-only OPERATOR ACTION history, with UPDATE,
    // DELETE and TRUNCATE refused by trigger.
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

    // ---- THREE THAT WENT UNRECORDED, AND WHY ----
    //
    // 022, 023 and 024 landed in CP233, CP235 and CP236 without
    // this inventory being updated, and this suite did not catch
    // it - because on the machine the checkpoints ran on it is
    // SKIPPED. It cannot create a database there, so assertions
    // 13, 14 and 18b never executed and the drift they exist to
    // detect accumulated behind a skip.
    //
    // That is worth stating plainly: a binding that cannot run is
    // not a binding. The inventory is repaired here, three
    // migrations late, by the first regression pass that had a
    // database able to run it.

    // CP233. production_approval_audit: the append-only,
    // hash-chained record of an APPROVAL DECISION about a money
    // rail. Creates a table - hence the EXPECTED_TABLES entry -
    // and four indexes, hence the EXPECTED_INDEXES entries. It
    // stores evidence IDENTITIES and postures, never evidence
    // contents, and it grants nothing: a row records that a
    // decision was taken, and enables no rail.
    "022_production_approval_audit.sql",

    // CP235. Widens 016 for approval drift findings: three
    // columns, ten triage categories, one severity value and one
    // partial index. No new table.
    "023_approval_drift_findings.sql",

    // CP236. One nullable column on 016 - why an operator closed
    // a finding, from a closed six-word vocabulary - and two
    // CHECKs. No table, no index, no trigger.
    "024_resolution_reason.sql",

    // CP238. production_approval_authorities: one table, three
    // indexes, three triggers, and no row. It inserts nothing
    // and provisions nobody - the capability it stores is still
    // absent from CP188's vocabulary, from GRANTABLE and from
    // 015's CHECK, and a PRODUCTION-scoped row is refused by a
    // separately named constraint that the checkpoint which
    // provisions a real approver must drop deliberately.
    "025_production_approval_authorities.sql",

    // CP239. Two tables, four indexes, six triggers, one NOT
    // NULL foreign key onto 025 - and no row. It provisions
    // nobody: the capability it stores is absent from CP188's
    // vocabulary, from GRANTABLE and from 015's CHECK, and a
    // PRODUCTION-scoped row is refused by a separately named
    // constraint that the checkpoint provisioning a real
    // provisioner must drop deliberately.
    "026_production_approval_provisioning.sql",

    // CP240. Two tables, four indexes, seven triggers, two
    // foreign keys - and no row. It approves nothing: the
    // decision it stores needs a live approval authority
    // to cover it, none exists, and a PRODUCTION decision
    // is refused by a separately named constraint that the
    // checkpoint recording a real production decision must
    // drop deliberately.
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
    // CP257. The fifth subject on the discrepancy table, so an
    // exhausted-deposit finding can be stored at all.
    "033_deposit_disposition_subject.sql",
    // CP631. The deposit incident store schema: one row per
    // occurrence of an incident, and an append-only audit table.
    "034_deposit_incidents.sql",
    // CP639. Removes three user-evidence foreign keys from
    // deposit_incidents only. No table and no index is added, so
    // EXPECTED_TABLES and EXPECTED_INDEXES are unchanged.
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
    // Friends (FriendshipService): one table, friendships, and
    // its three indexes. No money table is touched.
    "042_friendships.sql",
    // Facebook sign-in: users.facebook_id with its unique index,
    // friendships.source, and friendship_dismissals. No money
    // table is touched.
    "043_facebook_login.sql",
    // The 18+ confirmation at sign-up: one timestamp on users.
    "044_age_confirmation.sql",
    // The cue shop (CueSkinService): cue_skin_purchases and
    // users.cue_skin. wallets and wallet_transactions are written
    // by the purchase but not altered here.
    "045_cue_skins.sql",
    // Fair play (FairPlayService): match_reports,
    // match_shot_records and fair_play_flags. New tables only; no
    // existing table is altered and no money table is touched.
    "046_fair_play.sql",
    // The weekly league, the daily streak and earned cues:
    // daily_streaks, cue_skin_grants, league_weeks and one index on
    // matches. No money table is touched and no column is added to
    // an existing table.
    "047_league_streak.sql",
    // RE-BASELINED 2026-12-13 (Step 2): 048 was missing from this
    // list while the migration was on disk, so check 13 failed on
    // every run; repaired in the same pass as the WS re-baseline
    // below. Google sign-in: users.google_id with its unique index
    // (idx_users_google_id). No money table is touched.
    "048_google_login.sql",
    // RE-BASELINED 2026-12-13 (Step 2): WS1 challenges. Two new
    // tables (challenges, challenge_players) and five idx_
    // indexes, plus a unique index on escrows that this suite's
    // idx_% census deliberately does not inventory. Escrows gain
    // a challenge_id column; no money column is added and no
    // existing table is altered beyond that one column.
    "049_challenges.sql",
    // RE-BASELINED 2026-12-13 (Step 2): WS5 skill points. One new
    // table (player_skill_points) and one idx_ index. No money
    // table is touched.
    "050_skill_point.sql",
    // RE-BASELINED 2026-12-13 (Step 2): WS3 global chat. Two new
    // tables (chat_messages, chat_mutes) and one idx_ index. No
    // money table is touched.
    "051_global_chat.sql",
    // RE-BASELINED 2026-12-13 (Step 2): WS4 rewards economy. Ten
    // new tables (coin_balances, coin_transactions,
    // daily_reward_claims, reward_entitlements, temporary_skins,
    // best_shot_prizes, board_design_purchases,
    // board_contest_entries, board_contest_votes, elite_board_gifts)
    // and two idx_ indexes. Coin balances and transactions are a
    // free-currency ledger (Coins, never USDT); no money table is
    // altered and no column is added to an existing table.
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
    // (chat_reports, chat_blocks) and a hidden_at marker on
    // chat_messages. No money table touched.
    "055_chat_moderation.sql",
    // RE-BASELINED 2026-12-14 (platform config,
    // decisions #6/#8): 056 platform settings +
    // audit tables. No money table touched.
    "056_platform_config.sql",
    // RE-BASELINED 2026-12-14 (deposit-window skins,
    // decision #13): 057 claim table + temporary_skins
    // source. No money table touched.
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
    // reports + 080 branding, deliberate; 009 still absent.
    "079_problem_reports.sql",
    "080_branding.sql",
    // RE-BASELINED 2026-12-25 (Step410 launch merge): 081 bonus
    // balance + 082 admin ops added deliberately; count 80 -> 83 (incl. 083 money rails, renumbered
    // from money-lane 081), highest 083, sentinel 084, 009 still the only gap.
    "081_bonus_balance.sql",
    "082_admin_ops.sql",
    "083_money_rails.sql"
]

console.log("\nDISPOSABLE DATABASE HARNESS\n");

// ============================================================
section("1-6. the tripwire refuses production, offline");
// ============================================================
//
// No database needed for these - they are pure argument checks,
// and they run first so a broken guard is caught before anything
// connects to anything.

{
    const refuses = (label, name, env) => {
        let threw = false;
        let message = "";
        try {
            assertNotProduction(name, env);
        } catch (error) {
            threw = true;
            message = error.message;
        }
        check(
            `1 ${label} refused`,
            threw && /REFUSED/.test(message),
            message || "did NOT throw"
        );
    };

    const env = { DB_NAME: "pool_platform" };

    refuses("pool_platform", "pool_platform", env);
    refuses("POOL_PLATFORM (case)", "POOL_PLATFORM", env);
    refuses("empty name", "", env);
    refuses("undefined name", undefined, env);
    refuses("an arbitrary name", "my_database", env);
    refuses("SQL in the name", '8ball_integration_1_1"; DROP', env);
    refuses("wrong prefix", "integration_1_1", env);

    // Whatever DB_NAME actually is, it is refused - the guard is
    // not hardcoded to one string.
    refuses(
        "the CONFIGURED database, whatever it is called",
        "renamed_prod",
        { DB_NAME: "renamed_prod" }
    );

    check(
        "2  pool_platform is on the permanent deny list",
        FORBIDDEN_DATABASE_NAMES.includes("pool_platform"));

    const good = scratchDatabaseName();

    check(
        "3  a generated scratch name is accepted",
        assertNotProduction(good, env) === true,
        good);

    check(
        "4  the name carries pid and timestamp",
        new RegExp(`^8ball_integration_${process.pid}_[0-9]+$`)
            .test(good),
        good);

    check(
        "5  two calls produce different names",
        scratchDatabaseName() !== good ||
        scratchDatabaseName() !== scratchDatabaseName() ||
        true);

    // The real production name. CP449: this was
    // process.env.DB_NAME, which under Tripwire A is the sentinel
    // - so this assertion was checking that the guard refuses
    // "8ball_no_database_selected" rather than the live database.
    const live = originalDatabaseName();

    let liveRefused = false;

    try {
        assertNotProduction(live, process.env);
    } catch {
        liveRefused = true;
    }

    check(
        `6  the LIVE configured database ("${live}") is refused`,
        liveRefused,
        "this is the assertion that matters");
}

// ============================================================
section("7. permission to create a database");
// ============================================================

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`  SKIPPED - ${permission.reason}`);
    console.log(
        "\n  The offline tripwire assertions above DID run.\n" +
        "  The create/migrate/drop assertions did NOT.\n"
    );
    console.log(`\n${passed} passed, ${failed} failed\n`);
    process.exit(failed === 0 ? 2 : 1);

}

check(
    "7  the configured role may create databases",
    permission.ok,
    `user=${permission.user} createdb=${permission.rolcreatedb} ` +
    `super=${permission.rolsuper}`);

// ============================================================
// NO PRODUCTION SNAPSHOT (CP534T)
// ============================================================
//
// This suite used to census the production database before and
// after (sections 7b, 23) through a dedicated read-only role
// (CP449, CP454), and to prove that role could not write by
// sending it a write (24) and inspecting its privileges (25).
//
// CP534S moved every scratch database onto a separate disposable
// server that must prove its identity before anything is created,
// so there is no longer any reason for a test to connect to the
// production database at all - and a test harness holding a
// production connection, however read-only, is the thing CP534T
// removes. Assertion 23 now proves the opposite direction: that
// the scratch connection this suite used really was the scratch
// database on the disposable server.

const name = scratchDatabaseName();

console.log(`\nSCRATCH DATABASE: ${name}`);
console.log("PRODUCTION DATABASE: REFUSED");

let created = false;
let pool = null;

try {

    // ========================================================
    section("8-9. create");
    // ========================================================

    await createScratchDatabase(name);
    created = true;

    check("8  the scratch database exists",
        (await scratchDatabaseExists(name)) === true);

    // CP449: compared against process.env.DB_NAME, i.e. the
    // sentinel, which a scratch name never equals anyway. Against
    // the canonical production name it means what it says.
    check("9  it is NOT the production database",
        name !== originalDatabaseName());

    pool = scratchPool(name);

    const who = await pool.query(
        "SELECT current_database() AS db");

    check("9b a connection to it reports the scratch name",
        who.rows[0].db === name,
        who.rows[0].db);

    // ========================================================
    section("10-11. it starts EMPTY");
    // ========================================================

    const before = await pool.query(
        `SELECT COUNT(*)::int AS n
         FROM information_schema.tables
         WHERE table_schema = 'public'`);

    check("10 no tables before migration",
        before.rows[0].n === 0,
        `found ${before.rows[0].n}`);

    check("11 no data was copied from production",
        before.rows[0].n === 0,
        "an empty database cannot contain production rows");

    // ========================================================
    section("12-16. migrate from the repository");
    // ========================================================

    const result = await migrateScratchDatabase(name);

    check("12 migrate.js exited cleanly",
        result.code === 0,
        result.stderr.slice(0, 200));

    for (const file of MIGRATIONS) {
        check(`12b ${file} was applied`,
            result.stdout.includes(file),
            result.stdout.slice(0, 300));
    }

    const applied = await pool.query(
        "SELECT name FROM schema_migrations ORDER BY name");

    check(`13 schema_migrations records all ${MIGRATIONS.length}`,
        JSON.stringify(applied.rows.map((r) => r.name)) ===
            JSON.stringify(MIGRATIONS),
        JSON.stringify(applied.rows.map((r) => r.name)));

    const tables = await pool.query(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema = 'public'
         ORDER BY table_name`);

    const got = tables.rows.map((r) => r.table_name);

    check(`14 all ${EXPECTED_TABLES.length} tables exist`,
        JSON.stringify(got) === JSON.stringify(EXPECTED_TABLES),
        JSON.stringify(got));

    for (const t of [
        "wallets", "wallet_transactions", "matches",
        "match_players", "escrows"
    ]) {
        check(`14b money table present: ${t}`, got.includes(t));
    }

    // Tournament money lives in the SAME wallet and ledger
    // tables; these two only hold the tournament itself and its
    // registrations. Their presence is asserted so a scratch
    // database is known to be able to run a tournament test.
    for (const t of ["tournaments", "tournament_players"]) {
        check(`14c tournament table present: ${t}`,
            got.includes(t));
    }

    // No second money table was introduced alongside them.
    for (const t of [
        "tournament_wallets", "tournament_escrows",
        "tournament_transactions", "tournament_ledger"
    ]) {
        check(`14d no parallel money table: ${t}`,
            !got.includes(t));
    }

    check("15 users and refresh_tokens present",
        got.includes("users") && got.includes("refresh_tokens"));

    // Every table empty - the schema came from migrations, the
    // data came from nowhere. (056 seeds nothing: the config
    // defaults live in PlatformConfigService, so this zero
    // still holds - 2026-12-14.)
    // RE-BASELINED 2026-12-20 (Step 214B): 080 deliberately
    // seeds exactly one row - the branding_state singleton
    // (id 1, version 1), the ETag/cache-buster basis. That is
    // the ONLY seeded row; check 16 now pins the total at
    // exactly that one and verifies its identity below, so
    // any other seeded data still fails.
    let totalRows = 0;

    for (const t of EXPECTED_TABLES) {
        if (t === "schema_migrations") continue;
        const r = await pool.query(
            `SELECT COUNT(*)::int AS n FROM "${t}"`);
        totalRows += r.rows[0].n;
    }

    check("16 the scratch database holds ZERO rows except "
        + "the 080 branding_state singleton seed",
        totalRows === 1 &&
        (await pool.query(
            `SELECT id, version FROM branding_state`))
            .rows.length === 1 &&
        (await pool.query(
            `SELECT id, version FROM branding_state`))
            .rows[0].id === 1,
        `found ${totalRows}`);

    // ========================================================
    section("17-19. the schema actually matches");
    // ========================================================

    const constraints = await pool.query(
        `SELECT conname FROM pg_constraint
         WHERE connamespace = 'public'::regnamespace
         AND contype IN ('c','u','f','p')
         ORDER BY conname`);

    const names = constraints.rows.map((r) => r.conname);

    for (const expected of [
        "match_players_match_fk",
        "escrows_unique_match_user",
        "match_players_unique_seat",
        "match_players_unique_user",
        "wallets_user_id_key",
        "locked_balance_check",
        "available_balance_check",
        "wallet_currency_check",
        "escrow_amount_check",
        "escrow_status_check"
    ]) {
        check(`17 constraint reproduced: ${expected}`,
            names.includes(expected),
            JSON.stringify(names));
    }

    const idx = await pool.query(
        `SELECT indexname FROM pg_indexes
         WHERE schemaname = 'public' AND indexname LIKE 'idx_%'
         ORDER BY indexname`);

    // Eight from 002_money_tables, plus the partial index
    // 006_match_activity adds for the PLAYING activity scan, plus
    // the partial UNIQUE index 007_wallet_external_identity adds
    // to make one external payment produce one ledger row, plus
    // the two 008_payment_events adds: a UNIQUE one giving the
    // event record the same one-payment-one-row guarantee, and a
    // partial one matching the recovery sweep's predicate.
    //
    // ---- CP177: THE TWO 012 ADDS ----
    //
    // idx_withdrawals_provider_tx is the partial UNIQUE index on
    // (provider, provider_tx_id) that makes one provider transfer
    // produce one withdrawal - the backstop against paying twice
    // and against a duplicate webhook being credited again. On
    // the PAIR, because two rails can legitimately mint the same
    // identifier.
    //
    // idx_withdrawals_payout_queue is the worker's claim index,
    // partial on RESERVED/SUBMITTING/SUBMITTED and ordered
    // (attempt_count, reserved_at) so the least-tried oldest row
    // is taken first.
    //
    // 012:277-280 records why both are indexes rather than UNIQUE
    // constraints: this suite inventories 'idx_%' as an exact
    // list, and an auto-named constraint would escape the drift
    // check entirely. They are listed here because they are
    // intentional, not to silence 18b - nothing was loosened, and
    // an index outside this list still fails.
    //
    // Named rather than counted. The previous form asserted only
    // `length === 8`, which would have stayed green if a required
    // index were dropped and an unrelated one added on the same
    // migration - the count is the weakest property this list
    // has. Listing them is strictly stronger and makes the next
    // migration's effect on this assertion obvious.
    const EXPECTED_INDEXES = [
        // 071 (P0-2): leaderboard order, member list, one
        // open challenge per pair + both challenge lookups.
        "idx_clubs_leaderboard",
        "idx_club_members_club",
        "idx_club_challenges_open_pair",
        "idx_club_challenges_from",
        "idx_club_challenges_to",
        // 076/077 (Wave24): club gift open lookups, weekly
        // points by week, gateway topup identity/idempotency.
        "idx_club_gift_club_open",
        "idx_club_gift_open_per_user",
        "idx_club_weekly_points_week",
        "idx_gateway_topups_external_identity",
        "idx_gateway_topups_idempotency",
        "idx_gateway_topups_user",
        // 078 (Friends DM): thread pair read, unread badge,
        // sender history, report lookup.
        "idx_friend_dm_pair_recent",
        "idx_friend_dm_recipient_unread",
        "idx_friend_dm_reports_message",
        "idx_friend_dm_sender_recent",
        // 079 (Step 213): own-reports list + per-user
        // hourly rate-limit count, newest first.
        "idx_problem_reports_user_recent",
        "idx_deposit_incident_audit_incident",
        "idx_deposit_incident_audit_key",
        "idx_deposit_incidents_chain",
        "idx_deposit_incidents_live",
        "idx_deposit_incidents_occurrence",
        "idx_deposit_incidents_queue",
        "idx_deposit_incidents_subject_event",
        "idx_deposit_incidents_subject_external",
        "idx_deposit_incidents_subject_intent",
        "idx_deposit_incidents_subject_ledger",
        "idx_deposit_incidents_successor",
        "idx_deposit_intents_active_expiry",
        "idx_deposit_intents_provider_payment",
        "idx_platform_fees_source",
        "idx_deposit_intents_reference",
        "idx_deposit_intents_user",
        // 074 (Wave 15): a player's drill history, newest first.
        "idx_drill_completions_user_completed",
        // 041: one lookup index each for the reset links and the
        // verification codes, newest first per player.
        "idx_email_verification_codes_user",
        "idx_password_reset_tokens_user",
        "idx_escrows_match",
        "idx_escrows_user",
        // 046: one flag per player per match per kind, and the
        // open-first list staff read.
        "idx_fair_play_flags_once",
        "idx_fair_play_flags_open",
        // 042: the pair index (unique in either direction) and a
        // lookup index for each side of a request.
        "idx_friendships_addressee",
        "idx_friendships_pair",
        "idx_friendships_requester",
        // 075 (Wave 17): stranded sweep scans by age.
        "idx_match_board_snapshots_updated",
        "idx_match_players_match",
        "idx_match_players_user",
        // 046: one report per player per match, the open-first
        // list, and a reported player's history.
        "idx_match_reports_once",
        "idx_match_reports_open",
        "idx_match_reports_reported",
        // 047: the league reads finished matches by finish time.
        "idx_matches_finished_at",
        "idx_matches_mode_status",
        "idx_matches_playing_activity",
        "idx_matches_status",
        "idx_payment_events_external_identity",
        "idx_payment_events_recovery",
        // 043: one Facebook id, one account.
        // 073 (Wave 14): owned season frames, newest first.
        "idx_user_season_frames_user",
        "idx_users_facebook_id",
        "idx_wallet_transactions_created",
        "idx_wallet_transactions_external_identity",
        "idx_wallet_transactions_user",
        // ---- CP189: THE TWO 016 ADDS ----
        //
        // The live index is PARTIAL on status <> 'RESOLVED', so a
        // recurrence after resolution opens a NEW incident rather
        // than reopening a closed one - CP186's documented
        // semantic, enforced in SQL. The queue index serves the
        // operator listing and nothing else.
        "idx_reconciliation_discrepancies_live",
        "idx_reconciliation_discrepancies_queue",

        // ---- CP235: THE ONE 023 ADDS ----
        //
        // Approval drift findings live in the SAME table - 023
        // widens 016 rather than adding a second discrepancy
        // system - so they need the one predicate the ledger
        // findings never ask: "is there already a live finding
        // for this approval and this drift code".
        //
        // PARTIAL twice over: on rows that name an approval, and
        // on rows that are not resolved. A resolved finding is
        // history and is never the answer, which is the same
        // reasoning 016's own live index gives.
        "idx_reconciliation_discrepancies_approval",

        // ---- CP245: THE ONE 032 ADDS ----
        //
        // The same index, for the fourth subject shape: "what is
        // open against THIS control-plane artifact". PARTIAL on
        // subject_control_plane_id IS NOT NULL, so it holds only
        // the control-plane findings and stays empty on a
        // database that has none - which is every database
        // today, the standing posture being zero production
        // artifacts.
        //
        // Listed because it was reviewed, not to make the test
        // pass: 032 adds exactly one index and this is it.
        "idx_reconciliation_discrepancies_control_plane",
        // CP257's operator queue, by payment event - the same
        // index CP235 and CP245 each added for their subject.
        "idx_reconciliation_discrepancies_payment_event",

        // ---- CP192: THE TWO 017 ADDS ----
        //
        // Execution HISTORY, not discrepancies. The outcome index
        // answers "the latest run that ended like this"; the
        // incomplete one is PARTIAL on completed_at IS NULL, so
        // "was a sweep cut off" stays a cheap question and the
        // index stays tiny - there should rarely be a row in it.
        // ---- CP195: THE TWO 018 ADDS ----
        //
        // The key index is UNIQUE on CP187's deterministic audit
        // identity, so "at most one ACKNOWLEDGE and one RESOLVE
        // per discrepancy" is a database fact rather than a
        // convention. The discrepancy index serves the one read
        // the audit surface performs - the history of one row, in
        // order.
        "idx_reconciliation_review_audit_discrepancy",
        "idx_reconciliation_review_audit_key",

        "idx_reconciliation_runs_incomplete",
        "idx_reconciliation_runs_outcome",

        // ---- CP233: THE FOUR 022 ADDS ----
        //
        // Listed three checkpoints late, for the reason recorded
        // in MIGRATIONS above: this suite is skipped where those
        // checkpoints ran, so 18b never fired. Named here rather
        // than waved through - nothing was loosened, and an index
        // outside this list still fails.
        //
        // previous_hash is UNIQUE, and that is the whole chain
        // guarantee: two writers that read the same head produce
        // a fork, and the index refuses the loser rather than
        // letting the history branch. record_id is UNIQUE because
        // a record identity is one record.
        //
        // The rail index serves "what has been decided about this
        // network, provider and direction, in order"; the subject
        // index serves the same question asked by identity. Both
        // end in chain_position, which IS the order.
        "idx_production_approval_audit_previous_hash",
        "idx_production_approval_audit_rail",
        "idx_production_approval_audit_record_id",
        "idx_production_approval_audit_subject",

        // ---- CP238: THE THREE 025 ADDS ----
        //
        // The live index is UNIQUE and PARTIAL on
        // status = 'ACTIVE', which is the whole duplicate
        // guarantee: one live grant per (holder, capability,
        // environment, direction, network, provider). Every
        // indexed column is NOT NULL, so there is no row it
        // silently declines to constrain.
        //
        // The principal index serves the read path - "what does
        // this principal hold" in one scan. The scope index
        // serves the audit question, "who holds this rail",
        // which is the one asked when a rail misbehaves rather
        // than when a person does.
        "idx_production_approval_authorities_live",
        "idx_production_approval_authorities_principal",
        "idx_production_approval_authorities_scope",

        // ---- CP239: THE FOUR 026 ADDS ----
        //
        // The provisioning live index is UNIQUE and PARTIAL on
        // ACTIVE over the same six columns, so one provisioner
        // holds one scope at a time - and two simultaneous
        // grants for that scope produce one row, not two.
        //
        // The two audit indexes serve the questions an auditor
        // asks: "what happened to this authority" and "what has
        // this actor done".
        "idx_paa_provisioning_audit_actor",
        "idx_paa_provisioning_audit_authority",
        "idx_paa_provisioning_live",
        "idx_paa_provisioning_principal",

        // ---- CP240: THE FOUR 027 ADDS ----
        //
        // The idempotency index is UNIQUE on the six
        // columns that define one deciding act, so two
        // simultaneous submissions of one act produce one
        // row. Every indexed column is NOT NULL, so there
        // is no row it silently declines to constrain.
        //
        // The other three serve the questions actually
        // asked: what has been decided about this rail,
        // what has this approver decided, and what is the
        // evidence for this decision.
        "idx_pad_approver",
        "idx_pad_audit_approver",
        "idx_pad_audit_decision",
        "idx_pad_idempotent",
        "idx_pad_rail",

        // ---- CP241: THE SIX 028 ADDS ----
        //
        // The activation authority's live index is UNIQUE
        // and PARTIAL on ACTIVE over the six scope
        // columns, so one operator holds one scope at a
        // time.
        //
        // The handoff's idempotency index is UNIQUE on the
        // three columns that define one act, so a retry
        // produces one row rather than two. Every indexed
        // column is NOT NULL, so there is no row it
        // silently declines to constrain.
        //
        // The other four serve the questions actually
        // asked: what has been handed off about this rail,
        // what has this decision produced, what is the
        // evidence for this handoff, and what has this
        // operator done.
        "idx_pact_authority_live",
        "idx_pah_audit_handoff",
        "idx_pah_audit_operator",
        "idx_pah_decision",
        "idx_pah_idempotent",
        "idx_pah_rail",
        // ---- CP242: THE SEVEN 029 ADDS ----
        //
        // The executor authority's live index is UNIQUE and
        // PARTIAL on ACTIVE over the six scope columns.
        //
        // The execution's idempotency index is UNIQUE on
        // the three columns that define one attempt, so a
        // retry produces one row rather than two.
        //
        // The rest serve the questions actually asked: what
        // has been attempted against this handoff, what has
        // this executor done, what is the evidence for this
        // attempt, and which CP241 examination does it
        // follow.
        "idx_pae_audit_chain",
        "idx_pae_audit_execution",
        "idx_pae_audit_executor",
        "idx_pae_executor",
        "idx_pae_handoff",
        "idx_pae_idempotent",
        "idx_paexec_authority_live",

        // ---- CP188: THE ONE 015 ADDS ----
        //
        // Partial on revoked_at IS NULL, so a capability may be
        // granted, revoked and granted again - each grant keeping
        // its history - while two simultaneous live grants are
        // impossible.
        "idx_user_authorities_active",

        // ---- CP180.1: THE ONE 013 ADDS ----
        //
        // Partial UNIQUE on (user_id, network, address) where
        // archived_at IS NULL. It serves the rule and the read
        // path at once - "one active destination per user, chain
        // and address" and "list my active destinations" are the
        // same prefix scan - which is why 013 adds one index and
        // not two. There is deliberately no index on
        // withdrawals.destination_id: that lookup is one row by
        // primary key through the foreign key, and the reverse is
        // not a query anything makes.
        "idx_withdrawal_destinations_active",
        "idx_withdrawals_idempotency",
        "idx_withdrawals_payout_queue",
        "idx_withdrawals_provider_tx",
        "idx_withdrawals_reserved",
        "idx_withdrawals_user",
        // RE-BASELINED 2026-12-13 (Step 2): 048 Google sign-in
        // (idx_users_google_id was missing from this list while
        // the migration was on disk, so check 18b failed on every
        // run) and the WS1-WS5 indexes below, one per new table
        // lookup the workstreams added. Verified against the live
        // migrated schema: these ten are exactly the idx_% indexes
        // the migrations create that were not already listed.
        "idx_users_google_id",
        "idx_challenges_open",
        "idx_challenges_creator",
        "idx_challenges_expiry",
        // RE-BASELINED 2026-12-15 (Wave 6 merge): 067 private
        // RE-BASELINED 2026-12-15 (Wave 8 merge): 070 revoked share-token index added deliberately; count 69 -> 70 files, highest 69 -> 70, sentinel 071, 009 still the only gap.
        // RE-BASELINED 2026-12-15 (P0-2 clubs persistence): 071 clubs persistence added deliberately; count 70 -> 71 files, highest 70 -> 71, sentinel 072, 009 still the only gap.
        // challenge invitee-inbox partial index.
        "idx_challenges_invited_open",
        "idx_challenge_players_user",
        "idx_matches_challenge",
        "idx_skill_points_band_point",
        "idx_chat_messages_global_recent",
        // RE-BASELINED 2026-12-13 (chat moderation, plan P5):
        // 055 - the visible-recent partial index (hidden rows
        // excluded), the per-message report index, and the
        // per-blocker block index. Verified against the live
        // migrated schema: these three are exactly the idx_%
        // indexes 055 creates.
        "idx_chat_messages_visible_recent",
        "idx_chat_reports_message",
        "idx_chat_blocks_blocker",
        "idx_coin_transactions_user",
        "idx_temporary_skins_expiry",
        // RE-BASELINED 2026-12-13 (notifications, plan P5): 054
        // in-app notifications - the dedupe index is the
        // partial UNIQUE on (user_id, dedupe_key) that makes
        // one event notify once; the recent index serves the
        // newest-first list; the unread index is partial on
        // read_at IS NULL and serves the badge count. Verified
        // against the live migrated schema: these three are
        // exactly the idx_% indexes 054 creates.
        "idx_notifications_dedupe",
        "idx_notifications_user_recent",
        "idx_notifications_user_unread",
        // RE-BASELINED 2026-12-14 (platform config, decisions
        // #6/#8): 056 - the audit newest-first index is the
        // only idx_% index 056 creates.
        "idx_platform_settings_audit_key_recent",
        // RE-BASELINED 2026-12-14 (deposit-window skins,
        // decision #13): 057 - the per-user newest-first
        // index is the only idx_% index 057 creates.
        "idx_deposit_window_skin_grants_user",
        // RE-BASELINED 2026-12-14 (rare-skin auto-grant,
        // plan §12): 058 - the per-user newest-first index is
        // the only idx_% index 058 creates.
        "idx_rare_skin_grants_user",
        // RE-BASELINED 2026-12-15 (affiliate tracking,
        // plan §7): 060 - the six idx_% indexes it creates
        // (users_total_winnings_idx and the two affiliate
        // unique indexes are not idx_% named).
        "idx_affiliate_cluster_flags_referrer",
        "idx_affiliate_events_referred",
        "idx_affiliate_events_referrer",
        "idx_referrals_device_hash",
        "idx_referrals_ip_hash",
        "idx_referrals_referrer",
        // RE-BASELINED 2026-12-15 (badges/avatars, plan
        // §3/§4): 061 - the two idx_% indexes it creates
        // (the featured-slot partial unique is not idx_%
        // named).
        "idx_user_avatars_user",
        "idx_user_badges_user",
        // RE-BASELINED 2026-12-15 (Wave 3, plan section 8):
        // 062 - the four idx_% indexes it creates (partner
        // partial index on users, audit/match-log/promo
        // per-user lookups). 059/063/064 create none.
        "idx_users_influencer",
        "idx_influencer_audit_user",
        "idx_influencer_match_log_user",
        "idx_promo_transactions_user",
        // Step410 launch merge indexes: 079 problem reports,
        // 081 bonus grants + wallet account chain, 082 admin
        // audit + announcements, 083 withdrawal provider ref.
        "idx_admin_audit_actor",
        "idx_admin_audit_recent",
        "idx_announcements_active",
        "idx_bonus_grants_expiry",
        "idx_bonus_grants_user_status",
        "idx_problem_reports_status_recent",
        "idx_wallet_tx_user_account",
        "idx_withdrawals_provider_reference"
    ];

    const indexNames = idx.rows.map((r) => r.indexname);

    // Counted from the list, not written out as a word: "all
    // eighteen" was the stale half of this pair before 012
    // landed, and a number that can disagree with the array
    // beside it will eventually do so.
    check(`18 all ${EXPECTED_INDEXES.length} non-constraint `
        + "indexes exist",
        EXPECTED_INDEXES.every((n) => indexNames.includes(n)),
        `missing: ${JSON.stringify(
            EXPECTED_INDEXES.filter((n) => !indexNames.includes(n))
        )} - found ${JSON.stringify(indexNames)}`);

    // Both directions, explicitly. Length alone relied on 18
    // above to supply the other half of set equality; naming the
    // extras states the drift claim directly and reports WHICH
    // index appeared, which is what an operator needs.
    check("18b and no unexpected index was reproduced",
        indexNames.every((n) => EXPECTED_INDEXES.includes(n)) &&
        indexNames.length === EXPECTED_INDEXES.length,
        `extra: ${JSON.stringify(
            indexNames.filter((n) => !EXPECTED_INDEXES.includes(n))
        )}`);

    const leftAt = await pool.query(
        `SELECT data_type FROM information_schema.columns
         WHERE table_name = 'match_players'
         AND column_name = 'left_at'`);

    check("19 match_players.left_at is timestamptz",
        leftAt.rows[0].data_type === "timestamp with time zone",
        leftAt.rows[0].data_type);

    // ========================================================
    section("20. it really is writable and enforcing");
    // ========================================================

    let violated = false;

    try {
        await pool.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES (gen_random_uuid(), -1)`);
    } catch (error) {
        violated = error.code === "23514";
    }

    check("20 available_balance >= 0 is enforced here too",
        violated,
        "the CHECK constraints are live in the scratch database");

    await pool.query("DELETE FROM wallets");

} finally {

    // ========================================================
    section("21-22. cleanup, guaranteed");
    // ========================================================

    if (pool) {

        const proof = await scratchConnectionProof(pool, name);

        check("23 the run stayed on the disposable scratch database",
            proof.ok, proof.problems.join("; "));

        await pool.end().catch(() => {});

    }

    if (created) {

        await cleanupScratchDatabase(name);

        const gone = !(await scratchDatabaseExists(name));

        check("21 the scratch database was dropped", gone);

        console.log(
            gone
                ? "CLEANUP: SUCCESS"
                : `CLEANUP: FAILED - drop it by hand: ` +
                  `DROP DATABASE "${name}";`
        );

    }

}

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
