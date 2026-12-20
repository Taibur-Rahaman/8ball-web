import { API_BASE } from "./apiConfig.js";
import AuthClient from "./AuthClient.js";

// ============================================================
// SUPPORT CLIENT - report a problem (Step 213)
// ============================================================
//
// Two calls: file a general problem report, and read back
// your own reports and where each one stands.
//
//   POST /support/report-problem  { category, message, matchId? }
//   GET  /support/my-reports
//
// This is not the fair-play match report (FairPlayClient),
// which accuses an opponent. This one asks for help: the
// server stores the player's own words for staff and confirms
// receipt only - filing moves no money and reverses nothing,
// and the answer never promises an outcome or a reply time.
//
// Shaped like ProfileClient deliberately - same {ok, ...}
// result, same never-throw contract - so a caller that already
// handles one handles this. A refusal carries the server's
// human `message` when it sent one (validation, rate limit),
// ready to show as-is.

const REQUEST_TIMEOUT_MS = 15000;

/** The categories the server accepts, with player-facing words. */
export const PROBLEM_CATEGORIES = Object.freeze([
    Object.freeze({ id: "match", label: "A match" }),
    Object.freeze({ id: "payment", label: "Payment" }),
    Object.freeze({ id: "account", label: "My account" }),
    Object.freeze({ id: "bug", label: "Something broke" }),
    Object.freeze({ id: "other", label: "Something else" })
]);

/** Message bounds the server enforces (migration 079). */
export const PROBLEM_MESSAGE_MAX = 1000;

async function request(path, { method = "GET", body } = {}) {

    const token = AuthClient.accessToken;

    if (!token) {
        return { ok: false, reason: "UNAUTHENTICATED" };
    }

    const controller = typeof AbortController !== "undefined"
        ? new AbortController()
        : null;

    const timer = controller
        ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
        : null;

    try {

        const response = await fetch(`${API_BASE}${path}`, {
            method,
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`
            },
            body: body ? JSON.stringify(body) : undefined,
            signal: controller ? controller.signal : undefined
        });

        const payload = await response.json().catch(() => null);

        if (!response.ok || !payload || !payload.success) {

            return {
                ok: false,
                status: response.status,
                reason: (payload && payload.error) || "REQUEST_FAILED",
                // The server's human reason (validation, the
                // hourly rate limit), when it sent one.
                ...((payload && payload.message)
                    ? { message: payload.message }
                    : {})
            };

        }

        return { ok: true, ...payload };

    } catch (error) {

        return {
            ok: false,
            reason: error && error.name === "AbortError"
                ? "TIMEOUT"
                : "NETWORK"
        };

    } finally {

        if (timer) {
            clearTimeout(timer);
        }

    }

}

const SupportClient = {

    /**
     * Files one report. category is one of PROBLEM_CATEGORIES'
     * ids; message is the player's own words (1-1000 chars);
     * matchId is optional and only sent when given. On success
     * the answer is { ok: true, report: { id, category,
     * status, createdAt } } - receipt only, message not echoed.
     */
    reportProblem({ category, message, matchId } = {}) {

        const body = { category, message };

        if (matchId !== undefined && matchId !== null &&
            matchId !== "") {
            body.matchId = matchId;
        }

        return request("/support/report-problem", {
            method: "POST",
            body
        });

    },

    /**
     * The caller's own reports, newest first (server caps at
     * 20): { ok: true, reports: [{ id, category, status,
     * message, matchId, createdAt }] }.
     */
    myReports() {
        return request("/support/my-reports");
    }

};

export default SupportClient;
