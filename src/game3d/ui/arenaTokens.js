// ============================================================
// ARENA DESIGN TOKENS - THE NEW PALETTE, DECLARED ONCE
// ============================================================
//
// designTokens.js extracted the SHIPPING palette: every `--p3d-*`
// value in it was read out of a view that already rendered it, so
// adopting it could not change a pixel. That file says so at
// length, and it is still true.
//
// This file is the opposite kind of thing and has to be honest
// about it. These values are NEW. They come from the Arena design
// direction, not from any screen in this repository, so the first
// screen that adopts them WILL look different. That is the point -
// but it means this sheet must never be injected implicitly.
//
// ---- WHY A SEPARATE SHEET AND A SEPARATE ID ----
//
// `--p3d-*` and `--arena-*` coexist. Nothing here renames,
// removes, re-tunes or shadows a legacy token, and gold is NOT
// globally remapped to lime: the Arena palette keeps its own gold
// for USDT, prizes and premium venue accents exactly as the
// handoff specifies, and the legacy `--p3d-gold` family is left
// alone for the ten views still using it.
//
// Injection is opt-in per view via ensureArenaTokens(doc). Until a
// screen calls it, this file changes nothing - which is what makes
// the checkpoint reversible by deleting one file.
//
// ---- THE ARCHITECTURE IS NOT NEW ----
//
// ensureStyle() already solves idempotent, id-keyed injection for
// designTokens.js and overlayPrimitive.js. It is imported here
// rather than reimplemented, so there is one injector in the
// codebase and this sheet behaves exactly like the other two.
//
// ---- FONTS: NOT LOADED, DELIBERATELY ----
//
// The handoff asks for Barlow Condensed (display), Barlow (body)
// and JetBrains Mono (ids and wallet addresses). None of the three
// is present in this repository: there is no font file, no
// @font-face rule and no stylesheet link anywhere in src/ or
// index.html. Adding a font dependency or a remote stylesheet is
// out of scope for this checkpoint and remote loading was not
// approved, so each family is declared with the intended name
// FIRST and a real local fallback behind it. If the fonts are
// installed on the viewer's system, or added locally later, the
// token starts resolving to them with no further change here.
// Until then the stack degrades to a system sans and a system
// mono. See the report for the full limitation.

import { ensureStyle } from "./designTokens.js";


export const ARENA_TOKEN_STYLE_ID = "arena-tokens";


/**
 * The Arena palette, scale, shape and motion rules.
 *
 * Declared on :root for the same reason designTokens.js is: the
 * overlays built as raw DOM in main3d.js belong to no view and
 * cannot opt in through a wrapper class.
 */
export const ARENA_TOKENS_CSS = `
:root {
    /* ---- ground and cards ----
     * One near-black ground and two card surfaces. The two cards
     * are separate tokens, not one with an opacity, because a card
     * on a card has to stay legible without stacking alpha. */
    --arena-bg: #070A07;
    --arena-card-1: #0D120D;
    --arena-card-2: #161F16;
    --arena-card-3: #20291A;
    --arena-line: #283528;
    --arena-muted: #A9B2A2;

    /* ---- action lime ----
     * The primary action colour and its two darker steps, for
     * hover/active and for gradient low ends. */
    --arena-lime: #C6FF5A;
    --arena-lime-2: #9BE22D;
    --arena-lime-3: #78B81C;

    /* ---- gold: USDT, prizes and premium venue accents ONLY ----
     * Not a second brand colour. Lime is the action colour; gold
     * marks money and premium venues. Keeping them apart is the
     * whole reason these are distinct families. */
    --arena-gold: #F7D250;
    --arena-gold-2: #F2C14E;
    --arena-gold-3: #C9A44A;

    /* ---- text ---- */
    --arena-text: #EEF1E8;

    /* ---- type ----
     * Intended family first, real fallback behind. No font is
     * loaded by this sheet - see the header note. */
    --arena-font-display: "Barlow Condensed", "Barlow",
        system-ui, sans-serif;
    --arena-font-body: "Barlow", system-ui, sans-serif;
    --arena-font-mono: "JetBrains Mono", ui-monospace,
        SFMono-Regular, Menlo, Consolas, monospace;

    /* ---- spacing scale: 4 8 12 16 24 32 ---- */
    --arena-space-1: 4px;
    --arena-space-2: 8px;
    --arena-space-3: 12px;
    --arena-space-4: 16px;
    --arena-space-5: 24px;
    --arena-space-6: 32px;

    /* ---- radius scale: 10 12 14 22 and pill ---- */
    --arena-radius-1: 10px;
    --arena-radius-2: 12px;
    --arena-radius-3: 14px;
    --arena-radius-4: 22px;
    --arena-radius-pill: 999px;

    /* ---- touch ----
     * Same 44px floor the legacy sheet names, restated in this
     * namespace so an Arena control does not have to reach across
     * into --p3d-* for it. */
    --arena-touch-min: 44px;

    /* ---- keyboard focus ----
     * A visible 2px lime ring. Width and colour are separate
     * tokens so a control on a lime surface can swap the colour
     * without losing the width. */
    --arena-focus-width: 2px;
    --arena-focus-color: var(--arena-lime);
    --arena-focus-ring: 0 0 0 var(--arena-focus-width)
        var(--arena-focus-color);

    /* ---- motion ----
     * One duration and one easing, so transitions are consistent
     * and can be switched off in one place below. */
    --arena-motion-fast: 120ms;
    --arena-motion-base: 200ms;
    --arena-motion-ease: cubic-bezier(0.2, 0, 0.2, 1);
}

/* Reduced motion is a stated requirement, so the token itself
 * collapses rather than leaving each consumer to remember a media
 * query. A view that animates with var(--arena-motion-*) becomes
 * still here for free; one that hard-codes a duration does not,
 * which is a reason to use the token. */
@media (prefers-reduced-motion: reduce) {
    :root {
        --arena-motion-fast: 0ms;
        --arena-motion-base: 0ms;
    }
}
`;


/**
 * Injects the Arena token sheet.
 *
 * Opt-in: call it from a view that has adopted the Arena palette.
 * Idempotent by id, so calling it on every render is free.
 *
 * @param {Document} doc
 * @returns {boolean} true when this call injected it.
 */
export function ensureArenaTokens(doc) {
    return ensureStyle(doc, ARENA_TOKEN_STYLE_ID, ARENA_TOKENS_CSS);
}


export default ensureArenaTokens;
