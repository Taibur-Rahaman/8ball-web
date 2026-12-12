import { API_BASE } from "./apiConfig.js";
import AuthClient from "./AuthClient.js";

// ============================================================
// ACCOUNT CLIENT - reset links and email verification codes
// ============================================================
//
//   forgotPassword(email)        POST /auth/password/forgot
//   checkReset(token)            POST /auth/password/reset/check
//   resetPassword(token, pw)     POST /auth/password/reset
//   sendCode()                   POST /auth/email/send-code   (signed in)
//   verifyCode(code)             POST /auth/email/verify      (signed in)
//   changeEmail(email)           POST /auth/email/change      (signed in)
//
// Every answer is { ok: true, ...the server's fields } or
// { ok: false, reason, status, ...the server's extra fields }.
// reason is the server's error code, or NETWORK / TIMEOUT /
// UNAUTHENTICATED / TOO_MANY_REQUESTS / REQUEST_FAILED. The server
// decides everything; this module only carries it.
//
// The reset calls send no credentials at all: the link's token is
// the credential. They never touch the stored session.

const REQUEST_TIMEOUT_MS = 15000;

/** Extra fields a refusal may carry, passed on when well-formed. */
function extras(body) {
    const out = {};
    if (!body || typeof body !== "object") {
        return out;
    }
    if (Number.isInteger(body.attemptsLeft) && body.attemptsLeft >= 0) {
        out.attemptsLeft = body.attemptsLeft;
    }
    if (Number.isInteger(body.retryAfterSeconds) && body.retryAfterSeconds >= 0) {
        out.retryAfterSeconds = body.retryAfterSeconds;
    }
    if (Array.isArray(body.problems) &&
        body.problems.every((p) => typeof p === "string")) {
        out.problems = body.problems.slice();
    }
    return out;
}

function reasonOf(response, body) {
    if (body && typeof body.error === "string") {
        return body.error;
    }
    // The auth rate limiter answers { error: { code } }.
    if (body && body.error && typeof body.error.code === "string") {
        return body.error.code;
    }
    return response.status === 429 ? "TOO_MANY_REQUESTS" : "REQUEST_FAILED";
}

async function send(path, payload, { authed = false } = {}) {

    let refreshed = false;

    for (;;) {

        const headers = { "Content-Type": "application/json" };

        if (authed) {
            const token = AuthClient.accessToken;
            if (!token) {
                return { ok: false, reason: "UNAUTHENTICATED" };
            }
            headers.Authorization = `Bearer ${token}`;
        }

        const controller = typeof AbortController !== "undefined"
            ? new AbortController() : null;
        const timer = controller
            ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;

        let response;

        try {
            response = await fetch(`${API_BASE}${path}`, {
                method: "POST",
                headers,
                body: JSON.stringify(payload || {}),
                signal: controller ? controller.signal : undefined
            });
        } catch (error) {
            return {
                ok: false,
                reason: error && error.name === "AbortError" ? "TIMEOUT" : "NETWORK"
            };
        } finally {
            if (timer) clearTimeout(timer);
        }

        if (authed && response.status === 401 && !refreshed &&
            typeof AuthClient.refresh === "function") {
            refreshed = true;
            try {
                await AuthClient.refresh();
            } catch {
                return { ok: false, reason: "UNAUTHENTICATED" };
            }
            continue;
        }

        const body = await response.json().catch(() => null);

        if (!response.ok || !body || body.success !== true) {
            return {
                ok: false,
                reason: reasonOf(response, body),
                status: response.status,
                ...extras(body)
            };
        }

        return { ok: true, body };

    }

}

const isText = (v) => typeof v === "string" && v.length > 0;
const isWhole = (v) => Number.isInteger(v) && v >= 0;

export default class AccountClient {

    /** Always the same answer for any address: see the server. */
    static async forgotPassword(email) {
        const r = await send("/auth/password/forgot", { email });
        return r.ok ? { ok: true } : r;
    }

    static async checkReset(token) {
        const r = await send("/auth/password/reset/check", { token });
        if (!r.ok) return r;
        return isText(r.body.emailMasked)
            ? { ok: true, emailMasked: r.body.emailMasked }
            : { ok: false, reason: "MALFORMED" };
    }

    static async resetPassword(token, password) {
        const r = await send("/auth/password/reset", { token, password });
        if (!r.ok) return r;
        return isText(r.body.withdrawalsPausedUntil)
            ? { ok: true, withdrawalsPausedUntil: r.body.withdrawalsPausedUntil }
            : { ok: false, reason: "MALFORMED" };
    }

    static async sendCode() {
        const r = await send("/auth/email/send-code", {}, { authed: true });
        if (!r.ok) return r;
        const b = r.body;
        return isText(b.emailMasked) && isWhole(b.expiresInSeconds) &&
            isWhole(b.resendAfterSeconds)
            ? { ok: true, emailMasked: b.emailMasked,
                expiresInSeconds: b.expiresInSeconds,
                resendAfterSeconds: b.resendAfterSeconds }
            : { ok: false, reason: "MALFORMED" };
    }

    static async verifyCode(code) {
        const r = await send("/auth/email/verify", { code }, { authed: true });
        if (!r.ok) return r;
        return r.body.emailVerified === true
            ? { ok: true, emailVerified: true }
            : { ok: false, reason: "MALFORMED" };
    }

    static async changeEmail(email) {
        const r = await send("/auth/email/change", { email }, { authed: true });
        if (!r.ok) return r;
        const b = r.body;
        return isText(b.emailMasked) && typeof b.codeSent === "boolean" &&
            isWhole(b.retryAfterSeconds)
            ? { ok: true, emailMasked: b.emailMasked, codeSent: b.codeSent,
                retryAfterSeconds: b.retryAfterSeconds,
                mailUnavailable: b.mail === "MAIL_UNAVAILABLE" }
            : { ok: false, reason: "MALFORMED" };
    }

}

export { AccountClient };
