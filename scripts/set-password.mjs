// Set an account's password from the VM terminal (Wave24-D).
//
//   node scripts/set-password.mjs --user <username|email|uuid>
//
// The fallback when MAIL_TRANSPORT is not configured and the
// emailed reset link cannot be sent. The new password is typed
// at a HIDDEN prompt on this terminal only: never an argument
// (argv is visible in `ps`), never piped, never printed, never
// logged. There is no HTTP route for this; database credentials
// in .env are the authority, exactly as grant-admin.mjs.
//
// Effects match a spent reset link (AccountRecoveryService.
// adminSetPassword): sessions revoked everywhere, outstanding
// reset links retired, email marked confirmed, withdrawals
// paused 24h. Afterwards sign in at /admin/ with the new
// password - an allowlisted verified email is granted
// PLATFORM_ADMIN at the gate, or run grant-admin.mjs first.
import "dotenv/config";
import pool from "../server/config/database.js";
import { adminSetPassword, PASSWORD_RULE }
    from "../server/services/AccountRecoveryService.js";

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseArgs(argv) {
    const args = { user: null };
    for (let i = 0; i < argv.length; i += 1) {
        if (argv[i] === "--user") { args.user = argv[i + 1]; i += 1; }
    }
    return args;
}

/** One hidden line from the TTY. Echo stays off; nothing stored. */
function promptHidden(label) {
    return new Promise((resolve, reject) => {
        const input = process.stdin;
        const output = process.stdout;
        let value = "";
        output.write(label);
        input.setRawMode(true);
        input.resume();
        input.setEncoding("utf8");
        const done = (fn, arg) => {
            input.setRawMode(false);
            input.pause();
            input.removeListener("data", onData);
            output.write("\n");
            fn(arg);
        };
        const onData = (chunk) => {
            for (const ch of chunk) {
                if (ch === "\r" || ch === "\n") {
                    return done(resolve, value);
                }
                if (ch === "\u0003") { // Ctrl-C
                    return done(reject, new Error("cancelled"));
                }
                if (ch === "\u007f" || ch === "\b") {
                    value = value.slice(0, -1);
                } else if (ch >= " ") {
                    value += ch;
                }
            }
        };
        input.on("data", onData);
    });
}

const RULE_TEXT = {
    [PASSWORD_RULE.LENGTH]: "at least 8 characters",
    [PASSWORD_RULE.TOO_LONG]: "at most 128 characters",
    [PASSWORD_RULE.NUMBER]: "a number",
    [PASSWORD_RULE.SYMBOL]: "a symbol"
};

async function main() {
    const args = parseArgs(process.argv.slice(2));
    if (!args.user) {
        console.error("Usage: node scripts/set-password.mjs " +
            "--user <username|email|uuid>");
        process.exitCode = 1;
        return;
    }
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
        console.error("Refusing: run this in an interactive " +
            "terminal so the password is typed hidden, never " +
            "piped or passed as an argument.");
        process.exitCode = 1;
        return;
    }
    const byId = UUID_SHAPE.test(args.user);
    const { rows } = await pool.query(
        byId
            ? `SELECT id, username, email, status FROM users
                WHERE id = $1`
            : `SELECT id, username, email, status FROM users
                WHERE LOWER(username) = LOWER($1)
                   OR LOWER(email) = LOWER($1)
                LIMIT 1`,
        [args.user]);
    const user = rows[0];
    if (!user) {
        console.error(`No user matches "${args.user}". ` +
            "Sign in once (Google or register) to create the " +
            "account, then run this again.");
        process.exitCode = 1;
        return;
    }
    console.log(`Setting a new password for ${user.username} ` +
        `(${user.email}, ${user.status}). ` +
        "All sessions will be signed out.");
    const first = await promptHidden("New password: ");
    const second = await promptHidden("Again: ");
    if (first !== second) {
        console.error("Passwords do not match. Nothing changed.");
        process.exitCode = 1;
        return;
    }
    const outcome = await adminSetPassword(user.id, first);
    if (!outcome.success) {
        console.error(outcome.reason === "WEAK_PASSWORD"
            ? "Too weak - needs: " + outcome.problems
                .map((r) => RULE_TEXT[r] || r).join(", ") + "."
            : outcome.reason === "SAME_PASSWORD"
                ? "That is the current password. Nothing changed."
                : `Failed: ${outcome.reason}. Nothing changed.`);
        process.exitCode = 1;
        return;
    }
    const base = (process.env.APP_PUBLIC_URL || "").replace(/\/+$/, "");
    console.log("Password set. Sign in at " +
        (base ? `${base}/admin/` : "/admin/ on the game site") +
        " with that email and the new password.");
}

main()
    .catch((error) => {
        console.error(error && error.message === "cancelled"
            ? "Cancelled. Nothing changed."
            : error);
        process.exitCode = 1;
    })
    .finally(() => pool.end());
