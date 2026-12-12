/**
 * ---- CP534X.26C: REPLACE THE APPLICATION POOL AT MODULE RESOLUTION ----
 *
 * Import this immediately after severApplicationDatabase.js, before
 * anything that could reach server/config/database.js. It registers a
 * synchronous, in-thread resolve hook (node:module registerHooks) that
 * answers every import of server/config/database.js - from any module,
 * with or without a query string - with rejectingApplicationDatabase.js
 * instead. The real module is then never evaluated, so no pg.Pool is
 * built and no connection, port or DNS lookup is ever involved.
 *
 * Production is untouched: the hook exists only in a process that
 * imports this file. The sever stays imported first as a second layer
 * - if this hook ever failed to apply, the real pool would still be
 * severed, and the suite's own checks (which demand the injected pool)
 * would fail rather than pass.
 *
 * Fail-closed: without registerHooks this throws at import.
 */

import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const REAL_DATABASE_MODULE = path.resolve(HERE, "..", "..", "config", "database.js");

export const REJECTING_DATABASE_URL =
    pathToFileURL(path.join(HERE, "rejectingApplicationDatabase.js")).href;

const sameFile = (a, b) => (process.platform === "win32"
    ? a.toLowerCase() === b.toLowerCase() : a === b);

const redirected = [];
const realLoads = [];

/** The importers whose database.js import was answered with the stand-in. */
export function redirectedDatabaseImports() {
    return [...redirected];
}

/** Any URL of the REAL database module that reached the loader - must stay empty. */
export function realDatabaseLoads() {
    return [...realLoads];
}

const isRealDatabase = (url) => {
    if (typeof url !== "string" || !url.startsWith("file:")) return false;
    const file = fileURLToPath(url.split(/[?#]/)[0]);
    return sameFile(path.resolve(file), REAL_DATABASE_MODULE);
};

if (typeof registerHooks !== "function") {
    throw new Error(
        "REFUSING TO RUN: node:module registerHooks is unavailable, so the " +
        "application database cannot be replaced in-process.");
}

registerHooks({
    resolve(specifier, context, nextResolve) {
        const result = nextResolve(specifier, context);
        if (result && isRealDatabase(result.url)) {
            redirected.push(String(context.parentURL || ""));
            return { url: REJECTING_DATABASE_URL, format: "module", shortCircuit: true };
        }
        return result;
    },
    load(url, context, nextLoad) {
        if (isRealDatabase(url)) realLoads.push(url);
        return nextLoad(url, context);
    }
});
