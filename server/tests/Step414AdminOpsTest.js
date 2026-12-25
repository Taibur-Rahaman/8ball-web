// Step414 admin ops pin: validation, audit, idempotency, flags.
import "./support/severApplicationDatabase.js"; // Step410: sever before any pool-reaching import
import assert from "node:assert";
import fs from "node:fs";
import AdminOpsService, {
    validateSupportStatus, validateAnnouncement,
    validateAdjustment, validateVoid, flagStatus
} from "../services/AdminOpsService.js";

let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const R = "33333333-3333-4333-8333-333333333333";

// validation
ok(!validateSupportStatus({ status: "X" }).ok, "bad status");
ok(!validateSupportStatus({ status: "CLOSED" }).ok, "close needs note");
ok(validateSupportStatus({ status: "CLOSED", note: "done" }).ok, "close ok");
ok(!validateAnnouncement({ title: "", body: "x" }).ok, "title required");
ok(!validateAnnouncement({ title: "t", body: "x", severity: "BAD" }).ok, "severity");
ok(validateAnnouncement({ title: "Launch", body: "Beta live" }).ok, "announce ok");
// Step410 merge: bonus bucket wired (081 bonus schema in).
ok(validateAdjustment({ bucket: "bonus", amountUnits: 5, reason: "promo grant ok", idempotencyKey: "key-12345" }, { actorId: A, targetId: B }).ok, "bonus bucket validates");
ok(validateAdjustment({ bucket: "bonus", amountUnits: -5, reason: "reverse promo grant", idempotencyKey: "key-12345" }, { actorId: A, targetId: B }).ok, "bonus debit validates");
ok(!validateAdjustment({ bucket: "coins", amountUnits: 5, reason: "promo grant ok", idempotencyKey: "key-12345" }, { actorId: A, targetId: B }).ok, "bad bucket refused");
ok(!validateAdjustment({ amountUnits: 100_000_001, reason: "too big amount", idempotencyKey: "key-12345" }, { actorId: A, targetId: B }).ok, "cap");
ok(!validateAdjustment({ amountUnits: 5, reason: "short", idempotencyKey: "key-12345" }, { actorId: A, targetId: B }).ok, "reason");
ok(validateAdjustment({ amountUnits: 5, reason: "refund stuck match", idempotencyKey: "key-12345" }, { actorId: A, targetId: A }).error === "CANNOT_ADJUST_SELF", "self");
ok(validateAdjustment({ amountUnits: -5, reason: "reverse wrong credit", idempotencyKey: "key-12345" }, { actorId: A, targetId: B }).ok, "debit ok");
ok(!validateVoid({ reason: "stuck match refund" }).ok, "confirm required");
ok(!validateVoid({ reason: "stuck match refund", confirm: true, staleMinutes: 1 }).ok, "stale floor");
ok(validateVoid({ reason: "stuck match refund", confirm: true }).staleMs === 1800000, "void default 30m");
const f = flagStatus({});
ok(f.depositsEnabled === false && f.payoutsEnabled === false, "money OFF flags");
ok(f.facebookLoginEnabled === false && f.spinEnabled === false, "fb/spin OFF");

// fake db
function fakeDb() {
    const log = [];
    return { log, async query(sql, params = []) {
        log.push({ sql, params });
        if (/FROM problem_reports pr/.test(sql)) return { rows: [{ id: R, user_id: B, username: "p1", category: "payment", message: "help", status: "RECEIVED", total: 1 }] };
        if (/GROUP BY status/.test(sql)) return { rows: [{ status: "RECEIVED", n: 1 }] };
        if (/UPDATE problem_reports/.test(sql)) return { rows: [{ id: R, status: params[1] }] };
        if (/INSERT INTO announcements/.test(sql)) return { rows: [{ id: R, title: params[0], active: true }] };
        if (/UPDATE announcements/.test(sql)) return { rows: [{ id: R, active: false }] };
        if (/FROM announcements/.test(sql)) return { rows: [] };
        if (/FROM admin_audit_log/.test(sql)) return { rows: [{ id: R, action: "X", total: 1 }] };
        if (/FROM wallet_transactions/.test(sql)) return { rows: log.some((q) => q.params.includes("dup-key-1")) && params[0] === "dup-key-1" ? [{ id: R }] : [] };
        return { rows: [] };
    } };
}
const db = fakeDb();
const list = await AdminOpsService.listSupport(db, {});
ok(list.reports.length === 1 && list.counts.RECEIVED === 1, "support list");
const st = await AdminOpsService.setSupportStatus(db, A, R, { status: "REVIEWING" });
ok(st.ok && db.log.some((q) => /INSERT INTO admin_audit_log/.test(q.sql)), "support audited");
const an = await AdminOpsService.createAnnouncement(db, A, { title: "Launch", body: "Beta" });
ok(an.ok, "announcement create");
let credited = 0;
const wallet = { credit: async () => { credited++; }, debit: async () => { credited--; } };
const adj = await AdminOpsService.adjustBalance(db, A, B,
    { amountUnits: 5000000, reason: "refund stuck match", idempotencyKey: "adj-key-1" }, { wallet });
ok(adj.ok && credited === 1, "adjust credit");
const dup = await AdminOpsService.adjustBalance(db, A, B,
    { amountUnits: 5000000, reason: "refund stuck match", idempotencyKey: "dup-key-1" }, { wallet });
ok(dup.ok && dup.duplicate === true && credited === 1, "idempotent duplicate");
let bonusCalls = [];
const bonus = {
    grantBonus: async (o) => { bonusCalls.push(["grant", o]); return { duplicate: false }; },
    debitBonus: async (o) => { bonusCalls.push(["debit", o]); return { duplicate: false }; }
};
const badj = await AdminOpsService.adjustBalance(db, A, B,
    { bucket: "bonus", amountUnits: 5000000, reason: "promo grant launch", idempotencyKey: "bonus-key-1" }, { wallet, bonus });
ok(badj.ok && badj.bucket === "bonus" && bonusCalls[0][0] === "grant" && credited === 1, "bonus grant wired, cash untouched");
const bdeb = await AdminOpsService.adjustBalance(db, A, B,
    { bucket: "bonus", amountUnits: -2000000, reason: "reverse promo grant", idempotencyKey: "bonus-key-2" }, { wallet, bonus });
ok(bdeb.ok && bonusCalls[1][0] === "debit" && bonusCalls[1][1].amount === 2000000, "bonus debit wired");
let voided = null;
const vd = await AdminOpsService.voidStuckMatch(db, A, R,
    { reason: "stuck match refund", confirm: true },
    { voider: { voidMatch: async (o) => { voided = o; return { ok: true, reason: "VOIDED" }; } } });
ok(vd.ok && voided.reason === "STRANDED_STALE" && voided.staleMs === 1800000, "void delegates safe path");

// static pins: router SQL still single UPDATE, UI tabs, migration
const router = fs.readFileSync(new URL("../routes/admin.routes.js", import.meta.url), "utf8");
ok((router.match(/\bUPDATE\b/gi) || []).length === 1, "router single UPDATE pin");
ok(!/\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(wallets|wallet_transactions)\b/i.test(router), "router no money SQL");
const html = fs.readFileSync(new URL("../../public/admin/index.html", import.meta.url), "utf8");
for (const t of ["support", "announce", "audit"]) ok(html.includes(`data-tab="${t}"`), `tab ${t}`);
ok(html.includes("balance-adjust") && html.includes("Void stuck"), "ui adjust+void");
ok(html.includes('id="adjBucket"') && html.includes('value="bonus"'), "ui bucket select");
const mig = fs.readFileSync(new URL("../../database/migrations/082_admin_ops.sql", import.meta.url), "utf8");
ok(/admin_audit_log/.test(mig) && /announcements/.test(mig) && /reviewed_by/.test(mig), "migration 082 (renumbered Step410; 081 is bonus)");

console.log(`Step414AdminOpsTest: ${n} passed, 0 failed`);
