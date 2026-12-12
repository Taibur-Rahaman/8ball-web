// ============================================================
// SEVER THE APPLICATION DATABASE (CP534T)
// ============================================================
//
// Import this FIRST in a suite that statically imports an
// application module reaching server/config/database.js (a service,
// EscrowService, OperatorAuthorityService ...). That module builds
// its Pool from DB_* the moment it is first imported, and ESM hoists
// every static import above the suite's own code - so by the time a
// suite could check anything, the application pool already exists,
// pointed at whatever .env says.
//
// This runs before any of that. It records the production database
// name for the scratch harness (PRODUCTION_DB_NAME, if not already
// set) and then points DB_* at SEVERED_CONNECTION: the loopback IP
// literal on closed port 1 (CP534X.26A - formerly a ".invalid" name,
// which still cost a DNS query). config/database.js loads .env
// without overriding variables already set, so the application pool
// can only ever be built against that address. A stray query is
// refused locally, with no DNS lookup; it cannot reach any server.
//
// A suite that needs a database uses the scratch harness and passes
// its scratchPool() explicitly - never the application pool.
//
// Values are never printed.

import path from "node:path";
import { fileURLToPath } from "node:url";

import {
    SEVERED_CONNECTION,
    readEnvFileValues
} from "./disposableDatabase.js";

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

if (typeof process.env.PRODUCTION_DB_NAME !== "string" ||
    process.env.PRODUCTION_DB_NAME.trim() === "") {

    const declared = [
        process.env.DB_NAME,
        ...readEnvFileValues([path.join(REPO_ROOT, ".env")])
            .map((f) => f.DB_NAME)
    ].find((n) => typeof n === "string" && n.trim() !== "" &&
        n !== SEVERED_CONNECTION.DB_NAME &&
        n !== "8ball_no_database_selected");

    if (declared) {
        process.env.PRODUCTION_DB_NAME = declared;
    }

}

Object.assign(process.env, SEVERED_CONNECTION);
