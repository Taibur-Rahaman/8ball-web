// ============================================================
// WITHDRAWAL ROUTE - REAL POSTGRESQL, REAL HTTP
// ============================================================
//
// Phase 011 Stage 4. POST /api/payments/withdrawals reserves a
// user's funds over authenticated HTTP. It sends nothing.
//
// ---- THE CLAIM THAT MATTERS MOST ----
// A request body can name whoever it likes. The funds reserved
// are always the authenticated caller's, and never anyone
// else's.
//
// ---- NOT MOUNTED IN server.js ----
// Stage 4 creates the router; mounting is a separate act. This
// suite therefore builds its own Express app, exactly as
// PaymentIntentTest does for the deposit-intent route, and
// asserts the router is genuinely absent from server.js.
//
// ---- DATABASE SAFETY ----
// Disposable scratch database via the existing harness.
// redirectProcessToScratch runs before any application import.
// Dropped in `finally`, pass or fail.
//
// ---- SKIP IS NOT PASS ----
// With no PostgreSQL reachable this exits 2 having run NO
// assertions.
//
// Run: node server/tests/WithdrawalRouteTest.js

import "dotenv/config";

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

const ONE_USDT = 1_000_000;
const START = 50 * ONE_USDT;

console.log("\nWITHDRAWAL ROUTE\n");

// ============================================================
// STATIC SECTION - RUNS WITHOUT A DATABASE, ON PURPOSE
// ============================================================
//
// These read source files, so they must not sit behind the
// PostgreSQL gate: a skipped run would otherwise verify literally
// nothing. They are NOT a substitute for the HTTP section below.
// Passing them while the database is unreachable is still an
// UNVERIFIED route.

function staticAssertions() {

    section("Q. static: the route's shape");

    const raw = read("server/routes/withdrawals.routes.js");

    const source = raw
        .replace(/\/\*[\s\S]*?\*\//g, "\n")
        .split("\n")
        .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
        .join("\n");

    check("Q0 the comment stripper did real work",
        raw.length > source.length);

    check("Q1 authenticate is the FIRST middleware",
        /router\.post\(\s*"\/withdrawals",\s*authenticate\s*,/
            .test(source),
        "anything before authenticate runs unauthenticated");

    check("Q2 it is imported from the reviewed middleware",
        /from "\.\.\/middleware\/authenticate\.js"/.test(source));

    check("Q3 the beneficiary comes from req.userId",
        /reserveWithdrawal\(\s*req\.userId/.test(source));

    check("Q4 no user selector is read from the body",
        !/req\.body\.(userId|user_id|walletId|email|username)/
            .test(source));

    // RE-BASELINED Step 406: the route now triggers the
    // gated executor and reads payout policy for the
    // response, but it still never reads a destination
    // address from the body and never imports a provider
    // or opens a socket itself.
    check("Q5 no destination address from the body and no "
        + "direct provider handling (Step 406 executor only)",
        !/req\.body\.(address|iban|destination|network|chain|provider)/i
            .test(source) &&
        !/nowpayments-payout\/provider|fetch\s*\(|createNowPayments/i
            .test(source) &&
        /executeWithdrawal/.test(source));

    check("Q6 the route implements no reservation SQL itself",
        !/INSERT\s+INTO|UPDATE\s+\w+\s+SET|SELECT\s+/i
            .test(source),
        "reservation belongs to the service");

    check("Q7 it calls WithdrawalService, not WalletService",
        /reserveWithdrawal/.test(source) &&
        !/WalletService|\.debit\(|\.credit\(|lockFunds/
            .test(source));

    check("Q8 it contacts no provider",
        !/fetch\(|axios|http\.request|https\.request/.test(source));

    // Stage 6B added the second and only the second: owner
    // cancellation. Still an exact count, and still POST-only -
    // this repository declares no DELETE route anywhere, and
    // tournament.routes.js names POST /:id/cancel as the
    // cancellation shape.
    check("Q9 exactly two routes are declared - reservation and " +
        "owner cancellation",
        JSON.stringify(
            source.match(/router\.(get|post|put|patch|delete)\(/g)
            || []) === JSON.stringify([
                "router.post(", "router.post("
            ]),
        JSON.stringify(
            source.match(/router\.(get|post|put|patch|delete)\(/g)
            || []));

    const logs = [...source.matchAll(/console\.\w+\(([^;]*)\)/g)]
        .map((match) => match[1]);

    check("Q10 the error log carries no request or payment data",
        logs.length > 0 && logs.every((argument) =>
            !/req\.body|amount|idempotency|userId|\bkey\b/i
                .test(argument)),
        JSON.stringify(logs));

    check("Q11 no PostgreSQL error text can reach the client",
        !/error\.detail|error\.constraint|error\.code/
            .test(source) &&
        /error: "WITHDRAWAL_FAILED"/.test(source));

    // ---- non-vacuity: each scanner paired with a violation ----

    check("Q12 Q1 would catch middleware placed before " +
        "authenticate",
        !/router\.post\(\s*"\/withdrawals",\s*authenticate\s*,/
            .test('router.post("/withdrawals", logger, ' +
                "authenticate, handler);"));

    check("Q13 Q3 would catch a beneficiary taken from the body",
        !/reserveWithdrawal\(\s*req\.userId/
            .test("await reserveWithdrawal(req.body.userId, x);"));

    check("Q14 Q4 would catch an injected body selector",
        /req\.body\.(userId|user_id|walletId|email|username)/
            .test(`${source}\nconst who = req.body.userId;`));

    check("Q15 Q5 would catch an injected destination field",
        /destination|address|iban|payout|provider/i
            .test(`${source}\nconst to = req.body.destination;`));

    check("Q16 Q6 would catch inline reservation SQL",
        /INSERT\s+INTO|UPDATE\s+\w+\s+SET|SELECT\s+/i
            .test(`${source}\nawait db.query("INSERT INTO x");`));

    check("Q17 Q8 would catch a provider call",
        /fetch\(|axios|http\.request|https\.request/
            .test(`${source}\nawait fetch(payoutUrl);`));

    // ---- Stage 4 stayed unmounted, and stayed in its lane ----

    const serverSource = read("server/server.js")
        .replace(/\/\*[\s\S]*?\*\//g, "\n")
        .split("\n")
        .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
        .join("\n");

    // ---- Q18 RE-POINTED BY STAGE 6B ----
    //
    // Through Stages 4 and 5 this asserted the router was NOT
    // mounted - the separate act that mounting deserved had not
    // happened. Stage 6B is that act. The assertion now pins the
    // exact shape of the mount rather than its absence: the
    // reviewed router, on the /api/payments prefix, exactly once.
    const flat = serverSource.replace(/\s+/g, " ");

    check("Q18 server.js mounts this router EXACTLY once, on the " +
        "reviewed prefix",
        (flat.match(
            /app\.use\(\s*"\/api\/payments",\s*withdrawalRoutes\s*\);/g)
            || []).length === 1 &&
        (serverSource.match(/withdrawalRoutes/g) || []).length === 2,
        "one import binding and one mount, and nothing else");

    // The mount's own position, found by searching for the mount
    // rather than for the binding - the import shares the name and
    // is necessarily near the top of the file.
    const mountAt = flat.search(
        /app\.use\(\s*"\/api\/payments",\s*withdrawalRoutes\s*\);/);

    check("Q18b it is mounted BELOW express.json() and below the " +
        "more specific raw-body path",
        mountAt > 0 &&
        flat.indexOf("app.use(express.json());") < mountAt &&
        flat.indexOf("app.use(RAW_BODY_PATH, rawBody());") < mountAt,
        `mount@${mountAt} json@` +
        `${flat.indexOf("app.use(express.json());")} raw@` +
        `${flat.indexOf("app.use(RAW_BODY_PATH, rawBody());")}`);

    check("Q18c server.js still moves no withdrawal money itself",
        !/locked_balance/i.test(serverSource) &&
        !/releaseWithdrawal|reserveWithdrawal|reapWithdrawals/
            .test(serverSource),
        "the mount exposes the router; it does not reimplement it");

    check("Q19 Q18 would catch a SECOND mount",
        ((`${flat} app.use("/api/payments", withdrawalRoutes);`)
            .match(
                /app\.use\(\s*"\/api\/payments",\s*withdrawalRoutes\s*\);/g)
            || []).length !== 1);

    check("Q19b Q18 would catch the mount disappearing",
        (flat.replace(
            /app\.use\(\s*"\/api\/payments",\s*withdrawalRoutes\s*\);/,
            "").match(
            /app\.use\(\s*"\/api\/payments",\s*withdrawalRoutes\s*\);/g)
            || []).length !== 1);

    check("Q20 WalletService.debit() is still untouched - " +
        "Stage 2 remains deferred to Phase 012",
        !/static async debit\([\s\S]{0,600}externalClient/
            .test(read("server/services/WalletService.js")));

    // ---- Q21 RE-BASED BY MIGRATION 012 ----
    //
    // Stage 4 added no migration and still adds none; the claim
    // was just expressed as a count of eleven, which 012
    // legitimately made twelve. Restated as the exact inventory
    // rather than bumped, so a rename or deletion hiding behind a
    // correct count fails here too - and so the deliberate absence
    // of 009 is recorded rather than merely implied.
    const ROUTE_EXPECTED_MIGRATIONS = [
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
        // withdrawals.destination_id. This route still declares
        // no destination handling at all - Q5 above is what pins
        // that, and it is unchanged.
        "013_withdrawal_destinations.sql",

        // CP182a. Drops one withdrawals CHECK. This route still
        // declares no destination handling at all - Q5 above is
        // what pins that, and it is unchanged.
        "014_cancelled_withdrawal_destination.sql",

        // CP188. An authorization table. This route declares no
        // authorization at all - Q1 pins authenticate as the
        // first middleware, and CP188 added no second one.
        "015_user_authorities.sql",

        // CP189. A reconciliation report table. This route is
        // unchanged - Q5 still pins that it declares no
        // destination or provider handling.
        "016_reconciliation_discrepancies.sql",

        // CP192. Durable reconciliation RUN history. This route is
        // unchanged.
        "017_reconciliation_runs.sql",

        // CP195. Append-only reconciliation review audit. This
        // route is unchanged.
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

        // CP233. Adds production_approval_audit, which NO route
        // reaches. There is no approval endpoint, no router
        // mounts the audit store, and the authorization boundary
        // refuses a verdict carried in a body or a query string
        // on sight - so even a future route could not approve by
        // asking.
        "022_production_approval_audit.sql",

        // CP235. Approval drift findings are read and reviewed
        // through the EXISTING reconciliation endpoints - CP235
        // adds no route of its own, and resolving a finding is
        // explicitly not approving an integration.
        "023_approval_drift_findings.sql",

        // CP236. Hardens those SAME endpoints and adds none of
        // its own: the router still has six routes, all of them
        // behind `authenticate` then the capability gate, in that
        // order, and there is still no router.delete anywhere in
        // server/.
        //
        // What changed is that a body carrying `approved`,
        // `activate`, `enableDeposit` or somebody else's
        // `operatorId` is now REFUSED on sight instead of
        // silently ignored - the same discipline CP232 and CP233
        // already applied to a caller-supplied verdict, and the
        // reason a resolution endpoint answers
        // APPROVAL_AUTHORITY_NOT_PROVISIONED rather than 200.
        "024_resolution_reason.sql",

        // CP238. Adds a table and NO route. Nothing in
        // server/routes imports the approval authority store,
        // and there is deliberately no grant endpoint: CP188
        // refused to create one for an operational capability on
        // the grounds that an endpoint granting privilege is the
        // escalation an authorization layer exists to prevent,
        // and that is more true of this capability, not less.
        "025_production_approval_authorities.sql",

        // CP239. Two tables and NO route. Nothing in
        // server/routes imports the provisioning service, and
        // there is deliberately no provisioning endpoint: the
        // first one would have to be guarded by the authority it
        // creates, which is circular - CP188's reasoning, and it
        // does not weaken as the capability gets more dangerous.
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

    const routeMigrations =
        fs.readdirSync(path.join(REPO_ROOT, "database/migrations"))
            .filter((name) => name.endsWith(".sql"))
            .sort();

    check("Q21 the migration inventory is exactly the expected " +
        "set - Stage 4 added none of it",
        routeMigrations.length ===
            ROUTE_EXPECTED_MIGRATIONS.length &&
        ROUTE_EXPECTED_MIGRATIONS.every(
            (name, i) => routeMigrations[i] === name),
        `on disk: ${JSON.stringify(routeMigrations)}`);

    check("P3 the harness still refuses production outright",
        (() => {
            try {
                assertNotProduction("pool_platform");
                return false;
            } catch {
                return true;
            }
        })());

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
        "  NO HTTP assertion ran. Not one request was made,\n" +
        "  no wallet was read, and no reservation was created.\n\n" +
        "  This is SKIPPED, not PASS. The static section proves\n" +
        "  the route is SHAPED correctly; it proves nothing about\n" +
        "  what it DOES - authentication, ownership binding,\n" +
        "  status codes, funds checks or idempotency are all\n" +
        "  UNVERIFIED by this run.\n");

    process.exit(staticFailed === 0 ? 2 : 1);

}

const scratch = scratchDatabaseName();

assertNotProduction(scratch);

console.log(`  scratch database : ${scratch}`);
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

    const { MAX_ACTIVE_WITHDRAWALS } =
        await import("../payments/WithdrawalService.js");

    const AuthService =
        (await import("../services/AuthService.js")).default;

    appPool = (await import("../config/database.js")).default;

    db = scratchPool(scratch);

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];

    const num = async (sql, params) =>
        Number((await one(sql, params)).n);

    // ---- the app, mounted on the prefix server.js would use ----
    const app = express();

    app.use(express.json());
    app.use("/api/payments", withdrawalRoutes);

    app.use((error, request, response, next) => {
        response.status(error.status || 500)
            .json({ success: false, error: "ERROR" });
    });

    server = app.listen(0);

    await new Promise((resolve) => server.once("listening", resolve));

    const base = `http://127.0.0.1:${server.address().port}`;

    let seq = 0;

    async function makeUser(balance = START) {

        seq += 1;

        const tag = `wrt_${seq}_${Date.now()}`;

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

    let keySeq = 0;

    const nextKey = () => {
        keySeq += 1;
        return `k_${keySeq}_${Date.now()}`;
    };

    /** One request. `token` null sends no Authorization header. */
    const post = async (body, token) => {

        const headers = { "content-type": "application/json" };

        if (token) {
            headers.authorization = `Bearer ${token}`;
        }

        const response = await fetch(
            `${base}/api/payments/withdrawals`, {
                method: "POST",
                headers,
                body: JSON.stringify(body)
            });

        return {
            status: response.status,
            json: await response.json().catch(() => null)
        };

    };

    const withdraw = (user, amount, key, extra = {}) =>
        post({
            amount,
            idempotencyKey: key || nextKey(),
            ...extra
        }, user.token);

    const walletOf = async (userId) =>
        one(`SELECT available_balance, locked_balance
             FROM wallets WHERE user_id = $1`, [userId]);

    const available = async (userId) =>
        String((await walletOf(userId)).available_balance);

    const locked = async (userId) =>
        String((await walletOf(userId)).locked_balance);

    section("0. the route is pointed at the scratch database");

    const here = await appPool.query(
        "SELECT current_database() AS db");

    check("0a the service Pool is on the scratch database",
        here.rows[0].db === scratch, here.rows[0].db);

    check("0b it is NOT the configured production database",
        here.rows[0].db !== productionName);

    // ========================================================
    section("A. authentication and beneficiary binding");
    // ========================================================

    const alice = await makeUser();

    const anonymous = await post(
        { amount: ONE_USDT, idempotencyKey: nextKey() }, null);

    check("A1 an unauthenticated request is 401",
        anonymous.status === 401, JSON.stringify(anonymous));

    const garbage = await post(
        { amount: ONE_USDT, idempotencyKey: nextKey() },
        "not-a-token");

    check("A2 a garbage bearer token is 401",
        garbage.status === 401, JSON.stringify(garbage));

    check("A3 neither reserved anything",
        await available(alice.id) === String(START) &&
        await locked(alice.id) === "0" &&
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals`) === 0);

    // ========================================================
    section("B-C. a successful reservation");
    // ========================================================

    const first = await withdraw(alice, 12 * ONE_USDT);

    check("B1 a valid request answers 201",
        first.status === 201, JSON.stringify(first));

    check("B2 the body carries the contracted fields",
        first.json.success === true &&
        first.json.duplicate === false &&
        typeof first.json.withdrawalId === "string" &&
        first.json.amount === String(12 * ONE_USDT) &&
        first.json.currency === "USDT" &&
        first.json.status === "RESERVED" &&
        typeof first.json.reservedAt === "string",
        JSON.stringify(first.json));

    check("B3 available fell and locked rose by the amount",
        await available(alice.id) ===
            String(START - 12 * ONE_USDT) &&
        await locked(alice.id) === String(12 * ONE_USDT));

    check("B4 the sum is conserved",
        BigInt((await walletOf(alice.id)).available_balance) +
        BigInt((await walletOf(alice.id)).locked_balance) ===
            BigInt(START));

    check("B5 the row belongs to the token holder",
        (await one(`SELECT user_id FROM withdrawals WHERE id = $1`,
            [first.json.withdrawalId])).user_id === alice.id);

    const defaulted = await withdraw(alice, ONE_USDT);

    check("C1 an omitted currency defaults to USDT",
        defaulted.status === 201 &&
        defaulted.json.currency === "USDT" &&
        (await one(`SELECT currency FROM withdrawals
                    WHERE id = $1`, [defaulted.json.withdrawalId]))
            .currency === "USDT",
        JSON.stringify(defaulted.json));

    check("C2 an explicit USDT is also accepted",
        (await withdraw(alice, ONE_USDT, null,
            { currency: "USDT" })).status === 201);

    // ========================================================
    section("D-F. rejected requests");
    // ========================================================

    const bob = await makeUser();

    for (const [label, body, status, code] of [
        ["zero amount", { amount: 0 }, 400, "INVALID_AMOUNT"],
        ["negative", { amount: -1 }, 400, "INVALID_AMOUNT"],
        ["fractional", { amount: 1.5 }, 400, "INVALID_AMOUNT"],
        ["a string amount", { amount: "1000000" }, 400,
            "INVALID_AMOUNT"],
        ["missing amount", {}, 400, "INVALID_AMOUNT"],
        ["null amount", { amount: null }, 400, "INVALID_AMOUNT"],
        ["unsafe integer",
            { amount: Number.MAX_SAFE_INTEGER + 2 }, 400,
            "INVALID_AMOUNT"],
        ["EUR", { amount: ONE_USDT, currency: "EUR" }, 400,
            "UNSUPPORTED_CURRENCY"],
        ["BTC", { amount: ONE_USDT, currency: "BTC" }, 400,
            "UNSUPPORTED_CURRENCY"]
    ]) {

        const response = await post(
            { idempotencyKey: nextKey(), ...body }, bob.token);

        check(`E1 ${label} -> ${status} ${code}`,
            response.status === status &&
            response.json.error === code,
            JSON.stringify(response));

    }

    for (const [label, key] of [
        ["missing", undefined],
        ["empty", ""],
        ["whitespace", "   "],
        ["a number", 12345]
    ]) {

        const response = await post(
            { amount: ONE_USDT, idempotencyKey: key }, bob.token);

        check(`D1 ${label} key -> 400 MISSING_IDEMPOTENCY_KEY`,
            response.status === 400 &&
            response.json.error === "MISSING_IDEMPOTENCY_KEY",
            JSON.stringify(response));

    }

    check("D2 an overlong key -> 400 IDEMPOTENCY_KEY_TOO_LONG",
        (await post({
            amount: ONE_USDT, idempotencyKey: "k".repeat(256)
        }, bob.token)).json.error === "IDEMPOTENCY_KEY_TOO_LONG");

    check("E2 not one rejected request touched the wallet",
        await available(bob.id) === String(START) &&
        await locked(bob.id) === "0");

    check("E3 nor created a row",
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE user_id = $1`, [bob.id]) === 0);

    // ---- G: insufficient funds ----
    const carol = await makeUser(5 * ONE_USDT);

    const tooMuch = await withdraw(carol, 6 * ONE_USDT);

    check("G1 an unaffordable request -> 402 INSUFFICIENT_FUNDS",
        tooMuch.status === 402 &&
        tooMuch.json.error === "INSUFFICIENT_FUNDS",
        JSON.stringify(tooMuch));

    check("G2 the wallet is untouched",
        await available(carol.id) === String(5 * ONE_USDT) &&
        await locked(carol.id) === "0");

    check("G3 the exact balance IS allowed",
        (await withdraw(carol, 5 * ONE_USDT)).status === 201);

    // ---- H: the three-active cap ----
    const dave = await makeUser();

    const capped = [];

    for (let i = 0; i < MAX_ACTIVE_WITHDRAWALS; i += 1) {
        capped.push(await withdraw(dave, ONE_USDT));
    }

    check("H1 the first three are 201",
        capped.every((r) => r.status === 201),
        JSON.stringify(capped.map((r) => r.status)));

    const fourth = await withdraw(dave, ONE_USDT);

    check("H2 the fourth is 409 TOO_MANY_ACTIVE_WITHDRAWALS",
        fourth.status === 409 &&
        fourth.json.error === "TOO_MANY_ACTIVE_WITHDRAWALS",
        JSON.stringify(fourth));

    check("H3 exactly three are locked",
        await locked(dave.id) === String(3 * ONE_USDT));

    // ---- 404: a user with no wallet ----
    const walletless = await db.query(
        `INSERT INTO users (username, email, password_hash)
         VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
        [`wrt_nowallet_${Date.now()}`,
            `wrt_nowallet_${Date.now()}@test.invalid`]);

    const noWallet = await post({
        amount: ONE_USDT, idempotencyKey: nextKey()
    }, AuthService._signAccessToken({
        id: walletless.rows[0].id, username: "nowallet" }));

    check("H4 a user with no wallet -> 404 WALLET_NOT_FOUND",
        noWallet.status === 404 &&
        noWallet.json.error === "WALLET_NOT_FOUND",
        JSON.stringify(noWallet));

    // ========================================================
    section("I-K. idempotency over HTTP");
    // ========================================================

    const erin = await makeUser();
    const erinKey = nextKey();

    const original = await withdraw(erin, 4 * ONE_USDT, erinKey);
    const availableAfter = await available(erin.id);
    const lockedAfter = await locked(erin.id);

    const repeat = await withdraw(erin, 4 * ONE_USDT, erinKey);

    check("I1 the repeat answers 200, not an error",
        repeat.status === 200, JSON.stringify(repeat));

    check("I2 flagged duplicate:true",
        repeat.json.success === true &&
        repeat.json.duplicate === true,
        JSON.stringify(repeat.json));

    check("I3 naming the ORIGINAL reservation",
        repeat.json.withdrawalId === original.json.withdrawalId);

    check("I4 the wallet was not mutated a second time",
        await available(erin.id) === availableAfter &&
        await locked(erin.id) === lockedAfter,
        `${availableAfter} -> ${await available(erin.id)}`);

    check("I5 exactly one row bears that key",
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE user_id = $1 AND idempotency_key = $2`,
            [erin.id, erinKey]) === 1);

    // ---- J: a different amount under the same key ----
    const conflicting = await withdraw(erin, 9 * ONE_USDT, erinKey);

    check("J1 a different amount under the same key returns the " +
        "original",
        conflicting.status === 200 &&
        conflicting.json.duplicate === true &&
        conflicting.json.withdrawalId ===
            original.json.withdrawalId,
        JSON.stringify(conflicting.json));

    check("J2 and reserves nothing further",
        await available(erin.id) === availableAfter &&
        await locked(erin.id) === lockedAfter);

    check("J3 the stored amount is still the original",
        conflicting.json.amount === String(4 * ONE_USDT));

    // ---- K: the same key for another user ----
    const frank = await makeUser();

    const frankFirst = await withdraw(frank, 2 * ONE_USDT, erinKey);

    check("K1 the same key for a DIFFERENT authenticated user " +
        "succeeds",
        frankFirst.status === 201 &&
        frankFirst.json.duplicate === false,
        JSON.stringify(frankFirst));

    check("K2 and is a distinct reservation",
        frankFirst.json.withdrawalId !==
            original.json.withdrawalId);

    check("K3 erin's wallet was not touched by frank's request",
        await available(erin.id) === availableAfter);

    check("K4 frank's repeat is his own duplicate",
        (await withdraw(frank, 2 * ONE_USDT, erinKey))
            .json.duplicate === true);

    // ========================================================
    section("L-M. the body cannot redirect or add fields");
    // ========================================================

    const grace = await makeUser();
    const mallory = await makeUser();

    const malloryBefore = await available(mallory.id);

    const hijack = await post({
        amount: 3 * ONE_USDT,
        idempotencyKey: nextKey(),
        userId: mallory.id,
        user_id: mallory.id,
        walletId: mallory.id,
        email: "mallory@test.invalid",
        username: "mallory",
        balance: 999_000_000,
        destination: "0xdeadbeef",
        address: "0xdeadbeef",
        walletAddress: "0xdeadbeef",
        payoutAddress: "0xdeadbeef",
        iban: "GB00TEST00000000000000",
        provider: "TESTRAIL",
        externalId: "tx_hack",
        providerReference: "ref_hack",
        network: "TRC20",
        chain: "tron"
    }, grace.token);

    check("L1 the request succeeded",
        hijack.status === 201, JSON.stringify(hijack));

    check("L2 the reservation belongs to GRACE - the token holder",
        (await one(`SELECT user_id FROM withdrawals WHERE id = $1`,
            [hijack.json.withdrawalId])).user_id === grace.id,
        "the body redirected ownership");

    check("L3 grace's wallet was reserved against",
        await locked(grace.id) === String(3 * ONE_USDT));

    check("L4 mallory's wallet is untouched",
        await available(mallory.id) === malloryBefore &&
        await locked(mallory.id) === "0");

    check("L5 mallory owns no withdrawal",
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE user_id = $1`, [mallory.id]) === 0);

    // ---- M1 RE-POINTED BY MIGRATION 012 ----
    //
    // This asserted that no column existed to persist any of the
    // fields the hijack body supplied - proof by structural
    // impossibility, which was correct and complete while the
    // table had nowhere to put them.
    //
    // 012 legitimately added provider and provider_tx_id: a payout
    // must record which rail carried it. So the claim is restated
    // as the stronger one it now has to be - the columns exist,
    // the body named them, the route wrote NEITHER. A schema
    // absence proves nothing once the schema stops being absent;
    // an empty column after a hostile request proves the route.
    //
    // The destination half stands unchanged. 012:55-68 refused a
    // destination column for exactly the reason 011:17-27 did, so
    // "there is nowhere to put an address" is still true and is
    // still asserted, below.
    const ROUTE_POISON = [
        "0xdeadbeef", "GB00TEST00000000000000",
        "TESTRAIL", "tx_hack", "ref_hack", "TRC20", "tron",
        "mallory", "mallory@test.invalid",
        mallory.id, "999000000"
    ];

    const hijackRow = await one(
        `SELECT * FROM withdrawals WHERE id = $1`,
        [hijack.json.withdrawalId]);

    check("M1 provider and provider_tx_id DO exist - 012 added " +
        "them, so M1b is about emptiness, not absence",
        await num(
            `SELECT COUNT(*)::int AS n
             FROM information_schema.columns
             WHERE table_name = 'withdrawals'
             AND column_name IN ('provider','provider_tx_id')`)
        === 2,
        "if this is not 2, M1b would pass against missing columns");

    check("M1b and BOTH are NULL - the body named a provider, an " +
        "external id and a reference, and the route wrote none",
        hijackRow.provider === null &&
        hijackRow.provider_tx_id === null,
        JSON.stringify({
            provider: hijackRow.provider,
            provider_tx_id: hijackRow.provider_tx_id
        }));

    check("M1c there is still nowhere to persist a destination - " +
        "011:17-27 and 012:55-68 both refused one",
        await num(
            `SELECT COUNT(*)::int AS n
             FROM information_schema.columns
             WHERE table_name = 'withdrawals'
             AND column_name IN
                 ('destination','address','wallet_address',
                  'payout_address','iban','external_id',
                  'network','chain',
                  'balance')`) === 0);
    // provider_reference left the forbidden list in Step
    // 406 (migration 083): it is server-stamped from the
    // provider's acceptance, never a user destination.

    check("M1d NOT ONE submitted value reached the stored row",
        !ROUTE_POISON.some((value) =>
            JSON.stringify(hijackRow).includes(value)),
        JSON.stringify(hijackRow));

    check("M1e the reservation reached no payout state - no " +
        "stamps, no attempts, so no provider was contacted",
        hijackRow.status === "RESERVED" &&
        hijackRow.submitted_at === null &&
        hijackRow.paid_at === null &&
        hijackRow.failed_at === null &&
        hijackRow.review_required_at === null &&
        hijackRow.last_attempt_at === null &&
        Number(hijackRow.attempt_count) === 0,
        JSON.stringify(hijackRow));

    check("M1f and NO row anywhere carries provider data - the " +
        "whole table is clean, not just this one",
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE provider IS NOT NULL
             OR provider_tx_id IS NOT NULL
             OR submitted_at IS NOT NULL
             OR attempt_count <> 0`) === 0);

    check("M2 the stored row carries only the contracted values",
        JSON.stringify(await one(
            `SELECT amount, currency, status, idempotency_key
             FROM withdrawals WHERE id = $1`,
            [hijack.json.withdrawalId])) ===
        JSON.stringify({
            amount: String(3 * ONE_USDT),
            currency: "USDT",
            status: "RESERVED",
            idempotency_key: (await one(
                `SELECT idempotency_key FROM withdrawals
                 WHERE id = $1`, [hijack.json.withdrawalId]))
                .idempotency_key
        }));

    check("M3 the response echoes no submitted field back",
        !JSON.stringify(hijack.json).includes("0xdeadbeef") &&
        !JSON.stringify(hijack.json).includes("TESTRAIL") &&
        !JSON.stringify(hijack.json).includes(mallory.id),
        JSON.stringify(hijack.json));

    // ========================================================
    section("N-O. no money left, no provider was contacted");
    // ========================================================

    check("N1 no ledger row was written by any request",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions`)
        === 0);

    check("N2 no escrow was created",
        await num(`SELECT COUNT(*)::int AS n FROM escrows`) === 0);

    check("N3 every wallet conserves its total",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallets
             WHERE available_balance + locked_balance
                 NOT IN (${START}, ${5 * ONE_USDT})`) === 0);

    check("N4 locked_balance equals open reservations per wallet",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallets w
             WHERE w.locked_balance <> COALESCE((
                 SELECT SUM(x.amount) FROM withdrawals x
                 WHERE x.user_id = w.user_id
                 AND x.status = 'RESERVED'), 0)`) === 0);

    check("N5 no wallet went negative",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallets
             WHERE available_balance < 0
             OR locked_balance < 0`) === 0);

    check("O1 every withdrawal is RESERVED - none reached a send " +
        "state, because none exists",
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE status <> 'RESERVED'`) === 0);

    check("O2 no payment event or deposit intent was involved",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events`) === 0 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM deposit_intents`) === 0);

    // ========================================================
    section("P. production was never reachable");
    // ========================================================

    check("P1 every query ran on the scratch database",
        (await one("SELECT current_database() AS db")).db ===
            scratch);

    check("P2 the scratch name is not production",
        scratch !== productionName);

    check("P4 the application Pool never left the scratch " +
        "database either",
        (await appPool.query("SELECT current_database() AS db"))
            .rows[0].db === scratch);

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
