// ============================================================
// DISPOSABLE DATABASE ISOLATION (CP534S)
// ============================================================
//
// The scratch harness may only ever reach a disposable PostgreSQL
// server that the invoking process names explicitly, and only
// after that server proves its identity. This suite proves the
// refusals WITHOUT a database:
//
//   A. validateDisposableDatabaseConfig - pure, every rejection
//   B. verifyDisposableServerIdentity - a mock client per case
//   C. the real helper, with pg.Client's connect/query/end replaced
//      by recorders, so "nothing connected" and "no CREATE or DROP
//      was sent" are counted rather than assumed
//
// ---- NO DATABASE, BY CONSTRUCTION ----
// Every environment here is an injected object, never
// process.env. Section C replaces pg.Client.prototype.connect
// before any helper call and asserts it was the replacement that
// ran. No pg Pool or Client is constructed with a configuration in
// this file.
//
// Run: node server/tests/DisposableDatabaseIsolationTest.js

import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import pg from "pg";

import {
    DISPOSABLE_OPT_IN,
    IDENTITY_SQL,
    productionConnections,
    validateDisposableDatabaseConfig,
    verifyDisposableServerIdentity
} from "./support/disposableDatabase.js";
import {
    checkCreateDatabasePermission,
    createScratchDatabase,
    dropScratchDatabase,
    migrateScratchDatabase,
    redirectProcessToScratch,
    scratchDatabaseExists,
    scratchPool,
    cleanupScratchDatabase,
    scratchDatabasesPendingCleanup,
    BACKENDS_SQL,
    TERMINATE_SQL,
    TERMINATE_WAIT_MS,
    terminableBackends
} from "./support/scratchDatabase.js";

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? `  -> ${detail}` : ""}`);
    }
}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

// ---- fixtures: none of these name a real server ----

const SECRET = crypto.randomBytes(24).toString("hex");
const PROD_SECRET = crypto.randomBytes(24).toString("hex");

const GOOD = Object.freeze({
    [DISPOSABLE_OPT_IN]: "1",
    TEST_DB_HOST: "127.0.0.1",
    TEST_DB_PORT: "55439",
    TEST_DB_USER: "cp534s_disposable_role",
    TEST_DB_PASSWORD: SECRET,
    TEST_DB_EXPECTED_CLUSTER_NAME: "8ball_disposable_cp534s",
    DB_NAME: "8ball_no_database_selected"
});

const PROD_FILE = Object.freeze({
    DB_HOST: "localhost",
    DB_PORT: "5433",
    DB_USER: "app_role",
    DB_PASSWORD: PROD_SECRET,
    DB_NAME: "pool" + "_platform",
    CENSUS_DB_USER: "census_role"
});

const PRODUCTION = productionConnections({ envFiles: [PROD_FILE] });

const validate = (env, envFiles = [PROD_FILE]) =>
    validateDisposableDatabaseConfig(env, {
        envFiles, production: PRODUCTION
    });

const without = (key) => {
    const env = { ...GOOD };
    delete env[key];
    return env;
};

const refused = (result, pattern) =>
    result.ok === false && result.config === null &&
    result.problems.some((p) => pattern.test(p));

/** No problem text may carry a secret or a connection value. */
const leaks = (problems) =>
    problems.some((p) =>
        p.includes(SECRET) || p.includes(PROD_SECRET) ||
        p.includes(GOOD.TEST_DB_HOST) || p.includes(GOOD.TEST_DB_USER));

// ============================================================
section("A. configuration is refused before any connection");
// ============================================================

for (const value of [undefined, "", "0", "true", "yes", " 1"]) {
    const env = { ...GOOD };
    if (value === undefined) delete env[DISPOSABLE_OPT_IN];
    else env[DISPOSABLE_OPT_IN] = value;
    check(`A1 opt-in ${JSON.stringify(value ?? null)} is refused`,
        refused(validate(env), new RegExp(DISPOSABLE_OPT_IN)));
}

for (const key of ["TEST_DB_HOST", "TEST_DB_PORT", "TEST_DB_USER",
    "TEST_DB_PASSWORD", "TEST_DB_EXPECTED_CLUSTER_NAME"]) {
    check(`A2 missing ${key} is refused`,
        refused(validate(without(key)), new RegExp(`${key} is not set`)));
    check(`A2 blank ${key} is refused`,
        refused(validate({ ...GOOD, [key]: "  " }),
            new RegExp(`${key} is not set`)));
}

check("A3 nothing falls back to DB_* - a full DB_* set with no " +
    "TEST_DB_* is refused",
    (() => {
        const env = {
            [DISPOSABLE_OPT_IN]: "1",
            DB_HOST: "127.0.0.1", DB_PORT: "55439",
            DB_USER: "cp534s_disposable_role", DB_PASSWORD: SECRET
        };
        const r = validate(env);
        return refused(r, /TEST_DB_HOST is not set/) &&
            refused(r, /TEST_DB_PORT is not set/) &&
            refused(r, /TEST_DB_USER is not set/) &&
            refused(r, /TEST_DB_PASSWORD is not set/);
    })());

check("A4 the default PostgreSQL port is refused",
    refused(validate({ ...GOOD, TEST_DB_PORT: "5432" }),
        /PostgreSQL's default/));

for (const port of ["abc", "80", "1023", "70000", "5433.5", "-1"]) {
    check(`A5 TEST_DB_PORT ${JSON.stringify(port)} is refused`,
        refused(validate({ ...GOOD, TEST_DB_PORT: port }),
            /TEST_DB_PORT is not an integer/));
}

for (const role of ["postgres", "POSTGRES"]) {
    check(`A6 the built-in role ${role} is refused`,
        refused(validate({ ...GOOD, TEST_DB_USER: role }),
            /built-in superuser/));
}

for (const name of ["pool" + "_platform", "postgres", "8ball_disposable_",
    "8BALL_DISPOSABLE_X", "disposable_8ball_x"]) {
    check(`A7 cluster name ${JSON.stringify(name)} is refused`,
        refused(validate({ ...GOOD, TEST_DB_EXPECTED_CLUSTER_NAME: name }),
            /8ball_disposable_<suffix>/));
}

check("A8 the application server is refused even spelled " +
    "differently (127.0.0.1 vs localhost, same port)",
    refused(validate({ ...GOOD, TEST_DB_PORT: "5433" }),
        /configured application database server/));

check("A8b an unset DB_PORT in .env means 5432, and 5432 is " +
    "already refused - the port-collision rule cannot be dodged",
    (() => {
        const file = { ...PROD_FILE };
        delete file.DB_PORT;
        const prod = productionConnections({ envFiles: [file] });
        return prod[0].port === null &&
            validateDisposableDatabaseConfig(
                { ...GOOD, TEST_DB_PORT: "5432" },
                { envFiles: [file], production: prod }).ok === false;
    })());

for (const role of ["app_role", "census_role", "APP_ROLE"]) {
    check(`A9 TEST_DB_USER equal to the ${role} role is refused`,
        refused(validate({ ...GOOD, TEST_DB_USER: role }),
            /application or census role/));
}

check("A10 the application password is refused as the test password",
    refused(validate({ ...GOOD, TEST_DB_PASSWORD: PROD_SECRET }),
        /application database password/));

check("A11 .env may not supply the opt-in",
    refused(validate(GOOD, [{ ...PROD_FILE, [DISPOSABLE_OPT_IN]: "1" }]),
        /\.env declares ALLOW_DISPOSABLE_TEST_DATABASE/));

check("A12 .env may not supply the TEST_DB_* connection",
    refused(validate(GOOD, [{ ...PROD_FILE, TEST_DB_HOST: "x" }]),
        /\.env declares TEST_DB_HOST/));

check("A13 an import-time snapshot of DB_* is honoured too",
    (() => {
        const prod = productionConnections({
            snapshot: { DB_HOST: "127.0.0.1", DB_PORT: "55439" }
        });
        return validateDisposableDatabaseConfig(GOOD,
            { production: prod }).ok === false;
    })());

check("A14 a complete, distinct configuration is accepted",
    (() => {
        const r = validate(GOOD);
        return r.ok === true && r.config.port === 55439 &&
            r.config.expectedServerPort === 55439 &&
            r.config.user === GOOD.TEST_DB_USER &&
            Object.isFrozen(r.config);
    })(),
    JSON.stringify(validate(GOOD).problems));

check("A15 TEST_DB_EXPECTED_SERVER_PORT overrides the port the " +
    "server must REPORT (container published elsewhere)",
    validate({ ...GOOD, TEST_DB_EXPECTED_SERVER_PORT: "5432" })
        .config?.expectedServerPort === 5432);

check("A15b and a malformed one is refused",
    refused(validate({ ...GOOD, TEST_DB_EXPECTED_SERVER_PORT: "x" }),
        /TEST_DB_EXPECTED_SERVER_PORT/));

check("A16 every problem is reported at once",
    validate({
        [DISPOSABLE_OPT_IN]: "1", TEST_DB_PORT: "5432",
        TEST_DB_USER: "postgres"
    }).problems.length >= 5);

check("A17 NO refusal text carries a password, host or role value",
    (() => {
        const cases = [
            { ...GOOD, TEST_DB_PASSWORD: PROD_SECRET },
            { ...GOOD, TEST_DB_PORT: "5433" },
            { ...GOOD, TEST_DB_USER: "app_role" },
            without("TEST_DB_PASSWORD"),
            { ...GOOD, TEST_DB_PORT: "5432" }
        ];
        return cases.every((env) => !leaks(validate(env).problems));
    })());

// ============================================================
section("B. the server must prove its identity");
// ============================================================

const CONFIG = validate(GOOD).config;

const IDENTITY = Object.freeze({
    role_name: GOOD.TEST_DB_USER,
    database_name: "postgres",
    server_port: 55439,
    cluster_name: "8ball_disposable_cp534s",
    rolsuper: false,
    rolcreatedb: true,
    databases: ["8ball_integration_1_1", "postgres", "template0",
        "template1"]
});

const FORBIDDEN = ["pool" + "_platform"];

const mockClient = (row, { throws = null, rows = null } = {}) => ({
    sql: [],
    async query(sql) {
        this.sql.push(sql);
        if (throws) throw throws;
        return { rows: rows ?? [row] };
    }
});

const identityOf = async (overrides, config = CONFIG, extra) => {
    const client = mockClient({ ...IDENTITY, ...overrides }, extra);
    const result = await verifyDisposableServerIdentity(client, config,
        { forbiddenDatabaseNames: FORBIDDEN });
    return { ...result, client };
};

{
    const ok = await identityOf({});
    check("B1 the expected identity is accepted",
        ok.ok === true, JSON.stringify(ok.problems));
    check("B1b in exactly one query, the documented one",
        ok.client.sql.length === 1 && ok.client.sql[0] === IDENTITY_SQL);
}

const identityCases = [
    ["B2 another role", { role_name: "app_role" }, /current_user/],
    ["B3 not the maintenance database", { database_name: "x" },
        /current_database/],
    ["B4 another server port", { server_port: 5432 }, /inet_server_port/],
    ["B5 no server port over TCP", { server_port: null },
        /cannot be verified/],
    ["B6 another cluster", { cluster_name: "main" }, /cluster_name/],
    ["B6b an unset cluster_name", { cluster_name: "" }, /cluster_name/],
    ["B7 a superuser role", { rolsuper: true }, /superuser/],
    ["B7b rolsuper unreadable", { rolsuper: null }, /superuser/],
    ["B8 a role without CREATEDB", { rolcreatedb: false }, /CREATEDB/],
    ["B9 the production database is on this server",
        { databases: ["pool" + "_platform", "postgres"] },
        /configured production database/],
    ["B9b ...in any letter case",
        { databases: ["POOL" + "_PLATFORM", "postgres"] },
        /configured production database/],
    ["B10 any other database is on this server",
        { databases: ["acme_crm", "postgres"] },
        /neither system nor 8ball_integration_/],
    ["B11 the database list is unavailable", { databases: null },
        /could not be established/]
];

for (const [name, overrides, pattern] of identityCases) {
    const r = await identityOf(overrides);
    check(`${name} is refused`,
        r.ok === false && r.problems.some((p) => pattern.test(p)),
        JSON.stringify(r.problems));
}

{
    const r = await identityOf({}, CONFIG,
        { throws: Object.assign(new Error("boom"), { code: "42501" }) });
    check("B12 a failing identity query is refused, not passed",
        r.ok === false && /could not be established \(42501\)/
            .test(r.problems[0]));
}

{
    const r = await identityOf({}, CONFIG, { rows: [] });
    check("B13 no identity row is refused, not passed",
        r.ok === false && /could not be established/.test(r.problems[0]));
}

{
    const socket = { ...CONFIG, host: "/var/run/postgresql" };
    const r = await identityOf({ server_port: null }, socket);
    check("B14 a Unix-socket connection may omit the server port",
        r.ok === true, JSON.stringify(r.problems));
}

{
    const config = validate({
        ...GOOD, TEST_DB_EXPECTED_SERVER_PORT: "5432"
    }).config;
    const r = await identityOf({ server_port: 5432 }, config);
    check("B15 a container reporting its inner port passes when " +
        "TEST_DB_EXPECTED_SERVER_PORT says so",
        r.ok === true, JSON.stringify(r.problems));
}

// ============================================================
section("C. the helper fails closed before connecting or DDL");
// ============================================================

const proto = pg.Client.prototype;
const original = {
    connect: proto.connect, query: proto.query, end: proto.end
};

const record = { connects: 0, ends: 0, sql: [], terminated: [] };
let identityRow = IDENTITY;
// CP547: when set, the identity query itself fails with this error.
let identityError = null;
// CP556: mutable mock catalog OID for same-name replacement tests.
let databaseOid = "16384";
let replaceOidAtDrop = false;
// CP534V: whether the mock still lists the database after DROP.
let survivesDrop = false;
// CP534X.16: the backend inventory the mock server reports for the
// database being dropped, and what a termination does: "ends" the
// session, leaves it "lingering", or is "denied" outright.
let backends = [];
let terminateMode = "ends";

proto.connect = async function recordedConnect() {
    record.connects += 1;
};
proto.query = async function recordedQuery(sql, params) {
    const text = typeof sql === "string" ? sql : String(sql?.text);
    record.sql.push(text);
    if (text === IDENTITY_SQL) {
        if (identityError) throw identityError;
        return { rows: [identityRow] };
    }
    // CP44W-R11T: a created database has one valid OID (CP44W-R11Q treats
    // no row as OWNED_UNVERIFIED and refuses), and a verified-owned drop
    // lists and terminates sessions by that OID (CP44W-R11S).
    if (/SELECT oid::text AS oid FROM pg_database WHERE datname/.test(text)) {
        return { rows: [{ oid: databaseOid }] };
    }
    if (/FROM pg_stat_activity WHERE datid = \$1::oid/.test(text)) {
        return { rows: backends.map((b) => ({ ...b, datid: String(params[0]) })) };
    }
    if (/pg_terminate_backend\(pid, \$3::bigint\)/.test(text)) {
        const [pid, , waitMs] = params;
        const b = backends.find((x) => x.pid === pid);
        if (!b || b.backend_type !== "client backend" || b.own_role !== true) return { rows: [] };
        record.terminated.push({ pid, waitMs });
        if (terminateMode === "denied") {
            const error = new Error("permission denied to terminate process");
            error.code = "42501";
            throw error;
        }
        // CP44W-R11U-AN: the owned termination names the session it acted
        // on; "vanishes" ends the session but confirms nothing (no row).
        if (terminateMode === "vanishes") {
            backends = backends.filter((x) => x.pid !== pid);
            return { rows: [] };
        }
        if (terminateMode === "ends") {
            backends = backends.filter((x) => x.pid !== pid);
            return { rows: [{ pid, datid: String(params[1]), terminated: true }] };
        }
        return { rows: [{ pid, datid: String(params[1]), terminated: false }] };
    }
    if (text === BACKENDS_SQL) return { rows: backends.map((b) => ({ ...b })) };
    if (text === TERMINATE_SQL) {
        const [pid, waitMs] = params;
        record.terminated.push({ pid, waitMs });
        if (terminateMode === "denied") {
            const error = new Error("permission denied to terminate process");
            error.code = "42501";
            throw error;
        }
        if (terminateMode === "ends") {
            backends = backends.filter((b) => b.pid !== pid);
            return { rows: [{ terminated: true }] };
        }
        return { rows: [{ terminated: false }] };
    }
    if (/^DROP DATABASE/.test(text)) {
        record.dropSawBackends = backends.map((b) => b.pid);
        // CP556 characterization hook: simulate a same-name replacement
        // immediately as the name-based DROP statement is dispatched.
        if (replaceOidAtDrop) {
            databaseOid = "99999";
            replaceOidAtDrop = false;
        }
    }
    if (/SELECT 1 FROM pg_database WHERE datname/.test(text)) {
        return { rows: survivesDrop ? [{ present: 1 }] : [] };
    }
    if (/rolcreatedb,\s*rolsuper/.test(text)) {
        return { rows: [{ usr: identityRow.role_name,
            rolcreatedb: identityRow.rolcreatedb,
            rolsuper: identityRow.rolsuper }] };
    }
    return { rows: [] };
};
proto.end = async function recordedEnd() { record.ends += 1; };

const reset = () => {
    record.connects = 0; record.ends = 0; record.sql = [];
    record.terminated = [];
    record.dropSawBackends = undefined;
};
const ddl = () => record.sql.filter((s) =>
    /CREATE DATABASE|DROP DATABASE|pg_terminate_backend/.test(s));
// CP534V.2: DROP statements actually sent - not final state, not logs.
const drops = () => record.sql.filter((s) => /DROP DATABASE/.test(s)).length;
const DROPPED_LINE = /CLEANUP: scratch database dropped/;

const NAME = "8ball_integration_1_534";
const DISPOSABLE_REFUSAL = /^DISPOSABLE DATABASE REFUSED/;

const rejects = async (fn) => {
    try {
        await fn();
        return null;
    } catch (error) {
        return error.message;
    }
};

try {

    const unconfigured = { DB_NAME: "8ball_no_database_selected" };

    reset();
    const permission = await checkCreateDatabasePermission(unconfigured);
    check("C1 no opt-in: the permission probe reports not-ok, so " +
        "suites skip",
        permission.ok === false &&
            DISPOSABLE_REFUSAL.test(permission.reason));
    check("C1b ...and opened no connection", record.connects === 0);

    for (const [label, call] of [
        ["createScratchDatabase", () => createScratchDatabase(NAME, unconfigured)],
        ["dropScratchDatabase", () => dropScratchDatabase(NAME, unconfigured)],
        ["scratchDatabaseExists", () => scratchDatabaseExists(NAME, unconfigured)],
        ["scratchPool", () => scratchPool(NAME, unconfigured)],
        ["migrateScratchDatabase", () => migrateScratchDatabase(NAME, unconfigured)]
    ]) {
        reset();
        const message = await rejects(call);
        check(`C2 no opt-in: ${label} refuses before connecting`,
            DISPOSABLE_REFUSAL.test(message ?? "") &&
                record.connects === 0,
            message ?? "did not throw");
    }

    {
        const env = { ...unconfigured, DB_HOST: "db.example" };
        const message = await rejects(() =>
            redirectProcessToScratch(NAME, env));
        check("C3 no opt-in: redirect refuses and moves nothing",
            DISPOSABLE_REFUSAL.test(message ?? "") &&
                env.DB_NAME === "8ball_no_database_selected" &&
                env.DB_HOST === "db.example");
    }

    {
        reset();
        const r = await checkCreateDatabasePermission(
            { ...GOOD, TEST_DB_PORT: "5432" });
        check("C4 a prohibited default port is refused before " +
            "connecting", r.ok === false && record.connects === 0);
    }

    // ---- configured, but the server is the wrong one ----

    for (const [label, overrides] of [
        ["another cluster", { cluster_name: "main" }],
        ["the production database present",
            { databases: ["pool" + "_platform", "postgres"] }],
        ["a superuser", { rolsuper: true }]
    ]) {

        identityRow = { ...IDENTITY, ...overrides };

        reset();
        const permissionMessage =
            await checkCreateDatabasePermission(GOOD);
        check(`C5 ${label}: the permission probe reports not-ok`,
            permissionMessage.ok === false &&
                DISPOSABLE_REFUSAL.test(permissionMessage.reason));

        reset();
        const created = await rejects(() =>
            createScratchDatabase(NAME, GOOD));
        check(`C6 ${label}: CREATE DATABASE is never sent`,
            DISPOSABLE_REFUSAL.test(created ?? "") &&
                record.connects === 1 && ddl().length === 0,
            JSON.stringify(ddl()));

        reset();
        const dropped = await rejects(() =>
            dropScratchDatabase(NAME, GOOD));
        check(`C7 ${label}: no backend is terminated and no DROP is sent`,
            DISPOSABLE_REFUSAL.test(dropped ?? "") &&
                ddl().length === 0,
            JSON.stringify(ddl()));

    }

    // ---- CP547: scratchDatabaseExists verifies the server first ----

    const EXISTS_SQL = /SELECT 1 FROM pg_database WHERE datname/;
    const existenceQueries = () =>
        record.sql.filter((s) => EXISTS_SQL.test(s)).length;

    {
        identityRow = IDENTITY;
        survivesDrop = true;
        reset();
        let answer = null;
        const message = await rejects(async () => {
            answer = await scratchDatabaseExists(NAME, GOOD);
        });
        check("CP547-1 a valid disposable identity permits the existence " +
            "query: identity first, then exactly one pg_database query, " +
            "answered true, the client closed once",
            message === null && answer === true &&
                record.connects === 1 &&
                record.sql[0] === IDENTITY_SQL &&
                existenceQueries() === 1 && record.ends === 1,
            message ?? JSON.stringify(record.sql));

        survivesDrop = false;
        reset();
        answer = null;
        await scratchDatabaseExists(NAME, GOOD).then((v) => { answer = v; });
        check("CP547-1b ...and an absent database is answered false, the " +
            "return value unchanged",
            answer === false && existenceQueries() === 1 &&
                record.ends === 1);
    }

    for (const [label, overrides] of [
        ["another cluster", { cluster_name: "main" }],
        ["the production database present",
            { databases: ["pool" + "_platform", "postgres"] }],
        ["a superuser", { rolsuper: true }],
        ["another server port", { server_port: 5432 }]
    ]) {
        identityRow = { ...IDENTITY, ...overrides };
        survivesDrop = true;
        reset();
        const message = await rejects(() => scratchDatabaseExists(NAME, GOOD));
        check(`CP547-2 ${label}: scratchDatabaseExists refuses and never ` +
            "queries pg_database; the client is still closed",
            DISPOSABLE_REFUSAL.test(message ?? "") &&
                record.connects === 1 &&
                record.sql.length === 1 && record.sql[0] === IDENTITY_SQL &&
                existenceQueries() === 0 && record.ends === 1 &&
                !(message ?? "").includes(SECRET),
            message ?? "did not throw");
    }
    identityRow = IDENTITY;
    survivesDrop = false;

    {
        identityError = Object.assign(new Error("permission denied"),
            { code: "42501" });
        reset();
        const message = await rejects(() => scratchDatabaseExists(NAME, GOOD));
        check("CP547-3 an identity query that FAILS prevents the existence " +
            "query - it is not treated as a pass - and the client is closed",
            message !== null && existenceQueries() === 0 &&
                record.sql.length === 1 && record.sql[0] === IDENTITY_SQL &&
                record.ends === 1,
            message ?? "did not throw");
        identityError = null;
    }

    {
        const original = proto.connect;
        proto.connect = async function failingConnect() {
            record.connects += 1;
            throw Object.assign(new Error("connect refused"),
                { code: "ECONNREFUSED" });
        };
        reset();
        try {
            const message = await rejects(() =>
                scratchDatabaseExists(NAME, GOOD));
            check("CP547-4 a connection that fails sends no query and still " +
                "closes the client",
                message !== null && record.sql.length === 0 &&
                    record.ends === 1,
                message ?? "did not throw");
        } finally {
            proto.connect = original;
        }
    }

    {
        reset();
        const message = await rejects(() =>
            scratchDatabaseExists(NAME, { DB_NAME: "8ball_no_database_selected" }));
        check("CP547-5 an unconfigured environment still refuses before " +
            "any client exists: no connect, no query, nothing to close",
            DISPOSABLE_REFUSAL.test(message ?? "") &&
                record.connects === 0 && record.sql.length === 0 &&
                record.ends === 0,
            message ?? "did not throw");
    }

    // ---- the expected server: the helper proceeds ----

    identityRow = IDENTITY;

    reset();
    const accepted = await checkCreateDatabasePermission(GOOD);
    check("C8 the expected server is accepted",
        accepted.ok === true, accepted.reason ?? "");

    reset();
    await createScratchDatabase(NAME, GOOD);
    check("C9 and only then is CREATE DATABASE sent, after the " +
        "identity query",
        record.sql[0] === IDENTITY_SQL &&
            ddl().length === 1 &&
            ddl()[0] === `CREATE DATABASE "${NAME}"`);

    // ---- CP534V: registration and verified drops ----

    check("C9b the created database is registered for cleanup " +
        "the moment CREATE succeeds",
        scratchDatabasesPendingCleanup().includes(NAME));

    {
        // ---- CP556: same-name replacement protection and residual race ----

        {
            const N = "8ball_integration_55601_2026111301";
            await createScratchDatabase(N, GOOD);

            // The database name now resolves to a different OID.
            databaseOid = "99999";
            reset();
            const lines = [];
            const refused = await cleanupScratchDatabase(
                N, { env: GOOD, log: (l) => lines.push(l) });

            check("CP556-A replacement detected before cleanup: refuses and sends NO DROP",
                refused.dropped === false &&
                    drops() === 0 &&
                    scratchDatabasesPendingCleanup().includes(N) &&
                    lines.some((l) => /CLEANUP: FAILED/.test(l)),
                JSON.stringify({ dropped: refused.dropped, drops: drops(), lines }));

            // Restore the original mock OID and prove a later retry can clean up.
            databaseOid = "16384";
            reset();
            const retry = await cleanupScratchDatabase(N, {
                env: GOOD, log: () => {}
            });
            check("CP556-A2 verified original OID can be cleaned up on retry",
                retry.dropped === true && drops() === 1 &&
                    !scratchDatabasesPendingCleanup().includes(N));
        }

        {
            const N = "8ball_integration_55602_2026111302";
            await createScratchDatabase(N, GOOD);

            reset();
            replaceOidAtDrop = true;
            const lines = [];
            const result = await cleanupScratchDatabase(
                N, { env: GOOD, log: (l) => lines.push(l) });

            check("CP556-B KNOWN RESIDUAL: name-based DROP is still dispatched if OID changes at its boundary",
                result.dropped === true &&
                    drops() === 1 &&
                    databaseOid === "99999",
                "This is a characterization of the documented race, NOT a safety pass. " +
                    JSON.stringify({ dropped: result.dropped, drops: drops(), databaseOid }));

            // Keep subsequent existing tests on their normal mock catalog state.
            databaseOid = "16384";
            replaceOidAtDrop = false;
        }

        // ---- existing verified-drop tests continue below ----

        survivesDrop = true;
        reset();
        const message = await rejects(() => dropScratchDatabase(NAME, GOOD));
        check("C9c a DROP that leaves the database in place is a " +
            "FAILURE, not a success",
            /CLEANUP FAILED: .* still exists/.test(message ?? "") &&
                scratchDatabasesPendingCleanup().includes(NAME),
            message ?? "did not throw");

        const lines = [];
        const reported = await cleanupScratchDatabase(NAME,
            { env: GOOD, log: (l) => lines.push(l) });
        check("C9d cleanupScratchDatabase reports that failure, never " +
            "\"dropped\", and does not throw",
            reported.dropped === false &&
                lines.some((l) => /CLEANUP: FAILED/.test(l)) &&
                !lines.some((l) => /dropped/.test(l)));
        survivesDrop = false;
    }

    {
        reset();
        const lines = [];
        const reported = await cleanupScratchDatabase(NAME,
            { env: GOOD, log: (l) => lines.push(l) });
        check("C9e a verified drop is reported as dropped and " +
            "unregisters the database",
            reported.dropped === true &&
                lines.some((l) => DROPPED_LINE.test(l)) &&
                !scratchDatabasesPendingCleanup().includes(NAME));
        check("C9e2 ...with exactly ONE connection and ONE DROP DATABASE",
            record.connects === 1 && drops() === 1 &&
                lines.filter((l) => DROPPED_LINE.test(l)).length === 1,
            JSON.stringify({ connects: record.connects, drops: drops() }));
    }

    // ---- CP534V.1: at most one drop per database ----

    {
        reset();
        const lines = [];
        const again = await cleanupScratchDatabase(NAME,
            { env: GOOD, log: (l) => lines.push(l) });
        check("C9f a second cleanup after a verified drop is a no-op: " +
            "no connection, no DROP, no second \"dropped\"",
            again.dropped === true && again.repeated === true &&
                record.connects === 0 && ddl().length === 0 &&
                lines.length === 0);
    }

    {
        const NAME2 = "8ball_integration_2_534";
        await createScratchDatabase(NAME2, GOOD);
        reset();
        const lines = [];
        const [a, b] = await Promise.all([
            cleanupScratchDatabase(NAME2, { env: GOOD, log: (l) => lines.push(l) }),
            cleanupScratchDatabase(NAME2, { env: GOOD, log: (l) => lines.push(l) })
        ]);
        check("C9g two concurrent cleanups share ONE drop and ONE report",
            a.dropped && b.dropped &&
                drops() === 1 && record.connects === 1 &&
                lines.filter((l) => /dropped/.test(l)).length === 1 &&
                [a, b].filter((r) => r.repeated).length === 1,
            JSON.stringify({ ddl: ddl(), lines }));
    }

    {
        const NAME3 = "8ball_integration_3_534";
        await createScratchDatabase(NAME3, GOOD);
        survivesDrop = true;
        reset();
        const firstLines = [];
        let first;
        try {
            first = await cleanupScratchDatabase(NAME3,
                { env: GOOD, log: (l) => firstLines.push(l) });
        } finally {
            survivesDrop = false;
        }
        const firstDrops = drops();
        const pendingAfterFailure =
            scratchDatabasesPendingCleanup().includes(NAME3);
        reset();
        const second = await cleanupScratchDatabase(NAME3,
            { env: GOOD, log: () => {} });
        check("C9h a FAILED cleanup is not remembered as done - a retry " +
            "may drop it, and only then is it unregistered",
            first.dropped === false && second.dropped === true &&
                second.repeated !== true &&
                !scratchDatabasesPendingCleanup().includes(NAME3));
        check("C9h2 the failed attempt sent ONE DROP, reported FAILED and " +
            "never \"dropped\", kept the database registered, and the " +
            "retry really connected and sent ONE DROP of its own",
            firstDrops === 1 && first.error instanceof Error &&
                firstLines.some((l) => /CLEANUP: FAILED/.test(l)) &&
                !firstLines.some((l) => DROPPED_LINE.test(l)) &&
                pendingAfterFailure && record.connects === 1 && drops() === 1,
            JSON.stringify({ firstDrops, pendingAfterFailure,
                connects: record.connects, drops: drops() }));
    }

    // ---- CP534V.2: the contract BITES on a broken helper ----
    //
    // The same probe runs against the real helper and against copies
    // with one defect each. Every copy imports the same pg (so the
    // recorders above see it) and the same disposableDatabase.js, and
    // keeps the real REPO_ROOT, so only the planted line differs. No
    // copy creates a database, so none registers anything for the
    // exit net.

    const cleanupContract = async (helper, pid) => {
        const n = (k) => `8ball_integration_${pid}_${k}`;
        const run = async (name) => {
            const lines = [];
            const r = await helper.cleanupScratchDatabase(name,
                { env: GOOD, log: (l) => lines.push(l) });
            return { r, lines };
        };
        const reported = (lines) =>
            lines.filter((l) => DROPPED_LINE.test(l)).length;
        const out = {};

        reset();
        const one = await run(n(1));
        out.single = one.r.dropped === true && record.connects === 1 &&
            drops() === 1 && reported(one.lines) === 1;

        reset();
        const again = await run(n(1));
        out.repeat = again.r.dropped === true && again.r.repeated === true &&
            record.connects === 0 && drops() === 0 && again.lines.length === 0;

        reset();
        const both = await Promise.all([run(n(2)), run(n(2))]);
        out.concurrent = both.every((b) => b.r.dropped === true) &&
            record.connects === 1 && drops() === 1 &&
            both.reduce((sum, b) => sum + reported(b.lines), 0) === 1;

        survivesDrop = true;
        reset();
        let bad;
        try {
            bad = await run(n(3));
        } finally {
            survivesDrop = false;
        }
        const badDrops = drops();
        reset();
        const retry = await run(n(3));
        out.retry = bad.r.dropped === false && badDrops === 1 &&
            reported(bad.lines) === 0 && retry.r.dropped === true &&
            retry.r.repeated !== true && record.connects === 1 &&
            drops() === 1;

        return out;
    };

    const helperUrl = new URL("./support/scratchDatabase.js", import.meta.url);
    const helperSource = fs.readFileSync(helperUrl, "utf8");
    const supportDir = path.dirname(fileURLToPath(helperUrl));
    const pgUrl = pathToFileURL(
        createRequire(import.meta.url).resolve("pg")).href;

    const MUTANTS = [
        ["a second DROP outside the stored attempt", "single",
            "    CLEANUP_IN_FLIGHT.set(name, attempt);\n",
            "    CLEANUP_IN_FLIGHT.set(name, attempt);\n" +
            // Split so F1's swallowed-drop scan does not read the
            // planted line as this suite's own code.
            "    await dropScratchDatabase(name, env)" +
            ".catch(() => {});\n"],
        ["concurrent callers not sharing the attempt", "concurrent",
            "if (CLEANUP_IN_FLIGHT.has(name)) {", "if (false) {"],
        ["a verified drop not remembered", "repeat",
            "if (VERIFIED_DROPPED.has(name)) {", "if (false) {"],
        ["a FAILED attempt cached as done", "retry",
            "return { dropped: false, error };",
            "VERIFIED_DROPPED.add(name); return { dropped: false, error };"]
    ];

    const real = await cleanupContract(
        { cleanupScratchDatabase }, 20534);
    check("C9i the real helper keeps every cleanup contract: one DROP, " +
        "no repeat, one shared concurrent attempt, retry after failure",
        Object.values(real).length === 4 &&
            Object.values(real).every(Boolean), JSON.stringify(real));

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cp534v2-"));

    try {
        let i = 0;
        for (const [label, property, from, to] of MUTANTS) {
            i += 1;
            const planted = helperSource
                .replace('from "pg";', `from ${JSON.stringify(pgUrl)};`)
                .replace('from "./disposableDatabase.js";',
                    `from ${JSON.stringify(pathToFileURL(
                        path.join(supportDir, "disposableDatabase.js")).href)};`)
                .replace("path.dirname(fileURLToPath(import.meta.url))",
                    JSON.stringify(supportDir));
            const mutated = planted.replace(from, to);
            const file = path.join(tmp, `mutant${i}.js`);
            fs.writeFileSync(file, mutated);
            const mutant = await import(pathToFileURL(file).href);
            const result = await cleanupContract(mutant, 30534 + i);
            check(`C9j${i} the contract BITES on ${label}`,
                mutated !== planted && planted !== helperSource &&
                    result[property] === false,
                JSON.stringify(result));
        }
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }

    check("C9k the helper has exactly one dropScratchDatabase call " +
        "inside cleanupScratchDatabase, and withScratchDatabase cleans " +
        "up only through it",
        (() => {
            const start = helperSource.indexOf(
                "export async function cleanupScratchDatabase(");
            const end = helperSource.indexOf("\n}\n", start);
            const body = helperSource.slice(start, end);
            const w = helperSource.slice(helperSource.indexOf(
                "export async function withScratchDatabase("));
            return start > 0 &&
                (body.match(/dropScratchDatabase\(/g) || []).length === 1 &&
                /finally \{[\s\S]*await cleanupScratchDatabase\(name, \{ env \}\);/
                    .test(w) && !/dropScratchDatabase\(/.test(w);
        })());

    // ---- CP534X.16: which backends a drop may terminate ----
    //
    // The inventory is planted, so nothing here depends on an
    // autovacuum worker happening to start. AUTOVAC is exactly what
    // the test role saw on PostgreSQL 18.4 (datname set, backend_type
    // and usesysid NULL); AUTOVAC_SEEN is the same worker as a role
    // with pg_read_all_stats would see it.
    {
        const AUTOVAC = { pid: 4856, backend_type: null, own_role: null };
        const AUTOVAC_SEEN = { pid: 4857, backend_type: "autovacuum worker", own_role: null };
        const OWN = { pid: 7001, backend_type: "client backend", own_role: true };
        const OWN_2 = { pid: 7004, backend_type: "client backend", own_role: true };
        const OTHER_ROLE = { pid: 7002, backend_type: "client backend", own_role: false };
        const OWN_WORKER = { pid: 7003, backend_type: "parallel worker", own_role: true };
        const WORKERS = [AUTOVAC.pid, AUTOVAC_SEEN.pid];

        const restore = () => { backends = []; terminateMode = "ends"; survivesDrop = false; };
        const terminatedPids = () => record.terminated.map((t) => t.pid);
        const at = (re) => record.sql.findIndex((s) => re.test(s));
        const lastAt = (re) => record.sql.map((s) => re.test(s)).lastIndexOf(true);

        check("C14 only this role's own client sessions are terminable - " +
            "never an autovacuum worker, another role, or a background worker",
            JSON.stringify(terminableBackends(
                [AUTOVAC, AUTOVAC_SEEN, OWN, OTHER_ROLE, OWN_WORKER, OWN_2])) ===
                JSON.stringify([OWN.pid, OWN_2.pid]) &&
                terminableBackends([]).length === 0 &&
                terminableBackends(undefined).length === 0);

        // The CP534X.15 failure: only an autovacuum worker on the database.
        try {
            const N = "8ball_integration_16_1";
            await createScratchDatabase(N, GOOD);
            backends = [AUTOVAC, AUTOVAC_SEEN];
            reset();
            const lines = [];
            const r = await cleanupScratchDatabase(N,
                { env: GOOD, log: (l) => lines.push(l) });
            check("C15 an autovacuum worker on the database is NEVER sent a " +
                "termination, and the drop proceeds and is verified",
                r.dropped === true && record.terminated.length === 0 &&
                    drops() === 1 && lines.filter((l) => DROPPED_LINE.test(l)).length === 1 &&
                    !scratchDatabasesPendingCleanup().includes(N),
                JSON.stringify({ terminated: record.terminated, drops: drops(), lines }));
        } finally { restore(); }

        // Eligible sessions beside the worker.
        try {
            const N = "8ball_integration_16_2";
            await createScratchDatabase(N, GOOD);
            backends = [AUTOVAC, OWN, OTHER_ROLE, OWN_WORKER, OWN_2];
            reset();
            const r = await cleanupScratchDatabase(N, { env: GOOD, log: () => {} });
            check("C16 own client sessions are terminated - each exactly once, " +
                "with the wait - and nothing else is",
                r.dropped === true &&
                    JSON.stringify(terminatedPids()) === JSON.stringify([OWN.pid, OWN_2.pid]) &&
                    record.terminated.every((t) => t.waitMs === TERMINATE_WAIT_MS) &&
                    !terminatedPids().some((p) => WORKERS.includes(p) ||
                        p === OTHER_ROLE.pid || p === OWN_WORKER.pid),
                JSON.stringify(record.terminated));
            check("C16b the DROP is sent only after the inventory was read " +
                "AGAIN and no own client session was left on it",
                at(/pg_terminate_backend/) > at(/FROM pg_stat_activity/) &&
                    lastAt(/FROM pg_stat_activity/) > lastAt(/pg_terminate_backend/) &&
                    at(/^DROP DATABASE/) > lastAt(/FROM pg_stat_activity/) &&
                    Array.isArray(record.dropSawBackends) &&
                    !record.dropSawBackends.includes(OWN.pid) &&
                    !record.dropSawBackends.includes(OWN_2.pid),
                JSON.stringify({ sql: record.sql.map((s) => s.slice(0, 30)),
                    dropSaw: record.dropSawBackends }));
        } finally { restore(); }

        // A session that does not end within the wait.
        try {
            const N = "8ball_integration_16_3";
            await createScratchDatabase(N, GOOD);
            backends = [AUTOVAC, OWN];
            terminateMode = "lingers";
            reset();
            const message = await rejects(() => dropScratchDatabase(N, GOOD));
            check("C17 an own session that does not end is a FAILURE: no " +
                "DROP is sent, and the database stays registered",
                /CLEANUP FAILED: 1 client session\(s\) on .* did not end/.test(message ?? "") &&
                    drops() === 0 && !terminatedPids().includes(AUTOVAC.pid) &&
                    scratchDatabasesPendingCleanup().includes(N),
                message ?? "did not throw");
            reset();
            const lines = [];
            const r = await cleanupScratchDatabase(N,
                { env: GOOD, log: (l) => lines.push(l) });
            check("C17b ...and cleanup reports it, never \"dropped\"",
                r.dropped === false && drops() === 0 &&
                    lines.some((l) => /CLEANUP: FAILED/.test(l)) &&
                    !lines.some((l) => DROPPED_LINE.test(l)));
            restore();
            await cleanupScratchDatabase(N, { env: GOOD, log: () => {} });
        } finally { restore(); }

        // CP44W-R11U-AN: a termination that returns NO row confirmed
        // nothing - even when the session is gone by the time the
        // inventory could be read again, the drop must not proceed.
        try {
            const N = "8ball_integration_16_33";
            await createScratchDatabase(N, GOOD);
            backends = [OWN];
            terminateMode = "vanishes";
            reset();
            const message = await rejects(() => dropScratchDatabase(N, GOOD));
            check("C17c a termination that returns no row is a FAILURE even " +
                "if the session is gone afterwards: no DROP, still registered",
                /CLEANUP FAILED: terminating session 7001 on .* returned no row/.test(message ?? "") &&
                    drops() === 0 && scratchDatabasesPendingCleanup().includes(N),
                message ?? "did not throw");
            restore();
            await cleanupScratchDatabase(N, { env: GOOD, log: () => {} });
        } finally { restore(); }

        // A termination the server refuses.
        try {
            const N = "8ball_integration_16_4";
            await createScratchDatabase(N, GOOD);
            backends = [OWN];
            terminateMode = "denied";
            reset();
            const lines = [];
            const r = await cleanupScratchDatabase(N,
                { env: GOOD, log: (l) => lines.push(l) });
            check("C18 a FAILED termination fails closed: no DROP, reported, " +
                "not dropped, still registered",
                r.dropped === false && drops() === 0 &&
                    /permission denied to terminate/.test(String(r.error && r.error.message)) &&
                    lines.some((l) => /CLEANUP: FAILED/.test(l)) &&
                    !lines.some((l) => DROPPED_LINE.test(l)) &&
                    scratchDatabasesPendingCleanup().includes(N));
            restore();
            await cleanupScratchDatabase(N, { env: GOOD, log: () => {} });
        } finally { restore(); }

        // The wrong server, with sessions on the database.
        try {
            identityRow = { ...IDENTITY, cluster_name: "main" };
            backends = [AUTOVAC, OWN];
            reset();
            const message = await rejects(() =>
                dropScratchDatabase("8ball_integration_16_5", GOOD));
            check("C19 an identity mismatch with sessions present: the " +
                "inventory is never read, nothing is terminated, no DROP",
                DISPOSABLE_REFUSAL.test(message ?? "") &&
                    record.sql.length === 1 && record.sql[0] === IDENTITY_SQL &&
                    record.terminated.length === 0 && drops() === 0,
                JSON.stringify(record.sql.map((s) => s.slice(0, 30))));
        } finally { identityRow = IDENTITY; restore(); }

        // Unsafe names, with sessions present.
        try {
            backends = [OWN];
            const results = [];
            for (const unsafe of ["pool" + "_platform", "postgres",
                "8ball_integration_x", "8ball_integration_1_1\"; DROP"]) {
                reset();
                const message = await rejects(() => dropScratchDatabase(unsafe, GOOD));
                results.push(/SCRATCH DATABASE REFUSED/.test(message ?? "") &&
                    record.connects === 0 && record.terminated.length === 0 &&
                    drops() === 0);
            }
            check("C20 an unsafe name is refused before connecting - nothing " +
                "terminated, no DROP", results.every(Boolean), JSON.stringify(results));
        } finally { restore(); }

        // An unverified drop with the worker present.
        try {
            const N = "8ball_integration_16_6";
            await createScratchDatabase(N, GOOD);
            backends = [AUTOVAC];
            survivesDrop = true;
            reset();
            const lines = [];
            const r = await cleanupScratchDatabase(N,
                { env: GOOD, log: (l) => lines.push(l) });
            check("C21 a DROP that does not verifiably remove the database is " +
                "never reported as dropped",
                r.dropped === false && drops() === 1 &&
                    !lines.some((l) => DROPPED_LINE.test(l)) &&
                    scratchDatabasesPendingCleanup().includes(N));
            restore();
            await cleanupScratchDatabase(N, { env: GOOD, log: () => {} });
        } finally { restore(); }

        // Single flight, with an inventory to act on.
        try {
            const N = "8ball_integration_16_7";
            await createScratchDatabase(N, GOOD);
            backends = [AUTOVAC, OWN];
            reset();
            const lines = [];
            const [a, b] = await Promise.all([
                cleanupScratchDatabase(N, { env: GOOD, log: (l) => lines.push(l) }),
                cleanupScratchDatabase(N, { env: GOOD, log: (l) => lines.push(l) })
            ]);
            const sharedOk = a.dropped && b.dropped && record.connects === 1 &&
                drops() === 1 && JSON.stringify(terminatedPids()) === JSON.stringify([OWN.pid]) &&
                lines.filter((l) => DROPPED_LINE.test(l)).length === 1;
            reset();
            const again = await cleanupScratchDatabase(N, { env: GOOD, log: () => {} });
            check("C22 single-flight cleanup is intact: concurrent callers " +
                "share ONE connection, ONE termination, ONE DROP, ONE report - " +
                "and a later call is a no-op",
                sharedOk && again.repeated === true && record.connects === 0 &&
                    record.terminated.length === 0 && drops() === 0);
        } finally { restore(); }

        // The checks BITE on the pre-fix selection and on a missing gate.
        const tmp16 = fs.mkdtempSync(path.join(os.tmpdir(), "cp534x16-"));
        try {
            const planted = helperSource
                .replace('from "pg";', `from ${JSON.stringify(pgUrl)};`)
                .replace('from "./disposableDatabase.js";',
                    `from ${JSON.stringify(pathToFileURL(
                        path.join(supportDir, "disposableDatabase.js")).href)};`)
                .replace("path.dirname(fileURLToPath(import.meta.url))",
                    JSON.stringify(supportDir));
            const load = async (label, from, to) => {
                // CP44W-R11T: EVERY occurrence - since CP44W-R11S there is one
                // lingering gate per drop path, and replacing only the first
                // would leave the path these names take (UNOWNED) gated.
                const mutated = planted.split(from).join(to);
                const file = path.join(tmp16, `${label}.js`);
                fs.writeFileSync(file, mutated);
                return { changed: mutated !== planted,
                    mod: await import(pathToFileURL(file).href) };
            };

            const blanket = await load("blanket",
                '.filter((row) => row.backend_type === "client backend" &&\n' +
                "            row.own_role === true)", ".filter(() => true)");
            backends = [AUTOVAC, OWN];
            reset();
            await blanket.mod.cleanupScratchDatabase("8ball_integration_16_8",
                { env: GOOD, log: () => {} });
            const blanketHitWorker = terminatedPids().includes(AUTOVAC.pid);
            restore();

            const ungated = await load("ungated",
                "if (lingering.length > 0) {", "if (false) {");
            backends = [OWN];
            terminateMode = "lingers";
            reset();
            await ungated.mod.cleanupScratchDatabase("8ball_integration_16_9",
                { env: GOOD, log: () => {} });
            const ungatedDropped = drops() === 1 && record.dropSawBackends.includes(OWN.pid);
            restore();

            check("C23 and these checks BITE: the pre-fix blanket selection " +
                "terminates the autovacuum worker, and without the gate a DROP " +
                "is sent while an own session is still on the database",
                planted !== helperSource && blanket.changed && ungated.changed &&
                    blanketHitWorker && ungatedDropped,
                JSON.stringify({ blanketHitWorker, ungatedDropped }));
        } finally {
            restore();
            fs.rmSync(tmp16, { recursive: true, force: true });
        }
    }

    {
        const env = { ...GOOD };
        redirectProcessToScratch(NAME, env);
        check("C10 redirect moves the WHOLE connection to the " +
            "disposable server, not only DB_NAME",
            env.DB_NAME === NAME && env.DB_HOST === GOOD.TEST_DB_HOST &&
                env.DB_PORT === GOOD.TEST_DB_PORT &&
                env.DB_USER === GOOD.TEST_DB_USER &&
                env.DB_PASSWORD === SECRET);
    }

    {
        const pool = scratchPool(NAME, GOOD);
        check("C11 scratchPool targets the disposable server",
            pool.options.host === GOOD.TEST_DB_HOST &&
                pool.options.port === 55439 &&
                pool.options.user === GOOD.TEST_DB_USER &&
                pool.options.database === NAME);
        await pool.end();
    }

    {
        const message = await rejects(() =>
            createScratchDatabase("pool" + "_platform", GOOD));
        check("C12 the name rule still holds with a valid server",
            /SCRATCH DATABASE REFUSED/.test(message ?? ""));
    }

} finally {

    Object.assign(proto, original);

}

check("C13 pg.Client is restored", pg.Client.prototype.connect ===
    original.connect && pg.Client.prototype.query === original.query);

// ============================================================

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);
