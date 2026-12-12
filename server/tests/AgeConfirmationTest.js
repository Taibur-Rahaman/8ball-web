// ============================================================
// 18+ AT SIGN-UP (2026-12-07)
// ============================================================
//
// The create-account form has an "I'm 18 or older" box. The page
// will not submit without it, and neither will the server: an
// account is created only when the request says ageConfirmed: true
// (the JSON boolean - not "true", not 1), and the moment is
// recorded in users.age_confirmed_at (migration 044).
//
// That column records a SELF-DECLARATION. It verifies nothing,
// and nothing here pretends otherwise.
//
// Against the real HTTP route, a real server and a scratch
// database.
//
// Run: NODE_ENV=test node server/tests/AgeConfirmationTest.js

import "dotenv/config";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

import {
    assertNotProduction,
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    redirectProcessToScratch,
    disposableConnection,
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

const ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

console.log("\n18+ AT SIGN-UP\n");

// ---- the pieces, read as text ----

{
    const migration = read("database/migrations/044_age_confirmation.sql");

    check("S1 migration 044 adds users.age_confirmed_at, nullable " +
        "(accounts made before it are left alone)",
        /ALTER TABLE users\s+ADD COLUMN IF NOT EXISTS age_confirmed_at TIMESTAMPTZ;/
            .test(migration) && !/NOT NULL/.test(migration));

    check("S2 and says what it is: a self-declaration, not proof",
        /SELF-DECLARATION/.test(migration) &&
        /verifies nothing/.test(migration));

    const controller = read("server/controllers/AuthController.js");

    check("S3 the controller passes on only a JSON true",
        /ageConfirmed:\s*ageConfirmed === true/.test(controller));

    const login = read("src/game3d/ui/LoginView.js");

    check("S4 the page can show the server's refusal beside the box",
        login.includes('"Please confirm you are 18 or older."'));
}

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`  SKIPPED - ${permission.reason}`);
    console.log(`\n${passed} passed, ${failed} failed (database part skipped)\n`);
    process.exit(failed === 0 ? 2 : 1);
}

const scratch = scratchDatabaseName();

assertNotProduction(scratch);

await createScratchDatabase(scratch);

let harness = null;
let db = null;

try {

    await migrateScratchDatabase(scratch);

    redirectProcessToScratch(scratch);

    process.env.POOL_SERVER_NO_AUTOSTART = "1";

    const serverModule = await import("../server.js");
    const { AGE_CONFIRMATION_REQUIRED } =
        await import("../services/AuthService.js");

    db = new pg.Pool({
        ...disposableConnection(),
        database: scratch,
        connectionTimeoutMillis: 5000
    });

    harness = await serverModule.startServer({
        port: 0,
        startSweeps: false
    });

    const BASE = `http://127.0.0.1:${harness.port}`;

    async function register(body) {
        const res = await fetch(`${BASE}/api/auth/register`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body)
        });
        let json = null;
        try { json = await res.json(); } catch { json = null; }
        return { status: res.status, json };
    }

    function details() {
        const tag = `age_${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;
        return {
            username: tag,
            email: `${tag}@t.invalid`,
            password: "goodpass123"
        };
    }

    const userRow = async (username) => (await db.query(
        `SELECT id, age_confirmed_at FROM users WHERE username = $1`,
        [username])).rows[0] || null;

    // ---- refused ----

    for (const [label, extra] of [
        ["H1 no ageConfirmed at all", {}],
        ["H2 ageConfirmed: false", { ageConfirmed: false }],
        ["H3 ageConfirmed: \"true\" (a string)", { ageConfirmed: "true" }],
        ["H4 ageConfirmed: 1", { ageConfirmed: 1 }]
    ]) {
        const d = details();
        const r = await register({ ...d, ...extra });

        check(`${label}: refused with the 18+ message, no account made`,
            r.status === 400 && r.json &&
            r.json.message === AGE_CONFIRMATION_REQUIRED &&
            await userRow(d.username) === null,
            `${r.status} ${JSON.stringify(r.json)}`);
    }

    // ---- accepted ----

    {
        const d = details();
        const before = Date.now();
        const r = await register({ ...d, ageConfirmed: true });
        const row = await userRow(d.username);

        check("H5 ageConfirmed: true creates the account (201, a session)",
            r.status === 201 && r.json && r.json.user &&
            r.json.user.username === d.username,
            `${r.status} ${JSON.stringify(r.json && r.json.message)}`);

        check("H6 and records when the box was ticked",
            row !== null && row.age_confirmed_at instanceof Date &&
            Math.abs(row.age_confirmed_at.getTime() - before) < 60_000,
            row ? String(row.age_confirmed_at) : "no row");

        check("H7 the column is not sent back to the page",
            r.json && r.json.user &&
            !("age_confirmed_at" in r.json.user) &&
            !("ageConfirmedAt" in r.json.user));
    }

    // ---- the order of the checks ----

    {
        const r = await register({
            username: "x", email: "nope", password: "short",
            ageConfirmed: false
        });

        check("H8 the existing field rules still answer first",
            r.status === 400 && r.json &&
            /^Username must be/.test(r.json.message),
            JSON.stringify(r.json));
    }

} finally {

    if (harness) {
        await harness.close({ closePool: true }).catch(() => {});
    }

    if (db) {
        await db.end().catch(() => {});
    }

    await new Promise((r) => setTimeout(r, 300));

    try {
        const result = await cleanupScratchDatabase(scratch);
        check("C1 the scratch database was dropped", result.dropped);
    } catch (error) {
        console.error(
            `CLEANUP FAILED - ${error.message}\n` +
            `  Drop it by hand:  DROP DATABASE "${scratch}";`);
    }

}

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
