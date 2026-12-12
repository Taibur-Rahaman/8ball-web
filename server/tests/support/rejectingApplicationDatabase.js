/**
 * ---- CP534X.26C: AN APPLICATION DATABASE THAT REFUSES, IN-PROCESS ----
 *
 * A stand-in for server/config/database.js's default export - the
 * application pool - that rejects every query and every connect
 * WITHOUT opening anything: no socket, no DNS lookup, no port. It is
 * swapped in by injectRejectingDatabase.js at module resolution, so
 * the application imports it everywhere it would have imported the
 * real pool, and production code is unchanged.
 *
 * The rejection carries code ECONNREFUSED - what a refused PostgreSQL
 * connection carries - so application code that tells "unavailable"
 * from other failures takes the same path it would for a real outage.
 * The message says plainly that no connection was attempted.
 *
 * Every call is recorded (operation and SQL text only - never
 * parameters), so a suite can prove the real handler reached THIS
 * pool and not another. CP534X.26D: each record also names its
 * CALLER - the file (base name only) of the first stack frame outside
 * this module and node's internals - so a suite can prove WHICH
 * application function reached the pool, not merely that one did.
 */

import { EventEmitter } from "node:events";

/** Present on the pool and on every rejection it produces. */
export const REJECTING_DATABASE = Symbol.for("8ball.test.rejectingApplicationDatabase");

export const REJECTION_CODE = "ECONNREFUSED";

const calls = [];

/** A copy of every call made so far: { operation, sql? }. */
export function rejectingDatabaseCalls() {
    return calls.map((call) => ({ ...call }));
}

function rejection(operation) {
    const error = new Error(
        `application database unavailable - rejected in-process by the ` +
        `test harness (${operation}); no connection was attempted`);
    error.code = REJECTION_CODE;
    error[REJECTING_DATABASE] = true;
    return error;
}

const SELF = /rejectingApplicationDatabase\.js/;

/** Base name of the first stack frame outside this module and node:. */
function callerOf() {
    const frames = (new Error().stack || "").split("\n").slice(1);
    for (const frame of frames) {
        if (SELF.test(frame) || /\(node:|at node:|\[eval/.test(frame)) continue;
        const match = /([\w.-]+\.m?js)(?:\?[^:)]*)?:\d+:\d+\)?\s*$/.exec(frame);
        if (match) return match[1];
    }
    return null;
}

const sqlOf = (text) => String(typeof text === "string" ? text :
    (text && typeof text.text === "string" ? text.text : ""))
    .replace(/\s+/g, " ").trim().slice(0, 160);

class RejectingPool extends EventEmitter {

    constructor() {
        super();
        this[REJECTING_DATABASE] = true;
        this.options = Object.freeze({ host: null, port: null, user: null, database: null });
        this.totalCount = 0;
        this.idleCount = 0;
        this.waitingCount = 0;
        this.ending = false;
        this.ended = false;
    }

    query(text, params, callback) {
        calls.push({ operation: "query", sql: sqlOf(text), caller: callerOf() });
        const done = typeof params === "function" ? params : callback;
        const error = rejection("query");
        if (typeof done === "function") {
            process.nextTick(done, error);
            return undefined;
        }
        return Promise.reject(error);
    }

    connect(callback) {
        calls.push({ operation: "connect", caller: callerOf() });
        const error = rejection("connect");
        if (typeof callback === "function") {
            process.nextTick(callback, error);
            return undefined;
        }
        return Promise.reject(error);
    }

    end(callback) {
        calls.push({ operation: "end" });
        this.ending = true;
        this.ended = true;
        if (typeof callback === "function") {
            process.nextTick(callback);
            return undefined;
        }
        return Promise.resolve();
    }

}

const pool = new RejectingPool();

export default pool;
