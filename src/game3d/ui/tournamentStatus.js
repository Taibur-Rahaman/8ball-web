// ============================================================
// TOURNAMENT STATUS DISPLAY (Step 267, backlog A11 phase 8)
// ============================================================
//
// STATUS_DISPLAY / describeStatus moved verbatim out of
// TournamentLobbyView.js so the tournament list can load
// lazily (ui/lazyView.js) while TournamentDetailView -
// which stays eager: it carries the PLAY YOUR MATCH
// button, the waiting-room countdown/leave and receives
// server-event navigation - keeps importing the SAME map
// without dragging the list page into the entry chunk.
// TournamentLobbyView re-exports both names, so existing
// importers of the list module are unchanged.

/**
 * How a status is shown, and whether it can still be entered.
 *
 * `joinable` is a DISPLAY decision only - see the header. The
 * server owns the real one.
 */
export const STATUS_DISPLAY = Object.freeze({
    UPCOMING: { label: "OPEN", tone: "open", joinable: true },
    REGISTRATION: { label: "OPEN", tone: "open", joinable: true },
    FULL: { label: "FULL", tone: "closed", joinable: false },
    STARTING: { label: "STARTING", tone: "live", joinable: false },
    IN_PROGRESS: { label: "LIVE", tone: "live", joinable: false },
    FINISHED: { label: "FINISHED", tone: "closed", joinable: false },
    CANCELLED: { label: "CANCELLED", tone: "closed", joinable: false }
});

export function describeStatus(status) {

    return STATUS_DISPLAY[status] ||
        { label: String(status || "—"), tone: "closed",
            joinable: false };

}
