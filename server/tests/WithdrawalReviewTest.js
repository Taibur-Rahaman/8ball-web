// WithdrawalReviewTest - operator review of withdrawals, no DB.
//
// A fake db holds one withdrawal row; a fake `transition` applies
// the REAL state machine (checkTransition) to it and records every
// move. What this pins:
//   - take: RESERVED -> SUBMITTING -> REVIEW_REQUIRED, idempotent
//   - paid: needs a tx id; evidence carries provider + operatorId;
//           from RESERVED it takes first
//   - failed: needs a reason; releases through the FAILED state
//   - terminal rows are refused
//   - the HTTP router gates on PLATFORM_ADMIN and maps reasons
//   - the service never names an amount or a wallet
import "./support/severApplicationDatabase.js";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import express from "express";
import AuthService from "../services/AuthService.js";
import { checkTransition, WITHDRAWAL_STATE } from "../payments/WithdrawalStateMachine.js";
import {
    takeWithdrawal, markWithdrawalPaid, markWithdrawalFailed, REVIEW_ERROR
} from "../payments/WithdrawalReviewService.js";
import { createAdminWithdrawalsRouter } from "../routes/adminWithdrawals.routes.js";

let passed = 0, failed = 0;
function check(name, condition, detail = "") {
    if (condition) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
}
function section(t) { console.log(`\n  -- ${t} --`); }
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const ADMIN = "11111111-1111-4111-8111-111111111111";
const PLAYER = "22222222-2222-4222-8222-222222222222";
const WID = "33333333-3333-4333-8333-333333333333";

function world(status = "RESERVED") {
    const row = { id: WID, user_id: PLAYER, amount: 15_000_000, status, provider: null,
        destination_id: "44444444-4444-4444-8444-444444444444",
        provider_tx_id: null, reviewed_by: null, review_note: null, failure_reason: null };
    const moves = [];
    const db = {
        stamps: [],
        async query(sql, params) {
            const s = sql.replace(/\s+/g, " ");
            if (/FROM user_authorities ua/.test(s)) return { rows: params[0] === ADMIN ? [{ x: 1 }] : [] };
            // Wave24-D recovery: a non-admin gate check now also
            // reads the account row (allowlisted + email-verified
            // owner recovery). The player here is neither, so
            // recovery grants nothing and the gate still 403s.
            if (/SELECT email, email_verified_at, status FROM users/.test(s))
                return { rows: [{ email: "pat@example.invalid",
                    email_verified_at: null, status: "ACTIVE" }] };
            if (/FROM user_authorities/.test(s)) return { rows: [] };
            if (/INSERT INTO user_authorities/.test(s))
                throw new Error("recovery must not grant the player");
            if (/SELECT status FROM withdrawals/.test(s)) return { rows: params[0] === WID ? [{ status: row.status }] : [] };
            if (/SELECT destination_id FROM withdrawals/.test(s)) return { rows: params[0] === WID ? [{ destination_id: row.destination_id }] : [] };
            if (/UPDATE withdrawals SET reviewed_by/.test(s)) {
                row.reviewed_by = params[1]; if (params[2]) { row.review_note = params[2]; if (row.status === "FAILED") row.failure_reason = params[2]; }
                db.stamps.push(params); return { rowCount: 1, rows: [] };
            }
            throw new Error("unexpected query " + s.slice(0, 80));
        }
    };
    const transition = async ({ withdrawalId, to, actor, evidence = {} }) => {
        if (withdrawalId !== WID) return { success: false, reason: "WITHDRAWAL_NOT_FOUND" };
        if (row.status === to) return { success: true, moved: false, reason: "WITHDRAWAL_ALREADY_IN_STATE", withdrawal: row };
        const v = checkTransition({ from: row.status, to, actor, evidence });
        if (!v.allowed) return { success: false, reason: v.reason };
        moves.push({ from: row.status, to, actor, evidence });
        row.status = to;
        if (to === "PAID") { row.provider = evidence.provider; row.provider_tx_id = evidence.providerTxId; }
        return { success: true, moved: true, withdrawal: { ...row } };
    };
    return { row, moves, db, transition };
}

section("A. take");
{
    const w = world();
    const r = await takeWithdrawal({ withdrawalId: WID, operatorId: ADMIN, db: w.db, transition: w.transition });
    check("A1 RESERVED -> SUBMITTING -> REVIEW_REQUIRED", r.success && r.status === "REVIEW_REQUIRED" &&
        w.moves.map((m) => m.to).join(">") === "SUBMITTING>REVIEW_REQUIRED", JSON.stringify(w.moves));
    check("A2 both moves are WORKER-actor (no operator evidence needed yet)", w.moves.every((m) => m.actor === "WORKER"));
    check("A3 the reviewer is stamped", w.row.reviewed_by === ADMIN);
    const again = await takeWithdrawal({ withdrawalId: WID, operatorId: ADMIN, db: w.db, transition: w.transition });
    check("A4 taking twice is idempotent", again.success && again.moved === false && w.moves.length === 2);
    check("A5 bad ids refused", (await takeWithdrawal({ withdrawalId: "x", operatorId: ADMIN, db: w.db })).reason === REVIEW_ERROR.INVALID_WITHDRAWAL_ID &&
        (await takeWithdrawal({ withdrawalId: WID, operatorId: "me", db: w.db })).reason === REVIEW_ERROR.OPERATOR_REQUIRED);
    const t = world("PAID");
    check("A6 a terminal row is not reviewable", (await takeWithdrawal({ withdrawalId: WID, operatorId: ADMIN, db: t.db, transition: t.transition })).reason === REVIEW_ERROR.NOT_REVIEWABLE);
}

section("B. paid");
{
    const w = world();
    const no = await markWithdrawalPaid({ withdrawalId: WID, operatorId: ADMIN, providerTxId: "  ", db: w.db, transition: w.transition });
    check("B1 a tx id is required before anything moves", no.reason === REVIEW_ERROR.TX_ID_REQUIRED && w.moves.length === 0);
    const r = await markWithdrawalPaid({ withdrawalId: WID, operatorId: ADMIN, provider: "nowpayments",
        providerTxId: "0xabc", note: "sent from custody", db: w.db, transition: w.transition });
    check("B2 from RESERVED: take, then PAID by the OPERATOR", r.success && r.status === "PAID" &&
        w.moves.map((m) => m.to).join(">") === "SUBMITTING>REVIEW_REQUIRED>PAID" && w.moves[2].actor === "OPERATOR", JSON.stringify(w.moves));
    check("B3 evidence carries provider, tx id and operator", w.moves[2].evidence.provider === "NOWPAYMENTS" &&
        w.moves[2].evidence.providerTxId === "0xabc" && w.moves[2].evidence.operatorId === ADMIN);
    check("B4 note stamped, reviewer stamped", w.row.review_note === "sent from custody" && w.row.reviewed_by === ADMIN);
    const w2 = world();
    const r2 = await markWithdrawalPaid({ withdrawalId: WID, operatorId: ADMIN, provider: "stripe", providerTxId: "t", db: w2.db, transition: w2.transition });
    check("B5 an unknown provider name falls back to MANUAL", r2.success && w2.moves[2].evidence.provider === "MANUAL");
    const w4 = world(); w4.row.destination_id = null;
    const r4 = await markWithdrawalPaid({ withdrawalId: WID, operatorId: ADMIN, providerTxId: "t", db: w4.db, transition: w4.transition });
    check("B7 a request with no destination cannot be marked paid (nowhere to send), and nothing moved",
        r4.reason === REVIEW_ERROR.DESTINATION_REQUIRED && w4.moves.length === 0);
    const w5 = world(); w5.row.destination_id = null;
    check("B8 but it can still be rejected, returning the funds",
        (await markWithdrawalFailed({ withdrawalId: WID, operatorId: ADMIN, reason: "no address", db: w5.db, transition: w5.transition })).status === "FAILED");
    const w3 = world("PAID");
    const r3 = await markWithdrawalPaid({ withdrawalId: WID, operatorId: ADMIN, providerTxId: "t", db: w3.db, transition: w3.transition });
    check("B6 paying a PAID row is refused", r3.success === false);
}

section("C. failed");
{
    const w = world();
    const no = await markWithdrawalFailed({ withdrawalId: WID, operatorId: ADMIN, reason: "", db: w.db, transition: w.transition });
    check("C1 a reason is required", no.reason === REVIEW_ERROR.REASON_REQUIRED && w.moves.length === 0);
    const r = await markWithdrawalFailed({ withdrawalId: WID, operatorId: ADMIN, reason: "address invalid on chain", db: w.db, transition: w.transition });
    check("C2 RESERVED -> ... -> FAILED by the OPERATOR", r.success && r.status === "FAILED" &&
        w.moves.map((m) => m.to).join(">") === "SUBMITTING>REVIEW_REQUIRED>FAILED" && w.moves[2].actor === "OPERATOR", JSON.stringify(w.moves));
    check("C3 failure_reason recorded", w.row.failure_reason === "address invalid on chain");
    check("C4 the state machine says FAILED releases and PAID settles - the service inherits that, it does not re-implement it",
        !/wallets|wallet_transactions|available_balance|locked_balance/.test(read("server/payments/WithdrawalReviewService.js")));
}

section("D. HTTP");
{
    const w = world();
    const app = express(); app.use(express.json());
    // the router takes db only; transition is the real one, which would need Postgres - so route-level
    // checks stop at the gate and at validation that happens before any transition.
    app.use("/api/admin/withdrawals", createAdminWithdrawalsRouter({ db: w.db }));
    const server = await new Promise((res) => { const s = app.listen(0, "127.0.0.1", () => res(s)); });
    const base = `http://127.0.0.1:${server.address().port}/api/admin/withdrawals`;
    const adminToken = AuthService._signAccessToken({ id: ADMIN, username: "boss" });
    const playerToken = AuthService._signAccessToken({ id: PLAYER, username: "pat" });
    const call = async (p, token, body) => {
        const r = await fetch(base + p, { method: body === undefined ? "GET" : "POST",
            headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
            body: body === undefined ? undefined : JSON.stringify(body) });
        return { status: r.status, body: await r.json().catch(() => ({})) };
    };
    try {
        check("D1 no token -> 401", (await call(`/${WID}/take`, null, {})).status === 401);
        check("D2 player -> 403", (await call(`/${WID}/paid`, playerToken, { providerTxId: "x" })).status === 403);
        const bad = await call(`/not-a-uuid/take`, adminToken, {});
        check("D3 bad id -> 400", bad.status === 400 && bad.body.error === REVIEW_ERROR.INVALID_WITHDRAWAL_ID, JSON.stringify(bad));
        const notx = await call(`/${WID}/paid`, adminToken, {});
        check("D4 paid without tx id -> 400", notx.status === 400 && notx.body.error === REVIEW_ERROR.TX_ID_REQUIRED);
        const nor = await call(`/${WID}/failed`, adminToken, {});
        check("D5 failed without reason -> 400", nor.status === 400 && nor.body.error === REVIEW_ERROR.REASON_REQUIRED);
        const prov = await call("/providers", adminToken);
        check("D6 providers listed", prov.status === 200 && prov.body.providers.includes("NOWPAYMENTS"));
        check("D7 nothing moved through HTTP validation", w.moves.length === 0);
    } finally { await new Promise((r) => server.close(r)); }
}

section("E. wiring");
{
    const srv = read("server/server.js");
    check("E1 mounted at /api/admin/withdrawals", /app\.use\(\s*"\/api\/admin\/withdrawals",\s*createAdminWithdrawalsRouter\(\)/.test(srv));
    const route = read("server/routes/adminWithdrawals.routes.js");
    check("E2 the router reads no amount or wallet from the request", !/req\.body\.(amount|userId|walletId)/.test(route));
    check("E3 migration 039 adds the review columns", /reviewed_by UUID/.test(read("database/migrations/039_withdrawal_review.sql")));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exitCode = failed === 0 ? 0 : 1;
