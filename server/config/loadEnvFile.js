import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";

import { DOTENV_IGNORED_KEYS } from "./environment.js";

// ============================================================
// .env LOADING (CP534L)
// ============================================================
//
// The one replacement for the bare `dotenv.config()` calls in
// config/auth.js, config/database.js and config/payments.js.
//
// Same rules as dotenv.config(): the file is .env in the working
// directory, a missing or unreadable file is not an error, and a
// variable that is already set - even to "" - is never
// overridden.
//
// One difference, on purpose: NODE_ENV is NEVER applied from the
// file. config/database.js loads while server.js is still
// importing, before the routers snapshot NODE_ENV, so a NODE_ENV in
// .env decided whether /test-credit existed. NODE_ENV comes from
// the shell or an entry point (see environment.js, "WHERE
// NODE_ENV MAY COME FROM"). A skipped declaration is announced
// once per process, so it cannot be mistaken for a working one.

let announced = false;

/**
 * Applies .env to the environment, minus DOTENV_IGNORED_KEYS.
 *
 * @param {object} [options]
 * @param {object} [options.env] - target, default process.env
 * @param {string} [options.file] - default <cwd>/.env
 * @param {(line: string) => void} [options.warn]
 * @returns {{loaded: boolean, ignored: string[]}}
 */
export function loadEnvFile({
    env = process.env,
    file = path.resolve(process.cwd(), ".env"),
    warn = console.warn
} = {}) {

    let content;

    try {
        content = fs.readFileSync(file, "utf8");
    } catch {
        return { loaded: false, ignored: [] };
    }

    const ignored = [];

    for (const [key, value] of Object.entries(dotenv.parse(content))) {

        if (DOTENV_IGNORED_KEYS.includes(key)) {
            if (value !== "") {
                ignored.push(key);
            }
            continue;
        }

        if (env[key] === undefined) {
            env[key] = value;
        }

    }

    if (ignored.length > 0 && env === process.env && !announced) {

        announced = true;

        warn(
            `[env] .env declares ${ignored.join(", ")} - IGNORED. ` +
            "NODE_ENV is set by the shell or an entry point " +
            "(npm start, npm run server, npm test), never by .env.");

    }

    return { loaded: true, ignored };

}
