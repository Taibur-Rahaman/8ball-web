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
import { withBase } from "../../basePath.js";
import { protoRoot, svgIcon, soonTag } from "./protoPage.js";
import {
    normalizeMoneyRails, moneyLive as railsMoneyLive,
    sandboxDepositOpen, moneyStatusLine
} from "./moneyCopy.js";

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
    font-size: clamp(11px,0.9vw,13px);
    letter-spacing: 0.03em;
}
.p3d-login__msg--error { color: #ff7a7a; }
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
    background: var(--arena-card-1, #070a07);
    color: var(--arena-text, #eef1e8);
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
    font: 700 11px/1 var(--arena-font-body, system-ui, sans-serif);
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
    min-height: 44px; /* Step442A tap (input 50/40: hit box) */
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
    color: #ff7a7a;
}
.p3d-field__error:empty {
    display: none;
}
.p3d-field--invalid .p3d-login__input {
    border-color: #ff7a7a;
}
/* Step421F1 FormErrors: red outline + ring, and it wins
   over the lime focus ring so a focused invalid box never
   looks valid. */
.px.p3d-login .p3d-field--invalid .in.p3d-login__input,
.px.p3d-login .p3d-field--invalid .in.p3d-login__input:focus{
 border-color:#ff7a72;
 box-shadow:0 0 0 3px rgba(255,122,114,.38),
  inset 0 1px 0 rgba(255,255,255,.05)}
.px.p3d-login .p3d-btn[disabled]{opacity:.45!important;
 cursor:not-allowed;filter:grayscale(.4)}
.p3d-check {
    pointer-events: auto;
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 44px;
    cursor: pointer;
    font: 600 14px/1.3 var(--arena-font-body, system-ui, sans-serif);
    color: var(--arena-text, #eef1e8);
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
    outline: 2px solid #ff7a7a;
    outline-offset: 2px;
}

/* ---- Step 337: FinalSignIn / FinalCreateAccount same-to-same ----
   Design 139 geometry, no chrome. Portrait: lamp hero strip
   (lounge.webp, shipped as background-lounge-hall.webp - byte
   identical) behind wordmark, one column, footer pinned low.
   Landscape/wide: lamp panel left carrying wordmark, subtitle
   or title, social buttons and footer; email form right.
   Forms are display:contents so their children join the card
   grid (that is what puts Create an account | Forgot password
   on one row under the CTA while Forgot stays in the form).
   Deliberate extras the board does not draw: repeat-password
   and invite fields stacked under the design fields, and the
   Facebook SOON badge. Type is never italic here. */
.px.ly.pg.p3d-login {
    box-sizing: border-box;
    font-size: 11px !important;
    height: 100%;
    max-height: 100%;
    min-height: 0;
    overflow: hidden;
    color: #eef1e8;
    font-family: var(--fb, system-ui, sans-serif);
    background:
        radial-gradient(90% 34% at 50% -4%,
            rgba(255, 214, 140, 0.11), rgba(255, 214, 140, 0) 70%),
        radial-gradient(140% 60% at 50% 112%,
            rgba(18, 70, 46, 0.38), rgba(18, 70, 46, 0) 70%),
        #070a07;
}
.px.p3d-login .p3d-login__two {
    display: block;
    position: relative;
    width: 100%;
    height: 100%;
    min-height: 0;
}
/* No chrome on auth (HANDOFF): the back chip never paints.
   The button stays in the DOM for the shell's onBack hook and
   register's back-to-sign-in is the switch link, as designed. */
.px.p3d-login .bk { display: none !important; }
.px.p3d-login .p3d-login__hero {
    position: absolute;
    left: 0; right: 0; top: 0;
    height: 360px;
    overflow: hidden;
    pointer-events: none;
}
.px.p3d-login .p3d-login__hero-img {
    position: absolute;
    left: 50%;
    top: -8px;
    width: 640px;
    max-width: none;
    margin-left: -320px;
}
.px.p3d-login .p3d-login__hero-shade {
    position: absolute;
    inset: 0;
    background: linear-gradient(180deg,
        rgba(7, 10, 7, 0.15) 0%, rgba(7, 10, 7, 0.45) 38%,
        rgba(7, 10, 7, 0.88) 70%, #070a07 96%);
}
.px.p3d-login .p3d-login__card {
    position: relative;
    z-index: 1;
    display: grid;
    height: 100%;
    max-width: 460px;
    margin: 0 auto;
    padding: 150px 20px 18px;
    column-gap: 12px;
    row-gap: 14px;
    grid-template-columns: 1fr 1fr;
    grid-template-rows: repeat(9, auto) minmax(0, 1fr) auto;
    grid-template-areas:
        "word word" "sub sub" "social social" "or or"
        "idf idf" "pwf pwf" "cta cta" "create forgot"
        "msg msg" ". ." "foot foot";
    overflow-y: auto;
    overflow-x: hidden;
    scrollbar-width: none;
}
.px.p3d-login .p3d-login__card::-webkit-scrollbar { display: none; }
.px.p3d-login.p3d-login--register .p3d-login__card {
    padding-top: 132px;
    row-gap: 13px;
    grid-template-rows: repeat(13, auto) minmax(0, 1fr) auto;
    grid-template-areas:
        "word word" "title title" "social social" "or or"
        "user user" "email email" "pass pass" "confirm confirm"
        "invite invite" "age age" "cta cta" "msg msg"
        "switch switch" ". ." "foot foot";
}
.px.p3d-login .p3d-login__form { display: contents; }
.px.p3d-login .p3d-login__wordmark {
    grid-area: word;
    display: block !important;
    font: 800 44px/1 var(--fc, sans-serif);
    font-style: normal;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    text-shadow: none;
    color: #eef1e8;
}
.px.p3d-login .p3d-login__wordmark-x { color: #c6ff5a; }
.px.p3d-login.p3d-login--register .p3d-login__wordmark {
    font-size: 36px;
}
.px.p3d-login .p3d-login__titlerow {
    grid-area: title;
    display: none;
}
.px.p3d-login.p3d-login--register .p3d-login__titlerow {
    display: block;
}
.px.p3d-login .p3d-login__title {
    margin: 0;
    font: 800 30px/1.2 var(--fc, sans-serif);
    font-style: normal;
    letter-spacing: 0.02em;
    text-transform: uppercase;
    color: #eef1e8;
}
.px.p3d-login .p3d-login__subtitle {
    grid-area: sub;
    margin: 0;
    font: 500 17px/1.4 var(--fb, system-ui, sans-serif);
    font-style: normal;
    color: #a9b2a2;
}
.px.p3d-login.p3d-login--register .p3d-login__subtitle {
    grid-area: foot;
    font-size: 12.5px;
    line-height: 1.4;
    font-weight: 400;
}
.px.p3d-login .p3d-login__social {
    grid-area: social;
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-top: 10px;
}
.px.p3d-login.p3d-login--register .p3d-login__social {
    flex-direction: row;
    margin-top: 0;
}
.px.p3d-login .p3d-login__social-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 12px;
    height: 52px;
    min-height: 52px;
    padding: 0 12px;
    border-radius: 14px;
    border: 1px solid #283528;
    background: #161f16;
    color: #eef1e8;
    font: 600 16px/1.15 var(--fb, system-ui, sans-serif);
    font-style: normal;
    letter-spacing: 0;
    text-transform: none;
    white-space: nowrap;
    cursor: pointer;
}
.px.p3d-login.p3d-login--register
    .p3d-login__social > .p3d-login__social-btn {
    flex: 1 1 0;
    width: auto;
    min-width: 0;
    height: 50px;
    min-height: 50px;
    /* Tighter than the board so the deliberate SOON badge
       fits beside "Facebook" in the half-width button. */
    gap: 6px;
    padding: 0 6px;
    font-size: 15px;
}
.px.p3d-login .p3d-login__g {
    flex: none;
    width: 24px;
    height: 24px;
    display: grid;
    place-items: center;
    border-radius: 6px;
    background: #161f16;
    color: #a9b2a2;
    font: 600 12px/1 var(--fb, system-ui, sans-serif);
}
.px.p3d-login.p3d-login--register .p3d-login__g {
    width: 22px;
    height: 22px;
}
.px.p3d-login.p3d-login--register .p3d-login__soon {
    font-size: 11px;
    padding: 2px 4px;
}
.px.p3d-login .p3d-login__soon {
    position: static;
    transform: none;
    flex: none;
}
.px.p3d-login .p3d-login__or {
    grid-area: or;
    display: flex;
    align-items: center;
    gap: 12px;
    color: #a9b2a2;
    font: 400 13px/1.25 var(--fb, system-ui, sans-serif);
}
.px.p3d-login .p3d-login__or::before,
.px.p3d-login .p3d-login__or::after {
    content: "";
    flex: 1;
    height: 1px;
    background: #283528;
}
.px.p3d-login .p3d-login__or .lb {
    font: inherit;
    letter-spacing: 0;
    text-transform: none;
    color: inherit;
}
.px.p3d-login .p3d-field {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    text-align: left;
}
.px.p3d-login .p3d-field--identifier { grid-area: idf; }
.px.p3d-login .p3d-field--signin-password { grid-area: pwf; }
.px.p3d-login .p3d-field--username { grid-area: user; }
.px.p3d-login .p3d-field--email { grid-area: email; }
.px.p3d-login .p3d-field--password { grid-area: pass; }
.px.p3d-login .p3d-field--confirm { grid-area: confirm; }
.px.p3d-login .p3d-field--referral { grid-area: invite; }
.px.p3d-login .p3d-field--check { grid-area: age; }
.px.p3d-login .p3d-field__label {
    font: 600 13px/1.25 var(--fb, system-ui, sans-serif);
    letter-spacing: 0;
    color: #a9b2a2;
}
/* Step432A: Claude auth labels are sentence case
   ("Username · shown to other players"), not the uppercase
   eyebrow token; uppercase also ellipsised the username
   label in landscape. Straight, ls 0, both orientations. */
#app .px.p3d-login .p3d-field__label {
    text-transform: none; letter-spacing: 0; }
.px.p3d-login .p3d-field__control { position: relative; display: flex; }
.px.p3d-login .p3d-login__input {
    width: 100%;
    height: 50px;
    min-height: 50px;
    padding: 0 14px;
    border-radius: 14px;
    border: 1px solid #283528;
    background: #161f16;
    color: #eef1e8;
    font: 400 15px/1.2 var(--fb, system-ui, sans-serif);
    box-shadow: inset 0 2px 6px rgba(0, 0, 0, 0.55);
    -webkit-user-select: text;
    user-select: text;
    -webkit-touch-callout: default;
}
.px.p3d-login .p3d-login__input::placeholder { color: #7f887a; }
.px.p3d-login .p3d-login__input:focus {
    outline: none;
    border-color: #c6ff5a;
    box-shadow: inset 0 2px 6px rgba(0, 0, 0, 0.55),
        0 0 0 1px rgba(198, 255, 90, 0.55);
}
.px.p3d-login .p3d-field__control--eye .p3d-login__input {
    padding-right: 62px;
}
.px.p3d-login .p3d-field__error { font-size: 12px; }
.px.p3d-login .p3d-check {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    min-height: 0;
    cursor: pointer;
    font: 400 13.5px/1.4 var(--fb, system-ui, sans-serif);
    color: #eef1e8;
}
.px.p3d-login .p3d-check__box {
    flex: 0 0 auto;
    width: 22px;
    height: 22px;
    margin: 2px 0 0;
    accent-color: #c6ff5a;
    cursor: pointer;
}
.px.p3d-login .p3d-check__terms {
    color: #c6ff5a;
    font-weight: 600;
    text-decoration: none;
    cursor: pointer;
    /* Step435E cycle9: 17px-tall link target. Padded
       hit box, negative margin keeps layout identical. */
    display: inline-block;
    padding: 13px 2px; /* Step443A tap 44 */
    margin: -13px 0;
}
.px.p3d-login .p3d-check {
    /* 24px label row -> 44px tap row, layout unchanged */
    padding: 10px 0;
    margin: -10px 0;
}
.px.p3d-login .p3d-check__terms:hover { text-decoration: underline; }
.px.p3d-login .p3d-login__form > .b {
    grid-area: cta;
    width: 100%;
    height: 52px;
    min-height: 52px;
    padding: 0 16px;
    border: 0;
    border-radius: 14px;
    background: linear-gradient(180deg,
        #d9ff8c 0%, #c6ff5a 45%, #a6e23a 100%);
    color: #070a07;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.6),
        0 4px 0 #5e8a1c, 0 12px 20px rgba(198, 255, 90, 0.14);
    font: 800 18px/1 var(--fc, sans-serif);
    font-style: normal;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    cursor: pointer;
}
/* Step 353 batch 2: sign-in CTA at design y609.6
   (field error slot adds 5px over the design gap). */
.px.p3d-login:not(.p3d-login--register)
    .p3d-login__form > .b { margin-top: -5px; }
.px.p3d-login .p3d-login__forgot {
    grid-area: forgot;
    justify-self: end;
    align-self: center;
    min-height: 44px;
    padding: 0;
    background: none;
    border: 0;
    cursor: pointer;
    font: 600 14px/1.2 var(--fb, system-ui, sans-serif);
    color: #a9b2a2;
}
.px.p3d-login .p3d-login__forgot:hover { color: #c6ff5a; }
.px.p3d-login .p3d-login__switch {
    grid-area: create;
    display: flex;
    align-items: center;
    justify-content: flex-start;
    margin: 0;
    font-size: 14px;
    opacity: 1;
}
.px.p3d-login.p3d-login--register .p3d-login__switch {
    grid-area: switch;
    justify-content: center;
}
.px.p3d-login .p3d-login__switch > span { display: none; }
.px.p3d-login .p3d-login__switch .p3d-login__link {
    margin-left: 0;
}
.px.p3d-login .p3d-login__link {
    min-height: 44px;
    padding: 0;
    background: none;
    border: 0;
    cursor: pointer;
    font: 600 14px/1.2 var(--fb, system-ui, sans-serif);
    color: #c6ff5a;
    text-decoration: none;
}
.px.p3d-login .p3d-login__msg {
    grid-area: msg;
    align-self: start;
    margin: 0;
    min-height: 0;
    font-size: 13px;
}
.px.p3d-login .p3d-login__msg:empty { display: none; }
.px.p3d-login .p3d-login__terms {
    grid-area: foot;
    margin: 0;
    font-weight: 400;
    font-size: 12.5px;
    line-height: 1.45;
    color: #a9b2a2;
}
.px.p3d-login.p3d-login--register .p3d-login__terms {
    display: none;
}
/* Entrance + press feedback; reduced motion turns both off. */
@keyframes p3d-login-in {
    from { opacity: 0; transform: translateY(10px); }
    to { opacity: 1; transform: none; }
}
.px.p3d-login .p3d-login__card > *,
.px.p3d-login .p3d-login__form > * {
    animation: p3d-login-in 0.55s cubic-bezier(0.2, 0.8, 0.2, 1) both;
}
.px.p3d-login .p3d-login__social { animation-delay: 0.06s; }
.px.p3d-login .p3d-login__form > * { animation-delay: 0.12s; }
.px.p3d-login .p3d-login__social-btn,
.px.p3d-login .p3d-login__form > .b,
.px.p3d-login .p3d-login__link,
.px.p3d-login .p3d-login__forgot {
    transition: transform 0.16s cubic-bezier(0.3, 1.6, 0.5, 1),
        filter 0.12s ease, border-color 0.12s ease,
        color 0.12s ease;
}
.px.p3d-login .p3d-login__social-btn:active {
    transform: scale(0.96);
    transition-duration: 0.06s;
    border-color: rgba(198, 255, 90, 0.5);
}
.px.p3d-login .p3d-login__form > .b:active {
    transform: scale(0.96);
    transition-duration: 0.06s;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.6),
        0 1px 0 #5e8a1c, 0 6px 14px rgba(198, 255, 90, 0.14);
    filter: brightness(0.97);
}
.px.p3d-login .p3d-login__link:active,
.px.p3d-login .p3d-login__forgot:active {
    transform: scale(0.96);
    transition-duration: 0.06s;
}
@media (prefers-reduced-motion: reduce) {
    .px.p3d-login .p3d-login__card > *,
    .px.p3d-login .p3d-login__form > * {
        animation: none;
    }
    .px.p3d-login .p3d-login__social-btn,
    .px.p3d-login .p3d-login__form > .b,
    .px.p3d-login .p3d-login__link,
    .px.p3d-login .p3d-login__forgot {
        transition: none;
    }
    .px.p3d-login .p3d-login__social-btn:active,
    .px.p3d-login .p3d-login__form > .b:active,
    .px.p3d-login .p3d-login__link:active,
    .px.p3d-login .p3d-login__forgot:active {
        transform: none;
    }
}

/* Landscape / wide: lamp panel left, form right (Final L). */
/* Step385B: register portrait - deliberate repeat/invite
   fields pushed CREATE ACCOUNT to y803 (clipped) and the
   switch link below fold. Compress rhythm only. */
@media (orientation: portrait) {
    .px.p3d-login.p3d-login--register .p3d-login__card {
        padding-top: 104px;
        row-gap: 9px;
    }
    .px.p3d-login.p3d-login--register
        .p3d-login__social > .p3d-login__social-btn {
        height: 46px;
        min-height: 46px;
    }
    .px.p3d-login.p3d-login--register .p3d-login__input {
        height: 46px;
        min-height: 46px;
    }
    .px.p3d-login.p3d-login--register .p3d-field { gap: 4px; }
}
@media (min-width: 700px) and (min-aspect-ratio: 1/1) {
    .px.ly.pg.p3d-login {
        background:
            radial-gradient(60% 50% at 50% -10%,
                rgba(255, 214, 140, 0.11),
                rgba(255, 214, 140, 0) 70%),
            radial-gradient(140% 60% at 50% 112%,
                rgba(18, 70, 46, 0.38), rgba(18, 70, 46, 0) 70%),
            #070a07;
    }
    .px.p3d-login .p3d-login__hero {
        display: block !important;
        left: 14px;
        right: auto;
        top: 2px;
        bottom: 10px;
        width: calc((100% - 50px) / 2.1);
        height: auto;
        border: 1px solid #283528;
        border-radius: 18px;
    }
    .px.p3d-login .p3d-login__hero-img { top: 0; }
    .px.p3d-login .p3d-login__hero-shade {
        background: linear-gradient(180deg,
            rgba(7, 10, 7, 0.1) 0%, rgba(7, 10, 7, 0.55) 40%,
            rgba(7, 10, 7, 0.92) 72%);
    }
    /* Right column; left-panel copy is positioned over the
       lamp panel from the same card (bottom-anchored stack,
       Final L offsets at 844x390). */
    .px.p3d-login .p3d-login__card {
        max-width: none;
        margin: 0 14px 0 calc(14px + (100% - 50px) / 2.1 + 22px);
        padding: 0;
        row-gap: 10px;
        align-content: safe center;
        grid-template-rows: none;
        grid-template-areas:
            "or or" "idf idf" "pwf pwf" "cta cta"
            "create forgot" "msg msg";
    }
    .px.p3d-login.p3d-login--register .p3d-login__card {
        /* Step421A1: deliberate repeat/invite fields pair
           up two-across in landscape so the age checkbox
           and CREATE ACCOUNT sit above the fold at
           912x420 (was: both below it, scroll-only). */
        align-content: start;
        padding-top: 8px;
        row-gap: 8px;
        grid-template-areas:
            "or or" "user email" "pass confirm"
            "invite invite" "age age"
            "cta cta" "msg msg" "switch switch";
    }
    .px.p3d-login.p3d-login--register .p3d-field { gap: 4px; }
    .px.p3d-login.p3d-login--register .p3d-field__label {
        font-size: 12px; white-space: normal;
        overflow: visible; text-overflow: clip; }
    .px.p3d-login.p3d-login--register .p3d-login__input {
        height: 42px; min-height: 42px; }
    .px.p3d-login.p3d-login--register
        .p3d-login__form > .b {
        height: 46px; min-height: 46px; }
    .px.p3d-login .p3d-login__wordmark,
    .px.p3d-login .p3d-login__titlerow,
    .px.p3d-login .p3d-login__subtitle,
    .px.p3d-login .p3d-login__social,
    .px.p3d-login .p3d-login__terms {
        position: fixed;
        left: 32px;
        width: calc((100vw - 50px) / 2.1 - 36px);
        z-index: 2;
    }
    .px.p3d-login .p3d-login__terms { bottom: 27px; }
    .px.p3d-login .p3d-login__social {
        bottom: 93px;
        margin-top: 0;
    }
    /* Step421A1: subtitle hangs BELOW the wordmark (top
       anchored to the wordmark's bottom edge), never
       bottom-anchored up into it - the live demo copy
       wraps to 3 lines where the board's took 2. */
    .px.p3d-login .p3d-login__subtitle {
        top: calc(100dvh - 280px); bottom: auto; }
    .px.p3d-login .p3d-login__wordmark { bottom: 288px; }
    .px.p3d-login.p3d-login--register .p3d-login__subtitle {
        top: auto; bottom: 27px;
    }
    .px.p3d-login.p3d-login--register .p3d-login__social {
        bottom: 74px;
    }
    .px.p3d-login.p3d-login--register .p3d-login__titlerow {
        bottom: 136px;
    }
    .px.p3d-login.p3d-login--register .p3d-login__wordmark {
        bottom: 184px;
    }
    .px.p3d-login .p3d-login__input {
        height: 44px;
        min-height: 44px;
    }
    .px.p3d-login .p3d-login__form > .b {
        height: 46px;
        min-height: 46px;
    }
    /* Step421Loop recheck fix (form-errors landscape):
       CREATE YOUR ACCOUNT wraps to two lines (72px), so
       its top edge rose into the wordmark (bottom:184px
       put the logo at y200-236, title at y212-284).
       Wordmark moves up clear of the two-line title;
       register rhythm tightens so CREATE ACCOUNT and
       the switch link sit in the first fold even with
       every field error showing. */
    .px.p3d-login.p3d-login--register
        .p3d-login__wordmark { bottom: 220px; }
    .px.p3d-login.p3d-login--register .p3d-login__card {
        /* Step442A: divider sat at y4, clipped by viewport
           top in L create; 14px top pad, switch link still
           ends ~355 < 420. */
        row-gap: 6px; padding-top: 14px; }
    .px.p3d-login.p3d-login--register .p3d-login__input {
        height: 40px; min-height: 40px; }
    .px.p3d-login.p3d-login--register
        .p3d-login__form > .b {
        height: 44px; min-height: 44px; }
    /* Step436A: sign-in L demo terms wrap to 4 lines at
       the proto 14px and painted over the Facebook
       button (terms top 314.6 < button bottom 327 at
       912x420). Terms at the intended 12.5px, social
       buttons 46px, stack re-anchored clear both ways. */
    .px.p3d-login:not(.p3d-login--register)
        .p3d-login__terms {
        bottom: 14px; font-size: 12.5px; line-height: 1.4; }
    /* Step444A cycle15: Terms 44px hit box overlapped
       the invite input's bottom 7px in L (tap stolen
       by the link). Age row +8px top margin; switch
       link still ends ~363 < 420. */
    .px.p3d-login.p3d-login--register .p3d-check {
        margin-top: -2px; }
    .px.p3d-login:not(.p3d-login--register)
        .p3d-login__social { bottom: 100px; gap: 8px; }
    .px.p3d-login:not(.p3d-login--register)
        .p3d-login__social-btn {
        height: 46px; min-height: 46px; }
}
@media (min-width: 1100px) and (min-aspect-ratio: 1/1) {
    /* Step385B wide: L board centred in a 1180px cap - hero
       panel covers its column (was 640px img in ~890px panel,
       black sides), form column capped (was ~980px inputs),
       copy anchored inside the cap, no scatter. */
    .px.p3d-login .p3d-login__hero {
        left: calc((100vw - 1180px) / 2);
        width: 540px;
        top: 24px;
        bottom: 24px;
    }
    .px.p3d-login .p3d-login__hero-img {
        left: 0;
        top: 0;
        width: 100%;
        height: 100%;
        margin-left: 0;
        object-fit: cover;
    }
    .px.p3d-login .p3d-login__card {
        margin-left: calc((100vw - 1180px) / 2 + 562px);
        margin-right: calc((100vw - 1180px) / 2);
    }
    .px.p3d-login .p3d-login__wordmark,
    .px.p3d-login .p3d-login__titlerow,
    .px.p3d-login .p3d-login__subtitle,
    .px.p3d-login .p3d-login__social,
    .px.p3d-login .p3d-login__terms {
        left: calc((100vw - 1180px) / 2 + 18px);
        width: 504px;
    }
    /* Wide desktop: same L board, roomier right column. */
    .px.p3d-login .p3d-login__input {
        height: 50px;
        min-height: 50px;
    }
    .px.p3d-login .p3d-login__form > .b {
        height: 52px;
        min-height: 52px;
    }
    .px.p3d-login .p3d-login__card { row-gap: 13px; }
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
        // The Terms and Privacy Policy link in the 18+ line.
        // No terms page is wired into the shell yet; without
        // this hook the tap says so instead of faking a page.
        this.onTerms = options.onTerms || null;
        this.onRegistered = options.onRegistered || null;
        // Wave 26 B1: the prototype's Back button. The shell may
        // wire it (e.g. back to a guest lobby); without it the
        // button only leaves the create-account form.
        this.onBack = options.onBack || null;
        // Step460O: injectable invite-offer client (tests).
        this.inviteRewardClient =
            options.inviteRewardClient || null;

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

        // Hero lamp art (design assets/img/lounge.webp, shipped
        // byte-identical as background-lounge-hall.webp through
        // the design-b64 decode step).
        const hero = el("div", "p3d-login__hero");
        hero.setAttribute("aria-hidden", "true");
        const heroImg = el("img", "p3d-login__hero-img");
        heroImg.setAttribute("src",
            withBase("/assets/design/background-lounge-hall.webp"));
        heroImg.setAttribute("alt", "");
        const shade = el("div", "p3d-login__hero-shade");
        hero.append(heroImg, shade);

        const card = el("div", "c scy p3d-login__card");

        this.backButton = el("button", "bk cut");
        this.backButton.type = "button";
        this.backButton.style.alignSelf = "flex-start";
        this.backButton.setAttribute("aria-label", "Back");
        this.backButton.append(svgIcon(doc, "back"),
            el("span", "bk-label", "Back"));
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

        const pon = el("div", "p3d-login__wordmark");
        pon.append(el("span", null, "8BALL"),
            el("span", "p3d-login__wordmark-x", "X"));
        card.appendChild(pon);

        const titleRow = el("div", "r p3d-login__titlerow");
        this.titleEl = el("h1", "h p3d-login__title", "Sign in");
        titleRow.append(this.titleEl);
        card.appendChild(titleRow);
        // FinalSignInP/L sub-line (design copy).
        // Lane4 (2026-12-26): money copy is server-gated.
        // Unknown rails (boot, fetch failed) must never claim
        // real-USDT play while deposits/payouts may be closed;
        // setMoneyRails() upgrades the copy only when BOTH
        // rails are literally open.
        this.moneyRails = null;
        this.subtitleEl = el("p", "t sm m p3d-login__subtitle",
            this._subtitleCopy());
        card.appendChild(this.subtitleEl);

        // A real <form> so Enter submits, and semantic input
        // types so password managers and mobile keyboards behave.
        this.form = el("form", "p3d-login__form p3d-login__form--signin c");
        this.form.setAttribute("novalidate", "novalidate");

        this.identifierInput = el("input", "in p3d-login__input");
        this.identifierInput.type = "text";
        this.identifierInput.name = "identifier";
        this.identifierInput.placeholder = "you@example.com";
        this.identifierInput.setAttribute("aria-label",
            "Username or email");
        this.identifierInput.autocomplete = "username";

        this.passwordInput = el("input", "in p3d-login__input");
        this.passwordInput.type = "password";
        this.passwordInput.name = "password";
        this.passwordInput.placeholder = "Your password";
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
        for (const input of [this.identifierInput,
                this.passwordInput]) {
            input.addEventListener("input", () =>
                this._refreshSubmitState());
        }

        this.messageEl = el("div", "p3d-login__msg", "");
        // Step345 item9: the form message is a live region from
        // the start (status until _setMessage marks an error).
        this.messageEl.setAttribute?.("role", "status");
        this.messageEl.setAttribute?.("aria-live", "polite");

        const idLabel = el("label", "p3d-field__label",
            "Username or email");
        idLabel.setAttribute("for", "p3d-login-identifier");
        this.identifierInput.setAttribute("id",
            "p3d-login-identifier");
        const pwLabel = el("label", "p3d-field__label",
            "Password");
        pwLabel.setAttribute("for", "p3d-login-password");
        this.passwordInput.setAttribute("id", "p3d-login-password");
        const idField = el("div",
            "p3d-field p3d-field--identifier");
        idField.append(idLabel, this.identifierInput);
        const pwField = el("div",
            "p3d-field p3d-field--signin-password");
        pwField.append(pwLabel, this.passwordInput);
        // Design row under the CTA: Create an account (the
        // switch, in the card grid) | Forgot password (here,
        // still inside the form).
        this.form.append(
            idField,
            pwField,
            this.submitButton,
            this.forgotButton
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
            const wrap = el("div", `p3d-field p3d-field--${key}`);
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
            let hint = null;

            if (hintText) {
                hint = el("div", "p3d-field__hint", hintText);
                hint.setAttribute("id", `${id}-hint`);
                wrap.append(hint);
                describedBy.push(`${id}-hint`);
            }

            describedBy.push(`${id}-error`);
            input.setAttribute("aria-describedby", describedBy.join(" "));
            wrap.append(error);

            input.addEventListener("input", () => {
                this._serverBlocked = false;
                this._liveValidateRegister();
            });

            this.regFields[key] =
                { wrap, input, error, control, hint };

            return wrap;

        };

        this.regUsernameInput = el("input", "in p3d-login__input");
        this.regUsernameInput.type = "text";
        this.regUsernameInput.name = "username";
        // Design placeholder says 3 to 20; the server rule is
        // 3-30, and the server truth wins.
        this.regUsernameInput.placeholder =
            "3 to 30 letters, numbers or _";
        this.regUsernameInput.autocomplete = "username";

        this.regEmailInput = el("input", "in p3d-login__input");
        this.regEmailInput.type = "email";
        this.regEmailInput.name = "email";
        this.regEmailInput.placeholder = "you@example.com";
        this.regEmailInput.autocomplete = "email";

        this.regPasswordInput = el("input", "in p3d-login__input");
        this.regPasswordInput.type = "password";
        this.regPasswordInput.name = "new-password";
        this.regPasswordInput.placeholder =
            `At least ${PASSWORD_MIN} characters`;
        this.regPasswordInput.autocomplete = "new-password";

        this.regConfirmInput = el("input", "in p3d-login__input");
        this.regConfirmInput.type = "password";
        this.regConfirmInput.name = "confirm-password";
        this.regConfirmInput.placeholder = "Repeat your password";
        this.regConfirmInput.autocomplete = "new-password";

        const usernameField = field("username",
            "Username \u00b7 shown to other players",
            this.regUsernameInput);
        const emailField = field("email", "Email", this.regEmailInput);
        const passwordField = field("password", "Password",
            this.regPasswordInput);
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
            "Joining with a code adds your inviter to " +
            "your friends list.");
        this.regReferralHint =
            this.regFields.referral.hint;
        // Step460O: show the live admin invite reward
        // (demo, non-withdrawable) beside the code box.
        // Best-effort: no offer / offline keeps the hint.
        this._loadInviteOffer();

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
        const ageText = el("span", "p3d-check__text");
        const termsLink = el("a", "p3d-check__terms",
            "Terms and Privacy Policy");
        termsLink.setAttribute("href", "#terms");
        termsLink.addEventListener("click", (event) => {
            if (event && event.preventDefault) {
                event.preventDefault();
            }
            if (typeof this.onTerms === "function") {
                this.onTerms();
            } else {
                this._setMessage(
                    "The Terms and Privacy Policy page " +
                    "isn't available yet.", "info");
            }
        });
        this.termsLink = termsLink;
        ageText.append(
            el("span", null,
                "I\u2019m 18 or older and I accept the "),
            termsLink,
            el("span", null, "."));
        ageLabel.append(this.regAgeInput, ageText);

        const ageError = el("div", "p3d-field__error", "");
        ageError.setAttribute("id", "p3d-reg-age-error");
        ageError.setAttribute("aria-live", "polite");

        const ageField = el("div", "p3d-field p3d-field--check");
        ageField.append(ageLabel, ageError);

        this.regAgeInput.addEventListener("change", () => {
            this._serverBlocked = false;
            this._liveValidateRegister();
        });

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
        this._refreshSubmitState();

        // ---- Google / Facebook: design only (see SOCIAL_PROVIDERS) ----
        // Outside both forms, so it shows under whichever is in use.
        this.socialEl = el("div", "p3d-login__social c");
        // Step503: 18+ + terms consent before any OAuth redirect;
        // server also refuses new-account creation without it.
        this.socialConsentInput = el("input", "p3d-check__box");
        this.socialConsentInput.type = "checkbox";
        this.socialConsentInput.name = "social-consent";
        this.socialConsentInput.setAttribute("id", "p3d-social-consent");
        const consentLabel = el("label", "p3d-check");
        consentLabel.setAttribute("for", "p3d-social-consent");
        // Step506 defect10: Terms and Privacy are real
        // links in the 18+ label (was plain text here,
        // unlike the register label). Each opens the
        // Terms/privacy page on its own tab; tapping a
        // link never ticks the box.
        const consentLink = (text, tab) => {
            const link = el("a", "p3d-check__terms", text);
            link.setAttribute("href", `#${tab}`);
            link.addEventListener("click", (event) => {
                if (event && event.preventDefault) {
                    event.preventDefault();
                }
                if (event && event.stopPropagation) {
                    event.stopPropagation();
                }
                if (typeof this.onTerms === "function") {
                    this.onTerms(tab);
                } else {
                    this._setMessage(
                        "The Terms and Privacy Policy page " +
                        "isn't available yet.", "info");
                }
            });
            return link;
        };
        this.socialTermsLink = consentLink("Terms", "terms");
        this.socialPrivacyLink =
            consentLink("Privacy Policy", "privacy");
        const consentText = el("span", "p3d-check__text");
        consentText.append(
            el("span", null,
                "I\u2019m 18 or older and I accept the "),
            this.socialTermsLink,
            el("span", null, " and "),
            this.socialPrivacyLink,
            el("span", null, "."));
        consentLabel.append(this.socialConsentInput,
            consentText);
        this.socialEl.appendChild(consentLabel);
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
            button.appendChild(el("span", "p3d-login__g",
                provider.id === "google" ? "G" : "f"));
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
                    !(this.socialConsentInput && this.socialConsentInput.checked)) {
                    this._setMessage(
                        "Please confirm you are 18 or older and accept " +
                        "the Terms and Privacy Policy first.", "info");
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

        const sec = el("div", "p3d-login__or");
        this.orLabel = el("span", "lb", "or use email");
        sec.appendChild(this.orLabel);
        this.orEl = sec;

        // ---- the switch between the two ----
        this.switchEl = el("div", "p3d-login__switch");
        this.switchText = el("span", null, "");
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
            this._termsCopy());
        this.termsEl = terms;

        card.append(
            this.socialEl,
            this.orEl,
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

        button.appendChild(span("p3d-login__g",
            provider.id === "google" ? "G" : "f"));
        button.append(span("p3d-login__social-label",
            this._socialLabel(provider)));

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

    // Sign in draws "Continue with Google/Facebook"; create
    // account draws the short "Google"/"Facebook" pair. The
    // aria-label always keeps the full name.
    _socialLabel(provider) {
        return this.mode === "register"
            ? provider.name
            : `Continue with ${provider.name}`;
    }

    _refreshSocialLabels() {
        for (const provider of SOCIAL_PROVIDERS) {
            const button = this.socialButtons &&
                this.socialButtons[provider.id];
            if (!button || !button.children) continue;
            for (const child of button.children) {
                if ((child.className || "")
                    .includes("p3d-login__social-label")) {
                    child.textContent = this._socialLabel(provider);
                }
            }
        }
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

        // Step345 item9: errors announce as alerts, every other
        // kind (ok/busy/info/empty) as a polite status.
        const isError = kind === "error";
        this.messageEl.setAttribute?.("role",
            isError ? "alert" : "status");
        this.messageEl.setAttribute?.("aria-live",
            isError ? "assertive" : "polite");

        this.messageEl.className =
            "p3d-login__msg" +
            (kind ? ` p3d-login__msg--${kind}` : "");

    }

    _setBusy(busy) {
        // Step451A: disabling the focused submit dropped
        // focus to <body>; a failed attempt handed the
        // button back but not the focus (probe P+L).
        if (busy && this.doc) {
            const active = this.doc.activeElement;
            this._busyFocus = active &&
                (active === this.submitButton ||
                    active === this.registerButton)
                ? active : null;
        }
        this.busy = busy;
        this._refreshSubmitState();
        if (!busy && this._busyFocus) {
            const back = this._busyFocus;
            this._busyFocus = null;
            if (!back.disabled &&
                    typeof back.focus === "function") {
                try { back.focus({ preventScroll: true }); }
                catch { back.focus(); }
            }
        }
    }

    /** Step421F1: submit stays disabled until the form is
     *  valid (sign-in: both boxes filled; register: every
     *  rule passes and 18+ is ticked). */
    _refreshSubmitState() {
        if (this.submitButton) {
            const ok = Boolean(
                (this.identifierInput?.value || "").trim() &&
                (this.passwordInput?.value || ""));
            this.submitButton.disabled = this.busy || !ok;
        }
        if (this.registerButton) {
            this.registerButton.disabled = this.busy ||
                this._serverBlocked ||
                !this._registerValid();
        }
    }

    _registerProblems() {
        const username = (this.regUsernameInput?.value || "")
            .trim();
        const email = (this.regEmailInput?.value || "").trim();
        const password = this.regPasswordInput?.value || "";
        const confirm = this.regConfirmInput?.value || "";
        const problems = {};
        if (!USERNAME_RULE.test(username)) {
            problems.username = REGISTER_FIELD_ERRORS.username;
        }
        if (!EMAIL_RULE.test(email)) {
            problems.email = REGISTER_FIELD_ERRORS.email;
        }
        if (password.length < PASSWORD_MIN) {
            problems.password = REGISTER_FIELD_ERRORS.password;
        }
        // Step426E cycle3 (FinalFormErrors): a typed
        // confirm that differs is flagged even while the
        // password itself is too short - design pattern
        // is one red outline + sentence per wrong box.
        if ((confirm && confirm !== password) ||
                (!confirm &&
                    password.length >= PASSWORD_MIN)) {
            problems.confirm = confirm
                ? REGISTER_FIELD_ERRORS.confirm
                : REGISTER_FIELD_ERRORS.confirmEmpty;
        }
        if (!this.regAgeInput?.checked) {
            problems.age = REGISTER_FIELD_ERRORS.age;
        }
        return problems;
    }

    _registerValid() {
        return Object.keys(this._registerProblems()).length === 0;
    }

    /** Live errors: a box the player has typed in (or the
     *  age box once anything is filled) shows its problem
     *  straight away; untouched empty boxes stay quiet. */
    _liveValidateRegister() {
        const problems = this._registerProblems();
        const values = {
            username: this.regUsernameInput?.value || "",
            email: this.regEmailInput?.value || "",
            password: this.regPasswordInput?.value || "",
            confirm: this.regConfirmInput?.value || ""
        };
        for (const key of REGISTER_FIELD_ORDER) {
            if (key === "age") continue;
            const show = problems[key] &&
                (values[key].length > 0 ||
                    (key === "confirm" &&
                        values.password.length > 0));
            this._setFieldError(key, show ? problems[key] : "");
        }
        const anyTyped = Object.values(values)
            .some((v) => v.length > 0);
        this._setFieldError("age",
            problems.age && anyTyped ? problems.age : "");
        this._refreshSubmitState();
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
            (key === "age"
                ? " p3d-field--check"
                : ` p3d-field--${key}`) +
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

    /** True only when both REAL rails are open (not sandbox). */
    _moneyLive() {
        return railsMoneyLive(this.moneyRails);
    }

    _subtitleCopy() {
        if (this._moneyLive()) {
            return "Sign in to play 8-ball for USDT against " +
                "real players.";
        }
        if (sandboxDepositOpen(this.moneyRails)) {
            return "Sign in to play 8-ball against real " +
                "players. " +
                moneyStatusLine(this.moneyRails);
        }
        return "Sign in to play 8-ball against real " +
            "players. Demo balances are not real " +
            "money. Demo now: deposits and payouts " +
            "are off.";
    }

    _registerSubtitleCopy() {
        return "We\u2019ll email a code to confirm your " +
            "address. " + (this.moneyRails
                ? moneyStatusLine(this.moneyRails)
                : "Demo now: deposits and payouts are off.");
    }

    _termsCopy() {
        if (this._moneyLive()) {
            return "18 and over only. Matches are played for " +
                "real USDT. Google and Facebook only tell " +
                "us " +
                "your name and email; we never post for you.";
        }
        if (sandboxDepositOpen(this.moneyRails)) {
            return "18 and over only. Sandbox test " +
                "deposits are open; payouts and real money " +
                "are off, and test funds cannot be " +
                "withdrawn. Do not send real crypto to a " +
                "sandbox address. Google and Facebook only " +
                "tell us your name and email; we never " +
                "post for you.";
        }
        return "18 and over only. Deposits and withdrawals " +
            "are not open yet, and demo balances cannot " +
            "be withdrawn. Google and Facebook only tell " +
            "us your name and email; we never post for you.";
    }

    /**
     * The server's word on the money rails (same contract as
     * WalletPanel/ShopView). Anything but both-open keeps the
     * honest demo copy above.
     */
    setMoneyRails(rails) {
        this.moneyRails = normalizeMoneyRails(rails);
        if (this.subtitleEl) {
            this.subtitleEl.textContent =
                this.mode === "register"
                    ? this._registerSubtitleCopy()
                    : this._subtitleCopy();
        }
        if (this.termsEl) {
            this.termsEl.textContent = this._termsCopy();
        }
        return this._moneyLive();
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
            this._registerSubtitleCopy();
        if (this.orLabel) this.orLabel.textContent = "or with email";
        this._refreshSocialLabels();
        this._swapForms(this.form, this.registerForm);
        this.switchText.textContent = "";
        this.switchButton.textContent = "I already have an account";
        this._setMessage("", "");
        this._refreshSubmitState();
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
            this._subtitleCopy();
        if (this.orLabel) this.orLabel.textContent = "or use email";
        if (this.termsEl) this.termsEl.textContent =
            this._termsCopy();
        this.switchText.textContent = "";
        this._refreshSocialLabels();
        this.switchButton.textContent = "Create an account";
        this._setMessage("", "");
        this._refreshSubmitState();
    }

    /**
     * Creates an account through AuthClient.register, which also
     * signs the player in (the server answers with a session), so
     * success goes to the same onSuccess as a sign in.
     *
     * Nothing about the account is decided here: the server checks
     * every rule again and owns uniqueness.
     */
    async _loadInviteOffer() {

        try {

            const client = this.inviteRewardClient ||
                (await import(
                    "../../network/AffiliateClient.js"))
                    .default;
            const result =
                await client.getInviteReward();
            const offer = result && result.offer;
            if (!result || !result.ok || !offer ||
                    !offer.active || !this.regReferralHint) {
                return;
            }
            const { inviteRewardText } = await import(
                "./AffiliateView.js");
            this.regReferralHint.textContent =
                "Joining with a code adds your inviter " +
                "to your friends list. Invite reward: " +
                inviteRewardText(offer) + ".";

        } catch {
            // The static hint already tells the truth.
        }

    }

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
        }
        // Step426E: same per-box rule as _registerProblems.
        if ((confirm && confirm !== password) ||
                (!confirm &&
                    password.length >= PASSWORD_MIN)) {
            problems.confirm = confirm
                ? REGISTER_FIELD_ERRORS.confirm
                : REGISTER_FIELD_ERRORS.confirmEmpty;
        }

        if (!ageConfirmed) {
            problems.age = REGISTER_FIELD_ERRORS.age;
        }

        this._clearFieldErrors();

        const first = REGISTER_FIELD_ORDER.find((key) => problems[key]);
        this._refreshSubmitState();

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
                    termsAccepted: true,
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
                this._serverBlocked = true;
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
