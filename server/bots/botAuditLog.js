// ============================================================
// BOT AUDIT LOG (WS3, 2026-12-12) — plan §10
// ============================================================
//
// Internal, server-side ONLY: every bot match is logged with bot
// persona, hidden-point band, AI level, stake and result, so Sir
// can verify the 30-40% player win target and that no bot is
// farming a player. NEVER shown to players, NEVER sent to the
// client — there is no route serving this log, and no function
// here formats it for a client response.
//
// Storage: in-memory, append-only, capped at 10,000 entries
// (oldest dropped). A database table is NOT done — that is open
// work for the workstream that owns migrations; until then the
// log lives for the life of the server process.

export const BOT_AUDIT_MAX_ENTRIES = 10000;

const REQUIRED_FIELDS = ["matchId", "botId", "botPersona", "hiddenPointBand", "aiLevel", "stake", "result"];

function validate(entry) {
    if (!entry || typeof entry !== "object") return "entry must be an object";
    for (const field of REQUIRED_FIELDS) {
        if (entry[field] === undefined || entry[field] === null || entry[field] === "") {
            return `missing required field: ${field}`;
        }
    }
    if (!["PLAYER_WIN", "BOT_WIN", "DRAW"].includes(entry.result)) {
        return `result must be PLAYER_WIN, BOT_WIN or DRAW, got ${entry.result}`;
    }
    if (typeof entry.stake !== "number" || entry.stake < 0) {
        return "stake must be a non-negative number (USDT)";
    }
    return null;
}

/**
 * One audit log. `createBotAuditLog()` so tests get a fresh log
 * and the server holds exactly one. `playerWon` is derived from
 * `result` (DRAW counts as neither).
 */
export function createBotAuditLog({ now = () => new Date().toISOString() } = {}) {
    const entries = [];

    return {
        record(entry) {
            const error = validate(entry);
            if (error) return { ok: false, error };
            const stored = {
                seq: entries.length === 0 ? 1 : entries[entries.length - 1].seq + 1,
                at: now(),
                matchId: entry.matchId,
                botId: entry.botId,
                botPersona: entry.botPersona,
                hiddenPointBand: entry.hiddenPointBand,
                aiLevel: entry.aiLevel,
                stake: entry.stake,
                stakeBand: entry.stakeBand || null,
                result: entry.result,
                playerWon: entry.result === "PLAYER_WIN",
                // Assignment source: "hidden-point" or a fallback —
                // the audit must be able to tell them apart.
                assignmentSource: entry.assignmentSource || null,
                playerId: entry.playerId || null
            };
            entries.push(stored);
            while (entries.length > BOT_AUDIT_MAX_ENTRIES) entries.shift();
            return { ok: true, seq: stored.seq };
        },

        count() { return entries.length; },

        /** Most recent n entries, newest first. Internal use only. */
        recent(n = 50) {
            return [...entries].slice(-n).reverse();
        },

        /**
         * Rolling player win rate over the last `window` entries,
         * optionally filtered by band / persona / stake band.
         * Draws are excluded from the rate. Null when no decisive
         * match matches the filter.
         */
        rollingPlayerWinRate({ band = null, persona = null, stakeBand = null, window = 20 } = {}) {
            const filtered = entries.filter((e) =>
                e.result !== "DRAW" &&
                (band === null || e.hiddenPointBand === band) &&
                (persona === null || e.botPersona === persona) &&
                (stakeBand === null || e.stakeBand === stakeBand)
            ).slice(-window);
            if (filtered.length === 0) return null;
            return filtered.filter((e) => e.playerWon).length / filtered.length;
        },

        /** Totals for an internal dashboard: never sent to players. */
        summary() {
            const decisive = entries.filter((e) => e.result !== "DRAW");
            const byPersona = {};
            const byBand = {};
            for (const e of entries) {
                byPersona[e.botPersona] = (byPersona[e.botPersona] || 0) + 1;
                byBand[e.hiddenPointBand] = (byBand[e.hiddenPointBand] || 0) + 1;
            }
            return {
                total: entries.length,
                decisive: decisive.length,
                playerWinRate: decisive.length === 0
                    ? null
                    : decisive.filter((e) => e.playerWon).length / decisive.length,
                byPersona,
                byBand
            };
        }
    };
}

/** The server's single log instance. */
export const botAuditLog = createBotAuditLog();
