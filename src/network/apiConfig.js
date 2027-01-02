// ============================================================
// API ORIGIN
// ============================================================
//
// ONE place that decides where the backend lives. AuthClient,
// WalletClient and NetworkManager all import from here, so a
// phone, a desktop browser and a deployed build each reach the
// right host without any of them hard-coding an address.
//
// ---- WHY NOT JUST HARD-CODE THE LAN IP ----
// "http://localhost:3000" is correct on the development PC and
// wrong on every other device: on a phone, localhost is the
// phone. Replacing it with "http://192.168.0.186:3000" only
// moves the problem - that address breaks the moment the router
// hands out a different lease, someone tests from a second
// machine, or the project is deployed.
//
// ---- HOW IT RESOLVES ----
// The backend is served from the SAME HOST as the page, on the
// API port. So the browser's own location.hostname is the
// answer, whatever it happens to be:
//
//   desktop  http://localhost:5173      -> http://localhost:3000
//   phone    http://192.168.0.186:5173  -> http://192.168.0.186:3000
//   laptop   http://192.168.0.42:5173   -> http://192.168.0.42:3000
//
// Nothing to edit when the IP changes, and no device-specific
// build.
//
// ---- ESCAPE HATCHES, in priority order ----
// 1. VITE_API_ORIGIN - an explicit override in .env for the case
//    where the API genuinely is on another host (a staging box,
//    or a deployment where the API sits behind its own domain).
// 2. Same-origin when the page is served on the API port itself,
//    e.g. a production build served by Express.
// 3. hostname + API_PORT, the development default described
//    above.
// 4. "http://localhost:3000" as a last resort for non-browser
//    contexts - Node tests import these modules and there is no
//    window there.

import { BASE_PATH, withBase } from "../basePath.js";

export { BASE_PATH, withBase };

/** The port the Express/Socket.IO server listens on. */
export const API_PORT = 3000;

/** Ports the Vite dev server may be reached on. */
const DEV_PORTS = new Set(["5173", "4173"]);

function readEnvOverride() {

    // import.meta.env exists under Vite and nowhere else, so it
    // is read defensively - a bare reference would throw in the
    // Node test runner.
    try {
        if (typeof import.meta !== "undefined" && import.meta.env) {
            const value = import.meta.env.VITE_API_ORIGIN;
            if (typeof value === "string" && value.trim() !== "") {
                return value.trim().replace(/\/+$/, "");
            }
        }
    } catch {
        // Not a Vite context. Fall through.
    }

    return null;

}

/**
 * Resolves the backend origin for the current context.
 *
 * @param {object} [loc] - injectable for tests. Defaults to
 *   window.location when a browser is present.
 * @returns {string} an origin with no trailing slash.
 */
export function resolveApiOrigin(loc) {

    const override = readEnvOverride();

    if (override) {
        return override;
    }

    const location =
        loc ||
        (typeof window !== "undefined" ? window.location : null);

    if (!location || !location.hostname) {

        // Node, a worker, a test - nothing to derive from.
        return `http://localhost:${API_PORT}`;

    }

    const protocol =
        location.protocol === "https:" ? "https:" : "http:";

    const hostname = location.hostname;
    const port = String(location.port || "");

    // Served by the API host itself (a production build behind
    // Express): stay same-origin so cookies and CORS are moot.
    if (port === String(API_PORT)) {
        return `${protocol}//${hostname}:${API_PORT}`;
    }

    // ---- VITE DEV SERVER: SAME ORIGIN, VIA THE PROXY (CP273) ----
    //
    // This used to return `${protocol}//${hostname}:${API_PORT}`,
    // which is a DIFFERENT ORIGIN from the page. Ordinary browsers
    // handle that with CORS; the QA browser used for checkpoint
    // inspection does not, and CP272 measured every page-initiated
    // request to :3000 failing at the network layer while a direct
    // tab to the same URL answered normally. Authentication was
    // unreachable from the page, so the lobby, the match and all
    // of gameplay were unreachable with it.
    //
    // The empty string means "relative", so API_BASE becomes
    // "/api" and the socket connects to the page's own origin.
    // vite.config.js proxies /api and /socket.io to the API port,
    // which means:
    //
    //   browser -> localhost:5173/api/... -> localhost:3000/api/...
    //
    // and the browser never needs cross-origin access at all.
    //
    // This is BETTER for the LAN-phone case the header describes,
    // not worse: the phone now reaches the API through the same
    // dev server that served it the page, so there is one origin
    // to trust and no second port to expose. VITE_API_ORIGIN above
    // still overrides everything when the API genuinely lives
    // elsewhere.
    if (DEV_PORTS.has(port)) {
        return "";
    }

    // Anything else - a real deployment on 80/443 - is assumed
    // to serve the API on the same origin behind a reverse
    // proxy. An explicit VITE_API_ORIGIN overrides this.
    if (port === "") {
        return `${protocol}//${hostname}`;
    }

    return `${protocol}//${hostname}:${API_PORT}`;

}

/** The backend origin, e.g. "http://192.168.0.186:3000". */
export const API_ORIGIN = resolveApiOrigin();

/** The REST root, e.g. "http://192.168.0.186:3000/api". */
export const API_BASE = `${API_ORIGIN}${withBase("/api")}`;

/** Socket.IO endpoint path under the base, e.g. "/play/socket.io". */
export const SOCKET_PATH = withBase("/socket.io");
