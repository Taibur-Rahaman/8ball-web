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

const CREATION_FIELDS = ["matchId", "botId", "botPersona", "hiddenPointBand", "aiLevel", "stake"];

function validate(entry) {
    if (!entry || typeof entry !== "object") return "entry must be an object";
    for (const field of REQUIRED_FIELDS) {
        if (entry[field] === undefined || entry[field] === null || entry[field] === "") {
            return `missing required field: ${field}`;
        }
    }
    if (!["PLAYER_WIN", "BOT_WIN", "DRAW", "ABANDONED"].includes(entry.result)) {
        return `result must be PLAYER_WIN, BOT_WIN, DRAW or ABANDONED, got ${entry.result}`;
    }
    if (typeof entry.stake !== "number" || entry.stake < 0) {
        return "stake must be a non-negative number (USDT)";
    }
    return null;
}

/**
 * A creation entry: same fields as record() except `result`,
 * which is not known until the match ends. Validates the rest
 * so a creation can never be half-recorded either.
 */
function validateCreation(entry) {
    if (!entry || typeof entry !== "object") return "entry must be an object";
    for (const field of CREATION_FIELDS) {
        if (entry[field] === undefined || entry[field] === null || entry[field] === "") {
            return `missing required field: ${field}`;
        }
    }
    if (entry.result !== undefined && entry.result !== null) {
        return "a creation entry carries no result yet — use recordResult() at settlement";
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
                // ABANDONED (Wave 11): nobody won - null, like a
                // CREATED entry, never a bot win.
                playerWon: entry.result === "ABANDONED"
                    ? null : entry.result === "PLAYER_WIN",
                // Assignment source: "hidden-point" or a fallback —
                // the audit must be able to tell them apart.
                assignmentSource: entry.assignmentSource || null,
                playerId: entry.playerId || null,
                // A finished entry; a creation entry (recordCreation)
                // carries "CREATED" until recordResult() settles it.
                status: "SETTLED"
            };
            entries.push(stored);
            while (entries.length > BOT_AUDIT_MAX_ENTRIES) entries.shift();
            return { ok: true, seq: stored.seq };
        },

        /**
         * Record a bot match at creation (fill time), before the
         * result exists. The entry is completed later by
         * recordResult(). An audit failure here must never roll
         * back a match: the caller records AFTER the fill COMMITs
         * and treats { ok: false } as a log gap, not a match
         * failure.
         */
        recordCreation(entry) {
            const error = validateCreation(entry);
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
                result: null,
                playerWon: null,
                assignmentSource: entry.assignmentSource || null,
                playerId: entry.playerId || null,
                status: "CREATED"
            };
            entries.push(stored);
            while (entries.length > BOT_AUDIT_MAX_ENTRIES) entries.shift();
            return { ok: true, seq: stored.seq };
        },

        /**
         * Complete a creation entry with the match result. Refuses
         * an unknown seq, a bad result, and a second result for the
         * same match — a match settles once, and a duplicate report
         * must not rewrite its audit. Like recordCreation, the
         * caller treats { ok: false } as a log gap: the match
         * already finished, the audit just missed it.
         */
        recordResult(seq, result) {
            // ABANDONED (Wave 11, 2026-12-15): the stale
            // PLAYING bot-match cleanup closes a match nobody
            // finished. It is a terminal audit outcome, not a
            // win for either side - playerWon stays null and
            // the win-rate reads below exclude it like DRAW.
            if (!["PLAYER_WIN", "BOT_WIN", "DRAW", "ABANDONED"].includes(result)) {
                return { ok: false, error: `result must be PLAYER_WIN, BOT_WIN, DRAW or ABANDONED, got ${result}` };
            }
            const found = entries.find((e) => e.seq === seq);
            if (!found) return { ok: false, error: `no audit entry with seq ${seq}` };
            if (found.result !== null) {
                return { ok: false, error: `audit entry ${seq} already has result ${found.result}` };
            }
            found.result = result;
            found.playerWon = result === "ABANDONED"
                ? null : result === "PLAYER_WIN";
            found.status = result === "ABANDONED"
                ? "ABANDONED" : "SETTLED";
            return { ok: true, seq };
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
                // A CREATED entry has no result yet: it is a match
                // still being played, not a loss. Counting it would
                // drag the rate down for every open match.
                e.result !== null && e.result !== "DRAW" &&
                e.result !== "ABANDONED" &&
                (band === null || e.hiddenPointBand === band) &&
                (persona === null || e.botPersona === persona) &&
                (stakeBand === null || e.stakeBand === stakeBand)
            ).slice(-window);
            if (filtered.length === 0) return null;
            return filtered.filter((e) => e.playerWon).length / filtered.length;
        },

        /** Totals for an internal dashboard: never sent to players. */
        summary() {
            const decisive = entries.filter((e) =>
                e.result !== null && e.result !== "DRAW" &&
                e.result !== "ABANDONED");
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
