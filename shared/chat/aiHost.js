// ============================================================
// AI HOST IDENTITY (Step456B, cycle24 batch B)
// ============================================================
//
// Global/World chat has exactly ONE automated host. This
// module is the single source of its identity, shared by the
// server (which posts as it) and the client (which badges
// it), so the two can never drift into two names.
//
// ---- WHY THIS CANNOT BE IMPERSONATED ----
// A host row is server speech: kind 'system', user_id null,
// username AI_HOST_NAME. Players can never post kind
// 'system' (ChatService.postMessage refuses it), and the
// name carries a space, which the username pattern
// (/^[A-Za-z0-9_]{3,30}$/) refuses at registration - so no
// player account can ever hold this name either. The public
// shape also carries aiHost:true, derived server-side from
// exactly that kind+name pair (ChatService.publicMessage);
// isAiHostMessage below is the client mirror and still
// requires the system kind, so a player message that merely
// copies the name in text never earns the badge.
//
// The host is NOT a player: it has no account, no UID, no
// rating, no wallet, and it is never counted in any online
// count. It never uses a human name.

export const AI_HOST_NAME = "8Ball Host";
export const AI_HOST_BADGE = "AI HOST";

/** Whether a public chat message is the AI Host speaking.
 *  Pure; shared by client rendering and tests. */
/** Whether a player-chosen username is a lookalike of the
 *  host identity (Step457B daily check). The exact name is
 *  already unregistrable (space), but "8Ball_Host",
 *  "8BallHost", "AIHost" and decorated variants passed the
 *  username pattern and read as the host in chat. Normalised
 *  (lowercase, underscores stripped) names that contain
 *  "8ballhost", or start/end with "aihost", are reserved:
 *  registration, profile rename and OAuth username minting
 *  all refuse/replace them. Pure; shared so every minting
 *  path applies the identical rule. */
export function isReservedAiHostUsername(username) {
    if (typeof username !== "string") {
        return false;
    }
    // Step458D: leet spellings read as the host in chat too
    // ("8Ball_H0st", "AIH057", "8B4llHo5t" all passed the
    // plain normalisation). Fold the common digit swaps
    // (0=o, 4=a, 5=s, 7=t; 1 reads as both l and i, so
    // both folds are checked) before the same test.
    // Normal names stay untouched: "HostKarim",
    // "GhostBall", "BallHost99", "Aisha_7".
    const base = username.toLowerCase().replace(/_/g, "");
    const fold = (one) => base
        .replace(/0/g, "o").replace(/4/g, "a")
        .replace(/5/g, "s").replace(/7/g, "t")
        .replace(/1/g, one);
    // Step459C: "xAIHostx" padded the exact host words and
    // passed while "x8BallHostx" was reserved - the same
    // includes() test now covers both spellings.
    // Step460C: the reversed spellings passed too -
    // "Host8Ball" / "HostAI" / "H0st8Ball" read as the host
    // with the words swapped. "host8ball" is safe anywhere;
    // "hostai" is anchored (start+end/digit/official/real/
    // x, or the tail) so a name like "GhostAisha", which
    // merely contains the letters, stays registrable.
    return [base, fold("l"), fold("i")].some((norm) =>
        norm.includes("8ballhost") ||
        norm.includes("aihost") ||
        norm.includes("host8ball") ||
        /^hostai($|\d|official|real|x$)/.test(norm) ||
        norm.endsWith("hostai"));
}

export function isAiHostMessage(message) {
    return Boolean(message) &&
        message.kind === "system" &&
        message.username === AI_HOST_NAME;
}
