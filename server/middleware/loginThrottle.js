import { rateLimitConfig } from "./rateLimit.js";

// ============================================================
// WRONG PASSWORDS, COUNTED PER ACCOUNT (2026-12-08)
// ============================================================
//
// The auth limiter in rateLimit.js counts requests per address: 20
// in 15 minutes, whoever they are for. That stops one machine
// hammering the login. It does nothing about many machines each
// trying a few passwords against ONE account, which is how a
// leaked-password list is actually used - and these accounts hold
// money.
//
// This counts FAILED logins per account name instead, wherever
// they come from. After MAX failures inside the window that name
// is refused for the rest of it, right password or wrong, and the
// reply says how long and points at the password reset.
//
// ---- WHAT IT COSTS ----
// Someone who knows a username can lock its owner out for up to
// fifteen minutes at a time by typing wrong passwords. That is the
// known price of any per-account limit; it is kept small (a short
// window, never a permanent lock) and the reset link still works
// throughout. An annoyance was judged better than an open door.
//
// ---- WHAT IT DOES NOT SAY ----
// Unknown names are counted exactly like real ones, and the reply
// is the same either way, so this cannot be used to learn which
// usernames exist.
//
// In memory, like the limiter beside it: a restart forgets the
// counts. Bounded, so a flood of made-up names cannot grow it
// without limit.

export const LOGIN_THROTTLE_MAX = 10;
export const LOGIN_THROTTLE_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_THROTTLE_MAX_KEYS = 50_000;

/** The account a login request names, as one comparable string. */
export function accountKey(body) {

    const raw = body && (body.identifier || body.email || body.username);

    if (typeof raw !== "string") {
        return null;
    }

    const key = raw.trim().toLowerCase();

    return key && key.length <= 254 ? key : null;

}

/**
 * @param {object} [options]
 * @param {number} [options.max]
 * @param {number} [options.windowMs]
 * @param {number} [options.maxKeys]
 * @param {() => number} [options.now]
 * @param {object} [options.env]
 */
export function createLoginThrottle({
    max = LOGIN_THROTTLE_MAX,
    windowMs = LOGIN_THROTTLE_WINDOW_MS,
    maxKeys = LOGIN_THROTTLE_MAX_KEYS,
    now = () => Date.now(),
    env = process.env
} = {}) {

    const { enabled } = rateLimitConfig(env);

    /** account -> { count, resetAt } */
    const failures = new Map();

    function prune() {

        const time = now();

        for (const [key, entry] of failures) {
            if (time >= entry.resetAt) {
                failures.delete(key);
            }
        }

    }

    function blockedFor(key) {

        const entry = failures.get(key);

        if (!entry) {
            return 0;
        }

        const time = now();

        if (time >= entry.resetAt) {
            failures.delete(key);
            return 0;
        }

        return entry.count >= max ? entry.resetAt - time : 0;

    }

    function recordFailure(key) {

        const time = now();
        const entry = failures.get(key);

        if (entry && time < entry.resetAt) {
            entry.count += 1;
            return entry.count;
        }

        if (failures.size >= maxKeys) {
            prune();
        }

        // Still full of live counts: drop the oldest. Map keeps
        // insertion order, so that is the first key.
        if (failures.size >= maxKeys) {
            failures.delete(failures.keys().next().value);
        }

        failures.set(key, { count: 1, resetAt: time + windowMs });

        return 1;

    }

    function middleware(req, res, next) {

        if (!enabled) {
            return next();
        }

        const key = accountKey(req.body);

        if (!key) {
            return next();
        }

        const waitMs = blockedFor(key);

        if (waitMs > 0) {

            const minutes = Math.max(1, Math.ceil(waitMs / 60000));

            res.setHeader("Retry-After", String(Math.ceil(waitMs / 1000)));

            console.warn(
                "[login-throttle] refused: too many wrong passwords " +
                "for one account.");

            return res.status(429).json({
                success: false,
                error: { code: "TOO_MANY_ATTEMPTS" },
                message:
                    "Too many wrong passwords for this account. Try again in " +
                    `${minutes} minute${minutes === 1 ? "" : "s"}, or reset your password.`
            });

        }

        // Counted from the reply the login itself gives: 401 is a
        // wrong name or password. A success wipes the slate.
        res.on("finish", () => {

            if (res.statusCode === 401) {
                recordFailure(key);
            } else if (res.statusCode >= 200 && res.statusCode < 300) {
                failures.delete(key);
            }

        });

        return next();

    }

    const timer = setInterval(prune, windowMs);

    if (typeof timer.unref === "function") {
        timer.unref();
    }

    middleware.stop = () => clearInterval(timer);
    middleware.size = () => failures.size;
    middleware.reset = () => failures.clear();
    middleware.blockedFor = blockedFor;

    return middleware;

}

export default createLoginThrottle;
