// ============================================================
// HOUSE COMPUTER FALLBACK - database reads for the sweepers
// ============================================================
//
// Read-only queries used by the disclosed House Computer fallback
// in server.js. Every write those sweeps make goes through the
// existing services (MatchService.joinPaidMatch,
// MatchService.readyAndCheckMatch, TournamentService.register,
// TournamentService.start, settlePaidMatch), so this file holds
// no money path and no state.
//
// House bots are identified server-side by their @8ball.bot email
// domain. Nothing here exposes an email: callers only receive ids,
// counts and timestamps.

export const HOUSE_BOT_EMAIL_LIKE = "%@8ball.bot";

/**
 * Paid 1v1 WAITING matches with exactly one seated human, no bot
 * seated, and nobody else left to join for at least `waitMs`.
 *
 * One row per match. The caller checks online presence and the
 * per-process decline/offer state.
 */
export async function listPaidHouseOfferCandidates(pool, {
    waitMs = 10_000,
    limit = 50
} = {}) {
    const r = await pool.query(
        `
        SELECT m.id AS match_id,
               m.entry_fee,
               m.created_at,
               mp.user_id AS human_id
        FROM matches m
        JOIN match_players mp
          ON mp.match_id = m.id
         AND mp.status IN ('JOINED', 'READY')
        JOIN users u ON u.id = mp.user_id
        WHERE m.mode = '1V1'
          AND m.status = 'WAITING'
          AND m.entry_fee > 0
          AND m.tournament_id IS NULL
          AND m.challenge_id IS NULL
          AND lower(u.email) NOT LIKE $1
          AND COALESCE(m.last_activity_at, m.created_at)
              <= NOW() - ($2 * INTERVAL '1 millisecond')
          AND (SELECT COUNT(*) FROM match_players x
                WHERE x.match_id = m.id) = 1
          AND NOT EXISTS (
              SELECT 1 FROM match_players mb
              JOIN users ub ON ub.id = mb.user_id
              WHERE mb.match_id = m.id
                AND lower(ub.email) LIKE $1
          )
        ORDER BY m.created_at ASC
        LIMIT $3
        `,
        [HOUSE_BOT_EMAIL_LIKE, waitMs, limit]
    );
    return r.rows;
}

/**
 * One human's waiting status in a single paid match: used by
 * houseBot:accept to confirm the caller is the lone waiting human
 * before a bot is seated.
 */
export async function getWaitingPaidMatchForHuman(pool, matchId, userId) {
    const r = await pool.query(
        `
        SELECT m.id,
               m.mode,
               m.status,
               m.entry_fee,
               m.tournament_id,
               m.challenge_id,
               (SELECT COUNT(*)::int FROM match_players x
                 WHERE x.match_id = m.id) AS player_count,
               EXISTS (
                   SELECT 1 FROM match_players mine
                   WHERE mine.match_id = m.id AND mine.user_id = $2
               ) AS is_seated
        FROM matches m
        WHERE m.id = $1
        `,
        [matchId, userId]
    );
    return r.rows[0] || null;
}

/**
 * Open tournaments (no bracket yet) that still have seats to fill
 * and at least one registered human whose wait is at least
 * `waitMs` old.
 *
 * Wait time is measured from the MOST RECENT human registration,
 * so every registered human gets the full window to be joined by
 * another human before the house fills the remaining seats.
 */
export async function listOpenTournamentsForHouseFill(pool, {
    waitMs = 10_000,
    limit = 10
} = {}) {
    const r = await pool.query(
        `
        SELECT t.id,
               t.name,
               t.status,
               t.entry_fee,
               t.max_players,
               t.registered_players,
               t.registration_closes_at,
               h.human_count,
               h.last_human_at
        FROM tournaments t
        JOIN LATERAL (
            SELECT COUNT(*)::int AS human_count,
                   MAX(tp.registered_at) AS last_human_at
            FROM tournament_players tp
            JOIN users u ON u.id = tp.user_id
            WHERE tp.tournament_id = t.id
              AND tp.status <> 'WITHDRAWN'
              AND lower(u.email) NOT LIKE $1
        ) h ON TRUE
        WHERE t.bracket IS NULL
          AND t.status IN ('UPCOMING', 'REGISTRATION')
          AND t.registered_players < t.max_players
          AND (t.registration_closes_at IS NULL
               OR t.registration_closes_at > NOW())
          AND h.human_count >= 1
          AND h.last_human_at
              <= NOW() - ($2 * INTERVAL '1 millisecond')
        ORDER BY t.created_at ASC
        LIMIT $3
        `,
        [HOUSE_BOT_EMAIL_LIKE, waitMs, limit]
    );
    return r.rows;
}

/**
 * WAITING tournament matches that contain at least one house-bot
 * seat, grouped per match with each seat's ready status.
 *
 * Used to (a) mark the bot READY so a human's paidMatch:ready starts
 * the game through the existing handler, (b) start the game on the
 * server when the human readied first, and (c) resolve bot-vs-bot
 * matches with a random winner.
 */
export async function listWaitingTournamentBotMatches(pool, {
    limit = 50
} = {}) {
    const r = await pool.query(
        `
        SELECT m.id AS match_id,
               m.tournament_id,
               m.tournament_match_id,
               m.entry_fee,
               m.mode,
               mp.user_id,
               mp.seat_number,
               mp.status AS player_status,
               (lower(u.email) LIKE $1) AS house_bot
        FROM matches m
        JOIN match_players mp ON mp.match_id = m.id
        JOIN users u ON u.id = mp.user_id
        WHERE m.status = 'WAITING'
          AND m.tournament_id IS NOT NULL
          AND EXISTS (
              SELECT 1 FROM match_players mb
              JOIN users ub ON ub.id = mb.user_id
              WHERE mb.match_id = m.id
                AND lower(ub.email) LIKE $1
          )
        ORDER BY m.created_at ASC, mp.seat_number ASC
        LIMIT $2
        `,
        [HOUSE_BOT_EMAIL_LIKE, limit]
    );

    const grouped = new Map();

    for (const row of r.rows) {
        let entry = grouped.get(row.match_id);

        if (!entry) {
            entry = {
                matchId: row.match_id,
                tournamentId: row.tournament_id,
                tournamentMatchId: row.tournament_match_id,
                entryFee: Number(row.entry_fee),
                mode: row.mode,
                players: []
            };
            grouped.set(row.match_id, entry);
        }

        entry.players.push({
            userId: row.user_id,
            seatNumber: row.seat_number,
            status: row.player_status,
            houseBot: row.house_bot === true
        });
    }

    return [...grouped.values()];
}

/**
 * A tournament match row in the shape createPaidGameSession /
 * startAuthoritativeGame expects (matches table columns).
 */
export async function getMatchRow(pool, matchId) {
    const r = await pool.query(
        `SELECT * FROM matches WHERE id = $1`,
        [matchId]
    );
    return r.rows[0] || null;
}
