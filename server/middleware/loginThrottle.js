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
    env = process.env,
    resolveKey = null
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

    /**
     * Step497 audit: reserve the attempt BEFORE the login runs.
     * Counting only on response finish left a concurrency hole:
     * a parallel burst (the password-hash gate queues up to 68)
     * all passed blockedFor before any 401 landed, so one
     * account could be tried far past MAX in a single wave.
     * The reservation is settled from the reply: a 401 keeps it
     * (a real wrong password), a success wipes the slate, and
     * anything else (400/403/429/5xx - not a credential verdict)
     * hands it back.
     */
    function reserve(key) {

        const time = now();
        const entry = failures.get(key);

        if (entry && time < entry.resetAt) {
            entry.count += 1;
            return entry;
        }

        if (failures.size >= maxKeys) {
            prune();
        }

        // Still full of live counts: drop the oldest. Map keeps
        // insertion order, so that is the first key.
        if (failures.size >= maxKeys) {
            failures.delete(failures.keys().next().value);
        }

        const fresh = { count: 1, resetAt: time + windowMs };
        failures.set(key, fresh);

        return fresh;

    }

    async function middleware(req, res, next) {

        if (!enabled) {
            return next();
        }

        let key = accountKey(req.body);

        // Step503: email + username of SAME account share bucket.
        if (key) {
            try {
                const resolved = resolveKey
                    ? await resolveKey(key) : null;
                if (resolved) key = resolved;
            } catch { /* raw key still counts */ }
        }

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

        const entry = reserve(key);

        // Settled from the reply the login itself gives: 401 is
        // a wrong name or password and keeps the reservation. A
        // success wipes the slate. Any other status hands the
        // reservation back - it was not a credential verdict.
        // Identity-checked: a window that rolled over (or a
        // success that cleared the map) while this request was
        // in flight must not let its settle touch a newer entry.
        let settled = false;
        const settle = (finished) => {

            if (settled) {
                return;
            }
            settled = true;

            if (failures.get(key) !== entry) {
                return;
            }

            // Only a FINISHED 2xx is a success: a hung-up
            // request still carries the default statusCode 200,
            // and must hand its reservation back, not wipe the
            // slate for the failures before it.
            if (finished && res.statusCode >= 200 &&
                res.statusCode < 300) {
                failures.delete(key);
            } else if (!finished || res.statusCode !== 401) {
                entry.count -= 1;
                if (entry.count <= 0) {
                    failures.delete(key);
                }
            }

        };

        res.on("finish", () => settle(true));
        // A client that hangs up mid-login never finishes; its
        // reservation must not squat on the account either.
        res.on("close", () => settle(false));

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
