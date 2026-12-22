// ============================================================
// LOGIN VIEW
// ============================================================
//
// A DOM overlay that collects credentials and calls
// AuthClient.login(). That is all it does.
//
// ---- what it deliberately does NOT do ----
// It does not decide what happens next. On success it calls
// onSuccess and stops: it never touches ViewState, never connects
// a socket, never starts matchmaking. The application shell owns
// sequencing, and a view that navigates is a view that cannot be
// reused or tested in isolation.
//
// AuthClient is INJECTED rather than imported. Not for purity -
// so the tests can prove login is called exactly once, with the
// right arguments, without a server.
//
// ---- credential handling ----
// The password is read from the input at submit time, passed
// straight to AuthClient, and never stored on the instance,
// never logged, never put in a URL. Tokens are not read here at
// all - AuthClient owns storage.

import {
    captureRefFromLocation, clearStoredRef
} from "../../network/affiliateRef.js";
import { protoRoot, svgIcon, soonTag } from "./protoPage.js";
import { venueArt } from "./venueArt.js";

const STYLE_ID = "pool3d-login-style";

// Deliberately generic. A message distinguishing "no such user"
// from "wrong password" is a username oracle, and a raw server
// error can leak internals. Everything that is not a local
// validation problem collapses to this.
const GENERIC_FAILURE =
    "Sign in failed. Check your details and try again.";

// A server that was never reached is NOT a credential problem,
// and saying "check your details" sends the player off to verify
// a password that was always correct. This says what actually
// happened without naming a host or a port.
//
// It leaks nothing: an attacker already knows whether their own
// request got a response.
const NETWORK_FAILURE =
    "Cannot reach the game server. Check your connection " +
    "and try again.";

// ---- CREATE ACCOUNT ----
//
// The server's rules, restated so a player sees the problem before
// a round trip (AuthService.register is still the authority and
// re-checks every one of them).
const USERNAME_RULE = /^[A-Za-z0-9_]{3,30}$/;
const EMAIL_RULE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PASSWORD_MIN = 8;

const REGISTER_FAILURE =
    "Could not create the account. Try again.";

// ---- SIGN IN WITH GOOGLE / FACEBOOK ----
//
// Both now exist on the server (Facebook 2026-12-07, Google
// 2026-12-11), each switched on by its settings. The shell asks
// GET /api/auth/<provider>/status and settles the button with
// setProviderEnabled("<provider>", on). Until that answer lands
// the state is UNKNOWN, so the button renders neutral/loading -
// its own name only, disabled, aria-busy - and never claims SOON
// or "not available yet" (2026-12-14: the old initial SOON flashed
// on every cold load of an enabled provider, then vanished when
// the status resolved). Only a settled off - status says disabled,
// or the status fetch fails (the shell's fallback) - shows SOON,
// and a tap then says so in words and leaves the form as it was:
// no request, no redirect, no provider script loaded. When on, a
// tap hands the provider id to onSocial - the shell sends the
// browser to the server's sign-in route. No provider script is
// loaded on this page either way. (2026-11-25, design-only origin:
// Google's and Facebook's own SDKs would draw their official
// buttons, with their logos, in this same spot - which is also
// why no logo is drawn here.)
const SOCIAL_PROVIDERS = Object.freeze([
    Object.freeze({ id: "google", name: "Google" }),
    Object.freeze({ id: "facebook", name: "Facebook" })
]);

// Server messages that are written for players and safe to show
// as they are. Anything else (a database error surfacing through
// the controller's catch-all, say) is replaced by REGISTER_FAILURE.
const SAFE_REGISTER_MESSAGES = new Set([
    "Username must be 3-30 characters, letters, numbers or underscore.",
    "A valid email address is required.",
    "Password must be at least 8 characters.",
    "An account with those details already exists.",
    "Please confirm you are 18 or older."
]);

// Which box a safe server message belongs beside (2026-12-07). The
// duplicate-account message stays a form-level line on purpose: it
// is vague so it cannot say which detail is taken, and putting it
// under one box would say exactly that.
const REGISTER_MESSAGE_FIELD = new Map([
    ["Username must be 3-30 characters, letters, numbers or underscore.",
        "username"],
    ["A valid email address is required.", "email"],
    ["Password must be at least 8 characters.", "password"],
    ["Please confirm you are 18 or older.", "age"]
]);

// What each box says when the page's own check stops it. Short, and
// about what to do rather than what went wrong.
const REGISTER_FIELD_ERRORS = Object.freeze({
    username: "Use 3-30 letters, numbers or _.",
    email: "Enter a valid email address.",
    password: `Use at least ${PASSWORD_MIN} characters.`,
    confirmEmpty: "Type the same password again.",
    confirm: "The two passwords don't match.",
    age: "You must be 18 or older to create an account."
});

// The order the boxes appear in, which is the order a player is
// taken back to the first one with a problem.
const REGISTER_FIELD_ORDER =
    Object.freeze(["username", "email", "password", "confirm", "age"]);

const CSS = `
/* Step 293 (2026-12-22): dead login or-divider removed (msg kinds kept: dynamic); provably selector-only in production, no dynamic construction. */
/* Round 4: centred flex column + overflow clipped the SIGN IN
   button at 1920x1008 and made it unreachable by scroll.
   safe center falls back to start when content overflows. */
.p3d-login__card {
    min-height: 0;
    overflow-y: auto;
    justify-content: safe center;
}
.p3d-login__card > * { flex: none; }
.p3d-login__form {
    display: flex;
    flex-direction: column;
    gap: clamp(8px, 1vw, 12px);
    margin-top: clamp(12px, 1.6vw, 20px);
}
.p3d-login__input {
    pointer-events: auto;
    width: 100%;
    padding: 10px 12px;
    border-radius: 8px;
    font: 500 clamp(12px, 1vw, 14px)/1.2 system-ui, sans-serif;
    color: #f2ece0;
    background: rgba(10, 8, 7, 0.85);
    border: 1px solid rgba(224, 186, 106, 0.35);
}
.p3d-login__input:focus {
    outline: none;
    border-color: rgba(224, 186, 106, 0.85);
}
.p3d-login__msg {
    min-height: 1.2em;
    margin-top: 4px;
    font-size: clamp(10px, 0.9vw, 13px);
    letter-spacing: 0.03em;
}
.p3d-login__msg--error { color: #ff8a72; }
.p3d-login__msg--busy  { color: #ecd9a8; }
.p3d-login__msg--ok    { color: #C6FF5A; }
.p3d-login__msg--info  { color: rgba(237, 239, 232, 0.72); }
.p3d-login__social {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-top: 4px;
}
.p3d-login__social-btn {
    pointer-events: auto;
    position: relative;
    width: 100%;
    min-height: 48px;
    padding: 0 64px;
    border-radius: var(--arena-radius-2, 12px);
    border: 1px solid rgba(255, 255, 255, 0.16);
    background: var(--arena-card-1, #0B0E0A);
    color: var(--arena-text, #EDEFE8);
    font: 700 15px/1 var(--arena-font-body, system-ui, sans-serif);
    letter-spacing: 0.01em;
    cursor: pointer;
}
.p3d-login__social-btn:hover { border-color: rgba(255, 255, 255, 0.34); }
/* Pending the server's status answer: neutral, not unavailable. */
.p3d-login__social-btn:disabled { opacity: 0.65; cursor: wait; }
.p3d-login__social-btn:focus-visible {
    outline: 2px solid rgba(198, 255, 90, 0.6);
    outline-offset: 2px;
}
.p3d-login__soon {
    position: absolute;
    right: 14px;
    top: 50%;
    transform: translateY(-50%);
    font: 700 9px/1 var(--arena-font-body, system-ui, sans-serif);
    letter-spacing: 0.12em;
    padding: 3px 6px;
    border-radius: 4px;
    border: 1px solid rgba(247, 210, 80, 0.4);
    color: var(--arena-gold-2, #F2C14E);
}
.p3d-login__forgot {
    pointer-events: auto;
    align-self: flex-end;
    min-height: 40px;
    padding: 4px 0;
    background: none;
    border: 0;
    cursor: pointer;
    font: 500 14px/1.2 system-ui, sans-serif;
    color: #B9BFB4;
}
.p3d-login__forgot:hover { color: #C6FF5A; }
.p3d-login__switch .p3d-login__link { margin-left: 6px; }
.p3d-login__switch {
    display: flex; justify-content: center; gap: 6px;
    flex-wrap: wrap;
    margin-top: 10px;
    font-size: clamp(11px, 0.95vw, 13px);
    opacity: 0.85;
    text-align: center;
}
.p3d-login__link {
    pointer-events: auto;
    cursor: pointer;
    background: none;
    border: 0;
    min-height: 40px;
    padding: 4px 2px;
    font: inherit;
    font-weight: 700;
    color: #e9c877;
    text-decoration: underline;
}
.p3d-field {
    display: flex;
    flex-direction: column;
    gap: 5px;
    text-align: left;
}
.p3d-field__label {
    font: 600 12px/1.2 var(--arena-font-body, system-ui, sans-serif);
    letter-spacing: 0.04em;
    color: rgba(237, 239, 232, 0.82);
}
.p3d-field__control {
    position: relative;
    display: flex;
}
.p3d-field__control .p3d-login__input {
    min-height: 44px;
}
.p3d-field__control--eye .p3d-login__input {
    padding-right: 72px;
}
.p3d-field__eye {
    pointer-events: auto;
    position: absolute;
    right: 4px;
    top: 50%;
    transform: translateY(-50%);
    min-width: 60px;
    min-height: 36px;
    padding: 0 10px;
    border: 0;
    border-radius: 6px;
    background: none;
    cursor: pointer;
    font: 700 11px/1 var(--arena-font-body, system-ui, sans-serif);
    letter-spacing: 0.12em;
    color: #C6FF5A;
}
.p3d-field__eye:focus-visible {
    outline: 2px solid rgba(198, 255, 90, 0.6);
    outline-offset: 0;
}
.p3d-field__hint {
    font-size: 12px;
    line-height: 1.3;
    color: rgba(237, 239, 232, 0.55);
}
.p3d-field__error {
    font-size: 12px;
    line-height: 1.3;
    color: #ff8a72;
}
.p3d-field__error:empty {
    display: none;
}
.p3d-field--invalid .p3d-login__input {
    border-color: #ff8a72;
}
.p3d-check {
    pointer-events: auto;
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 44px;
    cursor: pointer;
    font: 600 14px/1.3 var(--arena-font-body, system-ui, sans-serif);
    color: var(--arena-text, #EDEFE8);
}
.p3d-check__box {
    pointer-events: auto;
    flex: 0 0 auto;
    width: 22px;
    height: 22px;
    margin: 0;
    accent-color: #C6FF5A;
    cursor: pointer;
}
.p3d-field--invalid .p3d-check__box {
    outline: 2px solid #ff8a72;
    outline-offset: 2px;
}

/* ---- Step 328: auth layout in px, Final landscape design ----
   The proto fit() root font scaled every em on this screen
   with the window (9px at 844x390, 17px at 1366x768), so the
   stacked social+form column ran past the fold in landscape
   and on desktop (SIGN IN y501/390, y840/768). Sizes here are
   px and screen-scoped: portrait is one centred column,
   landscape/desktop is the Final L two-column board - hero
   panel left carrying wordmark, subtitle, social buttons and
   terms; email form right; CTA always above the fold. DOM
   order and auth logic are unchanged (card is display:contents
   in landscape so its children join the two-column grid). */
.px.ly.pg.p3d-login {
    box-sizing: border-box;
    font-size: 10px !important;
    height: 100%;
    max-height: 100%;
    min-height: 0;
    overflow: hidden;
    background:
        radial-gradient(70% 60% at 50% -10%,
            rgba(198, 255, 90, 0.13), rgba(7, 10, 7, 0) 62%),
        #070a07;
}
.px.p3d-login .p3d-login__two {
    display: block;
    width: 100%;
    height: 100%;
    min-height: 0;
}
.px.p3d-login .p3d-login__hero { display: none; }
.px.p3d-login .p3d-login__card {
    height: 100%;
    max-width: 460px;
    margin: 0 auto;
    padding: 18px 20px 22px;
    gap: 10px;
    justify-content: safe center;
    overflow-y: auto;
    overflow-x: hidden;
}
.px.p3d-login .p3d-login__card > * { flex: none; }
.px.p3d-login .bk {
    height: 36px;
    min-height: 36px;
    padding: 0 14px 0 8px;
    border-radius: 12px;
    border: 1px solid #283528;
    background: #10160f;
    font-size: 14px;
}
.px.p3d-login .p3d-login__wordmark { font-size: 44px; }
.px.p3d-login .p3d-login__title { font-size: 30px; }
.px.p3d-login .p3d-login__subtitle {
    margin: 0;
    font-size: 14.5px;
    line-height: 1.4;
    color: #a9b2a2;
}
.px.p3d-login .p3d-login__social { gap: 10px; margin: 0; }
.px.p3d-login .p3d-login__social-btn {
    height: 52px;
    min-height: 52px;
    padding: 0 18px;
    gap: 10px;
    border-radius: 14px;
    border: 1px solid #283528;
    background: #0f150f;
    color: #eef1e8;
    font: 600 16px/1.15 var(--fb, system-ui, sans-serif);
    font-style: normal;
    letter-spacing: 0;
    text-transform: none;
    white-space: normal;
}
.px.p3d-login .p3d-login__g {
    flex: none;
    width: 24px;
    height: 24px;
    display: grid;
    place-items: center;
    border-radius: 50%;
    background: #eef1e8;
    color: #0b0f05;
    font: 800 14px/1 var(--fb, system-ui, sans-serif);
}
/* SOON sits in flow after the label: the old absolute badge
   overlapped "FACEBOOK" at every width. */
.px.p3d-login .p3d-login__soon {
    position: static;
    transform: none;
    flex: none;
}
.px.p3d-login .p3d-login__or { gap: 12px; }
.px.p3d-login .p3d-login__or::before {
    content: "";
    flex: 1;
    height: 1px;
    background: #3a4a38;
    order: 0;
}
.px.p3d-login .p3d-login__or .lb {
    order: 1;
    font: 600 13px/1 var(--fb, system-ui, sans-serif);
    letter-spacing: 0;
    text-transform: none;
    color: #a9b2a2;
}
.px.p3d-login .p3d-login__or::after { order: 2; background: #3a4a38; }
.px.p3d-login .p3d-login__form { gap: 8px; margin: 0; }
.px.p3d-login .p3d-field__label {
    font-size: 13px;
    color: #dfe5d8;
}
.px.p3d-login .p3d-login__input {
    height: 50px;
    min-height: 50px;
    padding: 0 16px;
    border-radius: 14px;
    border: 1px solid #283528;
    background: #0f150f;
    color: #eef1e8;
    font: 500 15px/1.2 var(--fb, system-ui, sans-serif);
    -webkit-user-select: text;
    user-select: text;
    -webkit-touch-callout: default;
}
.px.p3d-login .p3d-login__input::placeholder { color: #7f887a; }
.px.p3d-login .p3d-login__input:focus {
    border-color: #c6ff5a;
    box-shadow: 0 0 0 1px rgba(198, 255, 90, 0.55);
}
.px.p3d-login .p3d-field__control--eye .p3d-login__input {
    padding-right: 62px;
}
.px.p3d-login .p3d-login__forgot {
    border: 0;
    background: none;
    align-self: flex-end;
    height: 32px;
    min-height: 32px;
    padding: 0 2px;
    font-size: 13.5px;
    color: #a9b2a2;
}
.px.p3d-login .p3d-login__form > .b {
    width: 100%;
    height: 52px;
    min-height: 52px;
    border-radius: 14px;
    font-size: 20px;
}
.px.p3d-login .p3d-login__msg { margin: 0; font-size: 13px; }
.px.p3d-login .p3d-login__msg:empty { display: none; }
.px.p3d-login .p3d-login__switch {
    margin: 0;
    font-size: 14px;
    color: #a9b2a2;
    opacity: 1;
}
.px.p3d-login .p3d-login__link {
    min-height: 36px;
    color: #c6ff5a;
    text-decoration: none;
}
.px.p3d-login .p3d-login__terms {
    margin: 0;
    font-size: 12.5px;
    line-height: 1.45;
    color: #8a9285;
}
/* Create account: five fields the design board does not have
   (repeat password, invite code) - two columns keep CREATE
   ACCOUNT above the fold in portrait and landscape alike. */
.px.p3d-login .p3d-login__form--register {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px 12px;
}
.px.p3d-login .p3d-login__form--register > .b { grid-column: 1 / -1; }
.px.p3d-login .p3d-field { min-width: 0; gap: 5px; }
.px.p3d-login .p3d-field__hint { font-size: 12px; }
.px.p3d-login .p3d-check {
    min-height: 40px;
    font-size: 13.5px;
    line-height: 1.3;
}
.px.p3d-login.p3d-login--register .p3d-login__social {
    flex-direction: row;
    flex-wrap: wrap;
}
.px.p3d-login.p3d-login--register .p3d-login__social-btn {
    flex: 1 1 0;
    min-width: 0;
    padding: 0 8px;
    gap: 6px;
    font-size: 13px;
    line-height: 1.1;
}
.px.p3d-login.p3d-login--register .p3d-login__or { flex-basis: 100%; }

@media (min-width: 700px) and (min-aspect-ratio: 1/1) {
    .px.ly.pg.p3d-login {
        padding: clamp(12px, 3vh, 28px) clamp(16px, 3vw, 40px);
    }
    .px.p3d-login .p3d-login__two {
        display: grid;
        width: min(1080px, 100%);
        height: min(500px, 100%);
        margin: auto;
        grid-template-columns:
            minmax(280px, 440px) minmax(330px, 460px);
        grid-template-rows: auto auto minmax(0, 1fr) auto auto auto;
        justify-content: center;
        column-gap: clamp(20px, 4vw, 56px);
        row-gap: 0;
        position: relative;
        flex: none;
        min-height: 0;
    }
    .px.p3d-login .p3d-login__card { display: contents; }
    .px.p3d-login .p3d-login__hero {
        display: block;
        position: relative;
        overflow: hidden;
        grid-column: 1;
        grid-row: 1 / -1;
        min-height: 0;
        border-radius: 20px;
        border: 1px solid #283528;
        background: #0d120d;
    }
    .px.p3d-login .p3d-login__hero-bg {
        position: absolute;
        inset: 0;
    }
    /* The only hero art is the blue London skyline; turning it
       toward the design's green lamps keeps the palette in
       family until real lamp art exists. */
    .px.p3d-login .p3d-login__hero-bg svg {
        filter: grayscale(0.85) brightness(0.72) contrast(1.08);
        transform: scale(1.18);
        transform-origin: 62% 38%;
    }
    .px.p3d-login .p3d-login__hero-shade {
        position: absolute;
        inset: 0;
        background:
            radial-gradient(80% 55% at 50% 0%,
                rgba(198, 255, 90, 0.20), rgba(7, 10, 7, 0) 60%),
            linear-gradient(180deg, rgba(10, 18, 10, 0.66),
                rgba(10, 18, 10, 0.42) 42%, rgba(7, 10, 7, 0.92));
    }
    .px.p3d-login .p3d-login__hero-text {
        position: absolute;
        left: 24px;
        right: 24px;
        top: 20px;
        gap: 4px;
    }
    .px.p3d-login .p3d-login__hero-big { font-size: 46px; }
    .px.p3d-login .p3d-login__hero-sub { display: none; }
    .px.p3d-login .p3d-login__wordmark { display: none; }
    .px.p3d-login .bk {
        grid-column: 2;
        grid-row: 1;
        justify-self: start;
        align-self: start;
        z-index: 2;
    }
    .px.p3d-login .p3d-login__titlerow { display: none; }
    .px.p3d-login.p3d-login--register .p3d-login__titlerow {
        display: flex;
        grid-column: 1;
        grid-row: 1;
        z-index: 2;
        margin: 72px 24px 0;
    }
    .px.p3d-login.p3d-login--register .p3d-login__title {
        font-size: 34px;
        line-height: 0.98;
        max-width: 330px;
    }
    .px.p3d-login .p3d-login__subtitle {
        grid-column: 1;
        grid-row: 1;
        z-index: 2;
        margin: 76px 24px 0;
        max-width: 340px;
        font-size: 16px;
        color: #dfe5d8;
    }
    .px.p3d-login.p3d-login--register .p3d-login__subtitle {
        grid-row: 5;
        margin: 0 24px 8px;
        font-size: 13.5px;
        color: #a9b2a2;
    }
    .px.p3d-login .p3d-login__social {
        grid-column: 1;
        grid-row: 2;
        z-index: 2;
        margin: 16px 24px 0;
    }
    .px.p3d-login .p3d-login__form {
        grid-column: 2;
        grid-row: 1 / span 2;
        align-self: start;
        margin-top: 48px;
        /* The form is taller than rows 1-2; without this its
           min-content inflates those rows and pushes the
           switch row below the fold. It overflows into the
           1fr spacer row instead, which is empty. */
        margin-bottom: -220px;
        min-width: 0;
    }
    .px.p3d-login .p3d-login__msg {
        grid-column: 2;
        grid-row: 4;
    }
    .px.p3d-login .p3d-login__switch {
        grid-column: 2;
        grid-row: 6;
        justify-content: flex-start;
        align-self: end;
        padding-bottom: 4px;
    }
    .px.p3d-login .p3d-login__terms {
        grid-column: 1;
        grid-row: 6;
        z-index: 2;
        margin: 0 24px 20px;
        align-self: end;
    }
    .px.p3d-login .p3d-login__input { height: 48px; min-height: 48px; }
    .px.p3d-login .p3d-login__form > .b {
        height: 50px;
        min-height: 50px;
    }
}
@media (min-width: 700px) and (min-aspect-ratio: 1/1)
    and (min-height: 600px) {
    .px.p3d-login .p3d-login__hero-big { font-size: 54px; }
    .px.p3d-login .p3d-login__subtitle { margin-top: 88px; }
    .px.p3d-login.p3d-login--register .p3d-login__titlerow { margin-top: 84px; }
    .px.p3d-login.p3d-login--register .p3d-login__title { font-size: 38px; }
    .px.p3d-login .p3d-login__social-btn {
        height: 54px;
        min-height: 54px;
    }
    .px.p3d-login .p3d-login__input { height: 52px; min-height: 52px; }
    .px.p3d-login .p3d-login__form { margin-top: 56px; }
    .px.p3d-login .p3d-login__form > .b {
        height: 54px;
        min-height: 54px;
    }
}

/* Label and hint share a row (hint right) so the five-field
   register form fits a 390px-tall landscape viewport. */
.px.p3d-login .p3d-field:not(.p3d-field--check) {
    display: grid;
    grid-template-columns: minmax(0, 1.25fr) minmax(0, 0.75fr);
    grid-template-areas: "label hint" "control control" "error error";
    column-gap: 8px;
    align-items: end;
}
.px.p3d-login .p3d-field__label { grid-area: label; }
.px.p3d-login .p3d-field__control { grid-area: control; }
.px.p3d-login .p3d-field__hint {
    grid-area: hint;
    text-align: right;
    font-size: 11.5px;
}
.px.p3d-login .p3d-field__error { grid-area: error; }
@media (min-width: 700px) and (min-aspect-ratio: 1/1)
    and (max-height: 540px) {
    .px.p3d-login .p3d-login__form { margin-top: 30px; }
    .px.p3d-login .p3d-login__form--register { gap: 7px 12px; }
    .px.p3d-login .p3d-login__input { height: 42px; min-height: 42px; }
    .px.p3d-login .p3d-login__form > .b {
        height: 46px;
        min-height: 46px;
    }
    .px.p3d-login .p3d-check { font-size: 12.5px; }
    /* Hints are visually hidden only here: at 390px tall they
       cost three wrapped rows and push CREATE ACCOUNT under
       the switch row. They stay in the accessibility tree
       (aria-describedby) and the rules repeat as field errors
       on submit. */
    .px.p3d-login .p3d-field__hint {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);
        white-space: nowrap;
    }
    .px.p3d-login .p3d-field:not(.p3d-field--check) {
        grid-template-columns: minmax(0, 1fr);
        grid-template-areas: "label" "control" "error";
    }
}
`;

function ensureStyle(doc) {

    if (doc.getElementById(STYLE_ID)) {
        return;
    }

    const style = doc.createElement("style");

    style.id = STYLE_ID;
    style.textContent = CSS;

    doc.head.appendChild(style);

}

export default class LoginView {

    /**
     * @param {object} options
     * @param {object} options.authClient - must expose
     *   login(identifier, password). Injected, never imported.
     * @param {Function} [options.onSuccess] - called with the
     *   login result. The shell decides what happens next.
     * @param {Document} [options.document]
     */
    constructor(options = {}) {

        const {
            authClient,
            onSuccess = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;

        this.authClient = authClient;
        this.onSuccess = onSuccess;
        this.doc = doc;

        // Account recovery hooks, supplied by the shell: the
        // "Forgot password?" link, and what follows a new account
        // (the verify-email page). The view only reports.
        this.onForgot = options.onForgot || null;
        this.onRegistered = options.onRegistered || null;
        // Wave 26 B1: the prototype's Back button. The shell may
        // wire it (e.g. back to a guest lobby); without it the
        // button only leaves the create-account form.
        this.onBack = options.onBack || null;

        // Guards against a double submit from a fast second click
        // or an Enter keypress landing while the first request is
        // still in flight. Checked before anything else in
        // submit(), so a duplicate cannot even reach validation.
        this.busy = false;

        this.element = null;

        if (this.doc) {
            this._build();
        }

    }

    _build() {

        const doc = this.doc;

        ensureStyle(doc);

        const el = (tag, className, text) => {

            const node = doc.createElement(tag);

            if (className) {
                node.className = className;
            }

            if (text !== undefined) {
                node.textContent = text;
            }

            return node;

        };

        // Wave 26 B1: the prototype's raw login screen - hero
        // panel left, sign-in column right, full-bleed. The
        // prototype's email+OTP step has no server behind it
        // (no OTP endpoint exists), so the email section carries
        // the real username/email + password form in the same
        // slots; Google/Facebook keep their real enabled state.
        // Step 328: layout lives in the scoped CSS below (px
        // sizes, landscape grid), not inline em styles - the
        // proto fit() root font scaled this whole screen with
        // the window, so at 844x390 and 1366x768 the form ran
        // past the fold. Class hooks only; structure unchanged.
        this.element = el("div", "ly pg bgx p3d-login");
        protoRoot(doc, this.element);

        const two = el("div", "two fill p3d-login__two");

        const hero = el("div", "lon p3d-login__hero");
        const heroBg = el("div", "hero-bg p3d-login__hero-bg");
        const art = venueArt("london");
        if (art) heroBg.innerHTML = art.svg;
        const shade = el("div", "p3d-login__hero-shade");
        const heroText = el("div", "c p3d-login__hero-text");
        const heroBig = el("span", "big p3d-login__hero-big",
            "8BallX");
        const heroSub = el("span", "h p3d-login__hero-sub",
            "Call your pocket. Take the pot.");
        heroText.append(heroBig, heroSub);
        hero.append(heroBg, shade, heroText);

        const card = el("div", "c scy p3d-login__card");

        this.backButton = el("button", "bk cut");
        this.backButton.type = "button";
        this.backButton.style.alignSelf = "flex-start";
        this.backButton.append(svgIcon(doc, "back"),
            el("span", null, "Back"));
        this.backButton.addEventListener("click", () => {
            if (this.mode === "register") {
                this.showSignIn();
            } else if (typeof this.onBack === "function") {
                this.onBack();
            }
        });
        // Step 223b: Back in sign-in has nowhere to go when
        // the shell passes no onBack (no guest entry) - hide
        // it there instead of a dead button. Register shows
        // it (back to sign-in).
        this.backButton.style.display =
            typeof this.onBack === "function" ? "" : "none";
        card.appendChild(this.backButton);

        const pon = el("span", "big pon p3d-login__wordmark", "8BallX");
        card.appendChild(pon);

        const titleRow = el("div", "r p3d-login__titlerow");
        this.titleEl = el("h1", "h p3d-login__title", "Sign in");
        titleRow.append(this.titleEl);
        card.appendChild(titleRow);
        // FinalSignInP/L sub-line (design copy).
        this.subtitleEl = el("p", "t sm m p3d-login__subtitle",
            "Sign in to play 8-ball for USDT against " +
            "real players.");
        card.appendChild(this.subtitleEl);

        // A real <form> so Enter submits, and semantic input
        // types so password managers and mobile keyboards behave.
        this.form = el("form", "p3d-login__form p3d-login__form--signin c");
        this.form.setAttribute("novalidate", "novalidate");

        this.identifierInput = el("input", "in p3d-login__input");
        this.identifierInput.type = "text";
        this.identifierInput.name = "identifier";
        this.identifierInput.placeholder = "you@mail.com";
        this.identifierInput.setAttribute("aria-label",
            "Username or email");
        this.identifierInput.autocomplete = "username";

        this.passwordInput = el("input", "in p3d-login__input");
        this.passwordInput.type = "password";
        this.passwordInput.name = "password";
        this.passwordInput.placeholder = "Password";
        this.passwordInput.autocomplete = "current-password";

        // ---- FORGOT PASSWORD (design 1.3) ----
        // Hands what was typed in the first box to the shell, which
        // opens the reset-link page with it if it is an address.
        this.forgotButton = el("button", "pc p3d-login__forgot",
            "Forgot password?");
        this.forgotButton.type = "button";
        this.forgotButton.addEventListener("click", () => {
            if (typeof this.onForgot === "function") {
                this.onForgot((this.identifierInput
                    ? this.identifierInput.value : "").trim());
            }
        });

        this.submitButton = el("button", "b l w p3d-btn", "Sign in");
        this.submitButton.type = "submit";

        this.messageEl = el("div", "p3d-login__msg", "");

        const idLabel = el("label", "p3d-field__label",
            "Username or email");
        const pwLabel = el("label", "p3d-field__label",
            "Password");
        this.form.append(
            idLabel,
            this.identifierInput,
            pwLabel,
            this.passwordInput,
            this.forgotButton,
            this.submitButton
        );

        this.form.addEventListener("submit", (event) => {

            // Never let the browser navigate - a GET form would
            // put the password in the URL.
            if (event && event.preventDefault) {
                event.preventDefault();
            }

            this.submit();

        });

        // ---- the create-account form, hidden until asked for ----
        //
        // 2026-12-07: every box has a visible label above it (a
        // placeholder vanishes as soon as you type), a hint where the
        // rule is not obvious, and an error line of its own, so a
        // problem shows beside the box it is about. The password can
        // be shown, and an account needs the 18+ box ticked.
        this.registerForm = el("form",
            "p3d-login__form p3d-login__form--register c");
        this.registerForm.setAttribute("novalidate", "novalidate");
        this.registerForm.style.display = "none";

        this.regFields = {};

        const field = (key, labelText, input, hintText = "") => {

            const id = `p3d-reg-${key}`;
            const wrap = el("div", "p3d-field");
            const label = el("label", "p3d-field__label", labelText);
            const control = el("div", "p3d-field__control");
            const error = el("div", "p3d-field__error", "");

            label.setAttribute("for", id);
            input.setAttribute("id", id);
            error.setAttribute("id", `${id}-error`);
            error.setAttribute("aria-live", "polite");

            control.append(input);
            wrap.append(label, control);

            const describedBy = [];

            if (hintText) {
                const hint = el("div", "p3d-field__hint", hintText);
                hint.setAttribute("id", `${id}-hint`);
                wrap.append(hint);
                describedBy.push(`${id}-hint`);
            }

            describedBy.push(`${id}-error`);
            input.setAttribute("aria-describedby", describedBy.join(" "));
            wrap.append(error);

            input.addEventListener("input", () =>
                this._setFieldError(key, ""));

            this.regFields[key] = { wrap, input, error, control };

            return wrap;

        };

        this.regUsernameInput = el("input", "in p3d-login__input");
        this.regUsernameInput.type = "text";
        this.regUsernameInput.name = "username";
        this.regUsernameInput.placeholder = "e.g. cue_master";
        this.regUsernameInput.autocomplete = "username";

        this.regEmailInput = el("input", "in p3d-login__input");
        this.regEmailInput.type = "email";
        this.regEmailInput.name = "email";
        this.regEmailInput.placeholder = "you@example.com";
        this.regEmailInput.autocomplete = "email";

        this.regPasswordInput = el("input", "in p3d-login__input");
        this.regPasswordInput.type = "password";
        this.regPasswordInput.name = "new-password";
        this.regPasswordInput.autocomplete = "new-password";

        this.regConfirmInput = el("input", "in p3d-login__input");
        this.regConfirmInput.type = "password";
        this.regConfirmInput.name = "confirm-password";
        this.regConfirmInput.autocomplete = "new-password";

        const usernameField = field("username",
            "Username \u00b7 shown to other players",
            this.regUsernameInput, "3-30 letters, numbers or _");
        const emailField = field("email", "Email", this.regEmailInput);
        const passwordField = field("password", "Password",
            this.regPasswordInput, `At least ${PASSWORD_MIN} characters`);
        const confirmField = field("confirm", "Repeat password",
            this.regConfirmInput);

        // Invite code (plan §7): optional, prefilled from an
        // invite link (?ref=CODE captured before this form
        // opened, surviving an OAuth detour), editable for a
        // code typed by hand. The server attributes once at
        // account creation; an unknown code never blocks
        // signup.
        this.regReferralInput = el("input", "in p3d-login__input");
        this.regReferralInput.type = "text";
        this.regReferralInput.name = "referral-code";
        this.regReferralInput.placeholder = "e.g. ABCD2345";
        this.regReferralInput.autocomplete = "off";
        this.regReferralInput.value =
            captureRefFromLocation() || "";

        const referralField = field("referral",
            "Invite code (optional)", this.regReferralInput,
            "From a friend's invite link or code");

        // One SHOW/HIDE for both password boxes, inside the first.
        // Words rather than an eye icon: nothing is drawn or loaded
        // on this screen (LoginViewRegisterTest H3), and SHOW says
        // what it does to someone who has never seen the icon.
        this.showPasswordButton = el("button", "p3d-field__eye", "SHOW");
        this.showPasswordButton.type = "button";
        this.showPasswordButton.setAttribute("aria-label", "Show password");
        this.showPasswordButton.setAttribute("aria-pressed", "false");
        this.showPasswordButton.addEventListener("click", () =>
            this._showPasswords(this.regPasswordInput.type === "password"));
        this.regFields.password.control.className =
            "p3d-field__control p3d-field__control--eye";
        this.regFields.password.control.append(this.showPasswordButton);

        // ---- 18+ ----
        // A self-declaration, and recorded server-side as one
        // (users.age_confirmed_at): it proves nothing about age.
        // AuthService.register refuses the account without it too.
        this.regAgeInput = el("input", "p3d-check__box");
        this.regAgeInput.type = "checkbox";
        this.regAgeInput.name = "age-confirmed";
        this.regAgeInput.setAttribute("id", "p3d-reg-age");
        this.regAgeInput.setAttribute("aria-describedby",
            "p3d-reg-age-error");

        const ageLabel = el("label", "p3d-check");
        ageLabel.setAttribute("for", "p3d-reg-age");
        ageLabel.append(this.regAgeInput,
            el("span", "p3d-check__text",
                "I\u2019m 18 or older, and playing for real " +
                "money is legal where I live."));

        const ageError = el("div", "p3d-field__error", "");
        ageError.setAttribute("id", "p3d-reg-age-error");
        ageError.setAttribute("aria-live", "polite");

        const ageField = el("div", "p3d-field p3d-field--check");
        ageField.append(ageLabel, ageError);

        this.regAgeInput.addEventListener("change", () =>
            this._setFieldError("age", ""));

        this.regFields.age = {
            wrap: ageField, input: this.regAgeInput, error: ageError
        };

        this.registerButton = el("button", "b l w p3d-btn", "Create account");
        this.registerButton.type = "submit";

        this.registerForm.append(
            usernameField,
            emailField,
            passwordField,
            confirmField,
            referralField,
            ageField,
            this.registerButton
        );

        this.registerForm.addEventListener("submit", (event) => {
            if (event && event.preventDefault) {
                event.preventDefault();
            }
            this.register();
        });

        // ---- Google / Facebook: design only (see SOCIAL_PROVIDERS) ----
        // Outside both forms, so it shows under whichever is in use.
        this.socialEl = el("div", "p3d-login__social c");
        this.socialButtons = {};
        this.socialEnabled = {};
        // Unknown until the shell settles it from the status
        // endpoint - see SOCIAL_PROVIDERS above.
        this.socialPending = {};

        for (const provider of SOCIAL_PROVIDERS) {

            const button = el("button",
                `b w p3d-login__social-btn ` +
                `p3d-login__social-btn--${provider.id}`);
            button.type = "button";
            // Neutral/loading, NOT unavailable: no SOON badge, no
            // "(not available yet)" - the status is not known yet.
            button.disabled = true;
            button.setAttribute("aria-busy", "true");
            button.setAttribute("aria-label",
                `Continue with ${provider.name}`);
            if (provider.id === "google") {
                button.appendChild(el("span", "p3d-login__g", "G"));
            }
            button.append(
                el("span", "p3d-login__social-label",
                    `Continue with ${provider.name}`)
            );
            this.socialPending[provider.id] = true;
            button.addEventListener("click", () => {
                if (this.socialPending[provider.id]) {
                    return;
                }
                if (this.socialEnabled[provider.id] &&
                    typeof this.onSocial === "function") {
                    this.onSocial(provider.id);
                    return;
                }
                this._socialUnavailable(provider);
            });

            this.socialButtons[provider.id] = button;
            this.socialEl.appendChild(button);

        }

        const sec = el("div", "sec p3d-login__or");
        this.orLabel = el("span", "lb", "or use email");
        sec.appendChild(this.orLabel);
        this.socialEl.appendChild(sec);

        // ---- the switch between the two ----
        this.switchEl = el("div", "p3d-login__switch");
        this.switchText = el("span", null, "New here? ");
        this.switchButton = el("button", "p3d-login__link", "Create an account");
        this.switchButton.type = "button";
        this.switchButton.addEventListener("click", () => {
            if (this.mode === "register") {
                this.showSignIn();
            } else {
                this.showRegister();
            }
        });
        this.switchEl.append(this.switchText, this.switchButton);

        this.mode = "signin";
        if (this.titleEl) this.titleEl.textContent = "Sign in";

        const terms = el("p", "t sm m p3d-login__terms",
            "18 and over only. Matches are played for " +
            "real USDT. Google and Facebook only tell us " +
            "your name and email; we never post for you.");
        this.termsEl = terms;

        card.append(
            this.socialEl,
            this.form,
            this.registerForm,
            this.messageEl,
            this.switchEl,
            terms
        );

        // Only the form in use stays in the document (see
        // _swapForms), so the create-account fields leave it again
        // straight away.
        if (typeof this.registerForm.remove === "function") {
            this.registerForm.remove();
        }

        two.append(hero, card);
        this.element.appendChild(two);

    }

    /**
     * A Google or Facebook button was tapped. Nothing exists behind
     * it yet, so this says so and changes nothing else: no request,
     * and whatever was typed into the form stays typed.
     */
    _socialUnavailable(provider) {

        const name = provider && provider.name ? provider.name : "That";

        this._setMessage(
            `${name} sign-in isn't available yet. ` +
            (this.mode === "register"
                ? "Create your account with an email for now."
                : "Sign in with your username or email for now."),
            "info"
        );

    }

    /**
     * Settles a provider's button once the server's status is known
     * (or the shell's fetch-failed fallback fires). On: its own name
     * only, no SOON. Off: SOON + "(not available yet)". Either way
     * the pending/loading state ends and the button is tappable -
     * an off tap explains itself in words.
     */
    setProviderEnabled(id, enabled) {

        const button = this.socialButtons && this.socialButtons[id];
        const provider = SOCIAL_PROVIDERS.find((p) => p.id === id);

        if (!button || !provider || !this.doc) {
            return false;
        }

        this.socialEnabled[id] = Boolean(enabled);
        if (this.socialPending) {
            this.socialPending[id] = false;
        }
        button.disabled = false;
        button.setAttribute("aria-busy", "false");

        const span = (className, text) => {
            const node = this.doc.createElement("span");
            node.className = className;
            node.textContent = text;
            return node;
        };

        if (typeof button.replaceChildren === "function") {
            button.replaceChildren();
        } else {
            button.children = [];
        }

        if (provider.id === "google") {
            button.appendChild(span("p3d-login__g", "G"));
        }
        button.append(span("p3d-login__social-label", `Continue with ${provider.name}`));

        if (enabled) {
            button.setAttribute("aria-label", `Continue with ${provider.name}`);
        } else {
            const soon = soonTag(this.doc);
            soon.className += " p3d-login__soon";
            button.appendChild(soon);
            button.setAttribute("aria-label",
                `Continue with ${provider.name} (not available yet)`);
        }

        return true;

    }

    /** A line for the player, e.g. how a Facebook sign-in ended. */
    showNotice(text, kind = "info") {
        this._setMessage(String(text || ""), text ? kind : "");
    }

    /** Mounts into a parent. The shell owns placement. */
    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

    }

    /** A neutral note on the sign-in screen, e.g. after a reset. */
    notice(text) {
        this._setMessage(String(text || ""), text ? "ok" : "");
    }

    _setMessage(text, kind = "") {

        if (!this.messageEl) {
            return;
        }

        this.messageEl.textContent = text;

        this.messageEl.className =
            "p3d-login__msg" +
            (kind ? ` p3d-login__msg--${kind}` : "");

    }

    _setBusy(busy) {

        this.busy = busy;

        if (this.submitButton) {
            this.submitButton.disabled = busy;
        }

        if (this.registerButton) {
            this.registerButton.disabled = busy;
        }

    }

    /**
     * Attempts a sign-in.
     *
     * @returns {Promise<object|null>} the login result, or null
     *   if the attempt was refused or failed.
     */
    async submit() {

        // First line, before validation: a duplicate submit must
        // not even re-run validation, let alone reach the server.
        if (this.busy) {
            return null;
        }

        const identifier = (this.identifierInput
            ? this.identifierInput.value
            : "").trim();

        // NOT trimmed - leading or trailing spaces may be part of
        // the password, and silently altering it would make a
        // correct password fail.
        const password = this.passwordInput
            ? this.passwordInput.value
            : "";

        if (!identifier) {
            this._setMessage(
                "Enter your username or email.", "error"
            );
            return null;
        }

        if (!password) {
            this._setMessage("Enter your password.", "error");
            return null;
        }

        if (!this.authClient ||
            typeof this.authClient.login !== "function") {

            this._setMessage(GENERIC_FAILURE, "error");

            return null;

        }

        this._setBusy(true);
        this._setMessage("Signing in...", "busy");

        // Tracked so the finally below can tell a completed
        // sign-in from any other exit. Success deliberately keeps
        // the button disabled - see below.
        let succeeded = false;

        try {

            const result = await this.authClient.login(
                identifier,
                password
            );

            succeeded = true;

            // Success keeps the button disabled: the shell is
            // about to move away from this view, and re-enabling
            // would allow a second login during that gap.
            this._setMessage("", "");

            if (typeof this.onSuccess === "function") {
                this.onSuccess(result);
            }

            return result;

        } catch (error) {

            // The credential path is deliberately NOT surfaced.
            // The error may carry a server message, a stack, or a
            // status that distinguishes a bad username from a bad
            // password.
            //
            // A NETWORK failure is different in kind and is worth
            // separating: it means the request never got an
            // answer, so "check your details" would be actively
            // misleading. AuthClient flags those explicitly.
            this._setMessage(
                error && error.isNetworkError
                    ? NETWORK_FAILURE
                    : GENERIC_FAILURE,
                "error"
            );

            return null;

        } finally {

            // ---- THE BUTTON ALWAYS COMES BACK ----
            //
            // Previously the reset lived only in catch, so any
            // path that neither resolved nor rejected left the
            // form disabled on "Signing in..." forever. That is
            // exactly what a hanging request produced before
            // AuthClient grew a timeout.
            //
            // finally cannot be skipped, so the only way the
            // button stays disabled now is the deliberate success
            // case above.
            if (!succeeded) {
                this._setBusy(false);
            }

        }

    }

    /** Clears credentials from the DOM. */
    reset() {

        if (this.identifierInput) {
            this.identifierInput.value = "";
        }

        if (this.passwordInput) {
            this.passwordInput.value = "";
        }

        for (const input of [this.regUsernameInput, this.regEmailInput,
            this.regPasswordInput, this.regConfirmInput]) {
            if (input) {
                input.value = "";
            }
        }

        if (this.regAgeInput) {
            this.regAgeInput.checked = false;
        }

        this._clearFieldErrors();
        this._showPasswords(false);

        this._setBusy(false);
        this._setMessage("", "");

        if (this.mode === "register") {
            this.showSignIn();
        }

    }

    /**
     * Puts `text` under one create-account box, or clears it. The
     * box is outlined while it has a problem, and screen readers
     * hear the text (aria-live on the line, aria-invalid on the box).
     */
    _setFieldError(key, text) {

        const f = this.regFields ? this.regFields[key] : null;

        if (!f) {
            return;
        }

        f.error.textContent = text || "";

        f.wrap.className = "p3d-field" +
            (key === "age" ? " p3d-field--check" : "") +
            (text ? " p3d-field--invalid" : "");

        f.input.setAttribute("aria-invalid", text ? "true" : "false");

    }

    _clearFieldErrors() {

        for (const key of REGISTER_FIELD_ORDER) {
            this._setFieldError(key, "");
        }

    }

    /** SHOW/HIDE for both create-account password boxes. */
    _showPasswords(show) {

        if (!this.regPasswordInput || !this.showPasswordButton) {
            return;
        }

        for (const input of [this.regPasswordInput, this.regConfirmInput]) {
            if (input) {
                input.type = show ? "text" : "password";
            }
        }

        this.showPasswordButton.textContent = show ? "HIDE" : "SHOW";
        this.showPasswordButton.setAttribute("aria-pressed",
            show ? "true" : "false");
        this.showPasswordButton.setAttribute("aria-label",
            show ? "Hide password" : "Show password");

    }

    /** Shows the create-account form in place of sign in. */
    showRegister() {
        if (!this.registerForm) {
            return;
        }
        this.mode = "register";
        if (this.element &&
            !/(^|\s)p3d-login--register(\s|$)/.test(
                this.element.className || "")) {
            this.element.className =
                `${this.element.className} p3d-login--register`;
        }
        if (this.backButton) {
            this.backButton.style.display = "";
        }
        if (this.titleEl) this.titleEl.textContent =
            "Create your account";
        if (this.subtitleEl) this.subtitleEl.textContent =
            "We\u2019ll email a code to confirm your address. " +
            "Withdrawals need a confirmed email.";
        if (this.orLabel) this.orLabel.textContent = "or with email";
        if (this.termsEl) this.termsEl.textContent =
            "18 and over only. By continuing you accept " +
            "the terms and the fair play rules.";
        this._swapForms(this.form, this.registerForm);
        this.switchText.textContent = "";
        this.switchButton.textContent = "I already have an account";
        this._setMessage("", "");
    }

    /**
     * Puts one form in the other's place. A hidden form is still
     * part of the page: browsers offer to save or fill its password
     * fields, and anything that looks a field up by its placeholder
     * ("Password") would find three instead of one. So the form not
     * in use is taken out of the document, not only hidden.
     */
    _swapForms(hide, show) {
        hide.style.display = "none";
        show.style.display = "";
        if (typeof hide.replaceWith === "function" && hide.parentNode) {
            hide.replaceWith(show);
        }
    }

    /** Back to the sign-in form. */
    showSignIn() {
        if (!this.registerForm) {
            return;
        }
        this.mode = "signin";
        if (this.element) {
            this.element.className = (this.element.className || "")
                .replace(/\s*p3d-login--register(?=\s|$)/, "");
        }
        if (this.backButton) {
            this.backButton.style.display =
                typeof this.onBack === "function" ? "" : "none";
        }
        // A password left showing is not left showing for whoever
        // opens create-account next.
        this._showPasswords(false);
        this._swapForms(this.registerForm, this.form);
        if (this.titleEl) this.titleEl.textContent = "Sign in";
        if (this.subtitleEl) this.subtitleEl.textContent =
            "Sign in to play 8-ball for USDT against " +
            "real players.";
        if (this.orLabel) this.orLabel.textContent = "or use email";
        if (this.termsEl) this.termsEl.textContent =
            "18 and over only. Matches are played for " +
            "real USDT. Google and Facebook only tell us " +
            "your name and email; we never post for you.";
        this.switchText.textContent = "New here?";
        this.switchButton.textContent = "Create an account";
        this._setMessage("", "");
    }

    /**
     * Creates an account through AuthClient.register, which also
     * signs the player in (the server answers with a session), so
     * success goes to the same onSuccess as a sign in.
     *
     * Nothing about the account is decided here: the server checks
     * every rule again and owns uniqueness.
     */
    async register() {

        if (this.busy) {
            return null;
        }

        const username = (this.regUsernameInput
            ? this.regUsernameInput.value : "").trim();
        const email = (this.regEmailInput
            ? this.regEmailInput.value : "").trim();
        const password = this.regPasswordInput
            ? this.regPasswordInput.value : "";
        const confirm = this.regConfirmInput
            ? this.regConfirmInput.value : "";
        const ageConfirmed = Boolean(
            this.regAgeInput && this.regAgeInput.checked === true);

        // Every box is checked at once and each problem is shown
        // beside its own box, rather than one at a time in a line
        // at the bottom of the card.
        const problems = {};

        if (!USERNAME_RULE.test(username)) {
            problems.username = REGISTER_FIELD_ERRORS.username;
        }

        if (!EMAIL_RULE.test(email)) {
            problems.email = REGISTER_FIELD_ERRORS.email;
        }

        if (password.length < PASSWORD_MIN) {
            problems.password = REGISTER_FIELD_ERRORS.password;
        } else if (password !== confirm) {
            problems.confirm = confirm
                ? REGISTER_FIELD_ERRORS.confirm
                : REGISTER_FIELD_ERRORS.confirmEmpty;
        }

        if (!ageConfirmed) {
            problems.age = REGISTER_FIELD_ERRORS.age;
        }

        this._clearFieldErrors();

        const first = REGISTER_FIELD_ORDER.find((key) => problems[key]);

        if (first) {

            for (const key of REGISTER_FIELD_ORDER) {
                if (problems[key]) {
                    this._setFieldError(key, problems[key]);
                }
            }

            this._setMessage("", "");

            const input = this.regFields && this.regFields[first]
                ? this.regFields[first].input : null;

            if (input && typeof input.focus === "function") {
                input.focus();
            }

            return null;

        }

        if (!this.authClient ||
            typeof this.authClient.register !== "function") {
            this._setMessage(REGISTER_FAILURE, "error");
            return null;
        }

        this._setBusy(true);
        this._setMessage("Creating your account...", "busy");

        let succeeded = false;

        try {

            const referralCode = (this.regReferralInput
                ? this.regReferralInput.value : "").trim();

            const result = await this.authClient.register(
                username, email, password, {
                    ageConfirmed: true,
                    referralCode: referralCode || null
                });

            // Consumed: the stored invite code has done its
            // one job (attribution is immutable server-side).
            clearStoredRef();

            succeeded = true;
            this._setMessage("", "");

            if (typeof this.onSuccess === "function") {
                this.onSuccess(result);
            }

            // After the shell has moved on: the verify-email page
            // opens over wherever it went.
            if (typeof this.onRegistered === "function") {
                this.onRegistered(result);
            }

            return result;

        } catch (error) {

            const message = error && error.isNetworkError
                ? NETWORK_FAILURE
                : (error && SAFE_REGISTER_MESSAGES.has(error.message)
                    ? error.message
                    : REGISTER_FAILURE);

            // A server message about one box goes beside that box;
            // everything else stays a line under the form.
            const key = REGISTER_MESSAGE_FIELD.get(message);

            if (key && this.regFields && this.regFields[key]) {
                this._setFieldError(key, message);
                this._setMessage("", "");
            } else {
                this._setMessage(message, "error");
            }

            return null;

        } finally {

            if (!succeeded) {
                this._setBusy(false);
            }

        }

    }

}

export { GENERIC_FAILURE, REGISTER_FAILURE };
