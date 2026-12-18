// AccountRecoveryTest - password reset links, email verification
// codes and the withdrawal pause, without a database.
//
// What it proves:
//   A. the pure rules: address normalising and masking, the
//      password rules, token and code shapes, the code HMAC
//   B. the mailer: which transport, when production refuses one,
//      where a reset link points (never a request header), what the
//      three messages say, and that a failed send never throws
//   C. the service against a scripted database: an unknown address
//      writes nothing and answers like a known one; a link is stored
//      only as a hash; a reset changes the password, retires every
//      link and revokes every session in ONE transaction; the
//      current password and a weak one are refused before any
//      write; a wrong code costs a try and is committed
//   D. the routes: status codes, body shape, no-store, Retry-After,
//      one field passed through, the player from the token only
//   E. the withdrawal guard: an unconfirmed email is refused, a
//      reset in the last 24 hours is refused with the time, everyone
//      else passes, and it fails closed
//   F. the migration and the wiring
//
// The SQL itself was run against the real schema (all migrations,
// PGlite) when this was written - 47 checks over reset, cooldowns,
// the hourly cap, expiry, verification, email change and the
// withdrawal guard. With a database present, the disposable-database suites
// apply 041 like any other migration.
//
// Every module that reaches the shared pool is imported DYNAMICALLY,
// after the database is severed (TestDatabaseBoundaryTest).
import "./support/severApplicationDatabase.js";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import express from "express";

const A = await import("../services/AccountRecoveryService.js");
const M = await import("../mail/Mailer.js");
const { createAccountHandlers } =
    await import("../controllers/AccountController.js");
const { default: AuthService } = await import("../services/AuthService.js");

let passed = 0, failed = 0;
function check(name, condition, detail = "") {
    if (condition) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
}
function section(title) { console.log(`\n  -- ${title} --`); }

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const PLAYER = "22222222-2222-4222-8222-222222222222";
const quiet = () => {};

console.log("\nACCOUNT RECOVERY\n");

// ============================================================
section("A. the pure rules");
// ============================================================
{
    check("A1 an address is trimmed and lower-cased",
        A.normaliseEmail("  Cue.King@Gmail.COM ") === "cue.king@gmail.com");
    check("A2 and anything else is not an address",
        A.normaliseEmail("nope") === null && A.normaliseEmail("a@b") === null &&
        A.normaliseEmail(null) === null && A.normaliseEmail(42) === null &&
        A.normaliseEmail(`${"a".repeat(95)}@x.com`) === null);
    check("A3 masking keeps the start and the domain",
        A.maskEmail("cueking@gmail.com") === "cue•••@gmail.com" &&
        A.maskEmail("abcd@x.io") === "ab•••@x.io" &&
        A.maskEmail("ab@x.io") === "a•••@x.io" &&
        A.maskEmail("garbage") === "•••");
    check("A4 a good password passes",
        A.passwordProblems("cueking2026!").length === 0);
    check("A5 each rule is named when it fails",
        A.passwordProblems("short").join() === "LENGTH,NUMBER,SYMBOL" &&
        A.passwordProblems("longenough!").join() === "NUMBER" &&
        A.passwordProblems("longenough1").join() === "SYMBOL" &&
        A.passwordProblems("long enough 1").join() === "SYMBOL" &&
        A.passwordProblems("x1!".repeat(50)).join() === "TOO_LONG" &&
        A.passwordProblems(undefined).length === 3);
    const t = A.newResetToken();
    check("A6 a reset token is 32 random bytes, base64url",
        A.TOKEN_PATTERN.test(t) && t !== A.newResetToken() &&
        Buffer.from(t, "base64url").length === 32);
    check("A7 only its SHA-256 is ever compared",
        /^[0-9a-f]{64}$/.test(A.hashToken(t)) && A.hashToken(t) !== t);
    const codes = new Set();
    for (let i = 0; i < 200; i += 1) codes.add(A.newCode());
    check("A8 codes are six digits and vary",
        [...codes].every((c) => /^\d{6}$/.test(c)) && codes.size > 190);
    check("A9 the code HMAC depends on secret, player, address and code",
        A.codeHash("k", PLAYER, "a@x.io", "123456") ===
            A.codeHash("k", PLAYER, "A@X.IO", "123456") &&
        A.codeHash("k", PLAYER, "a@x.io", "123456") !==
            A.codeHash("k2", PLAYER, "a@x.io", "123456") &&
        A.codeHash("k", PLAYER, "a@x.io", "123456") !==
            A.codeHash("k", PLAYER, "b@x.io", "123456") &&
        A.codeHash("k", PLAYER, "a@x.io", "123456") !==
            A.codeHash("k", PLAYER, "a@x.io", "123457"));
    check("A10 the windows are the documented ones",
        A.RESET_TTL_MS === 30 * 60_000 && A.CODE_TTL_MS === 10 * 60_000 &&
        A.CODE_MAX_ATTEMPTS === 5 && A.CODE_RESEND_MS === 60_000 &&
        A.RESET_HOURLY_CAP === 5 && A.WITHDRAWAL_HOLD_MS === 24 * 3_600_000);
}

// ============================================================
section("B. the mailer");
// ============================================================
{
    const dev = M.mailConfig({ NODE_ENV: "development" });
    check("B1 unset outside production: the outbox, linking to the dev server",
        dev.transport === "outbox" && dev.publicUrl === "http://localhost:5173" &&
        dev.problems.length === 0);
    const prod = M.mailConfig({ NODE_ENV: "production" });
    check("B2 unset in production: off, and it says why",
        prod.transport === "off" && prod.publicUrl === null &&
        prod.problems.some((p) => /APP_PUBLIC_URL/.test(p)));
    const prodOutbox = M.mailConfig({ NODE_ENV: "production", MAIL_TRANSPORT: "outbox",
        APP_PUBLIC_URL: "https://pool.example" });
    check("B3 production refuses the outbox - no reset link in a log",
        prodOutbox.transport === "off" &&
        prodOutbox.problems.some((p) => /refused in production/.test(p)));
    check("B4 production refuses a plain-http public address",
        M.publicUrl({ NODE_ENV: "production", APP_PUBLIC_URL: "http://pool.example" }) === null &&
        M.publicUrl({ NODE_ENV: "production", APP_PUBLIC_URL: "https://pool.example/x?y" }) === "https://pool.example");
    check("B5 outside production the first allowed origin stands in",
        M.publicUrl({ ALLOWED_ORIGINS: "https://a.example, https://b.example" }) === "https://a.example");
    const smtpMissing = M.mailConfig({ NODE_ENV: "production", MAIL_TRANSPORT: "smtp",
        APP_PUBLIC_URL: "https://pool.example", SMTP_HOST: "smtp.example" });
    check("B6 smtp names every missing setting",
        smtpMissing.transport === "smtp" &&
        ["SMTP_USER", "SMTP_PASS", "MAIL_FROM"].every((n) =>
            smtpMissing.problems.some((p) => p.startsWith(n))));
    check("B7 port 465 means implicit TLS, otherwise STARTTLS",
        M.mailConfig({ SMTP_PORT: "465" }).smtp.secure === true &&
        M.mailConfig({ SMTP_PORT: "587" }).smtp.secure === false);
    // Step 160: explicit SMTP timeouts, env-configurable.
    const smtpDefaults = M.mailConfig({}).smtp;
    const smtpCustom = M.mailConfig({
        SMTP_CONNECTION_TIMEOUT_MS: "1111",
        SMTP_GREETING_TIMEOUT_MS: "2222",
        SMTP_SOCKET_TIMEOUT_MS: "3333"
    }).smtp;
    const smtpJunk = M.mailConfig({
        SMTP_CONNECTION_TIMEOUT_MS: "soon",
        SMTP_GREETING_TIMEOUT_MS: "0",
        SMTP_SOCKET_TIMEOUT_MS: "-5"
    }).smtp;
    check("B7b smtp timeouts default 10s/10s/30s, env overrides, junk falls back",
        smtpDefaults.connectionTimeout === 10_000 &&
        smtpDefaults.greetingTimeout === 10_000 &&
        smtpDefaults.socketTimeout === 30_000 &&
        smtpCustom.connectionTimeout === 1111 &&
        smtpCustom.greetingTimeout === 2222 &&
        smtpCustom.socketTimeout === 3333 &&
        smtpJunk.connectionTimeout === 10_000 &&
        smtpJunk.greetingTimeout === 10_000 &&
        smtpJunk.socketTimeout === 30_000);

    const lines = [];
    const outbox = M.createMailer({ env: { NODE_ENV: "development" }, log: (l) => lines.push(l) });
    const r = await outbox.send({ to: "a@x.io", subject: "S", text: "body line", html: "<p>h</p>" });
    check("B8 the outbox keeps the message and prints it, marked as not sent",
        r.ok === true && outbox.outbox.length === 1 && outbox.canSendLinks === true &&
        /nothing was sent/.test(lines[0]) && /body line/.test(lines[0]));

    const sent = [];
    const smtp = M.createMailer({
        env: { NODE_ENV: "production", MAIL_TRANSPORT: "smtp", APP_PUBLIC_URL: "https://pool.example",
            SMTP_HOST: "smtp.example", SMTP_USER: "u", SMTP_PASS: "p", MAIL_FROM: "Pool <no-reply@pool.example>" },
        smtpTransport: (settings) => ({ async sendMail(m) { sent.push({ settings, m }); } }),
        log: quiet
    });
    await smtp.send({ to: "a@x.io", subject: "S", text: "T", html: "H" });
    check("B9 smtp sends from MAIL_FROM with the configured server",
        smtp.available && smtp.canSendLinks && sent.length === 1 &&
        sent[0].m.from === "Pool <no-reply@pool.example>" && sent[0].settings.host === "smtp.example");
    const mailerSource = read("server/mail/Mailer.js");
    check("B9b the transporter settings carry the smtp timeouts",
        sent[0].settings.connectionTimeout === 10_000 &&
        sent[0].settings.greetingTimeout === 10_000 &&
        sent[0].settings.socketTimeout === 30_000 &&
        /createTransport\(\{[\s\S]*connectionTimeout: config\.smtp\.connectionTimeout,[\s\S]*greetingTimeout: config\.smtp\.greetingTimeout,[\s\S]*socketTimeout: config\.smtp\.socketTimeout,/
            .test(mailerSource));

    const logged = [];
    const broken = M.createMailer({
        env: { MAIL_TRANSPORT: "smtp", SMTP_HOST: "h", SMTP_USER: "u", SMTP_PASS: "secret-pass", MAIL_FROM: "f@x.io" },
        smtpTransport: () => ({ async sendMail() { const e = new Error("535 auth failed for u secret-pass"); e.name = "SMTPError"; throw e; } }),
        log: (l) => logged.push(l)
    });
    const b = await broken.send({ to: "a@x.io", subject: "S", text: "T", html: "H" });
    check("B10 a failed send answers MAIL_FAILED and never logs the provider's words",
        b.ok === false && b.reason === "MAIL_FAILED" &&
        logged.join(" ").includes("SMTPError") && !logged.join(" ").includes("secret-pass"));

    const off = M.createMailer({ env: { NODE_ENV: "production" }, log: quiet });
    const o = await off.send({ to: "a@x.io", subject: "S", text: "T", html: "H" });
    check("B11 off answers MAIL_UNAVAILABLE", o.ok === false && o.reason === "MAIL_UNAVAILABLE" &&
        off.canSendLinks === false);

    const link = M.resetLink("https://pool.example", "abc_DEF-123");
    const reset = M.templates.passwordReset({ link, minutes: 30 });
    check("B12 the link carries the token in the fragment, never the query",
        link === "https://pool.example/#reset=abc_DEF-123" && reset.text.includes(link) &&
        reset.html.includes(link) && !reset.subject.includes("abc_DEF"));
    check("B13 the reset email says how long, and that ignoring it is safe",
        /30 minutes and only once/.test(reset.text) && /ignore this email/.test(reset.text));
    const code = M.templates.verificationCode({ code: "123456", minutes: 10 });
    check("B14 the code email carries the code and its expiry",
        code.text.includes("123456") && /10 minutes/.test(code.text) && code.html.includes("123456"));
    const changed = M.templates.passwordChanged({ holdHours: 24 });
    check("B15 the change notice states the sign-out and the 24-hour pause",
        /signed out/.test(changed.text) && /paused for 24 hours/.test(changed.text));
    check("B16 HTML is escaped", !M.templates.passwordReset({ link: "https://x/#reset=<b>", minutes: 30 })
        .html.includes("<b>"));
}

// ============================================================
section("C. the service, against a scripted database");
// ============================================================

/**
 * A database double: `answer(sql, params)` returns rows for a
 * statement, and every statement is recorded in order.
 */
function scripted(answer) {
    const log = [];
    const run = async (sql, params = []) => {
        const text = String(sql).replace(/\s+/g, " ").trim();
        log.push({ sql: text, params });
        const rows = answer(text, params) || [];
        return { rows, rowCount: rows.length };
    };
    return {
        log,
        query: run,
        async connect() { return { query: run, release() { log.push({ sql: "RELEASE" }); } }; },
        statements: () => log.map((e) => e.sql.split(" ").slice(0, 2).join(" "))
    };
}

const linkMailer = () => {
    const sent = [];
    return { sent, available: true, canSendLinks: true, publicUrl: "https://pool.example",
        async send(m) { sent.push(m); return { ok: true }; } };
};

const now = new Date("2026-12-06T10:00:00.000Z");

{
    const db = scripted((sql) => /FROM users WHERE LOWER\(email\)/.test(sql) ? [] : []);
    const mailer = linkMailer();
    const r = await A.requestPasswordReset("nobody@x.io", { db, mailer, now, log: quiet });
    check("C1 an unknown address: success, nothing written, nothing sent",
        r.success === true && r.delivery === null && mailer.sent.length === 0 &&
        !db.log.some((e) => /^(INSERT|UPDATE)/.test(e.sql)) &&
        db.log.some((e) => e.sql === "COMMIT"));
}

{
    const db = scripted((sql) => {
        if (/FROM users WHERE LOWER\(email\)/.test(sql)) {
            return [{ id: PLAYER, email: "pat@x.io", status: "ACTIVE" }];
        }
        if (/COUNT\(\*\)::int AS in_hour/.test(sql)) return [{ in_hour: 0, latest: null }];
        return [];
    });
    const mailer = linkMailer();
    const r = await A.requestPasswordReset("PAT@x.io", { db, mailer, now, log: quiet });
    await r.delivery;
    const insert = db.log.find((e) => /^INSERT INTO password_reset_tokens/.test(e.sql));
    const token = (mailer.sent[0].text.match(/#reset=([A-Za-z0-9_-]{43})/) || [])[1];
    check("C2 a known address: a link is mailed and only its hash is written",
        r.success === true && token && insert &&
        insert.params[1] === A.hashToken(token) && !JSON.stringify(insert.params).includes(token) &&
        insert.params[2].getTime() - now.getTime() === A.RESET_TTL_MS);
    check("C3 the user row is locked, older links retired, all in one transaction",
        /FOR UPDATE$/.test(db.log.find((e) => /FROM users/.test(e.sql)).sql) &&
        db.log.findIndex((e) => /^UPDATE password_reset_tokens SET used_at/.test(e.sql)) <
            db.log.findIndex((e) => /^INSERT INTO password_reset_tokens/.test(e.sql)) &&
        db.log[0].sql === "BEGIN" && db.log.at(-2).sql === "COMMIT" &&
        db.log.at(-1).sql === "RELEASE");
    check("C4 the answer has no hint of the account",
        Object.keys(r).sort().join() === "delivery,success");
}

{
    const db = scripted(() => []);
    const r = await A.requestPasswordReset("pat@x.io",
        { db, mailer: { canSendLinks: false }, now, log: quiet });
    check("C5 no way to send a link: refused before the database is touched",
        r.success === false && r.reason === "MAIL_UNAVAILABLE" && db.log.length === 0);
}

const token = A.newResetToken();
const linkRow = (over = {}) => ({ id: "t1", user_id: PLAYER,
    expires_at: new Date(now.getTime() + 60_000), used_at: null, ...over });

{
    const db = scripted(() => []);
    const r = await A.resetPassword(token, "weak", { db, mailer: linkMailer(), now, log: quiet });
    check("C6 a weak password is refused before any query, with the rules",
        r.success === false && r.reason === "WEAK_PASSWORD" &&
        Array.isArray(r.problems) && db.log.length === 0);
    const bad = await A.resetPassword("not-a-token", "Good-pass1", { db, mailer: linkMailer(), now, log: quiet });
    check("C7 a malformed token never reaches the database",
        bad.reason === "LINK_INVALID" && db.log.length === 0);
}

for (const [label, row, reason] of [
    ["used", linkRow({ used_at: now }), "LINK_USED"],
    ["expired", linkRow({ expires_at: new Date(now.getTime() - 1) }), "LINK_EXPIRED"],
    ["unknown", null, "LINK_INVALID"]
]) {
    const db = scripted((sql) => /FROM password_reset_tokens WHERE token_hash/.test(sql)
        ? (row ? [row] : []) : []);
    const r = await A.resetPassword(token, "Good-pass1", { db, mailer: linkMailer(), now,
        hash: async () => "H", compare: async () => false, log: quiet });
    check(`C8 a ${label} link is refused and rolled back`,
        r.success === false && r.reason === reason &&
        db.log.some((e) => e.sql === "ROLLBACK") && !db.log.some((e) => /^UPDATE/.test(e.sql)));
}

{
    const db = scripted((sql) => {
        if (/FROM password_reset_tokens WHERE token_hash/.test(sql)) return [linkRow()];
        if (/FROM users WHERE id/.test(sql)) return [{ id: PLAYER, email: "pat@x.io", password_hash: "OLD", status: "ACTIVE" }];
        return [];
    });
    const same = await A.resetPassword(token, "Good-pass1", { db, mailer: linkMailer(), now,
        hash: async () => "NEW", compare: async () => true, log: quiet });
    check("C9 the current password is refused, nothing written",
        same.reason === "SAME_PASSWORD" && !db.log.some((e) => /^UPDATE/.test(e.sql)) &&
        db.log.some((e) => e.sql === "ROLLBACK"));
}

{
    const db = scripted((sql) => {
        if (/FROM password_reset_tokens WHERE token_hash/.test(sql)) return [linkRow()];
        if (/FROM users WHERE id/.test(sql)) return [{ id: PLAYER, email: "pat@x.io", password_hash: "OLD", status: "ACTIVE" }];
        return [];
    });
    const mailer = linkMailer();
    const r = await A.resetPassword(token, "Good-pass1", { db, mailer, now,
        hash: async (p) => `HASH(${p})`, compare: async () => false, log: quiet });
    const between = db.log.slice(db.log.findIndex((e) => e.sql === "BEGIN"),
        db.log.findIndex((e) => e.sql === "COMMIT") + 1).map((e) => e.sql);
    const userUpdate = db.log.find((e) => /^UPDATE users SET password_hash/.test(e.sql));
    check("C10 a reset: hash, timestamp, links retired, sessions revoked - one transaction",
        r.success === true &&
        between.some((s) => /^UPDATE users SET password_hash = \$2, password_changed_at = \$3, email_verified_at = COALESCE/.test(s)) &&
        between.some((s) => /^UPDATE password_reset_tokens SET used_at = \$2 WHERE user_id = \$1 AND used_at IS NULL/.test(s)) &&
        between.some((s) => /^UPDATE refresh_tokens SET revoked_at = \$2 WHERE user_id = \$1 AND revoked_at IS NULL/.test(s)) &&
        userUpdate.params[1] === "HASH(Good-pass1)");
    check("C11 the link row and the user row are both locked",
        db.log.filter((e) => /FOR UPDATE$/.test(e.sql)).length === 2);
    check("C12 the answer says when withdrawals open again",
        r.withdrawalsPausedUntil === new Date(now.getTime() + A.WITHDRAWAL_HOLD_MS).toISOString());
    await new Promise((resolve) => setTimeout(resolve, 0));
    check("C13 and the account is told", mailer.sent.length === 1 &&
        mailer.sent[0].to === "pat@x.io" && /password was changed/.test(mailer.sent[0].subject));
}

{
    let attempts = 1;
    const secret = "k";
    const db = scripted((sql) => {
        if (/FROM users WHERE id/.test(sql)) return [{ id: PLAYER, email: "pat@x.io", email_verified_at: null }];
        if (/FROM email_verification_codes WHERE user_id = \$1 ORDER BY created_at DESC LIMIT 1 FOR UPDATE/.test(sql)) {
            return [{ id: "c1", email: "pat@x.io", code_hash: A.codeHash(secret, PLAYER, "pat@x.io", "424242"),
                expires_at: new Date(now.getTime() + 60_000), attempts, used_at: null }];
        }
        return [];
    });
    const r = await A.verifyEmailCode(PLAYER, "111111", { db, now, secret });
    check("C14 a wrong code costs a try, and that is committed",
        r.success === false && r.reason === "CODE_WRONG" && r.attemptsLeft === 3 &&
        db.log.some((e) => /^UPDATE email_verification_codes SET attempts = attempts \+ 1/.test(e.sql)) &&
        db.log.some((e) => e.sql === "COMMIT") && !db.log.some((e) => /^UPDATE users/.test(e.sql)));
    const db2 = scripted((sql) => {
        if (/FROM users WHERE id/.test(sql)) return [{ id: PLAYER, email: "pat@x.io", email_verified_at: null }];
        if (/FROM email_verification_codes/.test(sql)) {
            return [{ id: "c1", email: "pat@x.io", code_hash: A.codeHash(secret, PLAYER, "pat@x.io", "424242"),
                expires_at: new Date(now.getTime() + 60_000), attempts, used_at: null }];
        }
        return [];
    });
    const ok = await A.verifyEmailCode(PLAYER, "424 242", { db: db2, now, secret });
    check("C15 the right code confirms the address and spends the code",
        ok.success === true &&
        db2.log.some((e) => /^UPDATE email_verification_codes SET used_at = \$2 WHERE id = \$1/.test(e.sql)) &&
        db2.log.some((e) => /^UPDATE users SET email_verified_at = \$2/.test(e.sql)));
    attempts = 5;
    const db3 = scripted((sql) => {
        if (/FROM users WHERE id/.test(sql)) return [{ id: PLAYER, email: "pat@x.io", email_verified_at: null }];
        if (/FROM email_verification_codes/.test(sql)) {
            return [{ id: "c1", email: "pat@x.io", code_hash: A.codeHash(secret, PLAYER, "pat@x.io", "424242"),
                expires_at: new Date(now.getTime() + 60_000), attempts, used_at: null }];
        }
        return [];
    });
    const locked = await A.verifyEmailCode(PLAYER, "424242", { db: db3, now, secret });
    check("C16 after five wrong tries even the right code is refused",
        locked.reason === "CODE_LOCKED" && !db3.log.some((e) => /^UPDATE users/.test(e.sql)));
    const db4 = scripted((sql) => {
        if (/FROM users WHERE id/.test(sql)) return [{ id: PLAYER, email: "new@x.io", email_verified_at: null }];
        if (/FROM email_verification_codes/.test(sql)) {
            return [{ id: "c1", email: "pat@x.io", code_hash: A.codeHash(secret, PLAYER, "pat@x.io", "424242"),
                expires_at: new Date(now.getTime() + 60_000), attempts: 0, used_at: null }];
        }
        return [];
    });
    const moved = await A.verifyEmailCode(PLAYER, "424242", { db: db4, now, secret });
    check("C17 a code only confirms the address it went to",
        moved.reason === "NO_CODE");
}

{
    const db = scripted((sql) => {
        if (/FROM users WHERE id/.test(sql)) return [{ id: PLAYER, email: "pat@x.io", email_verified_at: null }];
        if (/SELECT created_at FROM email_verification_codes/.test(sql)) {
            return [{ created_at: new Date(now.getTime() - 15_000) }];
        }
        return [];
    });
    const r = await A.sendVerificationCode(PLAYER, { db, mailer: linkMailer(), now, secret: "k", log: quiet });
    check("C18 a second code inside the minute is refused with the wait, nothing written",
        r.success === false && r.reason === "RESEND_TOO_SOON" && r.retryAfterSeconds === 45 &&
        !db.log.some((e) => /^(INSERT|UPDATE)/.test(e.sql)));
}

// ============================================================
section("D. the routes");
// ============================================================

async function serve(handlers, userId = PLAYER) {
    const app = express();
    app.use(express.json());
    const asUser = (req, _res, next) => { req.userId = userId; next(); };
    app.post("/password/forgot", handlers.forgotPassword);
    app.post("/password/reset/check", handlers.checkReset);
    app.post("/password/reset", handlers.resetPassword);
    app.post("/email/send-code", asUser, handlers.sendCode);
    app.post("/email/verify", asUser, handlers.verifyCode);
    app.post("/email/change", asUser, handlers.changeEmail);
    const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = async (p, body) => {
        const res = await fetch(base + p, { method: "POST",
            headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        return { status: res.status, headers: res.headers, body: await res.json() };
    };
    return { post, close: () => new Promise((r) => server.close(r)) };
}

{
    const seen = [];
    const handlers = createAccountHandlers({
        requestPasswordReset: async (email) => { seen.push(["forgot", email]); return { success: true, delivery: Promise.resolve() }; },
        checkResetToken: async (t) => { seen.push(["check", t]); return { success: false, reason: "LINK_EXPIRED" }; },
        resetPassword: async (t, p) => { seen.push(["reset", t, p]); return { success: false, reason: "WEAK_PASSWORD", problems: ["SYMBOL"] }; },
        sendVerificationCode: async (id) => { seen.push(["send", id]); return { success: false, reason: "RESEND_TOO_SOON", retryAfterSeconds: 42 }; },
        verifyEmailCode: async (id, c) => { seen.push(["verify", id, c]); return { success: false, reason: "CODE_WRONG", attemptsLeft: 2 }; },
        changeEmail: async (id, e) => { seen.push(["change", id, e]); return { success: true, emailMasked: "new•••@x.io", codeSent: true, retryAfterSeconds: 60 }; }
    });
    const api = await serve(handlers);
    try {
        let r = await api.post("/password/forgot", { email: "pat@x.io", userId: "someone-else", extra: 1 });
        check("D1 forgot: 202 with nothing but success, and only the address passed on",
            r.status === 202 && JSON.stringify(r.body) === JSON.stringify({ success: true }) &&
            JSON.stringify(seen.at(-1)) === JSON.stringify(["forgot", "pat@x.io"]) &&
            r.headers.get("cache-control") === "no-store");
        r = await api.post("/password/reset/check", { token: "T" });
        check("D2 an expired link is 410", r.status === 410 && r.body.error === "LINK_EXPIRED");
        r = await api.post("/password/reset", { token: "T", password: "p" });
        check("D3 a weak password is 400 with the failing rules",
            r.status === 400 && r.body.error === "WEAK_PASSWORD" && r.body.problems.join() === "SYMBOL");
        r = await api.post("/email/send-code", { userId: "someone-else" });
        check("D4 too soon is 429 with Retry-After, for the token's player",
            r.status === 429 && r.headers.get("retry-after") === "42" && r.body.retryAfterSeconds === 42 &&
            JSON.stringify(seen.at(-1)) === JSON.stringify(["send", PLAYER]));
        r = await api.post("/email/verify", { code: "123456", userId: "someone-else" });
        check("D5 a wrong code is 400 with the tries left",
            r.status === 400 && r.body.error === "CODE_WRONG" && r.body.attemptsLeft === 2 &&
            JSON.stringify(seen.at(-1)) === JSON.stringify(["verify", PLAYER, "123456"]));
        r = await api.post("/email/change", { email: "new@x.io" });
        check("D6 a change answers with the masked address and the wait",
            r.status === 200 && r.body.emailMasked === "new•••@x.io" && r.body.codeSent === true);
    } finally {
        await api.close();
    }

    const origError = console.error;
    console.error = () => {};
    const boom = createAccountHandlers({ requestPasswordReset: async () => { throw new Error("db down: secret detail"); } });
    const api2 = await serve(boom);
    try {
        const r = await api2.post("/password/forgot", { email: "pat@x.io" });
        check("D7 a failure is a 500 with a code, never the error text",
            r.status === 500 && r.body.error === "RESET_REQUEST_FAILED" && !JSON.stringify(r.body).includes("secret"));
    } finally {
        await api2.close();
        console.error = origError;
    }
}

// ============================================================
section("E. what a withdrawal needs first");
// ============================================================
{
    const res = () => { const o = { code: 0, body: null }; return { o, status(c) { o.code = c; return this; }, json(b) { o.body = b; return this; } }; };
    const until = new Date(now.getTime() + 3_600_000);
    const held = A.createWithdrawalHoldGuard({ check: async () => ({ held: true, until }) });
    let r = res(); let nexted = false;
    await held({ userId: PLAYER }, r, () => { nexted = true; });
    check("E1 inside the 24 hours: 403 WITHDRAWALS_PAUSED with the time it lifts",
        !nexted && r.o.code === 403 && r.o.body.error === "WITHDRAWALS_PAUSED" &&
        r.o.body.until === until.toISOString() && r.o.body.cause === "PASSWORD_RESET");
    const free = A.createWithdrawalHoldGuard({ check: async () => ({ held: false, until: null }) });
    r = res(); nexted = false;
    await free({ userId: PLAYER }, r, () => { nexted = true; });
    check("E2 otherwise the request goes on", nexted === true && r.o.code === 0);
    const origError = console.error;
    console.error = () => {};
    const broken = A.createWithdrawalHoldGuard({ check: async () => { throw new Error("x"); } });
    r = res(); nexted = false;
    await broken({ userId: PLAYER }, r, () => { nexted = true; });
    console.error = origError;
    check("E3 and if it cannot tell, the withdrawal waits (503)", !nexted && r.o.code === 503);
    const db = scripted(() => [{ email_verified_at: now,
        password_changed_at: new Date(now.getTime() - 3_600_000) }]);
    const h = await A.withdrawalHold(PLAYER, { db, now });
    const later = await A.withdrawalHold(PLAYER, { db, now: new Date(now.getTime() + 24 * 3_600_000) });
    check("E4 the pause runs exactly 24 hours from the change",
        h.held === true && h.reason === "WITHDRAWALS_PAUSED" &&
        h.until.getTime() === now.getTime() + 23 * 3_600_000 && later.held === false);

    const unconfirmed = scripted(() => [{ email_verified_at: null, password_changed_at: null }]);
    const u = await A.withdrawalHold(PLAYER, { db: unconfirmed, now });
    check("E5 an unconfirmed email holds every withdrawal, with no time on it",
        u.held === true && u.reason === "EMAIL_NOT_CONFIRMED" && u.until === null &&
        /SELECT email_verified_at, password_changed_at FROM users WHERE id = \$1/.test(unconfirmed.log[0].sql));
    const fresh = scripted(() => [{ email_verified_at: null,
        password_changed_at: new Date(now.getTime() - 60_000) }]);
    check("E6 and it is the first thing said, even inside a reset's 24 hours",
        (await A.withdrawalHold(PLAYER, { db: fresh, now })).reason === "EMAIL_NOT_CONFIRMED");
    const ok = scripted(() => [{ email_verified_at: now, password_changed_at: null }]);
    const gone = scripted(() => []);
    check("E7 a confirmed address with no recent reset is not held (and an unknown player is the route's to answer)",
        (await A.withdrawalHold(PLAYER, { db: ok, now })).held === false &&
        (await A.withdrawalHold(PLAYER, { db: gone, now })).held === false);

    const needsEmail = A.createWithdrawalHoldGuard({
        check: async () => ({ held: true, reason: "EMAIL_NOT_CONFIRMED", until: null }) });
    r = res(); nexted = false;
    await needsEmail({ userId: PLAYER }, r, () => { nexted = true; });
    check("E8 the guard answers 403 EMAIL_NOT_CONFIRMED for it",
        !nexted && r.o.code === 403 && r.o.body.error === "EMAIL_NOT_CONFIRMED" &&
        !("until" in r.o.body));
}

// ============================================================
section("F. the migration and the wiring");
// ============================================================
{
    const sql = read("database/migrations/041_account_recovery.sql");
    check("F1 041 adds the two timestamps and the two tables",
        /ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ/.test(sql) &&
        /ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ/.test(sql) &&
        /CREATE TABLE IF NOT EXISTS password_reset_tokens/.test(sql) &&
        /CREATE TABLE IF NOT EXISTS email_verification_codes/.test(sql));
    check("F2 secrets are hashes by constraint: 64 hex characters",
        (sql.match(/CHECK \((token|code)_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/g) || []).length === 2 &&
        !/\btoken TEXT|\bcode TEXT|\bcode VARCHAR/.test(sql));
    check("F3 and it touches no money table",
        !/wallet|escrow|ledger_|withdrawals|deposit/i.test(sql.replace(/^--.*$/gm, "")));

    const routes = read("server/routes/auth.routes.js");
    check("F4 the three reset routes are public, the three email routes authenticated",
        /router\.post\("\/password\/forgot", accountHandlers\.forgotPassword\)/.test(routes) &&
        /router\.post\("\/password\/reset\/check", accountHandlers\.checkReset\)/.test(routes) &&
        /router\.post\("\/password\/reset", accountHandlers\.resetPassword\)/.test(routes) &&
        /router\.post\("\/email\/send-code", authenticate, accountHandlers\.sendCode\)/.test(routes) &&
        /router\.post\("\/email\/verify", authenticate, accountHandlers\.verifyCode\)/.test(routes) &&
        /router\.post\("\/email\/change", authenticate, accountHandlers\.changeEmail\)/.test(routes));

    const server = read("server/server.js");
    const guardAt = server.indexOf('app.post(\n    "/api/payments/withdrawals",\n    authenticate,\n    createWithdrawalHoldGuard()\n);');
    const routerAt = server.indexOf('app.use(\n    "/api/payments",\n    withdrawalRoutes\n);');
    check("F5 the pause guard is mounted on the exact path, ahead of the withdrawals router",
        guardAt > 0 && routerAt > guardAt);
    check("F6 the cancel path is not behind it",
        !/app\.(post|use)\(\s*"\/api\/payments\/withdrawals\/:id/.test(server));
    check("F7 the mailer is built at boot so a missing setting is reported then",
        /reportSchemaStatus\(\);\s*\n[\s\S]{0,600}defaultMailer\(\);/.test(server));

    const pub = AuthService._publicUser({ id: PLAYER, username: "pat", email: "pat@x.io",
        email_verified_at: null, created_at: now });
    const pubOk = AuthService._publicUser({ id: PLAYER, username: "pat", email: "pat@x.io",
        email_verified_at: now, created_at: now });
    check("F8 the session's user says whether the address is confirmed, as a boolean",
        pub.emailVerified === false && pubOk.emailVerified === true &&
        !("email_verified_at" in pub) && !("passwordHash" in pub) && !("password_hash" in pub));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exitCode = failed === 0 ? 0 : 1;
