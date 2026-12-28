// ============================================================
// FORGOT PASSWORD - request section of FinalResetPassword (139)
// ============================================================
//
// The design board shows the whole reset journey on one screen:
// email entry, the Sent card, then the after-you-tap-the-link
// password fields. The real flow cannot show all three at once
// (a Sent card before anything was sent would be a fake state),
// so this page is the board's request section exactly, the Sent
// card appears only after a real send, and ResetPasswordView is
// the board's after-link section.
//
// The server answers the same for every address - an account or
// not - so this page can only ever say "IF an account uses this
// address, a link is on its way". It never says an account
// exists, and it never says one doesn't.
//
// After a send the button waits a minute before it can send
// again: the server ignores a second request for the same
// account inside that minute anyway, so an enabled button would
// promise an email that is not coming.

import AccountScreen, { EMAIL_RULE, clockText, commonProblem }
    from "./AccountScreen.js";

export const RESEND_WAIT_MS = 60_000;

export function forgotProblem(reason) {
    if (reason === "INVALID_EMAIL") {
        return "Enter the email address you signed up with.";
    }
    return commonProblem(reason);
}

// Step 337: FinalResetPassword geometry (390x844 / 844x390),
// scoped to this variant only - AccountScreen stays shared with
// Verify. Non-italic title/CTA, icon-only square back, lime
// SEND RESET LINK, green Sent card. Landscape keeps the board's
// left column; the right column is the after-link section, which
// only ResetPasswordView may show.
export const FORGOT_STYLE_ID = "p3d-acct-forgot-337";
const DISPLAY = "var(--arena-font-display,'Barlow Condensed',system-ui,sans-serif)";
const BODY = "var(--arena-font-body,'Barlow',system-ui,sans-serif)";
const S = ".px.ly.pg.p3d-acct.p3d-acct--forgot";
const CSS = `
${S} { background:
    radial-gradient(90% 34% at 50% -4%, rgba(255,214,140,.11), rgba(255,214,140,0) 70%),
    radial-gradient(140% 60% at 50% 112%, rgba(18,70,46,.38), rgba(18,70,46,0) 70%),
    #070A07; color:#EEF1E8; font-family:${BODY}; }
${S} .p3d-acct__glow { display:none; }
${S} .p3d-acct__col { max-width:480px; padding:14px 16px 20px;
    animation:p3d-forgot-in .55s cubic-bezier(.2,.8,.2,1) both; }
@keyframes p3d-forgot-in { from { opacity:0; transform:translateY(8px); }
    to { opacity:1; transform:none; } }
${S} .p3d-acct__head { min-height:46px; gap:12px; align-items:center; }
${S} .p3d-acct__back { width:46px; min-width:46px; height:46px; min-height:46px;
    padding:0; border-radius:12px; border:1px solid #283528; background:#0d120d;
    color:#EEF1E8; justify-content:center; transition:border-color .15s, background .15s; }
${S} .p3d-acct__back:hover { border-color:#3d5238; background:#121a10; }
${S} .p3d-acct__back svg { width:20px !important; height:20px !important; }
${S} .p3d-acct__title { margin:0; font:italic 800 28px/1.15 ${DISPLAY}; /* Step441A */ letter-spacing:.02em; color:#EEF1E8; }
${S} .p3d-acct__lead { margin:10px 0 0; font-size:14.5px; font-weight:400; line-height:23px; color:#A9B2A2; }
${S} .p3d-acct__form { gap:12px; padding-top:12px; }
${S} .p3d-acct__field { margin:0; }
${S} .p3d-acct__label { gap:6px; }
${S} .p3d-acct__label-text { font:600 13px/1.25 ${BODY}; letter-spacing:0; color:#A9B2A2; }
${S} .p3d-acct__field { height:50px; padding:0 16px; border-radius:14px;
    border:1px solid #283528; background:#0F150F;
    box-shadow:inset 0 2px 6px rgba(0,0,0,.55); transition:border-color .15s, box-shadow .15s; }
${S} .p3d-acct__field:focus-within { border-color:#C6FF5A;
    box-shadow:inset 0 2px 6px rgba(0,0,0,.55), 0 0 0 1px rgba(198,255,90,.55); }
${S} .p3d-acct__input { font:400 15px/1.2 ${BODY}; color:#EEF1E8; }
${S} .p3d-acct__input::placeholder { color:#7F887A; }
${S} .p3d-acct__primary { border:0; flex:none; height:52px; min-height:52px; border-radius:14px;
    font:800 18px/1 ${DISPLAY}; font-style:normal; letter-spacing:.06em; color:#0A1205;
    background:linear-gradient(180deg,#D9FF8C 0%,#C6FF5A 45%,#A6E23A 100%);
    box-shadow:inset 0 1px 0 rgba(255,255,255,.6), 0 4px 0 #5E8A1C,
        0 12px 20px rgba(198,255,90,.14);
    transition:filter .15s, transform .16s cubic-bezier(.3,1.6,.5,1); }
${S} .p3d-acct__primary:hover:not(:disabled) { filter:brightness(1.05); }
${S} .p3d-acct__primary:active:not(:disabled) { transform:scale(.96);transition-duration:.06s;
    box-shadow:inset 0 1px 0 rgba(255,255,255,.6), 0 2px 0 #5E8A1C,
        0 8px 16px rgba(198,255,90,.14); }
${S} .p3d-acct__primary:disabled { filter:saturate(.45) brightness(.72); box-shadow:none; }
${S} .p3d-acct__status { padding:13px 16px; border-radius:14px; gap:10px;
    font-size:13.5px; font-weight:400; line-height:1.45; }
${S} .p3d-acct__status--ok { background:#101A0C; border:1px solid #4C6A1E; color:#EEF1E8; }
${S} .p3d-acct__status--ok .p3d-acct__status-icon { color:#C6FF5A; margin-top:2px; }
${S} .p3d-acct__status-icon svg { width:16px; height:16px; }
${S} .p3d-acct__sent b { font-weight:700; }
@media (min-width:700px) and (min-aspect-ratio:1/1) {
    ${S} { padding:0; }
    ${S} .p3d-acct__col { display:grid; width:100%; max-width:none; height:100%;
        min-height:0; margin:0; padding:10px 14px 14px;
        grid-template-columns:1fr 1fr; grid-template-rows:auto auto auto auto auto 1fr;
        column-gap:14px; row-gap:0; justify-content:stretch; }
    ${S} .p3d-acct__col::before { content:none; }
    ${S} .p3d-acct__head { grid-column:1 / -1; grid-row:1; min-height:38px; gap:10px; }
    ${S} .p3d-acct__back { width:44px; min-width:44px; height:44px; min-height:44px; /* Step442A tap */ }
    ${S} .p3d-acct__title { font-size:24px; }
    ${S} .p3d-acct__lead { grid-column:1; grid-row:2; margin-top:10px; max-width:none; }
    ${S} .p3d-acct__form { display:contents; }
    ${S} .p3d-acct__label { grid-column:1; grid-row:3; margin-top:10px; }
    ${S} .p3d-acct__primary { grid-column:1; grid-row:4; justify-self:start;
        width:auto; min-width:162px; padding:0 18px; margin-top:10px; }
    ${S} .p3d-acct__form > .p3d-acct__slot { grid-column:1; grid-row:5;
        align-self:start; margin-top:10px; }
}
@media (min-width:1000px) and (min-height:600px) {
    /* Step385B wide: centred card like Verify (was top-anchored
       left column, empty right/bottom at 1920). */
    ${S} { display:flex; align-items:center; }
    ${S} .p3d-acct__col { width:min(980px,100%); max-width:980px; height:auto;
        margin:auto; padding:36px 40px 40px; column-gap:40px;
        align-content:center; border:1px solid #283528; border-radius:20px;
        background:linear-gradient(180deg,#161F16,#0D120D);
        box-shadow:inset 0 1px 0 rgba(255,255,255,.06),0 10px 22px rgba(0,0,0,.42); }
    ${S} .p3d-acct__primary { width:100%; }
    ${S} .p3d-acct__head { min-height:46px; }
    ${S} .p3d-acct__back { width:46px; min-width:46px; height:46px; min-height:46px; }
    ${S} .p3d-acct__title { font-size:32px; }
    ${S} .p3d-acct__lead { font-size:15.5px; margin-top:16px; }
    ${S} .p3d-acct__field { height:54px; }
    ${S} .p3d-acct__primary { height:56px; min-height:56px; font-size:19px; }
}
@media (prefers-reduced-motion:reduce) {
    ${S} .p3d-acct__col { animation:none; }
    ${S} * { transition:none !important; }
}
`;

function ensureStyle(doc) {
    if (!doc || (doc.getElementById && doc.getElementById(FORGOT_STYLE_ID))) {
        return;
    }
    const style = doc.createElement("style");
    style.id = FORGOT_STYLE_ID;
    style.textContent = CSS;
    (doc.head || doc.documentElement || doc.body).appendChild(style);
}

export default class ForgotPasswordView extends AccountScreen {

    /**
     * @param {object} options
     * @param {object} options.client - forgotPassword(email)
     * @param {Function} [options.onBack] - back to log in
     */
    constructor(options = {}) {
        super(options);
        this.client = options.client || null;
        this.onBack = options.onBack || null;
        this.busy = false;
        this.sentAt = null;
    }

    /** Opens the page, the field pre-filled when an address is known. */
    open({ email = "" } = {}) {

        this.close();
        this.busy = false;
        this.sentAt = null;

        const col = this._frame({ back: () => this.back(),
            backLabel: "Back to log in", variant: "forgot" });
        ensureStyle(this.doc);
        this.element.setAttribute("aria-label", "reset password");

        // Board header: icon-only square back + title on one row.
        const head = col.children[0];
        const backButton = head && head.children[0];
        if (backButton) {
            for (const child of [...backButton.children]) {
                if (child.tagName === "SPAN" && child.textContent === "Back") {
                    backButton.removeChild(child);
                }
            }
        }
        const title = this._el("h1", "p3d-acct__title", "RESET PASSWORD");
        if (head) head.appendChild(title);

        const lead = this._lead(
            "Enter the email on your account. We\u2019ll send a link to set a new password.");
        col.appendChild(lead);

        const form = this._el("form", "p3d-acct__form");
        form.setAttribute("novalidate", "novalidate");
        form.addEventListener("submit", (event) => {
            if (event && event.preventDefault) event.preventDefault();
            this.submit();
        });

        const label = this._el("label", "p3d-acct__label");
        label.appendChild(this._el("span", "p3d-acct__label-text", "Email"));
        const field = this._el("span", "p3d-acct__field");
        const input = this._el("input", "p3d-acct__input");
        input.type = "email";
        input.name = "email";
        input.autocomplete = "email";
        input.placeholder = "you@example.com";
        input.setAttribute("aria-label", "Email");
        input.value = typeof email === "string" && EMAIL_RULE.test(email.trim())
            ? email.trim() : "";
        field.appendChild(input);
        label.appendChild(field);
        form.appendChild(label);

        const send = this._el("button", "b l w xl p3d-acct__primary", "SEND RESET LINK");
        send.type = "submit";
        form.appendChild(send);

        const status = this._el("div", "p3d-acct__slot");
        status.style.display = "none";
        form.appendChild(status);

        col.appendChild(form);

        this.inputEl = input;
        this.sendButton = send;
        this.statusEl = status;

        this._mount();
        this._focus(input);
        return this.element;

    }

    /** The board's Sent card - only ever after a real send. */
    _showSent() {
        const slot = this.statusEl;
        slot.replaceChildren();
        slot.style.display = "";
        const box = this._el("div",
            "cut pad r t sm p3d-acct__status p3d-acct__status--ok p3d-acct__sent");
        box.setAttribute("role", "status");
        box.appendChild(this._icon("check", "p3d-acct__status-icon"));
        const text = this._el("span", "p3d-acct__status-text");
        text.appendChild(this._el("b", null, "Sent."));
        text.appendChild(this.doc.createTextNode
            ? this.doc.createTextNode(
                " If that email has an account, the link is on its way. " +
                "It works once, for 30 minutes.")
            : this._el("span", null,
                " If that email has an account, the link is on its way. " +
                "It works once, for 30 minutes."));
        box.appendChild(text);
        slot.appendChild(box);
        return box;
    }

    async submit() {

        if (this.busy || !this.element || this._waiting()) {
            return null;
        }

        const email = String(this.inputEl.value || "").trim();

        if (!EMAIL_RULE.test(email)) {
            this._status(this.statusEl, "bad", forgotProblem("INVALID_EMAIL"));
            this._focus(this.inputEl);
            return null;
        }

        // Step452A: disabling the focused send dropped
        // focus to <body>; failure handed the button back
        // but not the focus (probe P+L, sign-in rule).
        const hadFocus = this.doc &&
            this.doc.activeElement === this.sendButton;
        this.busy = true;
        this.sendButton.disabled = true;
        this.sendButton.textContent = "SENDING…";

        let r;
        try {
            r = this.client && typeof this.client.forgotPassword === "function"
                ? await this.client.forgotPassword(email)
                : { ok: false, reason: "REQUEST_FAILED" };
        } catch {
            r = { ok: false, reason: "REQUEST_FAILED" };
        }

        this.busy = false;

        if (!this.element) {
            return r;
        }

        if (r && r.ok) {
            this.sentAt = this.now();
            this._showSent();
            this._tick();
            this._startTick(() => this._tick());
            // Countdown disables send; do not strand focus
            // on <body> - park it on the email field.
            if (hadFocus && this.inputEl) {
                this._focus(this.inputEl);
            }
        } else {
            this.sendButton.disabled = false;
            this.sendButton.textContent = this.sentAt ? "SEND AGAIN" : "SEND RESET LINK";
            this._status(this.statusEl, "bad", forgotProblem(r && r.reason));
            if (hadFocus &&
                    typeof this.sendButton.focus ===
                        "function") {
                try {
                    this.sendButton.focus(
                        { preventScroll: true });
                } catch { this.sendButton.focus(); }
            }
        }

        return r;

    }

    _waiting() {
        return this.sentAt !== null && this.now() - this.sentAt < RESEND_WAIT_MS;
    }

    /** Keeps the button's countdown honest. */
    _tick() {
        if (!this.element || this.busy) {
            return;
        }
        if (this._waiting()) {
            this.sendButton.disabled = true;
            this.sendButton.textContent =
                `SEND AGAIN IN ${clockText((RESEND_WAIT_MS - (this.now() - this.sentAt)) / 1000)}`;
        } else {
            this._stopTicking();
            this.sendButton.disabled = false;
            this.sendButton.textContent = "SEND AGAIN";
        }
    }

    back() {
        this.close();
        if (typeof this.onBack === "function") {
            this.onBack();
        }
    }

}
