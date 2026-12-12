// ============================================================
// FAILURE INJECTION FOR THE CONTROL PLANE - CP244, TEST ONLY
// ============================================================
//
// ---- WHY THIS FILE TOUCHES NO PRODUCTION CODE ----
//
// PHASE 1 asks for a seam that is test-only, impossible to
// activate in production, explicit, deterministic, removable and
// not imported by the production runtime.
//
// The strongest way to get all six is to add NOTHING to the
// services. CP239-CP242 already take their database handle as a
// parameter - `db = pool` - and every one of them opens its own
// transaction on `db.connect()`. So a test can hand them a
// different handle, and that handle can fail wherever it likes.
//
// The consequences are worth stating plainly, because they are
// the reason this design was chosen over a hook inside the
// services:
//
//   * There is no flag. Nothing reads an environment variable,
//     nothing checks NODE_ENV, and there is no branch in any
//     service that a mutant could flip on.
//
//   * Production cannot reach it. `server/index.js` and every
//     route call these services with the default pool. For the
//     injector to run in production, somebody would have to
//     import a file from `server/tests/support/` into the
//     runtime and pass it deliberately - which is a diff a
//     reviewer reads, not a flag somebody forgets.
//
//   * Deleting this file removes the entire mechanism. Nothing
//     else refers to it except the CP244 suite.
//
// ---- THE SIX POINTS, AND WHERE THEY REALLY ARE ----
//
// Measured in Phase 0 by wrapping the pool and printing the
// statement stream. All four services have the same shape:
//
//   BEGIN
//   SELECT ... FOR SHARE   on an authority   <- AUTHORIZATION
//   SELECT                 idempotency probe
//   INSERT                 the artifact      <- PRIMARY WRITE
//   SELECT                 chain lookup (CP241, CP242)
//   INSERT                 the audit         <- AUDIT
//   COMMIT
//
// So:
//
//   AFTER_AUTHORIZATION   after the FOR SHARE read succeeds
//   AFTER_PRIMARY_WRITE   after the artifact INSERT
//   BEFORE_AUDIT          before the audit INSERT
//   AFTER_AUDIT           after the audit INSERT
//   BEFORE_COMMIT         before COMMIT is sent
//   AFTER_COMMIT          after COMMIT returns
//
// AFTER_PRIMARY_WRITE and BEFORE_AUDIT fall at the same instant
// in the stream when no chain lookup sits between them. They are
// kept as separate points anyway because they are separate
// QUESTIONS - "did the artifact survive without its audit?" and
// "did the audit run at all?" - and CP241 and CP242 do have a
// lookup between them, where the two genuinely differ.
//
// AFTER_COMMIT is the interesting one. The database has
// committed and the caller never learns. It is the only point
// where the honest answer is not "it failed".

import pg from "pg";

// CP534T: every pool here takes the disposable server from the
// harness - never DB_* with "postgres" fallbacks.
import { disposableConnection } from "./scratchDatabase.js";

/** The six points, and nothing else is accepted. */
export const FAILURE_POINT = Object.freeze({
    AFTER_AUTHORIZATION: "AFTER_AUTHORIZATION",
    AFTER_PRIMARY_WRITE: "AFTER_PRIMARY_WRITE",
    BEFORE_AUDIT: "BEFORE_AUDIT",
    AFTER_AUDIT: "AFTER_AUDIT",
    BEFORE_COMMIT: "BEFORE_COMMIT",
    AFTER_COMMIT: "AFTER_COMMIT"
});

export const ALL_FAILURE_POINTS =
    Object.freeze(Object.values(FAILURE_POINT));

/**
 * How the failure arrives.
 *
 *   ERROR              a plain thrown error, as a constraint or
 *                      a deadlock would arrive
 *   CONNECTION_LOST    the socket is destroyed, so the client
 *                      cannot know what the server did
 */
export const FAILURE_MODE = Object.freeze({
    ERROR: "ERROR",
    CONNECTION_LOST: "CONNECTION_LOST"
});

export const ALL_FAILURE_MODES =
    Object.freeze(Object.values(FAILURE_MODE));

/** Every injected failure says so, in its message. */
export const INJECTED_MARKER = "cp244 injected failure";

const AUTHORITY_TABLES = /production_\w*authorit(y|ies)/i;
const AUDIT_TABLES = /_audit\b/i;

const ARTIFACT_TABLES = new RegExp([
    "production_approval_authorities",
    "production_approval_decisions",
    "production_activation_handoffs",
    "production_activation_executions"
].join("|"), "i");

const shapeOf = (sql) => {
    const text = String(sql).replace(/\s+/g, " ").trim();
    if (/^BEGIN/i.test(text)) { return "BEGIN"; }
    if (/^COMMIT/i.test(text)) { return "COMMIT"; }
    if (/^ROLLBACK/i.test(text)) { return "ROLLBACK"; }
    if (/^INSERT/i.test(text)) {
        if (AUDIT_TABLES.test(text)) { return "AUDIT_WRITE"; }
        if (ARTIFACT_TABLES.test(text)) { return "PRIMARY_WRITE"; }
        return "OTHER_WRITE";
    }
    if (/^SELECT/i.test(text)) {
        if (/FOR\s+(SHARE|UPDATE)/i.test(text) &&
            AUTHORITY_TABLES.test(text)) {
            return "AUTHORIZATION_READ";
        }
        return "READ";
    }
    return "OTHER";
};

/**
 * A database handle that fails once, at one named point.
 *
 * Deterministic: it counts the statements the service actually
 * issues and fires on the first match, once. `report()` says
 * afterwards whether it fired and what it saw, so a test can
 * prove the injection HAPPENED rather than assuming it did - an
 * injector that silently misses would make every atomicity
 * assertion vacuous.
 */
export function failingHandle({
    database,
    at,
    mode = FAILURE_MODE.ERROR,
} = {}) {

    if (!ALL_FAILURE_POINTS.includes(at)) {
        throw new Error(`unknown failure point: ${at}`);
    }
    if (!ALL_FAILURE_MODES.includes(mode)) {
        throw new Error(`unknown failure mode: ${mode}`);
    }

    const pool = new pg.Pool({ ...disposableConnection(),
        database, max: 4 });

    // A connection killed mid-flight makes `pg` emit 'error' on
    // the idle client, which the pool re-emits. With no listener
    // that becomes an unhandled exception and takes the whole
    // suite down - which would be the harness failing, not the
    // system under test. Swallowing it here is safe precisely
    // because this pool exists only to be broken.
    pool.on("error", () => undefined);

    const seen = [];
    let fired = false;

    const fire = (client) => {
        fired = true;
        if (mode === FAILURE_MODE.CONNECTION_LOST) {
            // Destroying the socket is what a dropped connection
            // actually does: no server-side rollback message
            // reaches us, and the client is left not knowing.
            try {
                client.connection.stream.destroy();
            } catch {
                // Already gone. The throw below is what the
                // caller sees either way.
            }
        }
        const error = new Error(
            `${INJECTED_MARKER} at ${at} (${mode})`);
        error.code = mode === FAILURE_MODE.CONNECTION_LOST
            ? "ECONNRESET" : "CP244";
        error.cp244Injected = true;
        throw error;
    };

    const wrap = (client) => {
        // The pool-level handler above does not cover this one.
        // Destroying the socket makes the CLIENT emit 'error'
        // directly, and an unhandled 'error' event on an
        // EventEmitter is a hard crash - the harness dying
        // rather than the system under test failing.
        client.on("error", () => undefined);
        const query = client.query.bind(client);
        const release = client.release.bind(client);
        return new Proxy(client, {
            get(target, property) {
                if (property === "query") {
                    return async (text, args) => {
                        const sql = typeof text === "string"
                            ? text : String(text?.text ?? "");
                        const shape = shapeOf(sql);

                        // The BEFORE_* checks run before the
                        // statement is RECORDED as well as before
                        // it is sent. A statement that never
                        // executed must not appear in `seen`, or
                        // `reachedAudit` and `reachedCommit`
                        // would report an audit that never ran
                        // and a commit that never happened.
                        if (!fired) {
                            if (at === FAILURE_POINT.BEFORE_AUDIT
                                && shape === "AUDIT_WRITE") {
                                fire(target);
                            }
                            if (at === FAILURE_POINT.BEFORE_COMMIT
                                && shape === "COMMIT") {
                                fire(target);
                            }
                        }

                        seen.push(shape);

                        const result = await query(text, args);

                        if (!fired) {
                            const after = {
                                [FAILURE_POINT.AFTER_AUTHORIZATION]:
                                    "AUTHORIZATION_READ",
                                [FAILURE_POINT.AFTER_PRIMARY_WRITE]:
                                    "PRIMARY_WRITE",
                                [FAILURE_POINT.AFTER_AUDIT]:
                                    "AUDIT_WRITE",
                                [FAILURE_POINT.AFTER_COMMIT]:
                                    "COMMIT"
                            }[at];
                            if (after !== undefined &&
                                shape === after) {
                                fire(target);
                            }
                        }

                        return result;
                    };
                }
                if (property === "release") {
                    return (...rest) => release(...rest);
                }
                const value = target[property];
                return typeof value === "function"
                    ? value.bind(target) : value;
            }
        });
    };

    return {
        connect: async () => wrap(await pool.connect()),
        query: (...rest) => pool.query(...rest),
        end: () => pool.end(),
        /** What actually happened, so a test can check it did. */
        report: () => Object.freeze({
            at, mode, fired, statements: [...seen],
            reachedPrimaryWrite: seen.includes("PRIMARY_WRITE"),
            reachedAudit: seen.includes("AUDIT_WRITE"),
            reachedCommit: seen.includes("COMMIT")
        })
    };
}

/**
 * A handle whose connections are already dead.
 *
 * For the "connection dropped before BEGIN" case, where the
 * service never gets to issue a single statement.
 */
export function deadHandle() {
    return {
        connect: async () => {
            const error = new Error(
                `${INJECTED_MARKER} at CONNECT (CONNECTION_LOST)`);
            error.code = "ECONNREFUSED";
            error.cp244Injected = true;
            throw error;
        },
        query: async () => {
            const error = new Error(
                `${INJECTED_MARKER} at QUERY (CONNECTION_LOST)`);
            error.code = "ECONNREFUSED";
            error.cp244Injected = true;
            throw error;
        },
        end: async () => undefined,
        report: () => Object.freeze({
            at: "CONNECT", mode: FAILURE_MODE.CONNECTION_LOST,
            fired: true, statements: [],
            reachedPrimaryWrite: false, reachedAudit: false,
            reachedCommit: false
        })
    };
}

/**
 * A handle that raises a database error carrying text a careless
 * service might pass through: a connection string, a password, a
 * table name, a stack. PHASE 12 asks what escapes.
 */
export function leakyHandle({ database, at = "PRIMARY_WRITE" } = {}) {

    const pool = new pg.Pool({ ...disposableConnection(),
        database, max: 4 });

    // A connection killed mid-flight makes `pg` emit 'error' on
    // the idle client, which the pool re-emits. With no listener
    // that becomes an unhandled exception and takes the whole
    // suite down - which would be the harness failing, not the
    // system under test. Swallowing it here is safe precisely
    // because this pool exists only to be broken.
    pool.on("error", () => undefined);

    // Deliberately awful. None of it may come back to a caller.
    const NASTY =
        "postgresql://admin:hunter2@db.internal:5432/pool_platform" +
        " -- INSERT INTO production_activation_executions" +
        " at Object.<anonymous> (/srv/app/server/secret.js:42:13)";

    let fired = false;

    return {
        connect: async () => {
            const client = await pool.connect();
            const query = client.query.bind(client);
            const release = client.release.bind(client);
            return new Proxy(client, {
                get(target, property) {
                    if (property === "query") {
                        return async (text, args) => {
                            const sql = typeof text === "string"
                                ? text : String(text?.text ?? "");
                            if (!fired &&
                                shapeOf(sql) === at) {
                                fired = true;
                                const error = new Error(NASTY);
                                error.code = "XX000";
                                error.detail = NASTY;
                                error.where = NASTY;
                                error.internalQuery = NASTY;
                                error.cp244Injected = true;
                                throw error;
                            }
                            return query(text, args);
                        };
                    }
                    if (property === "release") {
                        return (...rest) => release(...rest);
                    }
                    const value = target[property];
                    return typeof value === "function"
                        ? value.bind(target) : value;
                }
            });
        },
        query: (...rest) => pool.query(...rest),
        end: () => pool.end(),
        secrets: Object.freeze(["hunter2", "db.internal",
            "postgresql://", "server/secret.js", "at Object."]),
        report: () => Object.freeze({ at, fired })
    };
}

export default failingHandle;
