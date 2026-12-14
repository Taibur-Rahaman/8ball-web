import { API_BASE } from "./apiConfig.js";
import AuthClient from "./AuthClient.js";

// ============================================================
// PROFILE CLIENT
// ============================================================
//
// Reads the profile, match history and leaderboard.
//
// ---- display only ----
// Every figure this returns was calculated and stored by the
// server. Nothing here computes a rating, an XP total or a win
// rate, and nothing here can send one: the only write is
// updateProfile(), which posts username and avatar.
//
// Shaped like WalletClient deliberately - same {ok, ...} result,
// same never-throw contract - so a caller that already handles
// one handles this.

const REQUEST_TIMEOUT_MS = 15000;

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
                // The server's human reason (e.g. an unowned
                // avatar's how-to-earn), when it sent one.
                ...((payload && payload.message)
                    ? { message: payload.message }
                    : {}),
                ...((payload && payload.howToEarn)
                    ? { howToEarn: payload.howToEarn }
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

const ProfileClient = {

    /** The signed-in player's own profile. */
    getMyProfile() {
        return request("/profile/me");
    },

    /** Another player's public card. */
    getProfile(userId) {
        return request(`/profile/${encodeURIComponent(userId)}`);
    },

    /** The caller's own completed matches, newest first. */
    getHistory(limit = 10) {
        return request(`/profile/history?limit=${Number(limit) || 10}`);
    },

    /**
     * A page of the ladder. The ORDER is the server's; this only
     * asks for a page (and one of the server's two orderings:
     * "rating" or "winnings" Top winners) and renders what
     * comes back in the order it arrives. Names arrive already
     * starred for strangers; nothing is masked here.
     */
    getLeaderboard(page = 1, pageSize = 20, sort = "rating") {
        return request(
            `/profile/leaderboard?page=${Number(page) || 1}` +
            `&pageSize=${Number(pageSize) || 20}` +
            `&sort=${sort === "winnings" ? "winnings" : "rating"}`
        );
    },

    /**
     * The only write. Username, avatar and featuredBadges
     * are the only fields the endpoint reads; anything else
     * in this object is ignored server-side. Avatar and
     * featured badges are ownership-checked server-side.
     */
    updateProfile({ username, avatar, featuredBadges } = {}) {

        const body = {};

        if (username !== undefined) {
            body.username = username;
        }

        if (avatar !== undefined) {
            body.avatar = avatar;
        }

        if (featuredBadges !== undefined) {
            body.featuredBadges = featuredBadges;
        }

        return request("/profile/me", {
            method: "PATCH",
            body
        });

    }

};

export default ProfileClient;
