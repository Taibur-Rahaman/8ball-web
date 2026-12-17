// AdminRecoveryTest - Wave24-D admin panel recovery, no database.
//
// The owner account (javedarif100@gmail.com) had no PLATFORM_ADMIN
// row: Google sign-in creates a plain player and nothing seeded a
// grant, so /admin answered 403. What this proves:
//   A. the allowlist: owner default, env override, empty disables
//   B. the gate grants a verified allowlisted account (durable
//      row), denies unverified / non-allowlisted / suspended, and
//      an explicit revocation is never undone by recovery
//   C. Google-verified proof grants + records email_verified_at;
//      a non-allowlisted verified email grants nothing
//   D. adminSetPassword (VM CLI core): weak/same refused with no
//      writes; success hashes, verifies email, retires reset
//      links and revokes sessions in one transaction
//   E. the existing emailed reset stays single-use + expiring
//      (token stored hashed only) - asserted here end to end on
//      the fake, complementing AccountRecoveryTest
//   F. wiring: Google service hooks, admin page Google/session
//      entry, set-password CLI refuses non-TTY, .env.example
//
// Pool-reaching modules are imported dynamically after severing
// (TestDatabaseBoundaryTest); every query hits the fake below.
import "./support/severApplicationDatabase.js";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const P = await import("../auth/PlatformAdminAuthority.js");
const A = await import("../services/AccountRecoveryService.js");

let passed = 0, failed = 0;
function check(name, condition, detail = "") {
    if (condition) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
}
function section(title) { console.log(`\n  -- ${title} --`); }

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const OWNER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const quiet = () => {};

console.log("\nADMIN RECOVERY (Wave24-D)\n");

// In-memory users + user_authorities + reset tokens.
function fakeDb({ users = [], grants = [], resets = [] } = {}) {
    const state = {
        users: new Map(users.map((u) => [u.id, { status: "ACTIVE",
            email_verified_at: null, password_hash: "OLD", ...u }])),
        grants: grants.map((g) => ({ revoked_at: null, ...g })),
        resets: resets.map((r) => ({ used_at: null, ...r })),
        log: []
    };
    const query = async (sql, params = []) => {
        const s = sql.replace(/\s+/g, " ").trim();
        state.log.push({ sql: s, params });
        if (/^SELECT 1 FROM user_authorities ua JOIN users/.test(s)) {
            const u = state.users.get(params[0]);
            const hit = u && u.status === "ACTIVE" && state.grants
                .some((g) => g.user_id === params[0] &&
                    g.authority === params[1] && !g.revoked_at);
            return { rows: hit ? [{ "?column?": 1 }] : [] };
        }
        if (/^SELECT email, email_verified_at, status FROM users/.test(s)) {
            const u = state.users.get(params[0]);
            return { rows: u ? [{ email: u.email,
                email_verified_at: u.email_verified_at,
                status: u.status }] : [] };
        }
        if (/^UPDATE users SET email_verified_at = NOW\(\)/.test(s)) {
            const u = state.users.get(params[0]);
            if (u && !u.email_verified_at) {
                u.email_verified_at = new Date();
            }
            return { rows: [], rowCount: 1 };
        }
        if (/^SELECT 1 FROM user_authorities WHERE/.test(s)) {
            const wantRevoked = /revoked_at IS NOT NULL/.test(s);
            const hit = state.grants.some((g) =>
                g.user_id === params[0] && g.authority === params[1] &&
                Boolean(g.revoked_at) === wantRevoked);
            return { rows: hit ? [{ "?column?": 1 }] : [] };
        }
        if (/^INSERT INTO user_authorities/.test(s)) {
            if (!state.grants.some((g) => g.user_id === params[0] &&
                    g.authority === params[1] && !g.revoked_at)) {
                state.grants.push({ user_id: params[0],
                    authority: params[1], revoked_at: null });
            }
            return { rows: [], rowCount: 1 };
        }
        // AccountRecoveryService (adminSetPassword / reset)
        if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(s)) return { rows: [] };
        if (/FROM users WHERE id = \$1 FOR UPDATE/.test(s) ||
            /FROM users\s+WHERE id = \$1/.test(s)) {
            const u = state.users.get(params[0]);
            return { rows: u ? [{ id: u.id, email: u.email,
                password_hash: u.password_hash, status: u.status }] : [] };
        }
        if (/^UPDATE users SET password_hash/.test(s)) {
            const u = state.users.get(params[0]);
            u.password_hash = params[1];
            u.email_verified_at = u.email_verified_at || params[2];
            return { rows: [], rowCount: 1 };
        }
        if (/^UPDATE password_reset_tokens SET used_at/.test(s)) {
            for (const r of state.resets) {
                if (r.user_id === params[0] && !r.used_at) {
                    r.used_at = params[1];
                }
            }
            return { rows: [], rowCount: 1 };
        }
        if (/^UPDATE refresh_tokens SET revoked_at/.test(s)) {
            state.sessionsRevoked = (state.sessionsRevoked || 0) + 1;
            return { rows: [], rowCount: 1 };
        }
        if (/FROM password_reset_tokens t JOIN users/.test(s) ||
            /FROM password_reset_tokens\s+WHERE token_hash/.test(s)) {
            const r = state.resets.find((x) => x.token_hash === params[0]);
            if (!r) return { rows: [] };
            const u = state.users.get(r.user_id);
            return { rows: [{ id: r.id, user_id: r.user_id,
                expires_at: r.expires_at, used_at: r.used_at,
                email: u.email, status: u.status }] };
        }
        throw new Error("unexpected query: " + s.slice(0, 120));
    };
    return { state, query,
        connect: async () => ({ query, release: () => {} }) };
}

section("A. the allowlist");
check("A1 unset env = owner default",
    JSON.stringify(P.platformAdminEmails({})) ===
        JSON.stringify(["javedarif100@gmail.com"]));
check("A2 env list overrides, trimmed + lowercased",
    JSON.stringify(P.platformAdminEmails(
        { PLATFORM_ADMIN_EMAILS: " Boss@X.io , two@y.io " })) ===
        JSON.stringify(["boss@x.io", "two@y.io"]));
check("A3 set-but-empty disables recovery",
    P.platformAdminEmails({ PLATFORM_ADMIN_EMAILS: "" }).length === 0);
check("A4 junk entries are dropped",
    P.platformAdminEmails(
        { PLATFORM_ADMIN_EMAILS: "nope, a@b.co" }).join() === "a@b.co");

section("B. the gate");
{
    const db = fakeDb({ users: [{ id: OWNER,
        email: "JavedArif100@gmail.com",
        email_verified_at: new Date() }] });
    check("B1 verified allowlisted owner passes the gate",
        await P.isPlatformAdmin(OWNER, { db, env: {} }) === true);
    check("B2 ...by writing the durable grant row",
        db.state.grants.length === 1 &&
        db.state.grants[0].authority === "PLATFORM_ADMIN");
    check("B3 second pass uses the row, no duplicate grant",
        await P.isPlatformAdmin(OWNER, { db, env: {} }) === true &&
        db.state.grants.length === 1);
}
{
    const db = fakeDb({ users: [{ id: OWNER,
        email: "javedarif100@gmail.com" }] }); // unverified sign-up
    check("B4 unverified account with the owner email is denied",
        await P.isPlatformAdmin(OWNER, { db, env: {} }) === false &&
        db.state.grants.length === 0);
}
{
    const db = fakeDb({ users: [{ id: OTHER, email: "pat@x.io",
        email_verified_at: new Date() }] });
    check("B5 verified non-allowlisted account is denied",
        await P.isPlatformAdmin(OTHER, { db, env: {} }) === false &&
        db.state.grants.length === 0);
}
{
    const db = fakeDb({ users: [{ id: OWNER,
            email: "javedarif100@gmail.com",
            email_verified_at: new Date(), status: "SUSPENDED" }] });
    check("B6 suspended owner is denied",
        await P.isPlatformAdmin(OWNER, { db, env: {} }) === false);
}
{
    const db = fakeDb({ users: [{ id: OWNER,
            email: "javedarif100@gmail.com",
            email_verified_at: new Date() }],
        grants: [{ user_id: OWNER, authority: "PLATFORM_ADMIN",
            revoked_at: new Date() }] });
    check("B7 explicit revocation wins over recovery",
        await P.isPlatformAdmin(OWNER, { db, env: {} }) === false &&
        db.state.grants.length === 1);
}
{
    const db = fakeDb({ users: [{ id: OWNER,
        email: "javedarif100@gmail.com",
        email_verified_at: new Date() }] });
    check("B8 disabled allowlist grants nothing",
        await P.isPlatformAdmin(OWNER,
            { db, env: { PLATFORM_ADMIN_EMAILS: "" } }) === false);
    check("B9 non-uuid never queries",
        await P.isPlatformAdmin("boss", { db, env: {} }) === false);
}

section("C. Google-verified proof");
{
    const db = fakeDb({ users: [{ id: OWNER,
        email: "javedarif100@gmail.com" }] }); // Google-created, unverified flag
    check("C1 Google-verified owner email grants",
        await P.ensureAllowlistedPlatformAdmin(OWNER,
            { db, env: {}, verifiedEmail: "JavedArif100@Gmail.com" }) === true &&
        db.state.grants.length === 1);
    check("C2 ...and records email_verified_at",
        Boolean(db.state.users.get(OWNER).email_verified_at));
}
{
    const db = fakeDb({ users: [{ id: OTHER, email: "pat@x.io" }] });
    check("C3 Google-verified non-allowlisted email grants nothing",
        await P.ensureAllowlistedPlatformAdmin(OTHER,
            { db, env: {}, verifiedEmail: "pat@x.io" }) === false &&
        db.state.grants.length === 0);
}

section("D. adminSetPassword (VM CLI core)");
{
    const db = fakeDb({ users: [{ id: OWNER,
        email: "javedarif100@gmail.com" }],
        resets: [{ id: "r1", user_id: OWNER, token_hash: "h",
            expires_at: new Date(Date.now() + 60_000) }] });
    const opts = { db, hash: async () => "NEW-HASH",
        compare: async (pw, digest) => digest === "OLD" && pw === "old-pass-1!" };
    const weak = await A.adminSetPassword(OWNER, "short", opts);
    check("D1 weak password refused, no writes",
        weak.success === false && weak.reason === "WEAK_PASSWORD" &&
        db.state.users.get(OWNER).password_hash === "OLD");
    const same = await A.adminSetPassword(OWNER, "old-pass-1!", opts);
    check("D2 current password refused",
        same.success === false && same.reason === "SAME_PASSWORD");
    const ok = await A.adminSetPassword(OWNER, "brand-new-9!", opts);
    const u = db.state.users.get(OWNER);
    check("D3 success stores only the hash + verifies email",
        ok.success === true && u.password_hash === "NEW-HASH" &&
        Boolean(u.email_verified_at));
    check("D4 reset links retired + sessions revoked",
        Boolean(db.state.resets[0].used_at) &&
        db.state.sessionsRevoked === 1);
    check("D5 unknown user refused",
        (await A.adminSetPassword(OTHER, "brand-new-9!", opts))
            .success === false);
}

section("E. emailed reset: single-use + expiry");
{
    const token = A.newResetToken();
    const db = fakeDb({ users: [{ id: OWNER,
            email: "javedarif100@gmail.com" }],
        resets: [{ id: "r1", user_id: OWNER,
            token_hash: A.hashToken(token),
            expires_at: new Date(Date.now() + 30 * 60_000) }] });
    check("E1 stored value is the hash, never the token",
        db.state.resets[0].token_hash !== token &&
        !JSON.stringify(db.state.log).includes(token));
    const mailer = { canSendLinks: true, publicUrl: "https://x.io",
        send: async () => ({ ok: true }) };
    const opts = { db, mailer, log: quiet,
        hash: async () => "RESET-HASH",
        compare: async () => false };
    check("E2 first use succeeds",
        (await A.resetPassword(token, "brand-new-9!", opts)).success === true);
    const again = await A.resetPassword(token, "another-9!", opts);
    check("E3 second use refused (single-use)",
        again.success === false && again.reason === "LINK_USED");
    const token2 = A.newResetToken();
    db.state.resets.push({ id: "r2", user_id: OWNER,
        token_hash: A.hashToken(token2), used_at: null,
        expires_at: new Date(Date.now() - 1000) });
    const expired = await A.resetPassword(token2, "another-9!", opts);
    check("E4 expired link refused",
        expired.success === false && expired.reason === "LINK_EXPIRED");
}

section("F. wiring");
{
    const google = read("server/services/GoogleAuthService.js");
    check("F1 Google sign-in/link hooks recovery on verified email",
        (google.match(/ensureAllowlistedPlatformAdminGuarded/g) || [])
            .length >= 4 &&
        /email_verified_at/.test(google));
    const page = read("public/admin/index.html");
    check("F2 admin page offers Google + reuses game session",
        /auth\/google\/start/.test(page) &&
        /bootFromGameSession/.test(page) &&
        /csrfToken/.test(page));
    const cli = read("scripts/set-password.mjs");
    check("F3 set-password CLI: hidden TTY prompt, no argv password",
        /isTTY/.test(cli) && /setRawMode/.test(cli) &&
        !/--password/.test(cli));
    check("F4 .env.example documents PLATFORM_ADMIN_EMAILS",
        /PLATFORM_ADMIN_EMAILS=javedarif100@gmail\.com/
            .test(read(".env.example")));
    const grant = read("scripts/grant-admin.mjs");
    check("F5 grant-admin points at the real /admin/, not localhost",
        /APP_PUBLIC_URL/.test(grant) && !/localhost:5173\/admin/.test(grant));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exitCode = failed === 0 ? 0 : 1;
