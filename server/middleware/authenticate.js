import AuthService from "../services/AuthService.js";

// ============================================================
// EXPRESS AUTH MIDDLEWARE
// ============================================================
//
// Sets req.userId from a verified access token. Any route mounted
// behind this can trust req.userId; it must never read a user id
// out of the request body.

export function authenticate(req, res, next) {

    const header = req.get("authorization") || "";

    const [scheme, token] = header.split(" ");

    if (scheme !== "Bearer" || !token) {

        return res.status(401).json({
            success: false,
            // Step497 audit: bespoke clients classify failures
            // from payload.error; without it a dead session read
            // as REQUEST_FAILED, never UNAUTHENTICATED.
            error: "UNAUTHENTICATED",
            code: "TOKEN_MISSING",
            message: "Missing bearer token."
        });

    }

    try {

        const payload =
            AuthService.verifyAccessToken(token);

        req.userId = payload.sub;
        req.username = payload.username;

        return next();

    } catch (error) {

        const expired = error.name === "TokenExpiredError";

        return res.status(401).json({
            success: false,
            error: "UNAUTHENTICATED",
            code: expired
                ? "TOKEN_EXPIRED"
                : "TOKEN_INVALID",
            message: expired
                ? "Access token has expired."
                : "Invalid access token."
        });

    }

}

export default authenticate;
