import { ensureStyle } from "./designTokens.js";

// ============================================================
// OVERLAY PRIMITIVE - THE SCRIM AND THE PANEL, ONCE
// ============================================================
//
// Four views build the same full-bleed scrim with a centred card
// inside it: GameplayHUD's game-over overlay, TournamentOverlay,
// TournamentJoinDialog and TournamentResultView. Each carries its
// own copy of the layout mechanics.
//
// This file owns ONLY what is byte-identical in all four. It is
// deliberately small, and the things it leaves behind matter more
// than the things it takes.
//
// ---- WHAT IT DOES NOT OWN, AND WHY ----
//
//   scrim alpha    0.55 / 0.72 / 0.78 / 0.72. A dimmer backdrop
//                  behind a money confirmation than behind a
//                  results board is a deliberate difference.
//   transition     280 / 200 / 180ms. Same.
//   z-index        none / 40 / 45 / 60. This is a stacking
//                  ORDER - the join dialog must sit above the
//                  results board, which must sit above the
//                  tournament board. Centralising it would turn
//                  four independent decisions into one shared
//                  constant nobody could safely change.
//   border-radius  14px, but every consumer resets it to 0 in
//                  its mobile block. Keeping it here would mean
//                  a shared rule and a mobile override at equal
//                  specificity, decided by stylesheet injection
//                  order - a tie this file should not create.
//   width,
//   max-height,
//   padding,
//   text-align     all four differ, and the mobile viewport
//                  handling behind them is CP170's regression
//                  baseline. Untouched.
//
// ---- INJECTION ORDER IS LOAD-BEARING ----
//
// ensureOverlayStyles() must run BEFORE the consuming view's own
// ensureStyle(). `.p3d-scrim` and `.p3d-tover` have identical
// specificity, so on any property both declare, the later sheet
// wins. Injecting the primitive first means a view can always
// override it - which is what makes adopting this safe rather
// than a behaviour change.
//
// ---- IT IS ADDITIVE ----
//
// Consumers keep every existing class name. `.p3d-tover` still
// exists, still matches, and every selector in every test still
// resolves. The shared classes are added alongside, never
// instead.

export const OVERLAY_STYLE_ID = "p3d-overlay-primitive";

export const OVERLAY_CSS = `
/* The full-bleed backdrop. Layout and visibility mechanics only -
   colour, timing and stacking stay with the view. */
.p3d-scrim {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    opacity: 0;
    pointer-events: none;
}

/* Closed is not merely transparent: pointer-events stays none so
   a hidden overlay can never swallow a shot aimed at the table
   underneath it. That property is the reason this pair is shared
   rather than retyped - it is the one a copy could get wrong. */
.p3d-scrim--show {
    opacity: 1;
    pointer-events: auto;
}

/* The card. Bounds and frame only; size and padding stay with
   the view, because each holds different content. */
.p3d-panel {
    overflow-y: auto;
    overflow-x: hidden;
    border: 1px solid rgba(224, 186, 106, 0.42);
    box-shadow: 0 18px 50px rgba(0, 0, 0, 0.6);
}
`;

/**
 * Injects the shared overlay stylesheet. Idempotent by id.
 *
 * Call this BEFORE the view's own ensureStyle - see the note on
 * injection order above.
 *
 * @param {Document} doc
 * @returns {boolean} true when this call injected it.
 */
export function ensureOverlayStyles(doc) {
    return ensureStyle(doc, OVERLAY_STYLE_ID, OVERLAY_CSS);
}


export default ensureOverlayStyles;

// ---- Wave 26: prototype layers ----
// The Claude prototype stacks .ly layers: .ly.ov centred
// dialog, .ly.dr drawer (R default, L for menu). ProtoPopups
// builds every Part A open-state on these; the .px sheet
// (protoTheme.js) owns the look. This helper only creates the
// layer element with the prototype classes + dialog semantics.
export function createProtoLayer(doc, { kind = "ov",
    side = "R", label = "" } = {}) {
    const layer = doc.createElement("div");
    layer.className = kind === "dr"
        ? `ly dr ${side}` : "ly ov";
    // Step 230 M3: the layer is only the scrim. The panel
    // inside (ProtoPopups._layer) already carries
    // role=dialog + aria-modal + aria-label; putting the
    // same trio here nested two identically named modal
    // dialogs. Keep semantics on the panel alone, and let
    // ProtoPopups own the Tab trap + focus restore that
    // aria-modal promises. `label` stays in the signature
    // so callers keep naming the surface they open.
    void label;
    return layer;
}
