// What the player reads when the server refuses something with a
// challenge. The board and the New challenge page share it.

// Step345 item9 (2026-12-23): server reason codes never reach
// the status line. Known codes map to one plain sentence with
// the next step; anything else falls back to the action's own
// plain sentence - the code itself is not shown either way.
const CHALLENGE_REASON_TEXT = Object.freeze({
    FULL: "That challenge is full. Pick another open challenge.",
    ALREADY_JOINED: "You have already joined that challenge.",
    INSUFFICIENT_FUNDS: "Your balance does not cover the " +
        "entry fee. Pick a lower entry.",
    TOO_MANY_OPEN: "You already have too many open " +
        "challenges. Finish or cancel one first.",
    NOT_FOUND: "That challenge is no longer there. " +
        "Refresh the board.",
    NOT_OPEN: "That challenge is no longer open. " +
        "Pick another one.",
    ALREADY_STARTED: "That challenge has already started.",
    NOT_READY: "Your table is not ready yet. " +
        "Refresh in a moment.",
    NOT_STARTED: "Your table is not ready yet. " +
        "Refresh in a moment.",
    NOT_ENOUGH_PLAYERS: "Your table is not ready yet - " +
        "it still needs another player.",
    TIER_LOCK: "That challenge is outside your tier.",
    TIER_BLOCKED: "That challenge is outside your tier.",
    LEVEL_WINDOW: "That challenge is outside your tier.",
    NOT_INVITED: "That challenge is private and you are " +
        "not invited.",
    NOT_FRIENDS: "You can only challenge a friend that " +
        "way. Add them first.",
    BAD_INVITEE: "That player could not be invited.",
    BAD_FEE: "That entry fee is not allowed. " +
        "Pick another table.",
    BAD_VENUE: "That table isn't open for this entry. " +
        "Pick another one.",
    BAD_CATEGORY: "Those challenge settings are not " +
        "allowed. Change them and try again.",
    BAD_SIZE: "Those challenge settings are not " +
        "allowed. Change them and try again.",
    PRIVATE_CATEGORY: "Those challenge settings are not " +
        "allowed. Change them and try again.",
    NOT_CREATOR: "Only the player who threw that " +
        "challenge can do that.",
    NOT_PARTICIPANT: "Only a player in that challenge " +
        "can do that.",
    SAME_DEVICE: "This account cannot enter that challenge.",
    PARTNER_ACCOUNT: "This account cannot enter that challenge.",
    UNAUTHENTICATED: "Sign in again, then try again.",
    NETWORK: "Could not reach the server. Check your " +
        "connection and try again.",
    TIMEOUT: "Could not reach the server. Check your " +
        "connection and try again.",
    REQUEST_FAILED: "Could not reach the server. Check " +
        "your connection and try again.",
    NO_CLIENT: "Challenges are not available right now. " +
        "Try again in a moment.",
    // Step424B: paid challenge refused by the money/compliance
    // gate while money is OFF - not maintenance, not a fault.
    // The free Practice challenge is the route that works.
    COMPLIANCE_NOT_AVAILABLE: "Paid challenges are not open " +
        "yet in this demo beta. Send a free Practice " +
        "challenge instead."
});

const CHALLENGE_ACTION_TEXT = Object.freeze({
    throw: "Could not throw that challenge. " +
        "Check the entry and try again.",
    join: "Could not join that challenge. " +
        "Refresh the board and try again.",
    enter: "Could not enter your table. " +
        "Refresh in a moment and try again.",
    rematch: "Could not start a rematch. " +
        "Refresh the board and try again.",
    cancel: "Could not cancel that challenge. " +
        "Refresh the board and try again.",
    decline: "Could not decline that challenge. " +
        "Refresh the board and try again.",
    load: "Could not load challenges. " +
        "Refresh the board and try again."
});

/** One plain sentence for a refused action. */
export function challengeFailureText(action, reason) {
    return CHALLENGE_REASON_TEXT[reason] ||
        CHALLENGE_ACTION_TEXT[action] ||
        CHALLENGE_ACTION_TEXT.load;
}
