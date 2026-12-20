// ============================================================
// PREFERENCES - REAL POSTGRESQL
// (2026-12-15, client changes section 2 + 9, Wave 3)
// ============================================================
//
// Migration 063 (users.preferences JSONB), the account copy
// of the Settings choices: strict patch validation, merge
// semantics, the section 9 watch opt-out read, and the
// authenticated router.
//
// Disposable scratch database via the existing harness;
// dropped in `finally`. With no PostgreSQL reachable this
// exits 2 having run NO database assertions - SKIPPED, not
// PASS (pure assertions still run and are reported).
//
// Run: node server/tests/PreferencesTest.js

import "dotenv/config";

import {
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    redirectProcessToScratch,
    scratchPool,
    scratchDatabaseName,
    assertNotProduction,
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

console.log("\nPREFERENCES\n");

async function runPure() {

    const {
        normalizePreferences,
        validatePreferencePatch,
        resolvePreferences
    } = await import(
        "../../shared/preferences/preferences.js");

    section("P. pure vocabulary");

    check("P1 unknown keys dropped, bad values null",
        normalizePreferences({
            orientation: "diagonal", allowWatch: false,
            balance: 5
        }).allowWatch === false &&
        normalizePreferences({ balance: 5 }).orientation === null);
    check("P2 unknown patch key refused by name",
        validatePreferencePatch({ role: "admin" }).errors
            .includes("UNKNOWN_KEY:role"));
    check("P3 account beats local beats default",
        resolvePreferences({
            account: { orientation: "landscape" },
            local: { orientation: "portrait", sound: false },
            device: { touch: true, width: 390, height: 844 }
        }).orientation === "landscape");
    check("P4 soundVolume defaults to 90, never chosen is null",
        resolvePreferences({}).soundVolume === 90 &&
        resolvePreferences({}).sources.soundVolume ===
            "default" &&
        normalizePreferences({}).soundVolume === null);
    check("P5 soundVolume 0 and 100 are valid, account wins",
        validatePreferencePatch({ soundVolume: 0 }).ok &&
        validatePreferencePatch({ soundVolume: 100 }).ok &&
        resolvePreferences({
            account: { soundVolume: 40 },
            local: { soundVolume: 70 }
        }).soundVolume === 40);
    check("P6 soundVolume refuses out-of-range/non-integer",
        validatePreferencePatch({ soundVolume: 101 })
            .errors.includes("INVALID_VALUE:soundVolume") &&
        validatePreferencePatch({ soundVolume: -1 })
            .errors.includes("INVALID_VALUE:soundVolume") &&
        validatePreferencePatch({ soundVolume: 55.5 })
            .errors.includes("INVALID_VALUE:soundVolume") &&
        validatePreferencePatch({ soundVolume: "80" })
            .errors.includes("INVALID_VALUE:soundVolume") &&
        normalizePreferences({ soundVolume: 999 })
            .soundVolume === null);
    check("P7 soundVolume null clears back to default",
        validatePreferencePatch({ soundVolume: null }).ok &&
        resolvePreferences({
            account: { soundVolume: null },
            local: { soundVolume: null }
        }).soundVolume === 90);

}

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    await import("./support/severApplicationDatabase.js");
    await import("./support/injectRejectingDatabase.js");

    await runPure();
    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO database assertion in this file ran. This is " +
        "SKIPPED, not PASS.\n");
    console.log(`  ${passed} passed, ${failed} failed (pure)\n`);

    process.exit(failed === 0 ? 2 : 1);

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
    redirectProcessToScratch(scratch);

    await runPure();

    const PreferencesService =
        (await import("../services/PreferencesService.js")).default;
    const { createPreferencesRouter } =
        await import("../routes/preferences.routes.js");
    const AuthService =
        (await import("../services/AuthService.js")).default;
    const express = (await import("express")).default;

    appPool = (await import("../config/database.js")).default;
    db = scratchPool(scratch);

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];
    const num = async (sql, params) =>
        Number((await one(sql, params)).n);

    let seq = 0;

    async function makeUser() {
        seq += 1;
        const tag = `pref_${seq}_${Date.now()}`.slice(0, 30);
        const created = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [tag, `${tag}@test.invalid`]);
        return created.rows[0].id;
    }

    section("A. migration 063 shape");

    check("A1 migration 063 is recorded",
        await num(
            `SELECT COUNT(*)::int AS n FROM schema_migrations
             WHERE name = '063_user_preferences.sql'`) === 1);

    check("A2 users.preferences is JSONB, object, default empty",
        await num(
            `SELECT COUNT(*)::int AS n
               FROM information_schema.columns
              WHERE table_name = 'users'
                AND column_name = 'preferences'
                AND data_type = 'jsonb'
                AND is_nullable = 'NO'`) === 1);

    const alice = await makeUser();
    const bob = await makeUser();

    check("A3 a new user has never chosen anything",
        JSON.stringify(
            await PreferencesService.getPreferences(db, alice)) ===
        JSON.stringify({
            orientation: null, sound: null, soundVolume: null,
            // leftHanded added Step214 missing-screens
            haptics: null, allowWatch: null, leftHanded: null
        }));

    section("B. patch and merge");

    const first = await PreferencesService.updatePreferences(
        db, alice, { orientation: "landscape" });
    check("B1 orientation patch stores and returns",
        first.ok && first.preferences.orientation === "landscape");

    const second = await PreferencesService.updatePreferences(
        db, alice, { sound: false, allowWatch: false });
    check("B2 merge keeps the earlier field",
        second.ok &&
        second.preferences.orientation === "landscape" &&
        second.preferences.sound === false &&
        second.preferences.allowWatch === false);

    const cleared = await PreferencesService.updatePreferences(
        db, alice, { orientation: null });
    check("B3 null clears back to never chosen",
        cleared.ok && cleared.preferences.orientation === null &&
        cleared.preferences.sound === false);

    const refused = await PreferencesService.updatePreferences(
        db, alice, { balance: 1000000 });
    check("B4 a money key is refused whole",
        !refused.ok &&
        refused.errors.includes("UNKNOWN_KEY:balance"));

    const wrongType = await PreferencesService.updatePreferences(
        db, alice, { orientation: "diagonal" });
    check("B5 a bad orientation is refused by name",
        !wrongType.ok &&
        wrongType.errors.includes("INVALID_VALUE:orientation"));

    check("B6 refused patches changed nothing",
        (await PreferencesService.getPreferences(db, alice))
            .sound === false);

    check("B7 unknown user reads null, patches not-found",
        await PreferencesService.getPreferences(
            db, "00000000-0000-4000-8000-000000000000") === null &&
        !(await PreferencesService.updatePreferences(
            db, "00000000-0000-4000-8000-000000000000",
            { sound: true })).ok);

    section("C. section 9 watch opt-out");

    check("C1 default ON: a never-chosen player may be watched",
        await PreferencesService.watchAllowedFor(db, [bob]) ===
            true);
    check("C2 either seat closing it closes the match",
        await PreferencesService.watchAllowedFor(
            db, [alice, bob]) === false);
    check("C3 no seated ids answers the default",
        await PreferencesService.watchAllowedFor(db, []) === true);

    await PreferencesService.updatePreferences(
        db, alice, { allowWatch: true });
    check("C4 turning it back on reopens watching",
        await PreferencesService.watchAllowedFor(
            db, [alice, bob]) === true);

    section("D. router");

    const app = express();
    app.use(express.json());
    app.use("/api/preferences",
        createPreferencesRouter({ db }));
    server = app.listen(0);
    const base =
        `http://127.0.0.1:${server.address().port}/api/preferences`;

    const anon = await fetch(`${base}/me`);
    check("D1 no token, no preferences", anon.status === 401);

    // A real access token through the same issuer login uses.
    const access = AuthService._signAccessToken({
        id: alice, username: "pref_alice"
    });

    if (typeof access === "string" && access) {

        const got = await fetch(`${base}/me`, {
            headers: { Authorization: `Bearer ${access}` }
        });
        const gotBody = await got.json();
        check("D2 GET /me returns the stored shape",
            got.status === 200 && gotBody.success === true &&
            gotBody.preferences.sound === false);

        const patched = await fetch(`${base}/me`, {
            method: "PATCH",
            headers: {
                Authorization: `Bearer ${access}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({ orientation: "portrait" })
        });
        const patchedBody = await patched.json();
        check("D3 PATCH /me merges and returns",
            patched.status === 200 &&
            patchedBody.preferences.orientation === "portrait" &&
            patchedBody.preferences.sound === false);

        const bad = await fetch(`${base}/me`, {
            method: "PATCH",
            headers: {
                Authorization: `Bearer ${access}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({ rating: 9999 })
        });
        check("D4 PATCH refuses a non-settings key",
            bad.status === 400);

    } else {

        check("D2 token issuer shape recognised", false,
            "_signAccessToken did not yield an access token");

    }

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

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
