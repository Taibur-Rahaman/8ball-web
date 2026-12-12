import "dotenv/config";

import pool from "../server/config/database.js";

import {
    AUTHORITY,
    GRANTABLE,
    grantAuthority,
    revokeAuthority,
    listAuthorities
} from "../server/auth/OperatorAuthorityService.js";

// ============================================================
// OPERATOR PROVISIONING - OUT OF BAND, ON PURPOSE
// ============================================================
//
// CP188. The only way a user becomes an operator.
//
// ---- WHY THIS IS NOT AN HTTP ENDPOINT ----
//
// The obvious design is POST /api/admin/grant, and it is the
// exact privilege-escalation problem an authorization foundation
// exists to prevent. It is also circular: the endpoint that
// creates the first operator would have to be guarded by the
// authority it is creating, so it would either be unguarded - an
// internet-facing endpoint that mints privilege - or permanently
// unusable.
//
// Provisioning is therefore a deliberate act by a human who
// already has database credentials. That is a real boundary: it
// cannot be reached by a stolen session, a forged token, a
// crafted body, or a bug in a route, because there is no route.
//
// ---- IT IS NEVER RUN AT STARTUP ----
//
// Nothing imports this file. server.js does not reference it,
// package.json does not run it on install or start, and it has no
// side effect on import beyond opening the pool it needs. A
// deployment that never runs it has zero operators forever, which
// is the correct default.
//
// ---- IT READS NO SECRET AS AUTHORITY ----
//
// There is no env var that names an operator, no bootstrap token,
// no password check. The arguments are a user id and a capability
// name; the credential that authorizes the act is the database
// connection itself, which is the thing actually being trusted.
//
//     node scripts/grant-operator-authority.mjs \
//         --user <uuid> --authority RECONCILIATION_OPERATOR
//
//     node scripts/grant-operator-authority.mjs \
//         --user <uuid> --authority RECONCILIATION_OPERATOR \
//         --revoke --reason "left the team"
//
//     node scripts/grant-operator-authority.mjs --user <uuid> --list

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Arguments, parsed strictly.
 *
 * No positional arguments and no abbreviations: a provisioning
 * command is read by somebody under pressure, and
 * `--user <uuid> --authority <NAME>` says what it does where
 * `grant abc123 recon` does not.
 */
export function parseProvisioningArgs(argv) {

    const args = { user: null, authority: null, reason: null,
        revoke: false, list: false, grantedBy: null };

    for (let i = 0; i < argv.length; i += 1) {

        const flag = argv[i];

        if (flag === "--revoke") {
            args.revoke = true;
            continue;
        }

        if (flag === "--list") {
            args.list = true;
            continue;
        }

        const value = argv[i + 1];

        if (flag === "--user") {
            args.user = value; i += 1; continue;
        }

        if (flag === "--authority") {
            args.authority = value; i += 1; continue;
        }

        if (flag === "--reason") {
            args.reason = value; i += 1; continue;
        }

        if (flag === "--granted-by") {
            args.grantedBy = value; i += 1; continue;
        }

    }

    return args;

}

/**
 * Validates, or explains why not.
 *
 * ---- THE TARGET IS ALWAYS EXPLICIT ----
 * There is no "--first-user", no "--only-user", no default and no
 * search. A script that could SELECT a user to promote is a
 * script that promotes the wrong one on a database it was not
 * expecting - and production is exactly where that happens.
 *
 * @returns {{ok: boolean, error?: string}}
 */
export function validateProvisioningArgs(args) {

    if (!args || typeof args !== "object") {
        return { ok: false, error: "No arguments." };
    }

    if (typeof args.user !== "string" ||
        !UUID_SHAPE.test(args.user)) {

        return {
            ok: false,
            error: "--user must be an explicit user UUID. " +
                "There is no default and no search."
        };

    }

    if (args.list) {
        return { ok: true };
    }

    if (typeof args.authority !== "string" ||
        args.authority.trim() === "") {

        return {
            ok: false,
            error: "--authority is required. Known: " +
                Object.values(AUTHORITY).join(", ")
        };

    }

    if (!Object.values(AUTHORITY).includes(args.authority)) {

        return {
            ok: false,
            error: `Unknown authority "${args.authority}". ` +
                "Known: " + Object.values(AUTHORITY).join(", ")
        };

    }

    // ---- THE MONEY CAPABILITY IS REFUSED HERE TOO ----
    //
    // The service refuses it and so does this, so neither is the
    // only thing standing between a hurried operator and a
    // capability that would eventually decide whether a player's
    // money left the platform.
    if (!args.revoke && !GRANTABLE.includes(args.authority)) {

        return {
            ok: false,
            error: `"${args.authority}" is not grantable. It is ` +
                "named for future separation and is held by " +
                "nobody. Granting it requires a reviewed change " +
                "to GRANTABLE in OperatorAuthorityService.js."
        };

    }

    // ---- ABSENT IS NOT MALFORMED ----
    //
    // The CLI parser defaults grantedBy to null, but a direct
    // call with an object literal leaves it undefined - and the
    // first draft of this treated undefined as "supplied but not
    // a uuid" and refused a perfectly good bootstrap grant. The
    // bootstrap case is the one with no granting operator at all,
    // so it is the case that must work.
    const granter = args.grantedBy === undefined
        ? null
        : args.grantedBy;

    if (granter !== null && !UUID_SHAPE.test(granter)) {

        return {
            ok: false,
            error: "--granted-by must be a user UUID when given."
        };

    }

    if (granter !== null && granter === args.user) {

        return {
            ok: false,
            error: "A user cannot grant authority to themselves."
        };

    }

    return { ok: true };

}

/**
 * Does this file mean to run, or is it merely imported?
 *
 * The test imports it for the pure functions above and must not
 * trigger a database connection by doing so.
 */
const invokedDirectly =
    process.argv[1] &&
    process.argv[1].endsWith("grant-operator-authority.mjs");

if (invokedDirectly) {

    const args = parseProvisioningArgs(process.argv.slice(2));

    const valid = validateProvisioningArgs(args);

    if (!valid.ok) {
        console.error(`\n  REFUSED: ${valid.error}\n`);
        process.exit(1);
    }

    // Says which database, every time. A provisioning command run
    // against the wrong one is the failure this line exists to
    // make visible before it happens rather than after.
    const where = await pool.query(
        "SELECT current_database() AS db");

    console.log(`\n  database : ${where.rows[0].db}`);
    console.log(`  user     : ${args.user}`);

    try {

        if (args.list) {

            const held = await listAuthorities(args.user);

            console.log(
                `  holds    : ${held.length === 0
                    ? "(nothing)"
                    : held.join(", ")}\n`);

        } else if (args.revoke) {

            console.log(`  revoking : ${args.authority}`);

            const outcome = await revokeAuthority({
                userId: args.user,
                authority: args.authority,
                reason: args.reason
            });

            console.log(
                `  result   : ${outcome.revoked
                    ? "REVOKED"
                    : "already not held (no change)"}\n`);

        } else {

            console.log(`  granting : ${args.authority}`);

            const outcome = await grantAuthority({
                userId: args.user,
                authority: args.authority,
                grantedBy: args.grantedBy
            });

            if (!outcome.success) {
                console.error(`  result   : REFUSED ` +
                    `(${outcome.reason})\n`);
                process.exitCode = 1;
            } else {
                console.log(
                    `  result   : ${outcome.created
                        ? "GRANTED"
                        : "already held (no change)"}\n`);
            }

        }

    } finally {
        await pool.end().catch(() => {});
    }

}

export default validateProvisioningArgs;
