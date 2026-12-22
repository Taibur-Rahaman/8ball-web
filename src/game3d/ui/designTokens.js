// ============================================================
// DESIGN TOKENS - ONE PALETTE, DECLARED ONCE
// ============================================================
//
// Every view in this directory injects its own stylesheet through
// its own private `ensureStyle()`, and ten of them open with some
// variation of:
//
//     .p3d-lobby { --p3d-gold: #e9c877; }
//
// The same hex is retyped in LobbyView, ProfileView,
// LeaderboardView, MatchResultView, TournamentLobbyView,
// TournamentDetailView, TournamentJoinDialog, TournamentOverlay
// and TournamentBracket, and two more literals - #f0d79a for a
// value and #8fe3a8 for a prize - travel with it unnamed. There is
// no single place to change the product's colour, so in practice
// nobody changes it; they add another one.
//
// This file is that single place.
//
// ---- ADDITIVE, ON PURPOSE ----
//
// Nothing here removes or renames anything. The tokens are
// declared on :root, so a view that still says
// `.p3d-lobby { --p3d-gold: #e9c877; }` simply shadows the root
// value with the identical value and renders exactly as before.
// That matters more than tidiness here: `.p3d-lobby` and
// `.p3d-lobby__status` are load-bearing selectors in five
// Playwright specs - matchmaking, two-player-match, gameplay-shot,
// gameplay-sync and gameplay-timeout - and matchmaking.spec.js:56
// documents a deliberate class collision between the searching
// overlay and the lobby's own status line. A rename here would be
// a rename in the test suite, and this checkpoint cannot run that
// suite.
//
// So views adopt these tokens one at a time, under test, as they
// are next edited. The duplication stops growing today; it is
// removed later, deliberately.
//
// ---- WHY THE VALUES ARE NOT NEW ----
//
// Every literal below was read out of a view that already ships
// it. This file renames nothing and re-tunes nothing - it is a
// faithful extraction, so adopting it cannot change a pixel. A
// token whose value was invented here would make that claim
// false and would turn the first adoption into a redesign.

/**
 * Shared stylesheet injector.
 *
 * Ten views each carry a private copy of exactly this function,
 * differing only in the id they close over. The id is a parameter
 * instead, which is the whole difference.
 *
 * Idempotent by id: a view may call it on every render, and the
 * second call is a lookup. That is the existing contract in all
 * ten copies and it is preserved exactly.
 *
 * @param {Document} doc
 * @param {string} id - unique per stylesheet, not per element.
 * @param {string} css
 * @returns {boolean} true when this call injected it.
 */
export function ensureStyle(doc, id, css) {

    if (!doc || typeof doc.getElementById !== "function") {
        return false;
    }

    if (doc.getElementById(id)) {
        return false;
    }

    const style = doc.createElement("style");

    style.id = id;
    style.textContent = css;

    doc.head.appendChild(style);

    return true;

}


export const TOKEN_STYLE_ID = "p3d-tokens";


/**
 * The palette, the scale and the surfaces.
 *
 * Declared on :root rather than on a wrapper class so a view gets
 * them without opting in, including the overlays built as raw DOM
 * in main3d.js which belong to no view at all.
 */
export const TOKENS_CSS = `
:root {
    /* ---- brand ----
     * gold is the product's single accent. The bright variant is
     * the value colour (balances, fees); the deep variant is the
     * low end of the two progress gradients in ProfileView and
     * MatchResultView. */
    --p3d-gold: #e9c877;
    --p3d-gold-bright: #f0d79a;
    --p3d-gold-deep: #bf9a4e;
    --p3d-gold-wash: rgba(233, 200, 119, 0.16);
    --p3d-gold-edge: rgba(233, 200, 119, 0.45);

    /* ---- money ----
     * Money is never styled with the brand accent alone. A prize
     * and a shortfall must not look alike at a glance on a phone,
     * which is the only reason these are two tokens and not one. */
    --p3d-prize: #8fe3a8;
    --p3d-debit: #e8a0a0;

    /* ---- state ----
     * busy is deliberately not warn. Waiting for the server is
     * not a problem, and colouring it like one teaches players to
     * distrust the screen during normal play. */
    --p3d-busy: #cfd6e2;
    --p3d-warn: #e9c877;
    --p3d-error: #ff8080;
    --p3d-ok: #8fe3a8;

    /* ---- text ---- */
    --p3d-text: rgba(255, 255, 255, 0.92);
    --p3d-text-soft: rgba(255, 255, 255, 0.82);
    --p3d-text-dim: rgba(255, 255, 255, 0.66);
    --p3d-text-faint: rgba(255, 255, 255, 0.4);

    /* ---- surfaces ----
     * The two stops of the room-card gradient in LobbyView, named.
     * Kept as separate tokens rather than one gradient token so a
     * flat panel and a card can share the same family. */
    --p3d-surface-1: rgba(32, 41, 26, 0.92);
    --p3d-surface-2: rgba(13, 18, 13, 0.92);
    --p3d-surface-raised: rgba(255, 255, 255, 0.05);
    --p3d-hairline: rgba(255, 255, 255, 0.12);
    --p3d-edge: rgba(255, 255, 255, 0.14);

    /* ---- type ----
     * The clamp() pairs already in use, named by role. Every one
     * is viewport-relative because the same HUD has to read on a
     * phone held at arm's length and on a desktop monitor. */
    --p3d-font: system-ui, sans-serif;
    --p3d-type-brand: 800 clamp(16px, 2.1vw, 26px)/1 var(--p3d-font);
    --p3d-type-heading: 800 clamp(13px, 1.4vw, 18px)/1 var(--p3d-font);
    --p3d-type-value: 800 clamp(17px, 2vw, 26px)/1.1 var(--p3d-font);
    --p3d-type-body: 500 clamp(11px, 1vw, 14px)/1.35 var(--p3d-font);
    --p3d-type-label: 700 clamp(9px, 0.8vw, 11px)/1 var(--p3d-font);
    --p3d-track: 0.08em;

    /* ---- space and shape ---- */
    --p3d-gap-1: 6px;
    --p3d-gap-2: clamp(8px, 1.2vw, 14px);
    --p3d-gap-3: clamp(12px, 1.8vw, 24px);
    --p3d-pad-card: clamp(12px, 1.3vw, 18px);
    --p3d-radius: 10px;
    --p3d-radius-card: 16px;

    /* ---- touch ----
     * 44px is the floor the per-file media queries already use.
     * Naming it means the next control inherits the decision
     * instead of re-deriving it. */
    --p3d-touch-min: 44px;
}
`;


/**
 * Injects the token sheet. Safe to call from every view's own
 * ensureStyle path; the id makes repeat calls free.
 *
 * @param {Document} doc
 * @returns {boolean}
 */
export function ensureTokens(doc) {
    return ensureStyle(doc, TOKEN_STYLE_ID, TOKENS_CSS);
}


export default ensureTokens;
