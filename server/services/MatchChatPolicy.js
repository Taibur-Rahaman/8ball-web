// ============================================================
// MATCH CHAT POLICY (Wave24-A, 2026-12-17)
// ============================================================
//
// Server authority for in-match free typing: only against an
// accepted friend or a clubmate (Sir's rule). Phrase/emoji
// quick chat (pool:emote) is unchanged for everyone seated
// or watching. This module only answers the relation
// question; the socket handler in server.js owns seating,
// cooldown and content validation (ChatService.validateBody,
// so links/wallets/profanity rules match World chat).

import { matchFreeTextAllowed } from "../../shared/constants/Emotes.js";

export { matchFreeTextAllowed };

/**
 * Are a and b accepted friends or members of the same club?
 * One parameterised query; ids come from the verified socket
 * and the match roster, never from a client payload.
 */
export async function areMatchChatRelated(db, a, b) {
    if (!db || !a || !b || a === b) {
        return { isFriend: false, isClubmate: false };
    }
    const { rows } = await db.query(
        `SELECT
           EXISTS (SELECT 1 FROM friendships
                    WHERE status = 'ACCEPTED'
                      AND ((requester_id = $1 AND addressee_id = $2)
                        OR (requester_id = $2 AND addressee_id = $1))
                  ) AS is_friend,
           EXISTS (SELECT 1 FROM club_members m1
                     JOIN club_members m2
                       ON m2.club_id = m1.club_id
                    WHERE m1.user_id = $1 AND m2.user_id = $2
                  ) AS is_clubmate`,
        [a, b]
    );
    const row = rows[0] || {};
    return {
        isFriend: row.is_friend === true,
        isClubmate: row.is_clubmate === true
    };
}
