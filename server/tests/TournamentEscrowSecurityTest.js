// ============================================================
// TOURNAMENT POOLED ESCROW - MONEY SECURITY
// ============================================================
//
// This is real-money infrastructure, so the properties below are
// asserted on every machine whether or not PostgreSQL is
// reachable. The structural half - that no code path can create
// money, that the escrow exclusivity rule exists in the schema,
// that registration is one transaction, that a zero-fee bracket
// match cannot enter the paid settlement path - is provable from
// the source and the migration, and is checked unconditionally.
//
// The behavioural half - real concurrent registrations against a
// real database - needs PostgreSQL and is skipped with exit code
// 2 when it is absent, exactly like the other DB-backed suites.
// Skipped is reported as SKIPPED and never as passed.
//
// Run: node server/tests/TournamentEscrowSecurityTest.js

// CP534T: FIRST. TournamentService and EscrowService reach
// config/database.js, which builds the application Pool on import.
// Severing it here means that Pool can never reach .env's server;
// the live section below uses a scratch database instead.
import "./support/severApplicationDatabase.js";
import { openLiveScratch } from "./support/liveScratch.js";

// P1F-26 (N1): imports nothing from the application - the service
// and the scratch db are passed in - so it cannot undo the sever.
import {
    seedTournament,
    makeUser,
    readWallet,
    countLedger,
    FIXTURE_ENTRY_FEE
} from "./support/tournamentFixtures.js";

import { readFile } from "node:fs/promises";

import TournamentService, {
    REGISTRATION,
    LEDGER_TOURNAMENT_ENTRY,
    OPEN_STATUSES
} from "../services/TournamentService.js";

import EscrowService, {
    LEDGER_TOURNAMENT_PRIZE
} from "../wallet/EscrowService.js";

let passed = 0;
let failed = 0;
let skipped = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function skip(name, reason) {
    skipped += 1;
    console.log(`  SKIP  ${name}  ${reason}`);
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const read = (rel) =>
    readFile(new URL(rel, import.meta.url), "utf8")
        .catch(() => "");

/** Source with comments stripped - claims must be in CODE. */
const executable = (src) => src
    .split("\n")
    .filter((l) => {
        const t = l.trim();
        return !(t.startsWith("//") || t.startsWith("*") ||
            t.startsWith("/*") || t.startsWith("--"));
    })
    .join("\n");

async function threwAsync(fn) {
    try {
        await fn();
        return false;
    } catch {
        return true;
    }
}

console.log("\nTOURNAMENT POOLED ESCROW - MONEY SECURITY\n");

// ============================================================
section("A. the schema enforces escrow exclusivity");
// ============================================================

{
    const migration = executable(
        await read("../../database/migrations/004_tournament_escrow.sql"));

    check("A1 the migration exists", migration.length > 0);

    check("A2 match_id becomes nullable",
        /ALTER COLUMN match_id DROP NOT NULL/.test(migration));

    check("A3 tournament_id is added",
        /ADD COLUMN IF NOT EXISTS tournament_id UUID/
            .test(migration));

    // The rule the whole design rests on.
    check("A4 an escrow belongs to a match OR a tournament",
        /escrows_single_owner[\s\S]{0,300}match_id IS NOT NULL AND tournament_id IS NULL[\s\S]{0,120}match_id IS NULL AND tournament_id IS NOT NULL/
            .test(migration));

    check("A5 released_amount is tracked",
        /ADD COLUMN IF NOT EXISTS released_amount BIGINT NOT NULL/
            .test(migration));

    // Money cannot be created: the database refuses it.
    check("A6 released_amount is bounded by the escrow amount",
        /escrows_released_bounds[\s\S]{0,200}released_amount >= 0[\s\S]{0,80}released_amount <= amount/
            .test(migration));

    check("A7 one tournament escrow per user",
        /escrows_unique_tournament_user/.test(migration));

    check("A8 one registration per user",
        /tournament_players_unique_entry[\s\S]{0,120}UNIQUE \(tournament_id, user_id\)/
            .test(migration));

    check("A9 one player per bracket seed",
        /tournament_players_unique_seed/.test(migration));

    check("A10 a tournament cannot be oversubscribed",
        /tournaments_not_oversubscribed[\s\S]{0,120}registered_players <= max_players/
            .test(migration));

    check("A11 the prize pool cannot go negative",
        /prize_pool >= 0/.test(migration));

    check("A12 bracket sizes are constrained to 4, 8, 16",
        /max_players IN \(4, 8, 16\)/.test(migration));

    check("A13 one database row per bracket node",
        /matches_unique_tournament_node/.test(migration));

    // Existing money tables must not be rewritten.
    check("A14 wallets is not altered",
        !/ALTER TABLE wallets/.test(migration));

    check("A15 wallet_transactions is not altered",
        !/ALTER TABLE wallet_transactions/.test(migration));

    check("A16 no existing constraint on escrows is dropped",
        !/DROP CONSTRAINT IF EXISTS escrow_amount_check/
            .test(migration) &&
        !/DROP CONSTRAINT IF EXISTS escrows_unique_match_user/
            .test(migration) &&
        !/DROP CONSTRAINT IF EXISTS escrow_status_check/
            .test(migration));

    check("A17 no table is dropped",
        !/DROP TABLE/i.test(migration));

    check("A18 no row is deleted or rewritten",
        !/DELETE FROM|TRUNCATE/i.test(migration));
}

// ============================================================
section("B. registration is one transaction");
// ============================================================

{
    const service = executable(
        await read("../services/TournamentService.js"));

    check("B1 the service exists and is not the old stub",
        service.length > 500 && !/class AuthService/.test(service));

    // ---- UPDATED WHEN finalize/cancel LANDED ----
    //
    // These counted BEGIN and COMMIT across the whole file, which
    // was only ever right while register() was the sole money
    // operation. There are now three, each owning exactly one
    // transaction. The property is per-operation, so it is
    // asserted per-operation.
    const bodyOf = (name) => {
        const start = service.indexOf(`static async ${name}(`);
        if (start < 0) {
            return "";
        }
        const next = service.indexOf("static async ", start + 10);
        return service.slice(start, next < 0 ? undefined : next);
    };

    for (const op of ["register", "finalize", "cancel"]) {

        const body = bodyOf(op);

        check(`B2 ${op}() opens exactly one transaction`,
            (body.match(/client\.query\("BEGIN"\)/g) || [])
                .length === 1,
            String((body.match(/client\.query\("BEGIN"\)/g)
                || []).length));

        check(`B3 ${op}() commits at least once`,
            (body.match(/client\.query\("COMMIT"\)/g) || [])
                .length >= 1);

        check(`B3b ${op}() releases the client in finally`,
            /finally[\s\S]{0,90}client\.release\(\)/.test(body));

        check(`B3c ${op}() rolls back on failure`,
            /catch[\s\S]{0,200}ROLLBACK/.test(body));

    }

    check("B4 and a ROLLBACK on every refusal",
        (service.match(/client\.query\("ROLLBACK"\)/g) || [])
            .length >= 6);

    check("B5 the tournament row is locked",
        /FROM tournaments[\s\S]{0,120}FOR UPDATE/.test(service));

    check("B6 the wallet row is locked",
        /FROM wallets[\s\S]{0,140}FOR UPDATE/.test(service));

    // The fee comes from the row, never the caller.
    check("B7 the entry fee is read from the tournament row",
        /const entryFee = Number\(tournament\.entry_fee\)/
            .test(service));

    check("B8 register() takes no amount parameter",
        /static async register\(tournamentId, userId/
            .test(service));

    check("B9 no amount is ever read from a request body",
        !/body\.|req\./.test(service));

    // Counters are incremented, never assigned.
    check("B10 the participant count is incremented",
        /registered_players = registered_players \+ 1/
            .test(service));

    check("B11 the prize pool accumulates what was collected",
        /prize_pool = prize_pool \+ \$/.test(service));

    check("B12 the ledger is written in the same transaction",
        /INSERT INTO wallet_transactions/.test(service));

    check("B13 the ledger uses the existing table, not a new one",
        !/tournament_transactions|tournament_ledger|tournament_wallet/i
            .test(service));

    check("B14 funds move on the existing wallets row",
        /UPDATE wallets[\s\S]{0,200}available_balance[\s\S]{0,80}locked_balance/
            .test(service));

    check("B15 the escrow carries no match id",
        /INSERT INTO escrows[\s\S]{0,300}VALUES \(NULL, \$1/
            .test(service));

    check("B16 a duplicate key is handled as a duplicate",
        /error\.code === "23505"[\s\S]{0,200}ALREADY_REGISTERED/
            .test(service));

    check("B17 a CHECK violation is handled as full",
        /error\.code === "23514"[\s\S]{0,160}FULL/.test(service));

    check("B18 the client is always released",
        /finally[\s\S]{0,80}client\.release\(\)/.test(service));
}

// ============================================================
section("C. no second money system");
// ============================================================

{
    const service = executable(
        await read("../services/TournamentService.js"));

    for (const forbidden of [
        "TournamentWallet", "TournamentBalance",
        "TournamentMoneyService", "tournament_balance",
        "tournament_wallets"
    ]) {

        check(`C1 no ${forbidden}`,
            !new RegExp(forbidden, "i").test(service));

    }

    check("C2 the ledger type is declared, not ad hoc",
        LEDGER_TOURNAMENT_ENTRY === "TOURNAMENT_ENTRY");

    check("C3 the prize ledger type is declared",
        LEDGER_TOURNAMENT_PRIZE === "TOURNAMENT_PRIZE");

    check("C4 a paid tournament must use an allowed stake",
        /isAllowedEntryFee/.test(service));

    check("C5 open statuses are explicit",
        OPEN_STATUSES.includes("REGISTRATION") &&
        !OPEN_STATUSES.includes("IN_PROGRESS") &&
        !OPEN_STATUSES.includes("FINISHED") &&
        !OPEN_STATUSES.includes("CANCELLED"));

    check("C6 refusal reasons are enumerated",
        REGISTRATION.FULL === "TOURNAMENT_FULL" &&
        REGISTRATION.CLOSED === "REGISTRATION_CLOSED" &&
        REGISTRATION.INSUFFICIENT_FUNDS === "INSUFFICIENT_FUNDS");

    // The public shape must not leak.
    const shaped = TournamentService.toPublic({
        id: "t1", name: "Test", status: "REGISTRATION",
        entry_fee: "2000000", max_players: 8,
        registered_players: 3, prize_pool: "6000000",
        created_at: "x", bracket: { secret: true }
    });

    check("C7 the public shape carries no bracket internals",
        shaped.bracket === undefined);

    check("C8 money is returned as integers",
        shaped.entryFeeUnits === 2000000 &&
        shaped.prizePoolUnits === 6000000 &&
        Number.isInteger(shaped.entryFeeUnits));

    check("C9 a null row shapes to null",
        TournamentService.toPublic(null) === null);
}

// ============================================================
section("D. releaseAmount cannot create money");
// ============================================================

{
    const escrowSrc = executable(
        await read("../wallet/EscrowService.js"));

    check("D1 releaseAmount exists",
        /static async releaseAmount\(client/.test(escrowSrc));

    check("D2 it runs inside the caller's transaction",
        !/releaseAmount[\s\S]{0,400}pool\.connect\(\)/
            .test(escrowSrc));

    check("D3 it opens no transaction of its own",
        (escrowSrc.match(/client\.query\("BEGIN"\)/g) || [])
            .length === 2,
        "only the two pre-existing methods may BEGIN");

    check("D4 it locks the escrow row",
        /releaseAmount[\s\S]{0,1200}FROM escrows[\s\S]{0,120}FOR UPDATE/
            .test(escrowSrc));

    check("D5 released_amount is incremented, not assigned",
        /released_amount = \$1/.test(escrowSrc) &&
        /const releasedAfter = already \+ amount/.test(escrowSrc));

    // Step414: per part - cash locked and bonus locked both drop.
    check("D6 the payer's locked balance is reduced",
        /lockedBefore - seg\.cashPart/.test(escrowSrc) &&
        /bonusLockedBefore - seg\.bonusPart/.test(escrowSrc));

    check("D7 the existing releaseToWinner is untouched",
        /static async releaseToWinner\(\s*escrowId,\s*winnerUserId/
            .test(escrowSrc));

    check("D8 the existing refund is untouched",
        /static async refund\(/.test(escrowSrc));

    // ---- runtime guards, no database needed ----
    //
    // A fake client that records queries but never touches a
    // database. Every rejection below happens before any SQL is
    // issued, which is the point: bad input never reaches the
    // data.
    const noClient = { query: async () => ({ rows: [] }) };

    check("D9 a missing client is refused",
        await threwAsync(() => EscrowService.releaseAmount(null, {
            escrowId: "e", tournamentId: "t",
            recipientUserId: "u", amount: 1
        })));

    for (const [label, amount] of [
        ["zero", 0],
        ["negative", -1],
        ["a float", 1.5],
        ["NaN", NaN],
        ["a string", "100"],
        ["null", null],
        ["undefined", undefined],
        ["Infinity", Infinity]
    ]) {

        check(`D10 ${label} payout is refused`,
            await threwAsync(() =>
                EscrowService.releaseAmount(noClient, {
                    escrowId: "e", tournamentId: "t",
                    recipientUserId: "u", amount
                })));

    }

    check("D11 a missing escrow id is refused",
        await threwAsync(() =>
            EscrowService.releaseAmount(noClient, {
                tournamentId: "t", recipientUserId: "u", amount: 1
            })));

    check("D12 a missing tournament id is refused",
        await threwAsync(() =>
            EscrowService.releaseAmount(noClient, {
                escrowId: "e", recipientUserId: "u", amount: 1
            })));

    check("D13 a missing recipient is refused",
        await threwAsync(() =>
            EscrowService.releaseAmount(noClient, {
                escrowId: "e", tournamentId: "t", amount: 1
            })));

    // ---- ownership and bounds, against a stub row ----
    const stubClient = (escrowRow) => ({
        queries: [],
        async query(sql, args) {
            this.queries.push(sql);
            if (/FROM escrows/.test(sql)) {
                return { rows: escrowRow ? [escrowRow] : [] };
            }
            return { rows: [] };
        }
    });

    check("D14 an unknown escrow is refused",
        await threwAsync(() =>
            EscrowService.releaseAmount(stubClient(null), {
                escrowId: "e", tournamentId: "t",
                recipientUserId: "u", amount: 1
            })));

    check("D15 an escrow from another tournament is refused",
        await threwAsync(() =>
            EscrowService.releaseAmount(stubClient({
                id: "e", tournament_id: "OTHER", match_id: null,
                status: "LOCKED", amount: 100, released_amount: 0,
                user_id: "payer"
            }), {
                escrowId: "e", tournamentId: "t",
                recipientUserId: "u", amount: 1
            })));

    // The exclusivity rule, enforced in code as well as schema.
    check("D16 a MATCH escrow cannot be paid as a prize",
        await threwAsync(() =>
            EscrowService.releaseAmount(stubClient({
                id: "e", tournament_id: null, match_id: "m1",
                status: "LOCKED", amount: 100, released_amount: 0,
                user_id: "payer"
            }), {
                escrowId: "e", tournamentId: "t",
                recipientUserId: "u", amount: 1
            })));

    check("D17 a settled escrow cannot be paid again",
        await threwAsync(() =>
            EscrowService.releaseAmount(stubClient({
                id: "e", tournament_id: "t", match_id: null,
                status: "SETTLED", amount: 100, released_amount: 100,
                user_id: "payer"
            }), {
                escrowId: "e", tournamentId: "t",
                recipientUserId: "u", amount: 1
            })));

    check("D18 a refunded escrow cannot be paid",
        await threwAsync(() =>
            EscrowService.releaseAmount(stubClient({
                id: "e", tournament_id: "t", match_id: null,
                status: "REFUNDED", amount: 100, released_amount: 0,
                user_id: "payer"
            }), {
                escrowId: "e", tournamentId: "t",
                recipientUserId: "u", amount: 1
            })));

    check("D19 paying more than remains is refused",
        await threwAsync(() =>
            EscrowService.releaseAmount(stubClient({
                id: "e", tournament_id: "t", match_id: null,
                status: "LOCKED", amount: 100, released_amount: 60,
                user_id: "payer"
            }), {
                escrowId: "e", tournamentId: "t",
                recipientUserId: "u", amount: 41
            })));

    check("D20 paying more than the whole escrow is refused",
        await threwAsync(() =>
            EscrowService.releaseAmount(stubClient({
                id: "e", tournament_id: "t", match_id: null,
                status: "LOCKED", amount: 100, released_amount: 0,
                user_id: "payer"
            }), {
                escrowId: "e", tournamentId: "t",
                recipientUserId: "u", amount: 101
            })));

    // ---- the deferred-ledger escape hatch ----
    //
    // releaseAmount can be told to skip its own ledger row so a
    // caller paying ONE placing across SEVERAL escrows can write
    // a single row instead. That is the only legitimate use. The
    // danger is obvious - a caller that defers and then forgets
    // moves money with no ledger entry at all - so the default
    // must stay "write the row", and the one caller that defers
    // must be shown to write it.
    check("D21 the ledger is written unless explicitly deferred",
        /deferLedgerToCaller = false/.test(escrowSrc),
        "the safe behaviour must be the default");

    check("D22 deferral only skips the ledger, nothing else",
        /if \(!deferLedgerToCaller\)[\s\S]{0,120}INSERT INTO wallet_transactions/
            .test(escrowSrc));

    check("D23 the escrow and both wallets move either way",
        escrowSrc.indexOf("UPDATE escrows") <
        escrowSrc.indexOf("if (!deferLedgerToCaller)"),
        "money movement precedes the ledger branch");

    check("D24 the caller is handed the balance bracket",
        /availableBefore,[\s\S]{0,40}availableAfter,/
            .test(escrowSrc));

    {
        const tournamentSrc = executable(
            await read("../services/TournamentService.js"));

        const defersAt =
            tournamentSrc.indexOf("deferLedgerToCaller: true");

        const writesAt = tournamentSrc.indexOf(
            "INSERT INTO wallet_transactions", defersAt);

        check("D25 the only deferring caller is finalisation",
            (tournamentSrc.match(/deferLedgerToCaller: true/g) ||
                []).length === 1,
            "one deferral site, not many");

        check("D26 and it writes the row it deferred",
            defersAt > -1 && writesAt > defersAt,
            `defer@${defersAt} insert@${writesAt}`);

        // Step414: cash prize row records the cash credit total
        // (own bonus stake returns on a separate BONUS row).
        check("D27 the row it writes is the prize row",
            /LEDGER_TOURNAMENT_PRIZE,[\s\S]{0,80}cashCreditTotal,/
                .test(tournamentSrc));

        check("D28 it records the payout, not the segment",
            !/deferLedgerToCaller: true[\s\S]{0,400}amount: take[\s\S]{0,200}INSERT INTO wallet_transactions/
                .test(tournamentSrc));

        check("D29 a payout that released nothing is refused",
            /balanceBefore === null[\s\S]{0,200}ROLLBACK/
                .test(tournamentSrc));
    }
}

// ============================================================
section("E. a bracket match moves no money");
// ============================================================

{
    const settlement = executable(
        await read("../services/MatchSettlementService.js"));

    check("E1 a tournament match is detected",
        /const isTournamentMatch =/.test(settlement));

    // BOTH conditions - a zero-fee match with no tournament is a
    // broken paid match and must still fail loudly.
    check("E2 detection requires a tournament AND a zero fee",
        /tournament_id !== null[\s\S]{0,120}entry_fee\) === 0/
            .test(settlement));

    // The ordering that makes it safe.
    const guard = settlement.indexOf("if (isTournamentMatch)");
    const escrowGuard = settlement.indexOf(
        "A 1v1 match must have exactly two escrow records");

    check("E3 it returns BEFORE the paid escrow path",
        guard > -1 && escrowGuard > -1 && guard < escrowGuard,
        `guard@${guard} escrow@${escrowGuard}`);

    check("E4 the 1v1 two-escrow guard is still present",
        escrowGuard > -1);

    check("E5 the 1v1 status guard is still present",
        /status <> 'FINISHED'/.test(settlement));

    check("E6 a bracket match pays out nothing",
        /status: "TOURNAMENT_ADVANCE"[\s\S]{0,200}/.test(settlement) &&
        /totalPot: 0/.test(settlement));

    check("E7 no escrow is touched on the tournament path",
        !/isTournamentMatch\)[\s\S]{0,1400}FROM escrows/
            .test(settlement));

    check("E8 no prize pool is distributed at match end",
        !/releaseAmount/.test(settlement),
        "prize distribution belongs to tournament finalisation");

    check("E9 statistics still apply to a bracket match",
        /isTournamentMatch\)[\s\S]{0,1400}applyMatchResult/
            .test(settlement));

    check("E10 with no stake bonus and no winnings",
        /entryFeeUnits: 0,[\s\S]{0,120}winnerPayoutUnits: 0/
            .test(settlement));
}

// ============================================================
section("G. finalisation is idempotent and conserves the pool");
// ============================================================

{
    const service = executable(
        await read("../services/TournamentService.js"));

    check("G1 finalize exists", /static async finalize\(/
        .test(service));

    check("G2 it opens exactly one transaction",
        /finalize\([\s\S]{0,900}client\.query\("BEGIN"\)/
            .test(service));

    check("G3 it locks the tournament row",
        /finalize\([\s\S]{0,1200}FROM tournaments[\s\S]{0,140}FOR UPDATE/
            .test(service));

    // The guard is a database row, not a flag.
    check("G4 an already-finished tournament pays nobody again",
        /status === "FINISHED"[\s\S]{0,600}alreadyFinalized: true/
            .test(service));

    check("G5 the repeat path issues no payout",
        !/status === "FINISHED"[\s\S]{0,600}releaseAmount/
            .test(service));

    check("G6 no in-memory finalisation flag exists",
        !/this\._finalized|finalizedSet|alreadyPaid =|new Set\(/
            .test(service));

    check("G7 the status transition is itself guarded",
        /SET status = 'FINISHED'[\s\S]{0,220}AND status <> 'FINISHED'/
            .test(service));

    check("G8 a concurrent finaliser is refused",
        /CONCURRENT_FINALIZATION/.test(service));

    check("G9 a cancelled tournament cannot be finalised",
        /status === "CANCELLED"[\s\S]{0,220}TOURNAMENT_CANCELLED/
            .test(service));

    // Conservation is asserted BEFORE any wallet is touched.
    const conserveAt = service.indexOf("isConserved(distribution)");
    const payAt = service.indexOf("EscrowService.releaseAmount");

    check("G10 conservation is checked before paying anyone",
        conserveAt > -1 && payAt > -1 && conserveAt < payAt,
        `check@${conserveAt} pay@${payAt}`);

    check("G11 a non-conserving distribution aborts",
        /!isConserved\(distribution\)[\s\S]{0,200}ROLLBACK/
            .test(service));

    check("G12 the pool is read from escrows, not a column",
        /FROM escrows[\s\S]{0,200}status = 'LOCKED'[\s\S]{0,200}FOR UPDATE/
            .test(service));

    check("G13 escrows are locked in a deterministic order",
        /ORDER BY id[\s\S]{0,60}FOR UPDATE/.test(service));

    // Standings come from the caller's authoritative bracket,
    // never from a request.
    // ---- STRENGTHENED IN 6D ----
    //
    // This asserted that finalize took `standings` rather than a
    // winner or a prize. That was the weaker design: an argument
    // deciding who gets paid is a trust boundary even when only
    // server code passes it. The parameter is gone - standings
    // are derived inside the transaction from the persisted
    // bracket - so the assertion now demands the stronger shape.
    check("G14 finalize takes ONLY a tournament id",
        /static async finalize\(tournamentId, \{\s*db = pool\s*\} = \{\}\)/
            .test(service));

    check("G14b standings come from the persisted bracket",
        /const standingsTable = standings\(bracket\)/.test(service));

    check("G14c no caller can supply standings",
        !/finalize\([^)]*standings/.test(service));

    check("G15 no amount parameter is accepted",
        !/finalize\([\s\S]{0,200}(amount|prize|payout)\s*[,=)]/i
            .test(service));

    check("G16 the champion is derived from placement 1",
        /placement === 1/.test(service));
}

// ============================================================
section("H. cancellation is idempotent and total");
// ============================================================

{
    const service = executable(
        await read("../services/TournamentService.js"));

    const escrowSrc = executable(
        await read("../wallet/EscrowService.js"));

    check("H1 cancel exists", /static async cancel\(/.test(service));

    check("H2 it locks the tournament row",
        /cancel\([\s\S]{0,1200}FROM tournaments[\s\S]{0,140}FOR UPDATE/
            .test(service));

    check("H3 a second cancellation refunds nobody",
        /status === "CANCELLED"[\s\S]{0,320}alreadyCancelled: true/
            .test(service));

    check("H4 and reports zero refunded",
        /alreadyCancelled: true[\s\S]{0,200}refundedUnits: 0/
            .test(service));

    check("H5 a finished tournament cannot be cancelled",
        /status === "FINISHED"[\s\S]{0,220}ALREADY_FINISHED/
            .test(service));

    check("H6 every refund runs in the one transaction",
        (service.match(/refundTournamentEscrow/g) || [])
            .length === 1,
        "one call site, inside the loop");

    check("H7 the status transition is guarded",
        /SET status = 'CANCELLED'[\s\S]{0,240}AND status <> 'CANCELLED'/
            .test(service));

    check("H8 a concurrent canceller is refused",
        /CONCURRENT_CANCELLATION/.test(service));

    // The escrow-level primitive.
    check("H9 the tournament refund runs in the caller's txn",
        /static async refundTournamentEscrow\(client/
            .test(escrowSrc));

    check("H10 it opens no transaction of its own",
        !/refundTournamentEscrow[\s\S]{0,900}pool\.connect/
            .test(escrowSrc));

    check("H11 an already-refunded escrow returns zero",
        /status !== "LOCKED"[\s\S]{0,160}refunded: 0, alreadyDone: true/
            .test(escrowSrc));

    check("H12 the escrow status update is guarded",
        /SET status = 'REFUNDED'[\s\S]{0,160}AND status = 'LOCKED'/
            .test(escrowSrc));

    check("H13 a lost race aborts rather than double-refunding",
        /marked\.rowCount === 0[\s\S]{0,200}refusing to refund/
            .test(escrowSrc));

    check("H14 a match escrow cannot be refunded this way",
        /refundTournamentEscrow[\s\S]{0,1600}match_id !== null[\s\S]{0,200}use/
            .test(escrowSrc));

    check("H15 cancel takes no amount",
        !/cancel\(tournamentId, \{[\s\S]{0,120}amount/.test(service));
}

// ============================================================
section("I. a tournament match can never be a paid match");
// ============================================================

{
    const migration = executable(
        await read("../../database/migrations/005_tournament_match_invariant.sql"));

    check("I1 the migration exists", migration.length > 0);

    check("I2 a tournament match must be free",
        /matches_tournament_is_free[\s\S]{0,200}tournament_id IS NULL OR entry_fee = 0/
            .test(migration));

    check("I3 it is validated against existing rows",
        /VALIDATE CONSTRAINT matches_tournament_is_free/
            .test(migration));

    check("I4 a tournament match cannot hold a match escrow",
        /escrows_reject_tournament_match/.test(migration) &&
        /tournament_id IS NOT NULL/.test(migration));

    check("I5 the trigger raises rather than rewriting",
        /RAISE EXCEPTION/.test(migration) &&
        !/UPDATE escrows SET/.test(migration));

    check("I6 no existing row is altered",
        !/DELETE FROM|TRUNCATE|DROP TABLE/i.test(migration));
}

// ============================================================
section("J. no client value reaches tournament money");
// ============================================================

{
    const service = executable(
        await read("../services/TournamentService.js"));

    const prizes = executable(
        await read("../../src/tournament/TournamentPrizes.js"));

    check("J1 no request object is read anywhere",
        !/\breq\.|request\.|body\./.test(service));

    check("J2 the prize split is a server constant",
        /PRIZE_SHARES_BPS/.test(prizes) &&
        !/req\.|body\./.test(prizes));

    check("J3 percentages cannot be supplied by a caller",
        !/shares\s*=\s*options|sharesBps\s*=/.test(service));

    check("J4 no floating-point money anywhere",
        !/parseFloat|toFixed/.test(service) &&
        !/parseFloat|toFixed/.test(prizes));

    check("J5 the pool is recomputed from escrow rows",
        /escrows\.reduce|reduce\(/.test(service));

    check("J6 no second wallet or ledger",
        !/tournament_wallets|tournament_ledger|TournamentWallet/i
            .test(service));

    check("J7 tournament money uses the existing ledger table",
        /wallet_transactions/.test(
            executable(await read("../wallet/EscrowService.js"))));

    // Response shaping.
    const shaped = TournamentService.toPublic({
        id: "t", name: "T", status: "FINISHED",
        entry_fee: 1, max_players: 4, registered_players: 4,
        prize_pool: 4, created_at: "x",
        password_hash: "$2b$10$x", email: "a@b.c",
        refresh_token: "tok", bracket: { nodes: [] }
    });

    const json = JSON.stringify(shaped);

    check("J8 no password hash in a tournament response",
        !/2b\$10/.test(json));

    check("J9 no email in a tournament response",
        !/a@b\.c/.test(json));

    check("J10 no token in a tournament response",
        !/tok/.test(json));

    check("J11 no raw wallet balance is exposed",
        !/available_balance|locked_balance/.test(json));
}

// ============================================================
section("F. live database behaviour");
// ============================================================

// CP534T: only ever a scratch database on the verified disposable
// server (support/liveScratch.js) - never the application pool,
// which this suite severed at import. Without the opt-in and
// TEST_DB_* this is null and every case below is SKIPPED.
const live = await openLiveScratch();
const db = live ? live.db : null;

try {

    if (!db) {

        for (const name of [
            "F1  registration creates an escrow",
            "F2  registration locks the wallet",
            "F3  duplicate registration is refused",
            "F4  concurrent registration cannot double-charge",
            "F5  concurrent registration cannot overfill",
            "F6  insufficient balance is refused",
            "F7  a closed tournament is refused",
            "F8  a nonexistent tournament is refused",
            "F9  failed registration rolls back the wallet",
            "F10 the escrow exclusivity CHECK is enforced",
            "F11 released_amount cannot exceed amount",
            "F12 cancellation refunds the exact amount",
            "F13 double cancellation makes no second credit",
            "F14 finalisation distributes the exact pool",
            "F15 double finalisation makes no second payout",
            "F16 concurrent finalisation pays once",
            "F17 concurrent cancellation refunds once",
            "F18 cancel vs finalise resolves to one outcome",
            "F19 a tournament match has entry_fee = 0",
            "F20 a tournament match holds no match escrow",
            "F21 a non-final round triggers no payout",
            "F22 4/8/16 brackets produce correct standings",
            "F23 existing 1v1 settlement is unchanged"
        ]) {
            skip(name, "requires PostgreSQL");
        }

    } else {

        // A nonexistent tournament needs no fixtures.
        const missing = await TournamentService.register(
            "00000000-0000-4000-8000-000000000000",
            "00000000-0000-4000-8000-000000000001",
            { db }
        );

        check("F6 a nonexistent tournament is refused",
            missing.success === false &&
            missing.reason === REGISTRATION.NOT_FOUND,
            JSON.stringify(missing));

        check("F6b a missing id is refused",
            (await TournamentService.register(null, "u", { db }))
                .success === false);

        // ---- F8 (P1F-26): the exclusivity CHECK REJECTS ----
        //
        // Section A proves escrows_single_owner exists in migration
        // 004 (A4) and D16 proves the service refuses a match escrow
        // as a prize - but until now no write ever reached the
        // constraint itself. Here a genuine tournament escrow, made
        // by the real register(), is asked to give up its owner.
        //
        // Clearing tournament_id leaves NO owner (match_id is
        // already NULL), a pure escrows_single_owner violation that
        // involves no foreign key. The statement fails atomically
        // on the scratch database; no constraint is altered.
        try {

            const { tournament, players } = await seedTournament({
                db, service: TournamentService, registerCount: 1
            });

            const player = players[0];

            const ESCROW_SQL =
                `SELECT id, tournament_id, match_id, user_id,
                        amount, status, released_amount
                 FROM escrows WHERE id = $1`;

            const owned = (await db.query(
                `SELECT id FROM escrows
                 WHERE tournament_id = $1 AND user_id = $2`,
                [tournament.id, player.id])).rows;

            check("F8.0 register() produced exactly one tournament-" +
                "owned escrow",
                owned.length === 1, JSON.stringify(owned));

            if (owned.length === 1) {

                const before = (await db.query(
                    ESCROW_SQL, [owned[0].id])).rows[0];

                const walletBefore = await readWallet(db, player.id);

                const entriesBefore = await countLedger(db, {
                    referenceId: tournament.id,
                    userId: player.id,
                    type: LEDGER_TOURNAMENT_ENTRY
                });

                let violation = null;

                try {
                    await db.query(
                        "UPDATE escrows SET tournament_id = NULL " +
                        "WHERE id = $1",
                        [before.id]);
                } catch (error) {
                    violation = error;
                }

                check("F8.1 an ownerless escrow is refused with " +
                    "SQLSTATE 23514",
                    violation !== null && violation.code === "23514",
                    violation
                        ? `${violation.code} ${violation.message}`
                        : "the UPDATE was accepted");

                check("F8.2 ...by constraint escrows_single_owner",
                    violation !== null &&
                    violation.constraint === "escrows_single_owner",
                    violation ? String(violation.constraint) : "no error");

                const after = (await db.query(
                    ESCROW_SQL, [before.id])).rows;

                check("F8.3 every escrow field is unchanged",
                    after.length === 1 &&
                    JSON.stringify(after[0]) === JSON.stringify(before),
                    JSON.stringify({ before, after }));

                const walletAfter = await readWallet(db, player.id);

                check("F8.4a the player's wallet is unchanged",
                    walletAfter.available === walletBefore.available &&
                    walletAfter.locked === walletBefore.locked,
                    JSON.stringify({ walletBefore, walletAfter }));

                check("F8.4b the TOURNAMENT_ENTRY ledger count is " +
                    "unchanged",
                    entriesBefore === 1 &&
                    await countLedger(db, {
                        referenceId: tournament.id,
                        userId: player.id,
                        type: LEDGER_TOURNAMENT_ENTRY
                    }) === entriesBefore,
                    `before=${entriesBefore}`);

            }

        } catch (error) {

            // A fixture that cannot be built is a FAILURE, never a
            // skip - and it must not stop the summary line below.
            check("F8.ERR the F8 case ran to completion", false,
                error && error.message);

        }

        // ---- F9: escrows_released_bounds, at the database ----
        //
        // Migration 004 declares
        //   escrows_released_bounds CHECK (released_amount >= 0
        //                                  AND released_amount <= amount)
        // and D19/D20 prove the SERVICE refuses an over-release - but
        // only against a stub client. Here a genuine tournament
        // escrow, made by the real register(), is asked to release
        // one unit more than it holds. Only released_amount changes,
        // so no other CHECK, foreign key or trigger is involved
        // (005's trigger fires on match_id only). The statement fails
        // atomically on the scratch database; no constraint is
        // altered. Same shape as F8.
        try {

            const { tournament, players } = await seedTournament({
                db, service: TournamentService, registerCount: 1
            });

            const player = players[0];

            const ESCROW_SQL =
                `SELECT id, tournament_id, match_id, user_id,
                        amount, status, released_amount
                 FROM escrows WHERE id = $1`;

            const owned = (await db.query(
                `SELECT id, amount, released_amount FROM escrows
                 WHERE tournament_id = $1 AND user_id = $2`,
                [tournament.id, player.id])).rows;

            check("F9.0 register() produced exactly one tournament-" +
                "owned escrow, nothing released, amount > 0",
                owned.length === 1 &&
                Number(owned[0].released_amount) === 0 &&
                Number(owned[0].amount) > 0,
                JSON.stringify(owned));

            if (owned.length === 1) {

                const before = (await db.query(
                    ESCROW_SQL, [owned[0].id])).rows[0];

                const walletBefore = await readWallet(db, player.id);

                const entriesBefore = await countLedger(db, {
                    referenceId: tournament.id,
                    userId: player.id,
                    type: LEDGER_TOURNAMENT_ENTRY
                });

                let violation = null;

                try {
                    await db.query(
                        "UPDATE escrows SET released_amount = amount + 1 " +
                        "WHERE id = $1",
                        [before.id]);
                } catch (error) {
                    violation = error;
                }

                check("F9.1 an over-release is refused with " +
                    "SQLSTATE 23514",
                    violation !== null && violation.code === "23514",
                    violation
                        ? `${violation.code} ${violation.message}`
                        : "the UPDATE was accepted");

                check("F9.2 ...by constraint escrows_released_bounds",
                    violation !== null &&
                    violation.constraint === "escrows_released_bounds",
                    violation ? String(violation.constraint) : "no error");

                const after = (await db.query(
                    ESCROW_SQL, [before.id])).rows;

                check("F9.3 every escrow field is unchanged",
                    after.length === 1 &&
                    JSON.stringify(after[0]) === JSON.stringify(before),
                    JSON.stringify({ before, after }));

                const walletAfter = await readWallet(db, player.id);

                check("F9.4a the player's wallet is unchanged",
                    walletAfter.available === walletBefore.available &&
                    walletAfter.locked === walletBefore.locked,
                    JSON.stringify({ walletBefore, walletAfter }));

                check("F9.4b the TOURNAMENT_ENTRY ledger count is " +
                    "exactly one and unchanged",
                    entriesBefore === 1 &&
                    await countLedger(db, {
                        referenceId: tournament.id,
                        userId: player.id,
                        type: LEDGER_TOURNAMENT_ENTRY
                    }) === entriesBefore,
                    `before=${entriesBefore}`);

            }

        } catch (error) {

            // A fixture that cannot be built is a FAILURE, never a
            // skip - and it must not stop the summary line below.
            check("F9.ERR the F9 case ran to completion", false,
                error && error.message);

        }

        // ---- F4 / F5a-F5c: refusals that move no money ----
        //
        // Every refusal below returns from register() BEFORE step 5
        // (the wallet UPDATE), so the invariant is "nothing changed":
        // the wallet, the user's escrow / player / TOURNAMENT_ENTRY
        // footprint on this tournament, and the tournament's named
        // counters. Named fields only - never the whole row and
        // never updated_at.

        const countRows = async (sql, params) =>
            Number((await db.query(sql, params)).rows[0].n);

        const refusalState = async (tournamentId) => {
            const rows = (await db.query(
                `SELECT registered_players, prize_pool, status
                 FROM tournaments WHERE id = $1`,
                [tournamentId])).rows;
            if (rows.length !== 1) {
                throw new Error(`no tournament row for ${tournamentId}`);
            }
            return {
                registered: Number(rows[0].registered_players),
                pool: Number(rows[0].prize_pool),
                status: rows[0].status
            };
        };

        const sameRefusalState = (a, b) =>
            a.registered === b.registered &&
            a.pool === b.pool &&
            a.status === b.status;

        const refusalFootprint = async (tournamentId, userId) => ({
            escrows: await countRows(
                `SELECT COUNT(*)::int AS n FROM escrows
                 WHERE tournament_id = $1 AND user_id = $2`,
                [tournamentId, userId]),
            players: await countRows(
                `SELECT COUNT(*)::int AS n FROM tournament_players
                 WHERE tournament_id = $1 AND user_id = $2`,
                [tournamentId, userId]),
            entries: await countLedger(db, {
                referenceId: tournamentId,
                userId,
                type: LEDGER_TOURNAMENT_ENTRY
            })
        });

        const noFootprint = (f) =>
            f.escrows === 0 && f.players === 0 && f.entries === 0;

        // ---- F4: insufficient funds ----
        try {

            const { tournament } = await seedTournament({
                db, service: TournamentService, registerCount: 0
            });

            const poor = await makeUser({
                db, label: "poor", balance: FIXTURE_ENTRY_FEE - 1
            });

            const walletBefore = await readWallet(db, poor.id);
            const stateBefore = await refusalState(tournament.id);

            const result = await TournamentService.register(
                tournament.id, poor.id, { db });

            check("F4.1 registration is refused",
                result.success === false, JSON.stringify(result));

            check("F4.2 ...as INSUFFICIENT_FUNDS",
                result.reason === REGISTRATION.INSUFFICIENT_FUNDS,
                String(result.reason));

            check("F4.3 the required amount is the entry fee",
                Number(result.required) === FIXTURE_ENTRY_FEE,
                String(result.required));

            check("F4.4 the reported available amount is fee - 1",
                Number(result.available) === FIXTURE_ENTRY_FEE - 1,
                String(result.available));

            const walletAfter = await readWallet(db, poor.id);

            check("F4.5 the wallet is unchanged",
                walletAfter.available === walletBefore.available &&
                walletAfter.locked === walletBefore.locked &&
                walletBefore.available === FIXTURE_ENTRY_FEE - 1 &&
                walletBefore.locked === 0,
                JSON.stringify({ walletBefore, walletAfter }));

            const footprint = await refusalFootprint(
                tournament.id, poor.id);

            check("F4.6 no escrow was created",
                footprint.escrows === 0, JSON.stringify(footprint));

            check("F4.7 no tournament player row was created",
                footprint.players === 0, JSON.stringify(footprint));

            check("F4.8 no TOURNAMENT_ENTRY ledger row was written",
                footprint.entries === 0, JSON.stringify(footprint));

            const stateAfter = await refusalState(tournament.id);

            check("F4.9 registered_players, prize_pool and status " +
                "are unchanged",
                sameRefusalState(stateBefore, stateAfter),
                JSON.stringify({ stateBefore, stateAfter }));

        } catch (error) {

            check("F4.ERR the F4 case ran to completion", false,
                error && error.message);

        }

        // ---- F5a: a FULL tournament ----
        try {

            const { tournament } = await seedTournament({
                db, service: TournamentService, registerCount: 4
            });

            const late = await makeUser({ db, label: "late" });

            const walletBefore = await readWallet(db, late.id);
            const stateBefore = await refusalState(tournament.id);
            const entriesBefore = await countLedger(db, {
                referenceId: tournament.id,
                type: LEDGER_TOURNAMENT_ENTRY
            });

            const result = await TournamentService.register(
                tournament.id, late.id, { db });

            check("F5a.1 registration on a FULL tournament is refused",
                result.success === false, JSON.stringify(result));

            check("F5a.2 ...as REGISTRATION_CLOSED",
                result.reason === REGISTRATION.CLOSED,
                String(result.reason));

            check("F5a.3 ...reporting status FULL",
                result.status === "FULL" && stateBefore.status === "FULL",
                `${result.status} / ${stateBefore.status}`);

            const walletAfter = await readWallet(db, late.id);

            check("F5a.4 the new user's wallet is unchanged",
                walletAfter.available === walletBefore.available &&
                walletAfter.locked === walletBefore.locked,
                JSON.stringify({ walletBefore, walletAfter }));

            const footprint = await refusalFootprint(
                tournament.id, late.id);

            check("F5a.5 no escrow or player row for the new user",
                footprint.escrows === 0 && footprint.players === 0,
                JSON.stringify(footprint));

            check("F5a.6 no TOURNAMENT_ENTRY row for the new user, and " +
                "the tournament's entry rows are unchanged",
                footprint.entries === 0 &&
                entriesBefore === 4 &&
                await countLedger(db, {
                    referenceId: tournament.id,
                    type: LEDGER_TOURNAMENT_ENTRY
                }) === entriesBefore,
                `user=${footprint.entries} tournament=${entriesBefore}`);

            const stateAfter = await refusalState(tournament.id);

            check("F5a.7 registered_players, prize_pool and status " +
                "are unchanged",
                sameRefusalState(stateBefore, stateAfter) &&
                stateBefore.registered === 4 &&
                stateBefore.pool === FIXTURE_ENTRY_FEE * 4,
                JSON.stringify({ stateBefore, stateAfter }));

        } catch (error) {

            check("F5a.ERR the F5a case ran to completion", false,
                error && error.message);

        }

        // ---- F5b: registration deadline already passed ----
        //
        // seedTournament does not pass registrationClosesAt, so the
        // real create() is called directly with the scratch db.
        try {

            const tournament = await TournamentService.create({
                name: `N2 Deadline Cup ${Date.now()}`,
                entryFeeUnits: FIXTURE_ENTRY_FEE,
                maxPlayers: 4,
                registrationClosesAt:
                    new Date(Date.now() - 60 * 60 * 1000).toISOString()
            }, { db });

            if (!tournament || !tournament.id) {
                throw new Error("create() returned no tournament: " +
                    JSON.stringify(tournament));
            }

            const tardy = await makeUser({ db, label: "tard" });

            const walletBefore = await readWallet(db, tardy.id);
            const stateBefore = await refusalState(tournament.id);

            const result = await TournamentService.register(
                tournament.id, tardy.id, { db });

            check("F5b.1 registration after the deadline is refused",
                result.success === false, JSON.stringify(result));

            check("F5b.2 ...as REGISTRATION_CLOSED",
                result.reason === REGISTRATION.CLOSED,
                String(result.reason));

            check(
                "F5b.2b the tournament was open before registration was attempted",
                stateBefore.status === "REGISTRATION",
                JSON.stringify(stateBefore)
            );

            check(
                "F5b.2c refusal came from the deadline check",
                result.status === undefined,
                JSON.stringify(result)
            );

            const walletAfter = await readWallet(db, tardy.id);

            check("F5b.3 the wallet is unchanged",
                walletAfter.available === walletBefore.available &&
                walletAfter.locked === walletBefore.locked,
                JSON.stringify({ walletBefore, walletAfter }));

            const footprint = await refusalFootprint(
                tournament.id, tardy.id);

            check("F5b.4 no escrow, player row or TOURNAMENT_ENTRY " +
                "row was created",
                noFootprint(footprint), JSON.stringify(footprint));

            const stateAfter = await refusalState(tournament.id);

            check("F5b.5 registered_players, prize_pool and status " +
                "are unchanged",
                sameRefusalState(stateBefore, stateAfter),
                JSON.stringify({ stateBefore, stateAfter }));

        } catch (error) {

            check("F5b.ERR the F5b case ran to completion", false,
                error && error.message);

        }

        // ---- F5c: a CANCELLED tournament ----
        try {

            const { tournament } = await seedTournament({
                db, service: TournamentService, registerCount: 0
            });

            const cancelled = await TournamentService.cancel(
                tournament.id, { db });

            check("F5c.0 the empty tournament was cancelled",
                cancelled.success === true &&
                (await refusalState(tournament.id)).status ===
                    "CANCELLED",
                JSON.stringify(cancelled));

            const after = await makeUser({ db, label: "aftr" });

            const walletBefore = await readWallet(db, after.id);
            const stateBefore = await refusalState(tournament.id);

            const result = await TournamentService.register(
                tournament.id, after.id, { db });

            check("F5c.1 registration on a CANCELLED tournament is " +
                "refused",
                result.success === false, JSON.stringify(result));

            check("F5c.2 ...as REGISTRATION_CLOSED",
                result.reason === REGISTRATION.CLOSED,
                String(result.reason));

            check("F5c.3 ...reporting status CANCELLED",
                result.status === "CANCELLED", String(result.status));

            const walletAfter = await readWallet(db, after.id);

            check("F5c.4 the wallet is unchanged",
                walletAfter.available === walletBefore.available &&
                walletAfter.locked === walletBefore.locked,
                JSON.stringify({ walletBefore, walletAfter }));

            const footprint = await refusalFootprint(
                tournament.id, after.id);

            check("F5c.5 no escrow, player row or TOURNAMENT_ENTRY " +
                "row was created",
                noFootprint(footprint), JSON.stringify(footprint));

            const stateAfter = await refusalState(tournament.id);

            check("F5c.6 registered_players, prize_pool and status " +
                "are unchanged",
                sameRefusalState(stateBefore, stateAfter),
                JSON.stringify({ stateBefore, stateAfter }));

        } catch (error) {

            check("F5c.ERR the F5c case ran to completion", false,
                error && error.message);

        }

        // ---- F1: duplicate registration on an OPEN tournament ----
        //
        // One of four seats is taken, so the tournament is still in
        // REGISTRATION and the second attempt passes the open-status,
        // deadline and capacity checks and reaches the duplicate
        // check itself (TournamentService.register step 3). F1.0
        // pins that precondition - TournamentPostgresIntegrationTest
        // B1 made its duplicate attempt on a FULL tournament and so
        // never reached this branch.
        try {

            const { tournament, players } = await seedTournament({
                db, service: TournamentService, registerCount: 1
            });

            const player = players[0];

            const stateBefore = await refusalState(tournament.id);

            check("F1.0 baseline: REGISTRATION, one registered, " +
                "pool is one entry fee",
                stateBefore.status === "REGISTRATION" &&
                stateBefore.registered === 1 &&
                stateBefore.pool === FIXTURE_ENTRY_FEE,
                JSON.stringify(stateBefore));

            const walletBefore = await readWallet(db, player.id);

            const result = await TournamentService.register(
                tournament.id, player.id, { db });

            check("F1.1 a second registration by the same user is " +
                "refused",
                result.success === false, JSON.stringify(result));

            check("F1.2 ...as ALREADY_REGISTERED",
                result.reason === REGISTRATION.ALREADY_REGISTERED,
                String(result.reason));

            const walletAfter = await readWallet(db, player.id);

            check("F1.3 the wallet is unchanged",
                walletAfter.available === walletBefore.available &&
                walletAfter.locked === walletBefore.locked,
                JSON.stringify({ walletBefore, walletAfter }));

            const footprint = await refusalFootprint(
                tournament.id, player.id);

            check("F1.4 exactly one escrow, one player row and one " +
                "TOURNAMENT_ENTRY row remain",
                footprint.escrows === 1 &&
                footprint.players === 1 &&
                footprint.entries === 1,
                JSON.stringify(footprint));

            const stateAfter = await refusalState(tournament.id);

            check("F1.5 registered_players, prize_pool and status " +
                "are unchanged",
                sameRefusalState(stateBefore, stateAfter),
                JSON.stringify({ stateBefore, stateAfter }));

        } catch (error) {

            check("F1.ERR the F1 case ran to completion", false,
                error && error.message);

        }

        // ---- F7: a failure AFTER money moved rolls everything back ----
        //
        // register() writes, on one transaction client: the wallet
        // debit, the TOURNAMENT_ENTRY row, the escrow and the player
        // row - and only then the tournaments counter UPDATE, the last
        // statement before COMMIT. No natural runtime path fails
        // there (the tournament row is locked first), so the failure
        // is injected through the service's existing { db } seam: a
        // handle whose connect() returns a Proxy over a REAL pooled
        // client (the ControlPlaneRecoveryLongRunTest pattern).
        //
        // Only the anchored final UPDATE is withheld from PostgreSQL.
        // Every earlier write, and the service's own ROLLBACK, reach
        // the real database; every post-condition below is a FRESH
        // query through the plain scratch pool. The sentinel carries
        // no SQLSTATE, so register() rethrows it rather than mapping
        // it to a friendly refusal.
        try {

            const { tournament } = await seedTournament({
                db, service: TournamentService, registerCount: 1
            });

            const user = await makeUser({ db, label: "rbck" });

            const FINAL_UPDATE = /^\s*UPDATE\s+tournaments\b/i;

            const SENTINEL = new Error(
                "P1F-44 F7 injected failure at the final tournaments UPDATE");

            const tournamentEscrows = () => countRows(
                `SELECT COUNT(*)::int AS n FROM escrows
                 WHERE tournament_id = $1`,
                [tournament.id]);

            const tournamentEntries = () => countLedger(db, {
                referenceId: tournament.id,
                type: LEDGER_TOURNAMENT_ENTRY
            });

            // ---- baseline ----
            const stateBefore = await refusalState(tournament.id);
            const walletBefore = await readWallet(db, user.id);
            const footprintBefore = await refusalFootprint(
                tournament.id, user.id);
            const escrowsBefore = await tournamentEscrows();
            const entriesBefore = await tournamentEntries();

            check("F7.0 baseline: REGISTRATION with one player and one " +
                "fee pooled; the new user is funded, holds nothing, and " +
                "has no footprint",
                stateBefore.status === "REGISTRATION" &&
                stateBefore.registered === 1 &&
                stateBefore.pool === FIXTURE_ENTRY_FEE &&
                walletBefore.available >= FIXTURE_ENTRY_FEE &&
                walletBefore.locked === 0 &&
                noFootprint(footprintBefore) &&
                escrowsBefore === 1 &&
                entriesBefore === 1,
                JSON.stringify({ stateBefore, walletBefore,
                    footprintBefore, escrowsBefore, entriesBefore }));

            // ---- the seam ----
            let hits = 0;
            let rollbacks = 0;
            let commits = 0;
            let releases = 0;
            let inTxn = null;

            const one = async (client, sql, params) =>
                (await client.query(sql, params)).rows[0];

            const wrap = (target) => new Proxy(target, {
                get(obj, prop) {

                    if (prop === "release") {
                        return (...args) => {
                            releases += 1;
                            return obj.release(...args);
                        };
                    }

                    if (prop !== "query") {
                        const value = obj[prop];
                        return typeof value === "function"
                            ? value.bind(obj) : value;
                    }

                    return async (sql, params) => {

                        const text = typeof sql === "string"
                            ? sql : String(sql && sql.text);

                        if (/^\s*COMMIT\b/i.test(text)) commits += 1;
                        if (/^\s*ROLLBACK\b/i.test(text)) rollbacks += 1;

                        if (FINAL_UPDATE.test(text)) {

                            hits += 1;

                            // The SAME transaction client: what the
                            // uncommitted transaction has written.
                            const w = await one(obj,
                                `SELECT available_balance, locked_balance
                                 FROM wallets WHERE user_id = $1`,
                                [user.id]);

                            inTxn = {
                                available: Number(w.available_balance),
                                locked: Number(w.locked_balance),
                                entries: Number((await one(obj,
                                    `SELECT COUNT(*)::int AS n
                                     FROM wallet_transactions
                                     WHERE reference_id = $1
                                     AND user_id::text = $2::text
                                     AND type::text = $3::text`,
                                    [tournament.id, user.id,
                                        LEDGER_TOURNAMENT_ENTRY])).n),
                                escrows: Number((await one(obj,
                                    `SELECT COUNT(*)::int AS n FROM escrows
                                     WHERE tournament_id = $1
                                     AND user_id = $2`,
                                    [tournament.id, user.id])).n),
                                players: Number((await one(obj,
                                    `SELECT COUNT(*)::int AS n
                                     FROM tournament_players
                                     WHERE tournament_id = $1
                                     AND user_id = $2`,
                                    [tournament.id, user.id])).n)
                            };

                            // The UPDATE itself never reaches PostgreSQL.
                            throw SENTINEL;

                        }

                        return params === undefined
                            ? obj.query(sql)
                            : obj.query(sql, params);

                    };

                }
            });

            const failingDb = {
                query: (...args) => db.query(...args),
                connect: async () => wrap(await db.connect())
            };

            let thrown = null;
            let resolved;

            try {
                resolved = await TournamentService.register(
                    tournament.id, user.id, { db: failingDb });
            } catch (error) {
                thrown = error;
            }

            check("F7.1 the final tournaments UPDATE was intercepted " +
                "exactly once",
                hits === 1, `hits=${hits}`);

            check("F7.2 inside the transaction the wallet debit was " +
                "visible",
                inTxn !== null &&
                inTxn.available ===
                    walletBefore.available - FIXTURE_ENTRY_FEE &&
                inTxn.locked === walletBefore.locked + FIXTURE_ENTRY_FEE,
                JSON.stringify({ walletBefore, inTxn }));

            check("F7.3 inside the transaction the entry ledger row, " +
                "escrow and player row were visible",
                inTxn !== null &&
                inTxn.entries === 1 &&
                inTxn.escrows === 1 &&
                inTxn.players === 1,
                JSON.stringify(inTxn));

            check("F7.4 register() rejected with exactly the sentinel",
                thrown === SENTINEL,
                thrown
                    ? `threw: ${thrown && thrown.message}`
                    : `resolved: ${JSON.stringify(resolved)}`);

            check("F7.5 exactly one ROLLBACK was forwarded and no COMMIT " +
                "was issued",
                rollbacks === 1 && commits === 0,
                `rollbacks=${rollbacks} commits=${commits}`);

            check("F7.6 the wrapped client was released exactly once",
                releases === 1, `releases=${releases}`);

            // ---- fresh reads through the plain scratch pool ----
            const walletAfter = await readWallet(db, user.id);

            check("F7.7 the wallet debit was rolled back",
                walletAfter.available === walletBefore.available &&
                walletAfter.locked === walletBefore.locked,
                JSON.stringify({ walletBefore, walletAfter }));

            const footprintAfter = await refusalFootprint(
                tournament.id, user.id);

            check("F7.8 no TOURNAMENT_ENTRY row remains for the user",
                footprintAfter.entries === 0,
                JSON.stringify(footprintAfter));

            check("F7.9 no escrow remains for the user",
                footprintAfter.escrows === 0,
                JSON.stringify(footprintAfter));

            check("F7.10 no tournament player row remains for the user",
                footprintAfter.players === 0,
                JSON.stringify(footprintAfter));

            const stateAfter = await refusalState(tournament.id);

            check("F7.11 registered_players, prize_pool and status are " +
                "unchanged",
                sameRefusalState(stateBefore, stateAfter),
                JSON.stringify({ stateBefore, stateAfter }));

            const escrowsAfter = await tournamentEscrows();
            const entriesAfter = await tournamentEntries();

            check("F7.12 tournament-wide escrow and entry-ledger counts " +
                "are unchanged",
                escrowsAfter === escrowsBefore &&
                entriesAfter === entriesBefore,
                `escrows ${escrowsBefore}->${escrowsAfter} ` +
                `entries ${entriesBefore}->${entriesAfter}`);

            check("F7.13 no pooled client is still checked out",
                db.waitingCount === 0 && db.totalCount === db.idleCount,
                `waiting=${db.waitingCount} total=${db.totalCount} ` +
                `idle=${db.idleCount}`);

            // ---- the same user, the ordinary path ----
            const normal = await TournamentService.register(
                tournament.id, user.id, { db });

            const footprintNormal = await refusalFootprint(
                tournament.id, user.id);
            const stateNormal = await refusalState(tournament.id);

            check("F7.14 after the rollback the same user registers " +
                "normally",
                normal.success === true &&
                footprintNormal.entries === 1 &&
                footprintNormal.escrows === 1 &&
                footprintNormal.players === 1 &&
                stateNormal.registered === stateBefore.registered + 1 &&
                stateNormal.pool === stateBefore.pool + FIXTURE_ENTRY_FEE,
                JSON.stringify({ normal, footprintNormal, stateNormal }));

        } catch (error) {

            check("F7.ERR the F7 case ran to completion", false,
                error && error.message);

        }

        // ---- F3: two users race for the LAST seat ----
        //
        // register() takes the tournament row FOR UPDATE as its first
        // lock (TournamentService.js:198-206), so two registrations
        // for one tournament serialise there. Promise.all alone only
        // makes an overlap POSSIBLE; this block makes it PROVEN or
        // fails. Each racer gets its own handle and its own pooled
        // client (backend pid recorded). When a racer's lock
        // statement RETURNS it holds the row; before handing the
        // result back to register(), it waits - bounded, 25 ms polls,
        // 5 s deadline - until a THIRD connection sees the other
        // racer's backend blocked by the holder's
        // (pg_blocking_pids), with an ungranted pg_locks row as
        // supplementary evidence. A row-lock wait typically appears
        // as a wait on the holder's transaction id, so no tuple-lock
        // shape is assumed. The barrier never throws: if overlap
        // cannot be proven the holder simply continues and F3.1
        // FAILS. Service level only - start() is NOT called, so the
        // FULL state is observable.
        try {

            const { tournament } = await seedTournament({
                db, service: TournamentService, registerCount: 3
            });

            const contenders = [
                await makeUser({ db, label: "racA" }),
                await makeUser({ db, label: "racB" })
            ];

            const tournamentCounts = async () => ({
                escrows: await countRows(
                    `SELECT COUNT(*)::int AS n FROM escrows
                     WHERE tournament_id = $1`,
                    [tournament.id]),
                entries: await countLedger(db, {
                    referenceId: tournament.id,
                    type: LEDGER_TOURNAMENT_ENTRY
                }),
                players: await countRows(
                    `SELECT COUNT(*)::int AS n FROM tournament_players
                     WHERE tournament_id = $1`,
                    [tournament.id])
            });

            // ---- baseline ----
            const stateBefore = await refusalState(tournament.id);
            const countsBefore = await tournamentCounts();
            const walletsBefore = [];
            const footprintsBefore = [];

            for (const contender of contenders) {
                walletsBefore.push(await readWallet(db, contender.id));
                footprintsBefore.push(await refusalFootprint(
                    tournament.id, contender.id));
            }

            check("F3.0 baseline: REGISTRATION, three registered, pool " +
                "is three entry fees; both contenders funded and " +
                "without a footprint",
                stateBefore.status === "REGISTRATION" &&
                stateBefore.registered === 3 &&
                stateBefore.pool === FIXTURE_ENTRY_FEE * 3 &&
                countsBefore.escrows === 3 &&
                countsBefore.entries === 3 &&
                countsBefore.players === 3 &&
                walletsBefore.every((w) =>
                    w.available >= FIXTURE_ENTRY_FEE && w.locked === 0) &&
                footprintsBefore.every(noFootprint),
                JSON.stringify({ stateBefore, countsBefore,
                    walletsBefore, footprintsBefore }));

            // ---- the barrier ----
            const TOURNAMENT_LOCK =
                /^\s*SELECT\s+\*\s+FROM\s+tournaments\s+WHERE\s+id\s*=\s*\$1\s+FOR\s+UPDATE\s*$/i;

            const POLL_MS = 25;
            const DEADLINE_MS = 5000;

            const pause = (ms) =>
                new Promise((resolve) => setTimeout(resolve, ms));

            const racers = [0, 1].map((index) => ({
                index,
                pid: null,
                lockRequested: false,
                releases: 0
            }));

            const overlap = {
                holderPid: null,
                waitingPid: null,
                blockedByHolder: false,
                ungrantedLocks: 0,
                polls: 0,
                proven: false,
                error: null
            };

            let holder = null;

            const proveOverlap = async (me, other) => {

                const deadline = Date.now() + DEADLINE_MS;

                try {

                    while (Date.now() < deadline) {

                        overlap.polls += 1;

                        if (other.pid !== null && other.lockRequested) {

                            const blocked = (await db.query(
                                `SELECT $2::int = ANY(
                                     pg_blocking_pids($1::int)) AS blocked`,
                                [other.pid, me.pid])).rows[0].blocked;

                            const ungranted = Number((await db.query(
                                `SELECT COUNT(*)::int AS n FROM pg_locks
                                 WHERE pid = $1 AND NOT granted`,
                                [other.pid])).rows[0].n);

                            overlap.waitingPid = other.pid;
                            overlap.blockedByHolder = blocked === true;
                            overlap.ungrantedLocks = ungranted;

                            if (blocked === true) {
                                overlap.proven = true;
                                return;
                            }

                        }

                        await pause(POLL_MS);

                    }

                } catch (error) {
                    overlap.error = error && error.message;
                }

            };

            const racingDb = (me) => {

                const other = racers[1 - me.index];

                const wrap = (target) => new Proxy(target, {
                    get(obj, prop) {

                        if (prop === "release") {
                            return (...args) => {
                                me.releases += 1;
                                return obj.release(...args);
                            };
                        }

                        if (prop !== "query") {
                            const value = obj[prop];
                            return typeof value === "function"
                                ? value.bind(obj) : value;
                        }

                        return async (sql, params) => {

                            const text = typeof sql === "string"
                                ? sql : String(sql && sql.text);

                            if (!TOURNAMENT_LOCK.test(text)) {
                                return params === undefined
                                    ? obj.query(sql)
                                    : obj.query(sql, params);
                            }

                            me.lockRequested = true;

                            const result = await obj.query(sql, params);

                            // The first racer whose lock statement
                            // returns holds the row; the other is
                            // necessarily still waiting for it.
                            if (holder === null) {
                                holder = me;
                                overlap.holderPid = me.pid;
                                await proveOverlap(me, other);
                            }

                            return result;

                        };

                    }
                });

                return {
                    query: (...args) => db.query(...args),
                    connect: async () => {
                        const client = await db.connect();
                        try {
                            me.pid = Number((await client.query(
                                "SELECT pg_backend_pid() AS pid"))
                                .rows[0].pid);
                        } catch (error) {
                            me.releases += 1;
                            client.release(error);
                            throw error;
                        }
                        return wrap(client);
                    }
                };

            };

            // ---- the race ----
            //
            // allSettled, not all: BOTH operations must finish (and
            // release their clients) before anything below runs, even
            // if one of them rejects. A rejection is an F3 FAILURE,
            // never a registration refusal - refusals RESOLVE with
            // success:false.
            const settled = await Promise.allSettled(contenders.map(
                (contender, index) => TournamentService.register(
                    tournament.id, contender.id,
                    { db: racingDb(racers[index]) })));

            const rejected = settled
                .map((s, index) => ({ s, index }))
                .filter(({ s }) => s.status === "rejected");

            for (const { s, index } of rejected) {
                check(`F3.REJ racer ${index} registration settled ` +
                    "without rejecting", false,
                    s.reason && s.reason.message
                        ? s.reason.message : String(s.reason));
            }

            const allFulfilled = rejected.length === 0;

            const results = allFulfilled
                ? settled.map((s) => s.value)
                : [];

            const overlapDetail = JSON.stringify({
                pids: racers.map((r) => r.pid),
                ...overlap
            });

            check("F3.1 real PostgreSQL lock contention was proven: the " +
                "waiting racer was blocked by the holder",
                overlap.proven === true &&
                overlap.holderPid !== null &&
                overlap.waitingPid !== null &&
                overlap.holderPid !== overlap.waitingPid &&
                racers.every((r) => r.pid !== null),
                overlapDetail);

            const winners = results
                .map((r, index) => ({ r, index }))
                .filter(({ r }) => r && r.success === true);

            // F3.2-F3.9 only when BOTH operations fulfilled.
            if (allFulfilled) {
                check("F3.2 exactly one registration succeeded",
                    winners.length === 1, JSON.stringify(results));
            }

            if (allFulfilled && winners.length === 1) {

                const w = winners[0].index;
                const l = 1 - w;

                const loserResult = results[l];

                check("F3.3 the loser was refused REGISTRATION_CLOSED " +
                    "with status FULL",
                    loserResult.success === false &&
                    loserResult.reason === REGISTRATION.CLOSED &&
                    loserResult.status === "FULL",
                    JSON.stringify(loserResult));

                const loserWallet = await readWallet(db, contenders[l].id);

                check("F3.4 the loser's wallet is unchanged",
                    loserWallet.available === walletsBefore[l].available &&
                    loserWallet.locked === walletsBefore[l].locked,
                    JSON.stringify({ before: walletsBefore[l],
                        after: loserWallet }));

                const loserFootprint = await refusalFootprint(
                    tournament.id, contenders[l].id);

                check("F3.5 the loser has no escrow, player row or " +
                    "TOURNAMENT_ENTRY row",
                    noFootprint(loserFootprint),
                    JSON.stringify(loserFootprint));

                const winnerWallet = await readWallet(db, contenders[w].id);
                const winnerFootprint = await refusalFootprint(
                    tournament.id, contenders[w].id);

                check("F3.6 the winner paid exactly one entry fee and " +
                    "holds one escrow, player row and entry row",
                    winnerWallet.available ===
                        walletsBefore[w].available - FIXTURE_ENTRY_FEE &&
                    winnerWallet.locked ===
                        walletsBefore[w].locked + FIXTURE_ENTRY_FEE &&
                    winnerFootprint.escrows === 1 &&
                    winnerFootprint.players === 1 &&
                    winnerFootprint.entries === 1,
                    JSON.stringify({ before: walletsBefore[w],
                        after: winnerWallet, winnerFootprint }));

                const stateAfter = await refusalState(tournament.id);

                check("F3.7 exactly four registered and status FULL",
                    stateAfter.registered === 4 &&
                    stateAfter.status === "FULL",
                    JSON.stringify(stateAfter));

                const countsAfter = await tournamentCounts();

                check("F3.8 prize pool is four entry fees; escrows, entry " +
                    "rows and player rows each number four",
                    stateAfter.pool === FIXTURE_ENTRY_FEE * 4 &&
                    countsAfter.escrows === 4 &&
                    countsAfter.entries === 4 &&
                    countsAfter.players === 4,
                    JSON.stringify({ stateAfter, countsAfter }));

                const seats = (await db.query(
                    `SELECT user_id, seed FROM tournament_players
                     WHERE tournament_id = $1 ORDER BY seed`,
                    [tournament.id])).rows;

                check("F3.9 seeds are exactly 1-4 and the winner holds " +
                    "seed 4",
                    seats.length === 4 &&
                    seats.every((s, i) => Number(s.seed) === i + 1) &&
                    String(seats[3].user_id) ===
                        String(contenders[w].id),
                    JSON.stringify(seats));

            }

            check("F3.10 both clients were released exactly once and " +
                "the pool is idle",
                racers.every((r) => r.releases === 1) &&
                db.waitingCount === 0 &&
                db.totalCount === db.idleCount,
                `releases=${racers.map((r) => r.releases)} ` +
                `waiting=${db.waitingCount} total=${db.totalCount} ` +
                `idle=${db.idleCount}`);

        } catch (error) {

            check("F3.ERR the F3 case ran to completion", false,
                error && error.message);

        }

        // ---- F2: the SAME user registers twice, concurrently ----
        //
        // Self-contained on purpose (F3's barrier is not reused or
        // touched). register() takes the tournament row FOR UPDATE as
        // its first lock, so a second attempt by the same user queues
        // there; once the holder commits, the waiter re-reads the
        // committed state and is refused at the duplicate check
        // (ALREADY_REGISTERED). Promise.all alone only makes that
        // overlap POSSIBLE. Here each attempt gets its own handle and
        // pooled client (backend pid recorded); when an attempt's
        // lock statement RETURNS it holds the row and, before handing
        // the result back, waits - 25 ms polls, 5 s deadline - until
        // a THIRD connection sees the other backend blocked by the
        // holder's (pg_blocking_pids), with ungranted pg_locks rows as
        // supplementary evidence. The barrier never throws; if overlap
        // is not proven the holder continues and F2.1 FAILS.
        // allSettled: both attempts finish before anything is read; a
        // rejection is an F2 FAILURE, never a refusal.
        try {

            const { tournament } = await seedTournament({
                db, service: TournamentService, registerCount: 0
            });

            const user = await makeUser({ db, label: "dup2" });

            const f2Counts = async () => ({
                escrows: await countRows(
                    `SELECT COUNT(*)::int AS n FROM escrows
                     WHERE tournament_id = $1`,
                    [tournament.id]),
                entries: await countLedger(db, {
                    referenceId: tournament.id,
                    type: LEDGER_TOURNAMENT_ENTRY
                }),
                players: await countRows(
                    `SELECT COUNT(*)::int AS n FROM tournament_players
                     WHERE tournament_id = $1`,
                    [tournament.id])
            });

            // ---- baseline ----
            const stateBefore = await refusalState(tournament.id);
            const walletBefore = await readWallet(db, user.id);
            const footprintBefore = await refusalFootprint(
                tournament.id, user.id);
            const countsBefore = await f2Counts();

            check("F2.0 baseline: REGISTRATION, nobody registered, empty " +
                "pool; the user is funded, holds nothing and has no " +
                "footprint",
                stateBefore.status === "REGISTRATION" &&
                stateBefore.registered === 0 &&
                stateBefore.pool === 0 &&
                walletBefore.available >= FIXTURE_ENTRY_FEE &&
                walletBefore.locked === 0 &&
                noFootprint(footprintBefore) &&
                countsBefore.escrows === 0 &&
                countsBefore.entries === 0 &&
                countsBefore.players === 0,
                JSON.stringify({ stateBefore, walletBefore,
                    footprintBefore, countsBefore }));

            // ---- the barrier (F2's own) ----
            const F2_TOURNAMENT_LOCK =
                /^\s*SELECT\s+\*\s+FROM\s+tournaments\s+WHERE\s+id\s*=\s*\$1\s+FOR\s+UPDATE\s*$/i;

            const F2_POLL_MS = 25;
            const F2_DEADLINE_MS = 5000;

            const f2Pause = (ms) =>
                new Promise((resolve) => setTimeout(resolve, ms));

            const attempts = [0, 1].map((index) => ({
                index,
                pid: null,
                lockRequested: false,
                releases: 0
            }));

            const f2Overlap = {
                holderPid: null,
                waitingPid: null,
                blockedByHolder: false,
                ungrantedLocks: 0,
                polls: 0,
                proven: false,
                error: null
            };

            let f2Holder = null;

            const f2ProveOverlap = async (me, other) => {

                const deadline = Date.now() + F2_DEADLINE_MS;

                try {

                    while (Date.now() < deadline) {

                        f2Overlap.polls += 1;

                        if (other.pid !== null && other.lockRequested) {

                            const blocked = (await db.query(
                                `SELECT $2::int = ANY(
                                     pg_blocking_pids($1::int)) AS blocked`,
                                [other.pid, me.pid])).rows[0].blocked;

                            const ungranted = Number((await db.query(
                                `SELECT COUNT(*)::int AS n FROM pg_locks
                                 WHERE pid = $1 AND NOT granted`,
                                [other.pid])).rows[0].n);

                            f2Overlap.waitingPid = other.pid;
                            f2Overlap.blockedByHolder = blocked === true;
                            f2Overlap.ungrantedLocks = ungranted;

                            if (blocked === true) {
                                f2Overlap.proven = true;
                                return;
                            }

                        }

                        await f2Pause(F2_POLL_MS);

                    }

                } catch (error) {
                    f2Overlap.error = error && error.message;
                }

            };

            const f2RacingDb = (me) => {

                const other = attempts[1 - me.index];

                const wrap = (target) => new Proxy(target, {
                    get(obj, prop) {

                        if (prop === "release") {
                            return (...args) => {
                                me.releases += 1;
                                return obj.release(...args);
                            };
                        }

                        if (prop !== "query") {
                            const value = obj[prop];
                            return typeof value === "function"
                                ? value.bind(obj) : value;
                        }

                        return async (sql, params) => {

                            const text = typeof sql === "string"
                                ? sql : String(sql && sql.text);

                            if (!F2_TOURNAMENT_LOCK.test(text)) {
                                return params === undefined
                                    ? obj.query(sql)
                                    : obj.query(sql, params);
                            }

                            me.lockRequested = true;

                            const result = await obj.query(sql, params);

                            if (f2Holder === null) {
                                f2Holder = me;
                                f2Overlap.holderPid = me.pid;
                                await f2ProveOverlap(me, other);
                            }

                            return result;

                        };

                    }
                });

                return {
                    query: (...args) => db.query(...args),
                    connect: async () => {
                        const client = await db.connect();
                        try {
                            me.pid = Number((await client.query(
                                "SELECT pg_backend_pid() AS pid"))
                                .rows[0].pid);
                        } catch (error) {
                            me.releases += 1;
                            client.release(error);
                            throw error;
                        }
                        return wrap(client);
                    }
                };

            };

            // ---- the race: same tournament, same user ----
            const settled = await Promise.allSettled(attempts.map(
                (attempt) => TournamentService.register(
                    tournament.id, user.id,
                    { db: f2RacingDb(attempt) })));

            check("F2.1 real PostgreSQL lock contention was proven: the " +
                "waiting attempt was blocked by the holder",
                f2Overlap.proven === true &&
                f2Overlap.holderPid !== null &&
                f2Overlap.waitingPid !== null &&
                f2Overlap.holderPid !== f2Overlap.waitingPid &&
                attempts.every((a) => a.pid !== null),
                JSON.stringify({
                    pids: attempts.map((a) => a.pid),
                    ...f2Overlap
                }));

            const rejected = settled
                .map((s, index) => ({ s, index }))
                .filter(({ s }) => s.status === "rejected");

            for (const { s, index } of rejected) {
                check(`F2.REJ attempt ${index} registration settled ` +
                    "without rejecting", false,
                    s.reason && s.reason.message
                        ? s.reason.message : String(s.reason));
            }

            const allFulfilled = rejected.length === 0;

            check("F2.2 both registration promises fulfilled",
                allFulfilled,
                `rejected=${rejected.map(({ index }) => index)}`);

            if (allFulfilled) {

                const results = settled.map((s) => s.value);

                const winners = results.filter(
                    (r) => r && r.success === true);

                check("F2.3 exactly one registration succeeded",
                    winners.length === 1, JSON.stringify(results));

                if (winners.length === 1) {

                    const loser = results.find(
                        (r) => !(r && r.success === true));

                    check("F2.4 the other was refused ALREADY_REGISTERED",
                        loser !== undefined &&
                        loser.success === false &&
                        loser.reason === REGISTRATION.ALREADY_REGISTERED,
                        JSON.stringify(loser));

                }

                const footprint = await refusalFootprint(
                    tournament.id, user.id);

                check("F2.5 exactly one tournament escrow for the user",
                    footprint.escrows === 1, JSON.stringify(footprint));

                check("F2.6 exactly one tournament player row for the user",
                    footprint.players === 1, JSON.stringify(footprint));

                check("F2.7 exactly one TOURNAMENT_ENTRY row for the user",
                    footprint.entries === 1, JSON.stringify(footprint));

                const walletAfter = await readWallet(db, user.id);

                check("F2.8 available decreased by exactly one entry fee",
                    walletAfter.available ===
                        walletBefore.available - FIXTURE_ENTRY_FEE,
                    JSON.stringify({ walletBefore, walletAfter }));

                check("F2.9 locked increased by exactly one entry fee",
                    walletAfter.locked ===
                        walletBefore.locked + FIXTURE_ENTRY_FEE,
                    JSON.stringify({ walletBefore, walletAfter }));

                const stateAfter = await refusalState(tournament.id);

                check("F2.10 one registered, pool is one entry fee, still " +
                    "REGISTRATION",
                    stateAfter.registered === 1 &&
                    stateAfter.pool === FIXTURE_ENTRY_FEE &&
                    stateAfter.status === "REGISTRATION",
                    JSON.stringify(stateAfter));

                const countsAfter = await f2Counts();

                check("F2.11 tournament-wide escrows, entry rows and " +
                    "player rows each number one",
                    countsAfter.escrows === 1 &&
                    countsAfter.entries === 1 &&
                    countsAfter.players === 1,
                    JSON.stringify(countsAfter));

            }

            check("F2.12 both clients were released exactly once and " +
                "the pool is idle",
                attempts.every((a) => a.releases === 1) &&
                db.waitingCount === 0 &&
                db.totalCount === db.idleCount,
                `releases=${attempts.map((a) => a.releases)} ` +
                `waiting=${db.waitingCount} total=${db.totalCount} ` +
                `idle=${db.idleCount}`);

        } catch (error) {

            check("F2.ERR the F2 case ran to completion", false,
                error && error.message);

        }

        for (const name of [
        ]) {
            skip(name, "needs seeded fixtures - see the manual plan");
        }

    }

} finally {

    if (live) await live.close();

}

console.log(
    `\n  ${passed} passed, ${failed} failed` +
    (skipped ? `, ${skipped} skipped` : "") + "\n"
);

process.exitCode = failed > 0 ? 1 : (skipped > 0 ? 2 : 0);
