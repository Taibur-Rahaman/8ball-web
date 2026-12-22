// ============================================================
// TRUST SHARED STYLE + FORMAT (Step 261, backlog A11 phase 5)
// ============================================================
//
// The style sheet and design formatters shared by the five
// lazy Trust pages (TrustViews.js) and the eager
// ReconnectOverlay (ReconnectOverlay.js). This module stays
// in the entry chunk: the overlay must paint the instant a
// connection drops, so its CSS and prize formatter cannot
// wait behind the pages' lazy chunk. The page-only CSS
// rules ride along in the same sheet (one style element,
// exactly as the single-module build injected it) - they
// are a few hundred bytes and splitting the sheet would
// risk cascade/order drift for no real saving.

const STYLE_ID = "p3d-trust-style";

// Supplements over the .px sheet: 44px touch targets for this
// file's own controls (the prototype buttons shrink below
// that at landscape fit sizes), form chips, recent-form
// squares and the reconnect card. Colours are the theme's.
const CSS = `
/* Step 293 (2026-12-22): dead trust chips/chip/counter removed (form-chip tones kept: dynamic); provably selector-only in production, no dynamic construction. */
.px .p3d-trust__btn { min-height: 44px; }
.px .p3d-trust__row { min-height: 44px; width: 100%;
  text-align: left; }
.px button.p3d-trust__row { cursor: pointer; }
.px .p3d-trust__textarea { min-height: 44px; height: 8em;
  width: 100%; }
.px .p3d-trust__form { display: flex; gap: .4em;
  flex-wrap: wrap; }
.px .p3d-trust__form-chip { width: 2.6em; height: 2.6em;
  display: grid; place-items: center;
  font: 900 1.5em/1 var(--fc);
  clip-path: polygon(.5em 0,100% 0,100% calc(100% - .5em),
    calc(100% - .5em) 100%,0 100%,0 .5em); }
.px .p3d-trust__form-chip--w { background: var(--li);
  color: var(--ink); }
.px .p3d-trust__form-chip--l {
  background: rgba(237,239,232,.12); color: var(--mu); }
.px .p3d-trust__report-msg { overflow-wrap: anywhere;
  white-space: pre-wrap; }
.px .p3d-trust__match-id { overflow-wrap: anywhere; }
/* Page roots carry .px themselves, so the theme's
   descendant .ly rules do not reach them; each proto page
   positions its own root (Clubs/Friends pattern). */
.px.ly.pg.p3d-trust-page { position: absolute; inset: 0;
  display: flex; flex-direction: column; }
.px.ly.pg.p3d-trust-page > .pbd { flex: 1; min-height: 0;
  overflow-y: auto; padding-bottom: 2.4em;
  scroll-padding-bottom: 2.4em; }
.px .p3d-trust__send, .px .p3d-trust__textarea {
  scroll-margin-bottom: 2.4em; }
.px.ly.ov.p3d-trust-reconnect { position: absolute;
  inset: 0; display: flex; align-items: center;
  justify-content: center; background: rgba(2,3,2,.74);
  z-index: 9600; }
.px.P.ly.ov.p3d-trust-reconnect { align-items: flex-end; }
.px.p3d-trust-reconnect .dlg { text-align: center;
  align-items: center; }
.px .p3d-trust__countdown { font: 900 4.6em/1 var(--fc);
  color: var(--li); letter-spacing: .04em; }
.px .p3d-trust__hero { align-items: center;
  text-align: center; }
.px .p3d-trust__hero .i { --s: 7em; }
.px .p3d-trust__steps { display: flex;
  flex-direction: column; gap: .9em; }
.px .p3d-trust__day { margin-top: .6em; }
.px .p3d-trust__detail { border: 1px solid var(--li); }
.px .p3d-trust__delta { font-size: 1.15em; }
.px .p3d-trust__faq-a { padding: .2em .2em .8em; }
.px .p3d-trust__subline { font-size: 1.1em; }
.px .p3d-trust__reason-row { display: flex; align-items: center;
  gap: .8em; width: 100%; min-height: 44px; text-align: left;
  padding: .4em .2em; border-top: 1px solid var(--ln);
  font: 600 1.35em/1.3 var(--fb); color: var(--tx); }
.px .p3d-trust__radio { flex: none; width: 1.4em; height: 1.4em;
  border-radius: 50%; border: 2px solid #3A4A3A;
  display: grid; place-items: center; }
.px .p3d-trust__radio.on { border-color: var(--li); }
.px .p3d-trust__radio.on::after { content: ""; width: .65em;
  height: .65em; border-radius: 50%; background: var(--li); }
.px .p3d-trust__benefit { display: flex; gap: .7em;
  align-items: flex-start; }
.px .p3d-trust__check { color: var(--li); flex: none; }
.px .p3d-trust__reconnect-lines { text-align: left;
  align-self: stretch; }
.px .p3d-trust__countdown-sub { color: var(--mu); }
.px.P.p3d-trust-add-home .pbd { justify-content: flex-end; }
.px.P.p3d-trust-add-home .p3d-trust__hero {
  border-bottom: 3px solid var(--li); }
/* Opponent reconnecting: gold banner over the table,
   table stays visible (no dim). Self: full overlay. */
.px.P.ly.ov.p3d-trust-reconnect--opponent,
.px.ly.ov.p3d-trust-reconnect--opponent {
  background: transparent; align-items: flex-start;
  justify-content: center; pointer-events: none;
  padding-top: max(10px, env(safe-area-inset-top)); }
.px.p3d-trust-reconnect--opponent .dlg {
  background: linear-gradient(180deg,#3a2f10,#171204);
  border: 1px solid #F3C649; color: #F3C649;
  width: min(92%, 44em); padding: 1em 1.4em; }
.px.p3d-trust-reconnect--opponent .p3d-trust__countdown {
  color: #F3C649; font-size: 2.6em; }
@media (prefers-reduced-motion: reduce) {
  .px.p3d-trust-page *, .px.p3d-trust-reconnect * {
    transition: none !important;
    animation: none !important; } }
`;

export function ensureTrustStyle(doc) {
    if (!doc || typeof doc.getElementById !== "function" ||
        doc.getElementById(STYLE_ID)) {
        return;
    }
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    (doc.head || doc.body).appendChild(style);
}

/** "24 Aug 2026" - short, local, never a raw timestamp. */
export function formatPlayedDate(value) {
    if (!value) return "";
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleDateString(undefined, {
        day: "numeric", month: "short", year: "numeric"
    });
}

/** "18:04" - design row time, 24-hour. */
export function formatPlayedTime(value) {
    if (!value) return "";
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleTimeString(undefined, {
        hour: "2-digit", minute: "2-digit", hour12: false
    });
}

/**
 * Design money format: "+0.80", "\u22122.00", "0.00" - two
 * decimals, a real minus sign, USDT only when asked. Extra
 * precision is kept (never rounded away) when the units
 * carry it: 1.234567 stays 1.234567.
 */
export function formatDesignUnits(units, options = {}) {
    if (!Number.isFinite(units)) return "\u2014";
    const abs = Math.abs(Math.trunc(units));
    const whole = Math.floor(abs / 1_000_000);
    let fraction = String(abs % 1_000_000)
        .padStart(6, "0").replace(/0+$/, "");
    if (fraction.length < 2) fraction = fraction.padEnd(2, "0");
    const prefix = units < 0 ? "\u2212"
        : (options.sign && units > 0 ? "+" : "");
    return `${prefix}${whole}.${fraction}` +
        (options.usdt ? " USDT" : "");
}

/** Short match reference for design meta lines. */
export function shortMatchId(matchId) {
    if (matchId === null || matchId === undefined) return "";
    const text = String(matchId);
    return text.length > 8 ? text.slice(0, 8) : text;
}

/** "6 min 40 s" between two stamps, or "" when unknown. */
export function formatMatchDuration(startedAt, playedAt) {
    const start = startedAt
        ? new Date(startedAt).getTime() : NaN;
    const end = playedAt ? new Date(playedAt).getTime() : NaN;
    const ms = end - start;
    if (!Number.isFinite(ms) || ms < 0 ||
        ms > 3 * 60 * 60 * 1000) {
        return "";
    }
    const total = Math.round(ms / 1000);
    return `${Math.floor(total / 60)} min ` +
        `${String(total % 60).padStart(2, "0")} s`;
}
