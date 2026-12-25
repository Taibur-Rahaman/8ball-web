// ============================================================
// PAYMENT SECURITY SCANNERS - REPOSITORY WIDE
// ============================================================
//
// Phase 010 Stage 8. Every other payment suite proves that ONE
// module behaves. This one proves a negative about the WHOLE
// repository: that no second credit path, no second ledger
// writer, and no body-driven beneficiary has appeared anywhere.
//
// ---- WHY A SEPARATE SUITE ----
// A per-module scanner cannot see a file that does not exist
// yet. The dangerous change is not an edit to PaymentCredit
// Processor.js - that file is watched from six directions - it
// is a NEW file that quietly calls WalletService.credit() and
// that no existing suite walks past.
//
// ---- NO DATABASE ----
// Nothing here queries PostgreSQL. It reads source. That means
// it runs in every environment, in about two seconds, and can be
// used as a cheap gate after any stage - which is the habit that
// would have caught the stale WebhookSignatureTest L5 inventory
// two stages before it actually surfaced.
//
// ---- HOW SCANNER SELF-MATCHING IS AVOIDED ----
// Structurally, not by cleverness. The walk excludes every
// `tests` directory, so this file is never in the corpus it
// scans. Section J asserts that exclusion rather than assuming
// it. Comments are stripped, and SQL scans read only template
// literals, so a regex literal in production source cannot be
// mistaken for a statement.
//
// This project has already shipped five scanner defects - M6
// matched a word in a comment, L7 matched a transaction type as
// a route, N8 matched "credit" in a route path, F11 collapsed to
// `|| true`, F15 matched its own pattern text. Every scanner
// below is therefore paired with an INJECTED VIOLATION proving
// it still fails when it should.
//
// Run: node server/tests/PaymentSecurityScannerTest.js

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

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

/**
 * Executable source: block and line comments removed.
 *
 * The `[^:]` guard before `//` keeps `https://` intact. String
 * literals are deliberately preserved - the SQL this repository
 * runs lives inside template literals, and stripping those would
 * blind every scan below.
 */
function executable(source) {

    return source
        .replace(/\/\*[\s\S]*?\*\//g, "\n")
        .split("\n")
        .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
        .join("\n");

}

/**
 * The template literals of a file - where all of its SQL lives.
 *
 * Used for statement scans so a REGEX literal that happens to
 * contain "INSERT INTO wallet_transactions" is not mistaken for
 * a statement. That is exactly the F15 defect.
 */
function templateLiterals(source) {

    return (executable(source).match(/`[\s\S]*?`/g) || []).join("\n");

}

/**
 * Every production and tooling JavaScript file.
 *
 * ---- WHAT IS WALKED, AND WHY ----
 * server/ is the application. src/ is the client, which must
 * never contain a credit path. database/ is included because
 * fund-dev-users.js lives there and legitimately calls credit() -
 * omitting that directory would leave a blind spot exactly where
 * a credit caller could hide.
 *
 * `tests` is excluded at every depth. Test fixtures call credit()
 * constantly and are not production; excluding them is also what
 * keeps THIS file out of its own corpus.
 */
function walkSources() {

    const found = new Map();

    const visit = (absolute) => {

        for (const entry of fs.readdirSync(
            absolute, { withFileTypes: true })) {

            const child = path.join(absolute, entry.name);

            if (entry.isDirectory()) {

                if (entry.name === "node_modules" ||
                    entry.name === "tests") {
                    continue;
                }

                visit(child);

                continue;

            }

            if (!entry.name.endsWith(".js")) {
                continue;
            }

            const relative = path
                .relative(REPO_ROOT, child)
                .replace(/\\/g, "/");

            found.set(relative, fs.readFileSync(child, "utf8"));

        }

    };

    for (const root of ["server", "src", "database"]) {
        visit(path.join(REPO_ROOT, root));
    }

    return found;

}

// ---- the scanners, as pure functions over a source map ----
//
// Pure so an injected violation can be tested by handing them a
// modified copy of the map. A scanner that cannot be shown to
// fail has not been shown to work.

const creditCallers = (sources) =>
    [...sources.entries()]
        .filter(([, source]) => /\.credit\(/.test(executable(source)))
        .map(([file]) => file)
        .sort();

const ledgerWriters = (sources) =>
    [...sources.entries()]
        .filter(([, source]) =>
            /INSERT\s+INTO\s+wallet_transactions/i
                .test(templateLiterals(source)))
        .map(([file]) => file)
        .sort();

const BENEFICIARY_SELECTOR =
    /req\s*\.\s*body\s*\.\s*(userId|user_id|walletId|email|username)/;

const bodySelectorFiles = (sources) =>
    [...sources.entries()]
        .filter(([, source]) =>
            BENEFICIARY_SELECTOR.test(executable(source)))
        .map(([file]) => file)
        .sort();

const consoleArguments = (source) =>
    [...executable(source).matchAll(/console\.\w+\(([^;]*)\)/g)]
        .map((match) => match[1]);

/**
 * The sensitive kinds Stage 8 names, and only those.
 *
 * ---- WHY `token` AND `payload` ARE NOT HERE ----
 * The first version included both and flagged four innocent
 * files. `token` matched PROSE ABOUT tokens - "no token sent",
 * "token expired", "token listener failed" - none of which logs
 * a token value. `payload` matched a gameplay shot payload in
 * GameplayScene, which is not payment material.
 *
 * Neither word appears in the Stage 8 list. Removing them is not
 * a weakening: it aligns the scanner with the property it is
 * supposed to test, and the injected-violation cases below still
 * catch every kind that IS listed. Keeping them would have been
 * the M6 mistake - flagging a word rather than the thing it
 * means, and training people to ignore the result.
 */
const SENSITIVE_IN_LOG =
    /\breference\b|secret|signature|rawBody|raw body|req\.body/i;

// ---- 2026-12-13: `reference` carries a word boundary ----
//
// The bare /reference/i matched the substring inside
// "preference" - SkillPointService.js logs "[skill-point]
// auto-match preference unreadable", which logs no payment
// reference at all, and D6/E1 failed on it. The \b on both
// sides matches the whole word only: a genuine `reference`
// variable or string still trips it (E4 proves that), while
// "preference", "references" as prose, "reference_hash" and
// "referenceId" do not. That last pair is deliberate: a hash
// is not a plaintext reference (D3), and an id is not one
// either. Same M6 lesson as the token/payload removal above:
// flag the thing, not a substring of a word.

const leakyLogFiles = (sources, scope) =>
    [...sources.entries()]
        .filter(([file]) => scope(file))
        .filter(([, source]) =>
            consoleArguments(source)
                .some((argument) => SENSITIVE_IN_LOG.test(argument)))
        .map(([file]) => file)
        .sort();

// ---- the reviewed inventories ----

/** Every file permitted to call WalletService.credit(). */
const REVIEWED_CREDIT_CALLERS = [
    // The Phase 010 payment credit path. Resolves a beneficiary
    // from a deposit intent under lock and credits inside the
    // recovery sweep's transaction.
    "server/payments/PaymentCreditProcessor.js",

    // The pre-existing devOnly POST /:userId/test-credit
    // endpoint. Returns 404 when NODE_ENV=production, and
    // ProductionSecurityGateTest probes it. Predates Phase 010.
    "server/routes/wallet.routes.js",

    // `npm run fund:dev` tooling. A CLI, never imported by the
    // server, guarded by environment and a hard user allowlist.
    "database/fund-dev-users.js",

    // 2026-12-17 run43, REVIEWED (security review in
    // hidden_files/run43-fix-summary.md): Wave24-C gateway
    // topups. DEMO is the only provider that may credit - the
    // demo flag is derived from the DB row, a non-DEMO event
    // returns REAL_MONEY_CREDIT_DISABLED before the credit,
    // exact amount required (null holds), beneficiary/amount
    // row-derived, credit inside the topup-row-lock
    // transaction, routes double-flag gated (404 otherwise).
    // Real-money credit through here requires CP250 wiring
    // plus a fresh review; A13-A15 pin the guard shape.
    "server/providers/gateway/GatewayTopupService.js",

    // 2026-12-25 Step410 (Step414 admin ops), REVIEWED: the
    // platform-admin balance adjustment. Injected wallet.credit
    // only from AdminOpsService.adjustBalance - capped at
    // 100 USDT, reason required, idempotency key, no
    // self-adjustment, admin-audit-logged, route behind
    // requirePlatformAdmin. Bonus adjustments do NOT use this
    // path (BonusWalletService grant/debit, bonus chain only).
    "server/services/AdminOpsService.js"
].sort();

/** Every file permitted to write the money ledger. */
const REVIEWED_LEDGER_WRITERS = [
    // 2026-12-13, board designs: BoardDesignService.purchase
    // debits the player's own available balance for a board
    // design and appends the PURCHASE row in the same
    // transaction as the wallet lock and the purchase record.
    // Same pattern as CueSkinService.purchase beside it: it
    // only ever lowers a balance, by a price from
    // server/config/rewards.js (BOARD_DESIGNS), once per (user, design)
    // by a unique index, with balance_before/after chained
    // from the ledger head. Wired into server/routes/
    // rewards.routes.js.
    "server/services/BoardDesignService.js",
    // 2026-12-13, Challenges (CoC-style, professional plan):
    // PostgresChallengeStore writes CHALLENGE_ENTRY when an
    // entry fee moves available -> locked, CHALLENGE_REFUND
    // when a LOCKED escrow is refunded, and CHALLENGE_WIN (+
    // CHALLENGE_STREAK) when the escrowed pot settles to the
    // winner. Every write is inside the caller's transaction
    // with the wallet row FOR UPDATE, and settlement refuses
    // when netPayout + streakBonus exceeds the escrowed
    // gross, so no row ever creates money. Wired into
    // server/routes/challenge.routes.js.
    "server/services/ChallengeService.js",
    // 2026-12-08, the cue shop: CueSkinService.purchase debits the
    // player's own available balance for a cue skin and appends the
    // PURCHASE row in the same transaction as the wallet lock and
    // the purchase record. It only ever lowers a balance, by a price
    // from server/config/cueSkins.js, once per (user, skin) by a
    // unique index. Covered by CueShopTest, including six concurrent
    // purchases and LedgerReconciliation on the result.
    "server/services/CueSkinService.js",
    "server/services/MatchService.js",
    "server/services/MatchSettlementService.js",
    "server/services/MatchVoidService.js",
    "server/services/MatchmakingService.js",
    "server/services/TournamentService.js",
    "server/services/WalletService.js",
    "server/wallet/EscrowService.js",
    // 2026-12-25 Step410 (Step411/414 bonus), REVIEWED:
    // BonusWalletService writes BONUS-chain ledger rows only
    // (account_type='BONUS', balance_before/after track
    // bonus_balance) inside the wallet-row-lock transaction
    // for grant/revoke/debit/expire and stake split/settle.
    // It never writes a CASH row; cash chain stays with
    // WalletService and the settlement services above.
    "server/services/BonusWalletService.js"
].sort();

/** The provider-neutral payment layer. */
const PAYMENT_MODULES = [
    // CP248 - two PURE contracts. Neither moves money, opens a
    // connection or contacts a provider; both are asserted so in
    // CommercialProviderComplianceContractTest section A.
    "CommercialProviderEvidenceContract.js",
    // ---- NARROWED IN CP253, NEVER DELETED ----
    //
    // CP253 added DepositActivationReadiness.js: a pure,
    // import-free audit result recording what must be true before
    // the deposit rail can be enabled. It has no provider, no
    // credential, no network activation and no ability to move
    // money; CP253's suite asserts it imports nothing, reads no
    // process.env, names no chain in executable source, and adds
    // no credit path. The reviewed inventory therefore grows by
    // one rather than the tripwire being relaxed.
    "DepositActivationReadiness.js",
    "DestinationOwnershipContract.js",

    // CP251 - a PURE contract describing the execution
    // ordering. It imports nothing, wires nothing, and is
    // consulted only by tests.
    "ExecutionIntegrationContract.js",

    "DepositIntentService.js",
    // ---- CP227 ----
    //
    // MoneyRailReadiness.js is OBSERVATIONAL. It reads the gates
    // that already exist - the two rail constants, the two
    // network allowlists, the resolved provider, the webhook
    // secret's presence, the validator count - and returns a
    // description. It holds no balance, writes no row, opens no
    // connection, issues no SQL, makes no outbound call and
    // reads no credential; it is told WHETHER one exists and
    // never what it is.
    //
    // It is not a gate and nothing in the money paths imports
    // it, which MoneyRailReadinessTest M30b pins: the existing
    // gates already refuse, and routing them through a new
    // module would add a way to get the refusal wrong.
    //
    // This inventory firing when the file arrived is the
    // inventory working. It is listed here because it was
    // reviewed, not to make the test pass.
    "MoneyRailReadiness.js",
    // Step 406: read-only money-rails reconciliation report.
    // Counts/ids only; moves nothing. Reviewed in
    // MoneyRailsWiringTest E16.
    "MoneyRailsReconciliation.js",
    // ---- CP229 ----
    //
    // NetworkActivationContract.js is a pure DESCRIPTION of what
    // it would take to activate a chain. It holds no balance,
    // writes no row, opens no pool, issues no SQL, makes no
    // outbound call and writes no configuration - N22d and N27
    // pin all of that. It names the known networks and their
    // token standards, which is vocabulary, not selection: both
    // allowlists are still empty and every network still stops
    // at the first rung.
    "NetworkActivationContract.js",
    // ---- CP230 ----
    //
    // ValidatorAttestation.js decides whether an address
    // validator may be trusted on the production path. It
    // imports ONLY node:crypto, registers nothing, holds no
    // balance, writes no row, opens no pool, issues no SQL and
    // makes no outbound call - P3, A4 and A5 pin all of that.
    // It names no rail and no provider.
    "ValidatorAttestation.js",
    // ---- CP231 ----
    //
    // ProviderCompatibilityContract.js states what a provider
    // would have to prove to carry USDT on one chain in one
    // direction. It imports ONLY node:crypto, names no provider
    // and no chain, holds no balance, writes no row, opens no
    // pool, issues no SQL and makes no outbound call - C3, C4
    // and C5 pin all of that.
    //
    // It is the one module in this inventory that reasons ABOUT
    // credentials, and it is listed here because it never
    // receives one: it is handed metadata - which provider,
    // which network, which direction, present, verified - and a
    // descriptor carrying a field named like a secret is refused
    // outright rather than read. C13 and C14 pin that.
    // CP254 added RefusalDisposition.js: a pure, import-free
    // table separating a PERMANENT event rejection from a
    // TEMPORARY execution refusal, after CP253 found that a
    // time-varying compliance refusal was being written as
    // terminal. It has no provider, no credential, no database
    // access and no ability to move money; CP254's suite asserts
    // it imports nothing, performs no credit operation, and is
    // imported by exactly one production module.
    "RefusalDisposition.js",
    // ---- NARROWED IN CP256, NEVER DELETED ----
    //
    // CP256 added DepositEventOperationalState.js: a pure,
    // import-free classifier that reads a payment event row and
    // says whether it is still retryable, exhausted, credited or
    // permanently rejected, plus the field allowlist for the
    // exhausted-backlog alert. It exists because CP255 recorded
    // that an exhausted legitimate deposit was invisible.
    //
    // It is listed here because it was reviewed, not to make the
    // test pass. It has no provider, no credential, no database
    // handle - summariseOperationalStates takes ROWS, not a
    // client, so it cannot issue SQL or mutate anything - and no
    // ability to move money or credit a wallet. It configures no
    // financial disposition for the exhausted state and creates
    // no refund or credit path; CP256's suite asserts all of
    // that, and asserts the alert allowlist admits only
    // signal/count/ceiling and refuses every sensitive field.
    "DepositEventOperationalState.js",
    "ProviderCompatibilityContract.js",
    // ---- CP232 ----
    //
    // ProductionApprovalContract.js states what would have to be
    // established, and who would have to agree, before a rail
    // could be switched on. It imports ONLY node:crypto, names
    // no provider and no chain, holds no balance, writes no row,
    // opens no pool, issues no SQL and makes no outbound call -
    // P3, P4 and P5 pin all of that.
    //
    // It is the one module that reasons about LEGAL and
    // COMMERCIAL facts, and it is listed here because it
    // establishes none of them: licensing, jurisdiction, KYB and
    // custody are slots that default to unresolved, only an
    // EXTERNAL_VERIFICATION record may fill one, and P11 pins
    // that no test-provenance record ever can.
    //
    // Like CP231 it reasons about credentials without receiving
    // one: a record carrying a field named like a secret is
    // refused rather than read.
    "ProductionApprovalContract.js",

    // ---- CP240 ----
    //
    // The approval DECISION: what an authorized approver
    // decided, recorded as a durable historical fact.
    //
    // The CONTRACT is pure. It imports node:crypto and four
    // sibling vocabularies, names no provider and no chain,
    // holds no balance, writes no row, opens no pool, issues no
    // SQL, reads no environment variable and makes no outbound
    // call.
    //
    // The SERVICE writes two tables and reads three, all of
    // them CP240s or CP238s own, on one connection inside one
    // transaction. It holds no secret: the only values it
    // persists are identifiers, a closed verdict vocabulary, a
    // closed rejection vocabulary and two sha256 digests. No
    // database message, constraint name or column value ever
    // leaves it - every refusal is a code from a closed list.
    //
    // Neither can turn a rail on. There is no activation call
    // in either file, no activation column in the table they
    // write, and no writable allowlist anywhere for one to act
    // on - X1 to X22 of the CP240 suite pin all three.
    "ProductionApprovalDecisionContract.js",
    "ProductionApprovalDecisionService.js",
    // CP241. The activation handoff. The contract is pure -
    // no pool, no SQL, no clock, no environment. The
    // service writes only CP241's own two tables, on one
    // connection inside one transaction, and issues no
    // UPDATE or DELETE against anything.
    //
    // `performActivation` refuses unconditionally: there is
    // no activation implementation in this deployment and
    // no activation authority to reach one with. Neither
    // module imports the one function in the platform that
    // mutates production posture.
    "ProductionActivationContract.js",
    "ProductionActivationService.js",
    // CP242. The execution boundary. The contract is pure -
    // no pool, no SQL, no clock, no environment. The
    // service writes only CP242's own two tables, on one
    // connection inside one transaction, and issues no
    // UPDATE or DELETE against anything.
    //
    // `performActivation` has no success branch:
    // `activated` and `performed` are literal false on
    // every return, and the best outcome available is
    // NOT_IMPLEMENTED. Neither module imports any of the
    // three functions in the platform that mutate
    // production posture.
    "ProductionActivationExecutionContract.js",
    "ProductionActivationExecutionService.js",

    // ---- CP217 ----
    //
    // Pure specifications: a state table and a validator. Neither
    // holds a secret, opens a connection or touches money.
    "DepositProviderContract.js",
    "DepositRailService.js",
    "DepositStateMachine.js",
    // CP220. The canonical network vocabulary and the
    // address-validation contract. It holds no balance,
    // writes no row, makes no network call and imports
    // no chain library - a specification, like the two
    // provider contracts beside it.
    "NetworkRegistry.js",
    "PaymentCreditProcessor.js",
    "PaymentEventIngestion.js",
    "PaymentEventRecovery.js",
    // ---- CP180.3 ----
    // PayoutRecoveryWorker.js asks a rail what happened to one
    // operation and transitions on the answer. It never calls
    // submit(), holds no lock across the call, and is inert
    // while resolveProvider() returns the refusal - it claims no
    // row at all when no rail exists, rather than spending an
    // attempt on a fact about configuration.
    "PayoutRecoveryWorker.js",

    // ---- CP185 ----
    // PayoutProviderContract.js is a SPECIFICATION: the shapes
    // that cross the rail boundary and the rules that make them
    // safe. It is pure - no database, no network, no wallet, no
    // credential, no environment read - so B3 above holds over it
    // trivially, and F1 holds because it names no rail. It is
    // deliberately NOT imported by the payout path; wiring it is
    // a later checkpoint's decision, pinned by
    // PayoutProviderContractTest M7.
    "PayoutProviderContract.js",

    // ---- CP186 ----
    // PayoutObservability.js is the operational record model:
    // event vocabulary, discrepancy model, severity, and the sink
    // interfaces. It is PURE - it imports exactly one module (the
    // state machine), opens no pool, reads no environment and
    // issues no SQL - so B3 holds over it trivially. Its metadata
    // guards REFUSE balances, secrets, addresses and raw provider
    // payloads, which is the opposite of a leak. F1 holds because
    // it names no rail.
    // Step 406: payout submit execution (claim -> submit ->
    // SUBMITTED/FAILED/REVIEW_REQUIRED). OFF by default;
    // ambiguity never PAID. MoneyRailsWiringTest E9-E15.
    "PayoutExecutionService.js",
    "PayoutObservability.js",

    // ---- CP180.1 ----
    // WithdrawalStateMachine.js is the transition table and
    // nothing else: no database, no balance, no ledger row. It
    // answers whether a move is legal; the service that performs
    // one arrives in CP180.2.
    //
    // payoutProvider.js is the rail boundary. Adding it is the
    // change F4 below now has to account for - see the note there.
    //
    // WithdrawalDestinationService.js owns withdrawal_destinations
    // and that table only. It writes no balance and no ledger row,
    // which B3 above already requires of every file in this layer.
    "WithdrawalDestinationService.js",
    "WithdrawalReviewService.js",
    "registerPayoutValidators.js",
    "TronAddressValidator.js",
    "WithdrawalStateMachine.js",
    "WithdrawalService.js",
    "payoutProvider.js",
    "signature.js"
].sort();

/**
 * Files that legitimately read a selector from the body.
 *
 * match.routes.js:73 is `ownBodyUser`, which reads
 * req.body.userId in order to REFUSE it when it does not match
 * the authenticated user. That is the opposite of nominating a
 * beneficiary, and deleting it would remove a control rather
 * than add one.
 *
 * friends.routes.js (2026-12-07) reads req.body.username to name
 * the player a friend request is FOR. It selects a person to ask,
 * never a beneficiary: the route and FriendshipService import no
 * wallet, escrow, settlement or payout code (FriendshipTest A1
 * proves it), and the request is always FROM req.userId. C3 below
 * still holds - no credit caller reads a body selector.
 *
 * chat.routes.js (2026-12-13, plan P5 reporting/blocking) reads
 * req.body.username to name the player a block is FOR (POST
 * /blocks, :165 - the blocker is always req.userId) and
 * req.body.userId on the two PLATFORM_ADMIN-only mute routes
 * (:228, :250 - an admin names the player to mute or unmute).
 * It selects a person to block or mute, never a beneficiary:
 * the route imports no wallet, escrow, settlement or payout
 * code, ChatService imports only a money-formatting constant
 * (UNITS_PER_USDT, to print a challenge fee in text) and
 * credits nothing. C3 below still holds - no credit caller
 * reads a body selector.
 *
 * Pinned by name so a further such file is a failure, not a
 * silently widened exception.
 */
const REVIEWED_BODY_SELECTOR_FILES = [
    "server/routes/chat.routes.js",
    "server/routes/friends.routes.js",
    "server/routes/match.routes.js"
];

/** The payment layer, where no body selector may appear at all. */
const PAYMENT_LAYER = (file) =>
    file.startsWith("server/payments/") ||
    file === "server/routes/payments.routes.js" ||
    file === "server/routes/paymentIntents.routes.js" ||
    file === "server/middleware/rawBody.js";

console.log("\nPAYMENT SECURITY SCANNERS\n");

const sources = walkSources();

console.log(`  scanned ${sources.size} production/tooling files`);
console.log("  database         : NOT USED");
console.log("  production       : NOT CONTACTED\n");

// ============================================================
section("J. the scanners inspected something real");
// ============================================================
//
// First, because every assertion below is worthless if the walk
// found nothing or found itself.

check("J1 the walk found a substantial corpus",
    sources.size > 50, String(sources.size));

check("J2 it covers all three roots",
    [...sources.keys()].some((f) => f.startsWith("server/")) &&
    [...sources.keys()].some((f) => f.startsWith("src/")) &&
    [...sources.keys()].some((f) => f.startsWith("database/")));

check("J3 database/fund-dev-users.js is in scope - the blind " +
    "spot that would have hidden a credit caller",
    sources.has("database/fund-dev-users.js"));

check("J4 no test file is in the corpus",
    ![...sources.keys()].some((f) => f.includes("/tests/")),
    JSON.stringify([...sources.keys()]
        .filter((f) => f.includes("/tests/"))));

check("J5 THIS scanner is not in its own corpus",
    ![...sources.keys()]
        .some((f) => f.includes("PaymentSecurityScannerTest")));

check("J6 comment stripping removes a comment but keeps code",
    executable("// UPDATE wallets\nconst a = 1;")
        .includes("const a = 1") &&
    !executable("// UPDATE wallets\nconst a = 1;")
        .includes("UPDATE wallets"));

check("J7 template extraction keeps SQL and drops regex literals",
    templateLiterals("const q = `INSERT INTO wallet_transactions`;")
        .includes("INSERT INTO wallet_transactions") &&
    !templateLiterals("const r = /INSERT INTO wallet_transactions/;")
        .includes("INSERT INTO wallet_transactions"));

// ============================================================
section("A. the credit caller inventory");
// ============================================================

const callers = creditCallers(sources);

check("A1 exactly the five reviewed callers exist",
    JSON.stringify(callers) ===
        JSON.stringify(REVIEWED_CREDIT_CALLERS),
    `found ${JSON.stringify(callers)}`);

check("A2 the reviewed payment credit path is present",
    callers.includes(
        "server/payments/PaymentCreditProcessor.js"));

check("A3 the devOnly HTTP test-credit endpoint is present",
    callers.includes("server/routes/wallet.routes.js"));

check("A4 the dev fund tooling is present",
    callers.includes("database/fund-dev-users.js"));

check("A5 the extraction is not vacuous",
    callers.length === 5, String(callers.length));

// ---- classification, so the four are not interchangeable ----

check("A6 the test-credit endpoint is still devOnly-gated",
    /router\.post\(\s*"\/:userId\/test-credit",\s*devOnly/
        .test(executable(read("server/routes/wallet.routes.js"))),
    "devOnly must remain its FIRST middleware");

check("A7 devOnly still answers 404, concealing the endpoint",
    /function devOnly[\s\S]{0,240}status\(404\)/
        .test(read("server/routes/wallet.routes.js")));

check("A8 fund-dev-users is CLI tooling, not imported by the " +
    "server",
    ![...sources.entries()]
        .filter(([file]) => file !== "database/fund-dev-users.js")
        .some(([, source]) =>
            /fund-dev-users/.test(executable(source))),
    "a server module imports the dev funding CLI");

check("A9 the payment processor is the only caller inside the " +
    "payment layer",
    callers.filter(PAYMENT_LAYER).length === 1 &&
    callers.filter(PAYMENT_LAYER)[0] ===
        "server/payments/PaymentCreditProcessor.js");

check("A10 no client-side file can credit",
    !callers.some((file) => file.startsWith("src/")));

// ---- INJECTED VIOLATION ----
{
    const poisoned = new Map(sources);

    poisoned.set("server/services/RogueCreditService.js",
        "import WalletService from './WalletService.js';\n" +
        "await WalletService.credit(userId, 1000000);\n");

    check("A11 a fifth credit caller makes the inventory FAIL",
        JSON.stringify(creditCallers(poisoned)) !==
            JSON.stringify(REVIEWED_CREDIT_CALLERS),
        "the scanner would not notice a new credit path");

    const commented = new Map(sources);

    commented.set("server/services/Harmless.js",
        "// this file mentions .credit( in prose only\n");

    check("A12 but a mention in a COMMENT does not",
        JSON.stringify(creditCallers(commented)) ===
            JSON.stringify(REVIEWED_CREDIT_CALLERS),
        "the scanner is matching comments, as M6 did");
}

// ---- the gateway caller is admitted ONLY behind its guard ----
//
// 2026-12-17 run43: admitting GatewayTopupService to the
// inventory is conditional on this shape holding in executable
// code (comments stripped): exactly one WalletService.credit,
// the demo flag derived from the DB row, the non-DEMO refusal
// and the exact-amount hold both BEFORE the credit, and the
// credit's beneficiary/amount/identity row-derived inside the
// caller's transaction.
const gatewayCreditGuardOk = (source) => {
    const code = executable(source);
    const credits = code.match(/\.credit\(/g) || [];
    const creditAt = code.indexOf("WalletService.credit(");
    const demoAt = code.indexOf(
        'const demo = topup.provider === "DEMO"');
    const refuseAt = code.indexOf("REAL_MONEY_CREDIT_DISABLED");
    const amountAt = code.indexOf(
        "!Number.isSafeInteger(event.amountUnits)");
    return credits.length === 1 && creditAt > 0 &&
        demoAt > 0 && demoAt < creditAt &&
        refuseAt > demoAt && refuseAt < creditAt &&
        /if \(!demo\)/.test(code.slice(demoAt, creditAt)) &&
        amountAt > 0 && amountAt < creditAt &&
        code.slice(creditAt, creditAt + 700)
            .includes("topup.user_id") &&
        code.slice(creditAt, creditAt + 700)
            .includes("Number(topup.amount_units)") &&
        code.slice(creditAt, creditAt + 700)
            .includes("client,") &&
        code.slice(creditAt, creditAt + 700)
            .includes("provider: topup.provider") &&
        code.slice(creditAt, creditAt + 700)
            .includes("externalId: topup.external_id");
};

{
    const gatewaySource = read(
        "server/providers/gateway/GatewayTopupService.js");
    check("A13 gateway credit sits behind the demo-only guard",
        gatewayCreditGuardOk(gatewaySource));
    check("A14 removing/moving the guard or deriving demo " +
        "from the event breaks A13",
        !gatewayCreditGuardOk(gatewaySource.replace(
            'const demo = topup.provider === "DEMO"',
            "const demo = event.provider === \"DEMO\"")) &&
        !gatewayCreditGuardOk(gatewaySource.replace(
            'outcome: "REAL_MONEY_CREDIT_DISABLED"',
            'outcome: "RECORDED"')) &&
        !gatewayCreditGuardOk(gatewaySource +
            "\nawait WalletService.credit(u, 1);\n"));
    const gatewayRoutes = executable(read(
        "server/routes/gatewayTopup.routes.js"));
    const gatewayConfig = executable(read(
        "server/config/gateway.js"));
    check("A15 gateway routes/config stay double-flag gated",
        /demoEnabled/.test(gatewayConfig) &&
        /PAYMENT_GATEWAY/.test(gatewayConfig) &&
        /DEMO_TOPUP_ENABLED/.test(gatewayConfig) &&
        gatewayRoutes.indexOf("verifyWebhook") > 0 &&
        gatewayRoutes.indexOf("verifyWebhook") <
            gatewayRoutes.indexOf("applyGatewayEvent("));
}

// ============================================================
section("B. the ledger writer inventory");
// ============================================================

const writers = ledgerWriters(sources);

check("B1 exactly the eleven reviewed writers exist",
    JSON.stringify(writers) ===
        JSON.stringify(REVIEWED_LEDGER_WRITERS),
    `found ${JSON.stringify(writers)}`);

check("B2 the extraction is not vacuous",
    writers.length === 11, String(writers.length));

check("B3 no payment-layer module writes the ledger directly",
    !writers.some(PAYMENT_LAYER),
    "money must move through WalletService only");

check("B4 no client-side file writes the ledger",
    !writers.some((file) => file.startsWith("src/")));

// ---- INJECTED VIOLATION ----
{
    const poisoned = new Map(sources);

    poisoned.set("server/services/SecondLedger.js",
        "await client.query(`INSERT INTO wallet_transactions " +
        "(user_id) VALUES ($1)`);\n");

    check("B5 one more ledger writer makes the inventory FAIL",
        JSON.stringify(ledgerWriters(poisoned)) !==
            JSON.stringify(REVIEWED_LEDGER_WRITERS),
        "a second ledger system could appear unnoticed");

    const regexOnly = new Map(sources);

    regexOnly.set("server/services/ScannerLike.js",
        "const p = /INSERT INTO wallet_transactions/i;\n");

    check("B6 but a REGEX literal does not - the F15 defect " +
        "cannot recur",
        JSON.stringify(ledgerWriters(regexOnly)) ===
            JSON.stringify(REVIEWED_LEDGER_WRITERS));
}

// ============================================================
section("C. beneficiary selectors");
// ============================================================

const selectorFiles = bodySelectorFiles(sources);

check("C1 only the reviewed file reads a body selector",
    JSON.stringify(selectorFiles) ===
        JSON.stringify(REVIEWED_BODY_SELECTOR_FILES),
    `found ${JSON.stringify(selectorFiles)}`);

check("C2 and it uses it to REFUSE, not to nominate",
    /req\.body\.userId[\s\S]{0,200}status\(403\)/
        .test(executable(read("server/routes/match.routes.js"))),
    "ownBodyUser must reject a mismatched body id");

check("C3 NO credit caller reads a beneficiary from the body",
    callers.every((file) => !selectorFiles.includes(file)),
    JSON.stringify(
        callers.filter((f) => selectorFiles.includes(f))));

check("C4 the payment layer reads no body selector at all",
    !selectorFiles.some(PAYMENT_LAYER));

check("C5 the payment layer reads no body selector even in " +
    "executable form",
    [...sources.entries()]
        .filter(([file]) => PAYMENT_LAYER(file))
        .every(([, source]) =>
            !BENEFICIARY_SELECTOR.test(executable(source))));

// ---- INJECTED VIOLATION, one per selector ----
for (const selector of
    ["userId", "walletId", "email", "username"]) {

    const poisoned = new Map(sources);

    poisoned.set("server/payments/RogueResolver.js",
        `const who = req.body.${selector};\n` +
        "await WalletService.credit(who, 1000000);\n");

    check(`C6 an injected req.body.${selector} in the payment ` +
        "layer is detected",
        bodySelectorFiles(poisoned)
            .includes("server/payments/RogueResolver.js"),
        `the ${selector} selector slipped past the scanner`);

    check(`C7 and that rogue file also breaks the credit ` +
        `inventory (${selector})`,
        JSON.stringify(creditCallers(poisoned)) !==
            JSON.stringify(REVIEWED_CREDIT_CALLERS));

}

{
    const commented = new Map(sources);

    commented.set("server/payments/Documented.js",
        "// never read req.body.userId here\n");

    check("C8 a selector named only in a COMMENT is not flagged",
        !bodySelectorFiles(commented)
            .includes("server/payments/Documented.js"),
        "the scanner is matching prose");
}

// ============================================================
section("D. reference security");
// ============================================================

const intentService = executable(
    read("server/payments/DepositIntentService.js"));

const processor = executable(
    read("server/payments/PaymentCreditProcessor.js"));

check("D1 the reference is generated from crypto.randomBytes",
    /crypto\.randomBytes\(32\)/.test(intentService));

check("D2 it is not derived from the user or the clock",
    !/randomBytes[\s\S]{0,120}(userId|user_id)/.test(intentService) &&
    !/(userId|user_id)[\s\S]{0,120}randomBytes/.test(intentService) &&
    !/Date\.now\(\)[\s\S]{0,80}reference/i.test(intentService));

check("D3 only a sha256 hash is stored",
    /createHash\("sha256"\)/.test(intentService) &&
    /reference_hash/.test(intentService));

check("D4 no column named `reference` is written by the intent " +
    "service - only its hash",
    !/INSERT INTO deposit_intents[\s\S]{0,400}[^_]reference\b(?!_hash)/
        .test(templateLiterals(
            read("server/payments/DepositIntentService.js"))));

check("D5 resolution hashes before lookup, never compares " +
    "plaintext",
    /reference_hash\s*=\s*\$1/.test(processor) &&
    /hash\(event\.reference\)/.test(processor));

check("D6 no production file logs a plaintext reference",
    [...sources.entries()]
        .every(([, source]) =>
            !consoleArguments(source)
                .some((argument) => /\breference\b/i.test(argument))),
    JSON.stringify([...sources.entries()]
        .filter(([, s]) => consoleArguments(s)
            .some((a) => /\breference\b/i.test(a)))
        .map(([f]) => f)));

// ============================================================
section("E. logging leakage");
// ============================================================

const leaky = leakyLogFiles(sources, () => true);

check("E1 no production file logs sensitive payment material",
    leaky.length === 0, JSON.stringify(leaky));

check("E2 the payment layer logs nothing sensitive",
    leakyLogFiles(sources, PAYMENT_LAYER).length === 0);

check("E3 the log scanner actually found console calls to check",
    [...sources.values()]
        .reduce((n, s) => n + consoleArguments(s).length, 0) > 20,
    "the extraction found almost no logging - is it working?");

// ---- INJECTED VIOLATION, one per sensitive kind ----
for (const [label, statement] of [
    ["plaintext reference",
        "console.log('ref', reference);"],
    ["the signing secret",
        "console.error('secret', PAYMENT_WEBHOOK_SECRET);"],
    ["the webhook signature",
        "console.warn('sig', signature);"],
    ["the raw body",
        "console.log('body', rawBody);"],
    ["the request body",
        "console.log('in', req.body);"]
]) {

    const poisoned = new Map(sources);

    poisoned.set("server/payments/Chatty.js", `${statement}\n`);

    check(`E4 logging ${label} is detected`,
        leakyLogFiles(poisoned, () => true)
            .includes("server/payments/Chatty.js"),
        `a log of ${label} slipped past the scanner`);

}

{
    const harmless = new Map(sources);

    harmless.set("server/payments/Quiet.js",
        "console.log('[payments] credited=1 rejected=0');\n");

    check("E5 a counts-only log line is NOT flagged",
        !leakyLogFiles(harmless, () => true)
            .includes("server/payments/Quiet.js"),
        "legitimate operational logging must survive");

    const commented = new Map(sources);

    commented.set("server/payments/Noted.js",
        "// never console.log(reference) here\n");

    check("E6 a sensitive log named only in a COMMENT is not " +
        "flagged",
        !leakyLogFiles(commented, () => true)
            .includes("server/payments/Noted.js"));

    // ---- 2026-12-13: the "preference" false positive ----
    //
    // The bare /reference/i matched the substring inside
    // "preference" and failed D6/E1 on SkillPointService's
    // "[skill-point] auto-match preference unreadable" line,
    // which logs no payment reference. The word boundary in
    // SENSITIVE_IN_LOG must keep that line clean while E4
    // above still catches a genuine `reference`.
    const preference = new Map(sources);

    preference.set("server/services/SkillPointLike.js",
        "console.warn(\n" +
        "    \"[skill-point] auto-match preference unreadable \" +\n" +
        "    `(${error.message}) - defaulting to ON`\n" +
        ");\n");

    check("E7 a log of a 'preference' is NOT flagged",
        !leakyLogFiles(preference, () => true)
            .includes("server/services/SkillPointLike.js"),
        "the scanner is matching a substring of 'preference'");

    check("E8 but a log of a genuine `reference` still IS - the " +
        "boundary did not weaken the scanner",
        SENSITIVE_IN_LOG.test("console.log('ref', reference);") &&
        SENSITIVE_IN_LOG.test("reference") &&
        !SENSITIVE_IN_LOG.test("preference") &&
        !SENSITIVE_IN_LOG.test("reference_hash") &&
        !SENSITIVE_IN_LOG.test("referenceId"),
        "the boundary must admit the word and refuse its neighbours");
}

// ============================================================
section("F. provider neutrality");
// ============================================================

const PROVIDERS =
    /stripe|coinbase|paypal|binance|tron|circle|@tronweb/i;

// ---- F1 MADE EXECUTABLE-AWARE BY CP196 ----
//
// It scanned RAW source and fired on a COMMENT. The comment was
// in PayoutObservability's secret sweep, explaining that a
// TRON-shaped address is REFUSED inside an operator note - which
// is the opposite of selecting TRON as a payout provider. Naming
// a chain in order to reject it is not choosing it.
//
// Section E of this very suite already draws that distinction:
// E6 asserts "a sensitive log named only in a COMMENT is not
// flagged". F1 had never been converted. The claim is about what
// the payment layer DOES, so the scan is over executable source.
//
// STRING LITERALS SURVIVE the stripper, so the property is
// unchanged: `const NETWORK = "tron"` still fails, and so does
// an import. Only prose is exempt, and prose selects nothing.
// F1b proves both halves.

// ---- CP220: THE CANONICAL VOCABULARY IS NOT A SELECTION ----
//
// NetworkRegistry.js declares KNOWN_NETWORKS - "USDT_TRON",
// "USDT_ETHEREUM" and four more - as string literals, which the
// stripper deliberately preserves. So this scanner fired on them.
//
// The distinction is the one this check's own history already
// records: "Naming a chain in order to reject it is not choosing
// it." KNOWN is the set of names this codebase can SPELL; what
// money may move on is SUPPORTED_DEPOSIT_NETWORKS and
// SUPPORTED_PAYOUT_NETWORKS, and both are empty. Writing the names
// down is what makes "TRON is not supported" a checkable statement
// rather than a silence - a typo'd name is refused for being
// unknown, a known name for being unsupported.
//
// So the vocabulary DECLARATION is exempted, and nothing else in
// that file is: a provider import, a credential or a rail named
// anywhere outside KNOWN_NETWORKS still fails. The companion
// assertion below pins that the registry's allowlists really are
// empty, which is the property the exemption rests on.

/** Source with the canonical vocabulary declaration removed. */
function withoutNetworkVocabulary(file, source) {

    if (/NetworkRegistry\.js$/.test(file)) {
        return source.replace(
            /export const KNOWN_NETWORKS = Object\.freeze\(\[[\s\S]*?\]\);/,
            "export const KNOWN_NETWORKS = Object.freeze([]);");
    }

    // ---- CP229: THE TOKEN-STANDARD TABLE IS THE SAME KIND OF
    //      DECLARATION, AND IS EXEMPT FOR THE SAME REASON ----
    //
    // TOKEN_STANDARD maps each ALREADY-KNOWN network to the
    // standard USDT uses on it - TRC20, ERC20, BEP20, SPL. Those
    // strings trip this scanner, and naming them is exactly as
    // much of a selection as KNOWN_NETWORKS naming the chains:
    // none at all. The table is descriptive, it is checked
    // AGAINST rather than chosen from, and a configuration must
    // still climb seven more rungs before anything activates.
    //
    // The exemption rests on the same property CP220's does -
    // that the allowlists are empty - which F1d pins, and which
    // NetworkActivationReadinessTest N-CONFIG-d re-asserts
    // alongside the table itself.
    if (/NetworkActivationContract\.js$/.test(file)) {
        return source.replace(
            /export const TOKEN_STANDARD = Object\.freeze\(\{[\s\S]*?\}\);/,
            "export const TOKEN_STANDARD = Object.freeze({});");
    }

    if (/PayoutProviderContract\.js$/.test(file)) {
        return source.replace(
            /export const SUPPORTED_PAYOUT_NETWORKS = Object\.freeze\(\[[\s\S]*?\]\);/,
            "export const SUPPORTED_PAYOUT_NETWORKS = Object.freeze([]);");
    }

    return source;

}

// The TRON address validator and its boot registration necessarily
// name the chain they validate. They are network implementations,
// not providers: F1e below holds them to every provider name EXCEPT
// the network's own.
const NETWORK_IMPLEMENTATIONS =
    /server\/payments\/(TronAddressValidator|registerPayoutValidators)\.js$/;
const PROVIDERS_NOT_NETWORKS =
    /stripe|coinbase|paypal|binance|circle|@tronweb/i;

check("F1 the payment layer names no provider",
    [...sources.entries()]
        .filter(([file]) => PAYMENT_LAYER(file) &&
            !NETWORK_IMPLEMENTATIONS.test(file))
        .every(([file, source]) => !PROVIDERS.test(
            withoutNetworkVocabulary(file, executable(source)))),
    JSON.stringify([...sources.entries()]
        .filter(([f]) => PAYMENT_LAYER(f))
        .filter(([f, s]) => PROVIDERS.test(
            withoutNetworkVocabulary(f, executable(s))))
        .map(([f]) => f)));

check("F1c the exemption is NARROW - a rail named outside the "
    + "vocabulary still fails",
    PROVIDERS.test(withoutNetworkVocabulary(
        "server/payments/NetworkRegistry.js",
        'const RAIL = "tron";')) &&
    !PROVIDERS.test(withoutNetworkVocabulary(
        "server/payments/NetworkRegistry.js",
        'export const KNOWN_NETWORKS = Object.freeze(["USDT_TRON"]);')),
    "only the vocabulary declaration is exempt");

check("F1d and the property it rests on holds: the deposit allowlist "
    + "is EMPTY and the payout allowlist is EMPTY too (payouts off, "
    + "Sir's decision 13 Dec 2026)",
    /SUPPORTED_DEPOSIT_NETWORKS = Object\.freeze\(\[\]\)/
        .test(read("server/config/deposits.js")) &&
    /SUPPORTED_PAYOUT_NETWORKS = Object\.freeze\(\[\]\)/
        .test(read("server/payments/PayoutProviderContract.js")),
    "known is not supported");

check("F1e the network implementations name their chain and no provider",
    [...sources.entries()]
        .filter(([file]) => NETWORK_IMPLEMENTATIONS.test(file))
        .every(([, source]) =>
            !PROVIDERS_NOT_NETWORKS.test(executable(source))) &&
    [...sources.keys()].some((file) => NETWORK_IMPLEMENTATIONS.test(file)),
    "a validator may say TRON; it may not say coinbase");

check("F1b F1 still CATCHES a real selection - a string literal, "
    + "an import and an identifier - and exempts only prose",
    PROVIDERS.test(executable('const NETWORK = "tron";')) &&
    PROVIDERS.test(executable(
        'import x from "@tronweb/client";')) &&
    PROVIDERS.test(executable("const stripeKey = k;")) &&
    !PROVIDERS.test(executable(
        "// a TRON-shaped address is refused here\n")) &&
    !PROVIDERS.test(executable(
        "/* coinbase is not used */\n")),
    "a comment selects no provider; a string literal does");

check("F2 no provider dependency is declared",
    !PROVIDERS.test(read("package.json")));

check(`F3 the payment module inventory is exactly `
    + `${PAYMENT_MODULES.length}`,
    JSON.stringify(
        fs.readdirSync(path.join(REPO_ROOT, "server/payments"))
            .sort()) === JSON.stringify(PAYMENT_MODULES),
    JSON.stringify(
        fs.readdirSync(path.join(REPO_ROOT, "server/payments"))));

// ---- F4 RE-POINTED AT THE CP180.1 BOUNDARY ----
//
// This read "no PaymentService or provider adapter appeared",
// checked by the absence of PaymentService.js. CP180.1 adds
// payoutProvider.js, which IS a provider adapter - so the old
// name became untrue while the assertion behind it kept passing,
// and a test whose name lies is worse than one that fails.
//
// What F4 was really protecting is unchanged and is now asserted
// directly: an adapter may exist, but it must be the one that
// CANNOT send. The three checks below are the properties that
// make its existence safe rather than the fact of its absence.
//
// PaymentService.js is still refused. Nothing proposed it, and a
// god-object in this layer remains the wrong shape.
check("F4 no PaymentService appeared",
    !fs.existsSync(path.join(
        REPO_ROOT, "server/payments/PaymentService.js")));

check("F4b the default rail adapter cannot send (Step 406)",
    (() => {
        const source = executable(
            read("server/payments/payoutProvider.js"));
        const contract = executable(
            read("server/payments/PayoutProviderContract.js"));

        // Step 406 wired the NOWPayments provider behind the
        // moneyRails gates. The default is still the Null
        // refusal (never a stubbed success), the refusal code
        // lives in the contract (cycle break), and this file
        // itself opens no socket - the provider module does,
        // only after its own flag/allowlist/policy gates.
        return /NullPayoutProvider/.test(source) &&
            /PAYOUT_PROVIDER_NOT_IMPLEMENTED/.test(contract) &&
            !/fetch\(|axios|http\.request|https\.request/
                .test(source);
    })(),
    "the default implementation must refuse, never stub a success");

check("F4c env selection is gated, live allowlist empty (Step 406)",
    (() => {
        const source = executable(
            read("server/payments/payoutProvider.js"));
        // A copied sandbox env cannot start real payouts:
        // selection requires the literal enable flag + an
        // explicit mode, sandbox networks are ignored in
        // live mode, and the live source allowlist is empty.
        // Behaviour is pinned in MoneyRailsWiringTest A3-A5.
        return /payoutRailEnabled/.test(source) &&
            /effectivePayoutNetworks/.test(source) &&
            /SUPPORTED_PAYOUT_NETWORKS = Object\.freeze\(\[\]\)/
                .test(read(
                    "server/payments/" +
                    "PayoutProviderContract.js"));
    })(),
    "an environment-selected rail is how a copied value starts "
    + "real payouts on a host holding real balances");

// ============================================================
section("G. the ingestion boundary");
// ============================================================

const ingestion = executable(
    read("server/payments/PaymentEventIngestion.js"));

const ingestionSql = templateLiterals(
    read("server/payments/PaymentEventIngestion.js"));

check("G1 ingestion imports no wallet or escrow service",
    !/WalletService|EscrowService/.test(ingestion));

check("G2 it calls no credit or debit",
    !/\.credit\(|\.debit\(|lockFunds/.test(ingestion));

check("G3 it updates no wallet and writes no ledger row",
    !/UPDATE\s+wallets/i.test(ingestionSql) &&
    !/INSERT\s+INTO\s+wallet_transactions/i.test(ingestionSql));

check("G4 it touches no escrow",
    !/(INSERT\s+INTO|UPDATE)\s+escrows/i.test(ingestionSql));

check("G5 its only insert target is payment_events",
    [...ingestionSql.matchAll(/INSERT\s+INTO\s+(\w+)/gi)]
        .map((m) => m[1])
        .every((table) => table === "payment_events"));

check("G6 it resolves no beneficiary",
    !/deposit_intents/.test(ingestion) &&
    !/hashReference|createHash/.test(ingestion));

check("G7 it hard-codes a NULL beneficiary",
    /VALUES\s*\(\$1,\s*\$2,\s*NULL/.test(ingestionSql));

// ============================================================
section("H. only the reviewed processor credits payments");
// ============================================================

check("H1 the recovery sweep is wired to the reviewed processor",
    /reapPaymentEvents\(\{\s*\n\s*process:\s*creditPaymentEvent/
        .test(executable(read("server/server.js"))));

// 2026-12-17 run43: the payment-flow set is exactly the
// reviewed processor plus the demo-only gateway service
// (A13-A15); anything else joining it fails here by name.
check("H2 the processor and the demo-only gateway service " +
    "are the sole payment-flow credit callers",
    // Step410: AdminOpsService is an admin adjustment, not a
    // payment flow - excluded by name like test-credit/fund.
    JSON.stringify(callers.filter((file) =>
        file !== "server/routes/wallet.routes.js" &&
        file !== "server/services/AdminOpsService.js" &&
        file !== "database/fund-dev-users.js")) ===
    JSON.stringify([
        "server/payments/PaymentCreditProcessor.js",
        "server/providers/gateway/GatewayTopupService.js"
    ]));

check("H3 the processor moves money only through WalletService",
    !/UPDATE\s+wallets/i.test(
        templateLiterals(
            read("server/payments/PaymentCreditProcessor.js"))) &&
    /wallet\.credit\(/.test(processor));

check("H4 recovery itself never credits",
    !/\.credit\(/.test(
        executable(read("server/payments/PaymentEventRecovery.js"))));

check("H5 the processor opens no transaction and no connection",
    !/["'`]\s*(BEGIN|COMMIT|ROLLBACK)\s*["'`]/i.test(processor) &&
    !/pool\.connect/.test(processor));

// ---- the sixth payment module must not become a credit path ----
//
// WithdrawalService joined the payment layer in Phase 011 Stage 3.
// It RESERVES funds - available_balance into locked_balance on one
// wallet row - and the sum is unchanged, so it must neither credit
// a wallet nor write a ledger row.
//
// Section A already proves this negatively, by pinning the credit
// callers at exactly three. This states it positively as well,
// because "absent from a list" is easy to miss when reading a
// failure, and this is the module most likely to grow a credit
// path by accident when the send phase arrives.
{
    const withdrawalRaw = read("server/payments/WithdrawalService.js");

    const withdrawal = executable(withdrawalRaw);

    const withdrawalSql = templateLiterals(withdrawalRaw);

    check("H6 WithdrawalService is in the payment layer",
        PAYMENT_LAYER("server/payments/WithdrawalService.js") &&
        sources.has("server/payments/WithdrawalService.js"));

    check("H7 it is NOT a credit caller",
        !callers.includes(
            "server/payments/WithdrawalService.js") &&
        !/\.credit\(|\.debit\(|lockFunds/.test(withdrawal),
        "reserving is not crediting");

    check("H8 it writes no ledger row",
        !writers.includes(
            "server/payments/WithdrawalService.js") &&
        !/INSERT\s+INTO\s+wallet_transactions/i
            .test(withdrawalSql),
        "a reservation moves nothing, so it records nothing");

    check("H9 it imports no wallet or escrow service",
        !/WalletService|EscrowService/.test(withdrawal));

    check("H10 the only balance columns it touches are on one " +
        "wallet row, and the sum is preserved",
        /available_balance = available_balance - \$2/
            .test(withdrawalSql) &&
        /locked_balance = locked_balance \+ \$2/
            .test(withdrawalSql),
        "the reservation must move between columns, not create");

    check("H11 the extraction is not vacuous",
        withdrawalSql.length > 100 &&
        /INSERT INTO withdrawals/i.test(withdrawalSql));
}

// ============================================================
section("I. production safety");
// ============================================================

const { assertNotProduction, FORBIDDEN_DATABASE_NAMES } =
    await import("./support/scratchDatabase.js");

check("I1 the harness refuses pool_platform",
    (() => {
        try {
            assertNotProduction("pool_platform");
            return false;
        } catch {
            return true;
        }
    })());

check("I2 pool_platform is on the permanent deny list",
    FORBIDDEN_DATABASE_NAMES.includes("pool_platform"));

// ---- WHY THESE TWO ARE EXTRACTED SYNTACTICALLY ----
//
// The first version searched this file for the words
// "scratchPool", "createScratchDatabase" and "config/database.js"
// - and found them, because they were sitting inside the very
// regex doing the searching. It failed on itself. That is the
// F15 defect, committed by the assertion that warns about it.
//
// A whole-file word search can never prove a file's own absence
// of something. So the binding list and the import specifiers
// are extracted from their exact syntactic positions instead,
// which the scanner's own text cannot occupy.

const selfSource = executable(
    read("server/tests/PaymentSecurityScannerTest.js"));

const harnessImport = selfSource.match(
    /const\s*\{([^}]*)\}\s*=\s*await\s+import\(\s*"\.\/support\/scratchDatabase\.js"\s*\)/);

const harnessBindings = harnessImport
    ? harnessImport[1].split(",")
        .map((name) => name.trim())
        .filter(Boolean)
        .sort()
    : null;

check("I3 this suite imports only PURE helpers from the harness " +
    "- nothing that can open a connection",
    JSON.stringify(harnessBindings) ===
        JSON.stringify([
            "FORBIDDEN_DATABASE_NAMES", "assertNotProduction"
        ]),
    JSON.stringify(harnessBindings));

const importSpecifiers = [
    ...selfSource.matchAll(
        /(?:from|import\()\s*"([^"]+)"/g)
].map((match) => match[1]).sort();

check("I4 it imports no database pool and no application service",
    !importSpecifiers.some((specifier) =>
        specifier.includes("config/database") ||
        specifier.includes("services/") ||
        specifier.includes("payments/")),
    JSON.stringify(importSpecifiers));

check("I5 the specifier extraction is not vacuous",
    importSpecifiers.length >= 4 &&
    importSpecifiers.includes("./support/scratchDatabase.js"),
    JSON.stringify(importSpecifiers));

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
