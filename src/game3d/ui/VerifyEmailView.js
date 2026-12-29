// ============================================================
// VERIFY EMAIL (FinalVerifyEmail P/L) - a 6-digit code
// ============================================================
//
// Opens straight after sign-up and from the wallet's CONFIRM
// EMAIL row, under the design's CONFIRM EMAIL header either way.
// Opening asks the server to send a code; the server decides
// whether one may go yet (one a minute) and the page counts down
// to when "Send a new code" works. The sent line carries the
// expiry the server enforces: 10 minutes (the board says 15;
// server truth wins, in the board's place and words).
//
// Six boxes, numeric keyboard, paste of the whole code fills them
// all, and the code is checked as soon as the sixth digit lands.
// The server allows five guesses per code; the page shows how many
// are left as the server reports them.
//
// "Change email" swaps the boxes for an address field: the server
// changes an UNCONFIRMED address and sends a code there.
//
// Confirming is needed before a withdrawal - the server refuses one
// until then - but not to play or deposit. "Do this later" closes
// the page, and the wallet keeps offering it.

import AccountScreen, { EMAIL_RULE, maskEmail, clockText, commonProblem }
    from "./AccountScreen.js";

export const DIGITS = 6;

// Step 337: this page's own sheet, scoped to the verify variant
// so the shared account frame (Login/Reset neighbours) is not
// touched. Geometry is FinalVerifyEmailP (390x844) and
// FinalVerifyEmailL (844x390); desktop keeps the two columns on
// the centred card. Header and CONFIRM are non-italic in both
// orientations, as the portrait board and the brief require.
const VERIFY_STYLE_ID = "p3d-verify-email";
const V = ".px.ly.pg.p3d-acct--verify";
const VERIFY_CSS = `
${V} {
    background:
        radial-gradient(90% 34% at 50% -4%,
            rgba(255, 214, 140, 0.11), rgba(255, 214, 140, 0) 70%),
        radial-gradient(140% 60% at 50% 112%,
            rgba(18, 70, 46, 0.38), rgba(18, 70, 46, 0) 70%),
        #070a07;
    color: #eef1e8;
}
${V} .p3d-acct__glow { display: none; }
${V} .p3d-acct__col {
    max-width: 440px;
    padding: 14px 16px 16px;
}
${V} .p3d-acct__head { min-height: 46px; gap: 12px; }
${V} .p3d-acct__back {
    width: 46px; min-width: 46px; height: 46px; min-height: 46px;
    padding: 0; border-radius: 12px;
    border: 1px solid #283528; background: rgba(13, 18, 13, 0.55);
    color: #eef1e8;
}
${V} .p3d-acct__back svg { width: 20px; height: 20px; }
${V} .p3d-acct__step {
    font: italic 800 28px/34px /* Step441A display title */ var(--fc, 'Barlow Condensed', sans-serif);
    letter-spacing: 0.02em; color: #eef1e8; text-transform: uppercase;
}
${V} .p3d-acct__hero { padding-top: 18px; gap: 6px; }
${V} .p3d-acct__title {
    margin: 0; align-self: stretch;
    font: italic 800 28px/34px /* Step442A title 28P */ var(--fc, 'Barlow Condensed', sans-serif);
    letter-spacing: 0.02em; color: #eef1e8;
}
${V} .p3d-acct__lead {
    margin: 0; font-size: 14.5px; font-weight: 400;
    line-height: 21px; color: #a9b2a2;
}
${V} .p3d-acct__lead b { color: #eef1e8; font-weight: 700; }
${V} .p3d-acct__form {
    flex: 1 0 auto; gap: 14px; padding-top: 14px;
}
${V} .p3d-acct__form > * { flex: none; }
${V} .p3d-acct__otp { gap: 8px; }
${V} .p3d-acct__digit {
    height: 58px; border-radius: 14px;
    border: 1px solid #283528; background: #161f16;
    box-shadow: inset 0 2px 6px rgba(0, 0, 0, 0.55);
    color: #eef1e8; caret-color: #c6ff5a;
    font: normal 800 26px/1 var(--fc, 'Barlow Condensed', sans-serif);
    transition: border-color 0.16s ease;
}
${V} .p3d-acct__digit:focus {
    outline: none; border: 1px solid #c6ff5a; background: #161f16;
    box-shadow: inset 0 2px 6px rgba(0, 0, 0, 0.55),
        0 0 0 1px rgba(198, 255, 90, 0.35);
}
${V} .p3d-acct__primary {
    height: 52px; min-height: 52px; border-radius: 14px;
    background: linear-gradient(180deg, #d9ff8c 0%, #c6ff5a 45%, #a6e23a 100%);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.6),
        0 4px 0 #5e8a1c, 0 12px 20px rgba(198, 255, 90, 0.14);
    color: #070a07;
    font: normal 800 18px/1 var(--fc, 'Barlow Condensed', sans-serif);
    letter-spacing: 0.06em;
}
${V} .p3d-acct__primary:disabled {
    filter: none; opacity: 0.55;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.6), 0 4px 0 #5e8a1c;
}
${V} .p3d-acct__row { height: 44px; min-height: 44px; }
${V} .p3d-acct__wait { color: #a9b2a2; font-size: 14px; }
${V} .p3d-acct__wait b { color: inherit; font-weight: 400; }
${V} .p3d-acct__row .p3d-acct__link,
${V} .p3d-verify__later {
    min-height: 44px; padding: 0; border-radius: 0; background: none;
    font-size: 14px; font-weight: 600; color: #c6ff5a;
}
${V} .p3d-acct__row > .p3d-acct__link { padding: 0 6px; }
${V} .p3d-acct__note {
    display: flex; gap: 12px; align-items: flex-start;
    padding: 14px 16px; border-radius: 18px;
    border: 1px solid #283528;
    background: linear-gradient(180deg, #161f16 0%, #0d120d 100%);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06),
        0 10px 22px rgba(0, 0, 0, 0.42);
    font-size: 13px; line-height: 18.85px; color: #a9b2a2;
    text-align: left;
}
${V} .p3d-verify__shield {
    flex: none; width: 18px; height: 18px; margin-top: 1px;
    display: flex; color: #c6ff5a;
}
${V} .p3d-verify__shield svg { width: 18px; height: 18px; }
${V} .p3d-verify__why-text { flex: 1; min-width: 0; }
${V} .p3d-verify__why-text b { color: #eef1e8; font-weight: 700; }
${V} .p3d-verify__footline {
    order: 6; margin-top: auto; padding-top: 14px;
    display: flex; flex-direction: column; align-items: stretch;
    gap: 2px;
}
${V} .p3d-verify__footline .p3d-verify__later {
    order: -1; align-self: flex-end; min-height: 44px; /* Step442A tap */
}
${V} .p3d-verify__spam {
    margin: 0; font-size: 12.5px; line-height: 17.5px; color: #a9b2a2;
}
${V} .p3d-verify__later {
    flex: none; min-height: 40px; padding-left: 8px;
    font-size: 13px; font-weight: 500; color: #a9b2a2;
    white-space: nowrap;
}
${V} button {
    transition: transform 0.16s cubic-bezier(0.3, 1.6, 0.5, 1);
}
${V} button:active:not(:disabled) {
    transform: scale(0.96); transition-duration: 0.06s;
}
@keyframes p3d-verify-up {
    from { opacity: 0; transform: translateY(14px); }
}
${V} .p3d-acct__head, ${V} .p3d-acct__title, ${V} .p3d-acct__lead,
${V} .p3d-acct__otp, ${V} .p3d-acct__primary, ${V} .p3d-acct__row,
${V} .p3d-acct__note, ${V} .p3d-verify__footline {
    animation: p3d-verify-up 0.55s cubic-bezier(0.2, 0.8, 0.2, 1) backwards;
}
${V} .p3d-acct__title { animation-delay: 0.06s; }
${V} .p3d-acct__lead { animation-delay: 0.12s; }
${V} .p3d-acct__otp { animation-delay: 0.18s; }
${V} .p3d-acct__primary { animation-delay: 0.24s; }
${V} .p3d-acct__row { animation-delay: 0.3s; }
${V} .p3d-acct__note { animation-delay: 0.36s; }
${V} .p3d-verify__footline { animation-delay: 0.42s; }
@media (min-width: 700px) and (min-aspect-ratio: 1/1) {
    ${V} {
        background:
            radial-gradient(60% 50% at 50% -10%,
                rgba(255, 214, 140, 0.11), rgba(255, 214, 140, 0) 70%),
            radial-gradient(140% 60% at 50% 112%,
                rgba(18, 70, 46, 0.38), rgba(18, 70, 46, 0) 70%),
            #070a07;
        padding: 10px 14px;
    }
    ${V} .p3d-acct__col {
        width: min(816px, 100%); max-width: 816px;
        height: 100%; min-height: 0; padding: 0;
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
        column-gap: 14px;
    }
    ${V} .p3d-acct__head { min-height: 38px; gap: 10px; }
    ${V} .p3d-acct__back {
        width: 44px; min-width: 44px; height: 44px; min-height: 44px;
    }
    ${V} .p3d-acct__step { font-size: 24px; line-height: 24px; }
    ${V} .p3d-acct__title { font-size: 24px; line-height: 28px; }
    ${V} .p3d-acct__title { margin-top: 18px; }
    ${V} .p3d-acct__lead { margin-top: 6px; max-width: none; }
    ${V} .p3d-acct__otp, ${V} .p3d-acct__label { margin-top: 10px; }
    ${V} .p3d-acct__primary { margin-top: 10px; }
    ${V} .p3d-acct__slot { margin-top: 10px; }
    ${V} .p3d-acct__row {
        grid-column: 2; grid-row: 2; align-self: start; margin-top: 10px;
    }
    ${V} .p3d-acct__note {
        grid-column: 2; grid-row: 3 / span 2; align-self: start;
        margin-top: 10px;
    }
    ${V} .p3d-verify__footline {
        grid-column: 2; grid-row: 4 / span 2; align-self: start;
        margin-top: 58px; padding-top: 0;
        flex-direction: row; align-items: flex-start;
        justify-content: space-between; gap: 12px;
    }
    ${V} .p3d-verify__footline .p3d-verify__later {
        order: 0; align-self: auto; min-height: 44px; margin-top: -11px;
    }
    ${V} .p3d-acct__form > .p3d-acct__link {
        grid-column: 2; grid-row: 5; justify-self: start; margin-top: 10px;
    }
}
@media (min-width: 700px) and (min-aspect-ratio: 1/1)
    and (min-height: 600px) {
    ${V} { padding: clamp(16px, 3vh, 28px) clamp(20px, 3vw, 40px); }
    ${V} .p3d-acct__col {
        width: min(980px, 100%); max-width: 980px;
        height: auto; max-height: 100%; column-gap: 48px;
    }
    ${V} .p3d-acct__head { min-height: 46px; }
    ${V} .p3d-acct__back {
        width: 46px; min-width: 46px; height: 46px; min-height: 46px;
    }
    ${V} .p3d-acct__step { font-size: 28px; line-height: 34px; }
}
@media (prefers-reduced-motion: reduce) {
    ${V} *, ${V} *::before, ${V} *::after {
        animation: none !important; transition: none !important;
    }
}
`;

function ensureVerifyStyle(doc) {
    if (!doc || (doc.getElementById && doc.getElementById(VERIFY_STYLE_ID))) {
        return;
    }
    const style = doc.createElement("style");
    style.id = VERIFY_STYLE_ID;
    style.textContent = VERIFY_CSS;
    (doc.head || doc.documentElement || doc.body).appendChild(style);
}

const SHIELD_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"'
    + ' stroke-width="1.8" stroke-linejoin="round">'
    + '<path d="M12 3l7 2.5V11c0 4.6-3 8.4-7 10-4-1.6-7-5.4-7-10V5.5z"/></svg>';

export function codeProblem(reason, attemptsLeft) {
    switch (reason) {
        case "CODE_WRONG":
            return Number.isInteger(attemptsLeft)
                ? `That code isn't right. ${attemptsLeft} ${attemptsLeft === 1 ? "try" : "tries"} left.`
                : "That code isn't right.";
        case "CODE_LOCKED":
            return "Too many wrong tries for that code. Send yourself a new one.";
        case "CODE_EXPIRED":
            return "That code has expired. Send yourself a new one.";
        case "NO_CODE":
            return "There's no code waiting for this address. Send yourself a new one.";
        case "INVALID_CODE":
            return "Enter all six digits.";
        case "EMAIL_UNAVAILABLE":
            return "That email can't be used. Try another.";
        case "INVALID_EMAIL":
            return "Enter a valid email address.";
        default:
            return commonProblem(reason);
    }
}

export default class VerifyEmailView extends AccountScreen {

    /**
     * @param {object} options
     * @param {object} options.client - sendCode(), verifyCode(code), changeEmail(email)
     * @param {Function} [options.onDone] - the address is confirmed
     * @param {Function} [options.onLater] - closed without confirming
     */
    constructor(options = {}) {
        super(options);
        this.client = options.client || null;
        this.onDone = options.onDone || null;
        this.onLater = options.onLater || null;
        this.busy = false;
        this.resendAt = 0;
        this.emailMasked = null;
    }

    /**
     * @param {object} [o]
     * @param {string} [o.email] - the account's address, if known
     *   (masked before it is shown)
     * @param {boolean} [o.afterSignUp] - opened straight after
     *   sign-up; the header reads CONFIRM EMAIL either way, as
     *   the design board has it
     */
    open({ email = null, afterSignUp = false } = {}) {

        this.close();
        this.busy = false;
        this.resendAt = 0;
        this.afterSignUp = afterSignUp;
        this.emailMasked = email ? maskEmail(email) : null;

        const col = this._frame({
            label: "CONFIRM EMAIL",
            back: () => this.later(),
            backLabel: "Do this later",
            variant: "verify"
        });
        ensureVerifyStyle(this.doc);
        this.colEl = col;

        // The design's back is a square icon-only button; the
        // shared frame adds a "Back" word beside the arrow.
        const backButton = col.children[0] && col.children[0].children[0];
        if (backButton) {
            for (const child of [...backButton.children]) {
                if (child.tagName === "SPAN" &&
                    String(child.textContent || "").trim() === "Back") {
                    backButton.removeChild(child);
                }
            }
        }

        const hero = this._hero(null, "CHECK YOUR EMAIL");
        this.leadEl = this._lead("Sending a 6-digit code to ",
            this.emailMasked || "your email", "…");
        hero.appendChild(this.leadEl);
        col.appendChild(hero);

        this.formEl = this._el("div",
            "p3d-acct__form p3d-acct__form--verify");
        col.appendChild(this.formEl);

        this._buildCodeForm();
        this._mount();
        this.requestCode();
        return this.element;

    }

    _buildCodeForm() {

        const form = this.formEl;
        form.replaceChildren();

        const boxes = this._el("fieldset", "p3d-acct__otp");
        const legend = this._el("legend", null, "Verification code");
        legend.style.position = "absolute";
        legend.style.width = "1px";
        legend.style.height = "1px";
        legend.style.overflow = "hidden";
        boxes.appendChild(legend);

        this.digitEls = [];
        for (let i = 0; i < DIGITS; i += 1) {
            const d = this._el("input", "p3d-acct__digit");
            d.type = "text";
            d.value = "";
            d.inputMode = "numeric";
            d.setAttribute("inputmode", "numeric");
            d.setAttribute("maxlength", i === 0 ? String(DIGITS) : "1");
            d.setAttribute("aria-label", `Digit ${i + 1}`);
            d.setAttribute("pattern", "[0-9]*");
            if (i === 0) d.autocomplete = "one-time-code";
            d.addEventListener("input", (event) => this._onDigit(i, event));
            d.addEventListener("keydown", (event) => this._onKey(i, event));
            d.addEventListener("paste", (event) => this._onPaste(i, event));
            boxes.appendChild(d);
            this.digitEls.push(d);
        }
        form.appendChild(boxes);

        const row = this._el("div", "p3d-acct__row");
        this.waitEl = this._el("span", "p3d-acct__wait");
        this.resendButton = this._button("p3d-acct__link", "Send a new code", () => this.requestCode());
        this.changeButton = this._button("p3d-acct__link", "Change email", () => this.showChange());
        const left = this._el("span");
        left.append(this.waitEl, this.resendButton);
        row.append(left, this.changeButton);
        form.appendChild(row);

        this.verifyButton = this._button("p3d-acct__primary", "CONFIRM", () => this.verify());
        form.appendChild(this.verifyButton);

        this.statusEl = this._el("div", "p3d-acct__slot");
        this.statusEl.style.display = "none";
        form.appendChild(this.statusEl);

        const why = this._el("div", "p3d-acct__note p3d-verify__why");
        const shield = this._el("span", "p3d-verify__shield");
        shield.setAttribute("aria-hidden", "true");
        shield.innerHTML = SHIELD_SVG;
        const whyText = this._el("span", "p3d-verify__why-text");
        whyText.append(this._el("b", null, "Why we ask."),
            this.doc.createTextNode
                ? this.doc.createTextNode(" Withdrawals go only to accounts with a confirmed email, so a code we send there is how you prove the account is yours.")
                : this._el("span", null, " Withdrawals go only to accounts with a confirmed email, so a code we send there is how you prove the account is yours."));
        why.append(shield, whyText);
        form.appendChild(why);

        // Footer: the spam hint on the design's bottom line, and
        // "Do this later" kept as the quiet secondary beside it -
        // confirming is only needed before a withdrawal.
        const footline = this._el("div", "p3d-verify__footline");
        footline.appendChild(this._el("p", "p3d-verify__spam",
            "No email? Check spam, or the Promotions tab in Gmail."));
        this.laterButton = this._button(
            "p3d-acct__link p3d-acct__link--quiet p3d-verify__later",
            "Do this later", () => this.later());
        footline.appendChild(this.laterButton);
        form.appendChild(footline);

        this.mode = "code";
        this._refreshButtons();
        this._tick();

    }

    _code() {
        return this.digitEls.map((d) => String(d.value || "")).join("");
    }

    _fill(from, digits) {
        let i = from;
        for (const ch of digits) {
            if (i >= DIGITS) break;
            this.digitEls[i].value = ch;
            i += 1;
        }
        return i;
    }

    _onDigit(i, event) {
        const target = (event && event.target) || this.digitEls[i];
        const digits = String(target.value || "").replace(/\D/g, "");
        if (digits.length > 1) {
            // Autofill or a typed-over box: spread from here.
            target.value = "";
            const next = this._fill(i, digits);
            this._focus(this.digitEls[Math.min(next, DIGITS - 1)]);
        } else {
            target.value = digits;
            if (digits && i < DIGITS - 1) {
                this._focus(this.digitEls[i + 1]);
            }
        }
        this._status(this.statusEl, null);
        this._refreshButtons();
        if (this._code().length === DIGITS) {
            this.verify();
        }
    }

    _onKey(i, event) {
        if (event && event.key === "Backspace" && !this.digitEls[i].value && i > 0) {
            this.digitEls[i - 1].value = "";
            this._focus(this.digitEls[i - 1]);
            this._refreshButtons();
            if (event.preventDefault) event.preventDefault();
        }
    }

    _onPaste(i, event) {
        const text = event && event.clipboardData && typeof event.clipboardData.getData === "function"
            ? event.clipboardData.getData("text") : "";
        const digits = String(text || "").replace(/\D/g, "");
        if (!digits) {
            return;
        }
        if (event.preventDefault) event.preventDefault();
        const next = this._fill(digits.length >= DIGITS ? 0 : i, digits);
        this._focus(this.digitEls[Math.min(next, DIGITS - 1)]);
        this._refreshButtons();
        if (this._code().length === DIGITS) {
            this.verify();
        }
    }

    _clearDigits() {
        for (const d of this.digitEls) d.value = "";
        this._focus(this.digitEls[0]);
        this._refreshButtons();
    }

    _refreshButtons() {
        if (this.mode !== "code") return;
        this.verifyButton.disabled = this.busy || this._code().length !== DIGITS;
        this.verifyButton.textContent = this.busy ? "CHECKING…" : "CONFIRM";
    }

    /** The resend countdown, once a second. */
    _tick() {
        if (!this.element || this.mode !== "code") {
            return;
        }
        const left = (this.resendAt - this.now()) / 1000;
        if (left > 0) {
            // Step451A: 1s tick paints the clock text only;
            // replaceChildren rebuilt both nodes every
            // second (probe P+L childSame=false).
            if (!this._waitClockEl ||
                    this.waitEl.children[1] !==
                        this._waitClockEl) {
                this._waitClockEl =
                    this._el("b", null, clockText(left));
                this.waitEl.replaceChildren(
                    this._el("span", null,
                        "Send a new code in "),
                    this._waitClockEl);
            } else {
                this._waitClockEl.textContent =
                    clockText(left);
            }
            this.waitEl.style.display = "";
            this.resendButton.style.display = "none";
            this.resendButton.disabled = true;
        } else {
            this._waitClockEl = null;
            this._stopTicking();
            this.waitEl.replaceChildren();
            this.waitEl.style.display = "none";
            this.resendButton.style.display = "";
            this.resendButton.disabled = this.busy;
        }
    }

    _waitUntil(seconds) {
        this.resendAt = this.now() + Math.max(0, seconds) * 1000;
        this._tick();
        if (seconds > 0) {
            this._startTick(() => this._tick());
        }
    }

    _sentTo(masked, expiresInSeconds) {
        if (masked) this.emailMasked = masked;
        // Step421A1: expiry copy is the SERVER's figure
        // (CODE_TTL_MS = 10 min today, sent as
        // expiresInSeconds), never the board's 15 and
        // never a client-side guess that can drift.
        const mins = Number.isFinite(expiresInSeconds) &&
            expiresInSeconds > 0
            ? Math.max(1, Math.round(expiresInSeconds / 60))
            : 10;
        this._setLead(this.leadEl, "We sent a 6-digit code to ",
            this.emailMasked || "your email",
            `. It works for ${mins} minute${mins === 1 ? "" : "s"}.`);
    }

    async requestCode() {

        if (this.busy || !this.element) {
            return null;
        }

        this.busy = true;
        this._tick();

        let r;
        try {
            r = this.client ? await this.client.sendCode() : { ok: false, reason: "REQUEST_FAILED" };
        } catch {
            r = { ok: false, reason: "REQUEST_FAILED" };
        }

        this.busy = false;

        if (!this.element) {
            return r;
        }

        if (r && r.ok) {
            this._sentTo(r.emailMasked, r.expiresInSeconds);
            this._status(this.statusEl, null);
            this._waitUntil(r.resendAfterSeconds);
            this._clearDigits();
        } else if (r && r.reason === "ALREADY_VERIFIED") {
            this._confirmed();
        } else if (r && r.reason === "RESEND_TOO_SOON") {
            // A code went out a moment ago; it still works.
            this._sentTo(null);
            this._waitUntil(Number.isInteger(r.retryAfterSeconds) ? r.retryAfterSeconds : 60);
        } else {
            this._setLead(this.leadEl, "We couldn't send a code to ",
                this.emailMasked || "your email", " yet.");
            this._status(this.statusEl, "bad", codeProblem(r && r.reason));
            this._tick();
        }

        this._refreshButtons();
        return r;

    }

    async verify() {

        if (this.busy || !this.element || this.mode !== "code") {
            return null;
        }

        const code = this._code();

        if (code.length !== DIGITS) {
            this._status(this.statusEl, "bad", codeProblem("INVALID_CODE"));
            return null;
        }

        this.busy = true;
        this._refreshButtons();

        let r;
        try {
            r = this.client ? await this.client.verifyCode(code) : { ok: false, reason: "REQUEST_FAILED" };
        } catch {
            r = { ok: false, reason: "REQUEST_FAILED" };
        }

        this.busy = false;

        if (!this.element) {
            return r;
        }

        if (r && r.ok) {
            this._confirmed();
            return r;
        }

        this._status(this.statusEl, "bad", codeProblem(r && r.reason, r && r.attemptsLeft));
        this._clearDigits();
        this._tick();
        return r;

    }

    /** Swaps the boxes for an address field. */
    showChange() {

        if (!this.element) return;

        this._stopTicking();
        this.mode = "change";

        const form = this.formEl;
        form.replaceChildren();

        const label = this._el("label", "p3d-acct__label");
        label.appendChild(this._el("span", "p3d-acct__label-text", "NEW EMAIL"));
        const field = this._el("span", "p3d-acct__field");
        field.appendChild(this._icon("mail", "p3d-acct__field-icon"));
        const input = this._el("input", "p3d-acct__input");
        input.type = "email";
        input.autocomplete = "email";
        input.placeholder = "you@example.com";
        input.value = "";
        field.appendChild(input);
        label.appendChild(field);

        const save = this._button("p3d-acct__primary", "SEND CODE", () => this.changeEmail());
        const cancel = this._button("p3d-acct__link", "Keep my current email", () => this._buildCodeForm());

        this.statusEl = this._el("div", "p3d-acct__slot");
        this.statusEl.style.display = "none";

        form.append(label, save, this.statusEl,
            this._el("p", "p3d-acct__note",
                "You can change it until it's confirmed. A code goes to the new address."),
            cancel);

        this.changeInput = input;
        this.changeButtonEl = save;
        this._focus(input);

    }

    async changeEmail() {

        if (this.busy || !this.element || this.mode !== "change") {
            return null;
        }

        const email = String(this.changeInput.value || "").trim();

        if (!EMAIL_RULE.test(email)) {
            this._status(this.statusEl, "bad", codeProblem("INVALID_EMAIL"));
            // Step454A: park focus on the field to fix.
            this._focus(this.changeInput);
            return null;
        }

        // Step454A: disabling the focused SEND CODE dropped
        // focus to <body>; failure handed the button back
        // but not the focus (probe P+L focusTag BODY).
        const hadFocus = this.doc &&
            this.doc.activeElement === this.changeButtonEl;
        this.busy = true;
        this.changeButtonEl.disabled = true;
        this.changeButtonEl.textContent = "SENDING…";

        let r;
        try {
            r = this.client ? await this.client.changeEmail(email) : { ok: false, reason: "REQUEST_FAILED" };
        } catch {
            r = { ok: false, reason: "REQUEST_FAILED" };
        }

        this.busy = false;

        if (!this.element) {
            return r;
        }

        if (r && r.ok) {
            this._buildCodeForm();
            if (r.codeSent) {
                this._sentTo(r.emailMasked, r.expiresInSeconds);
                this._status(this.statusEl, "ok", `Code sent to ${r.emailMasked}.`);
            } else if (r.mailUnavailable) {
                this.emailMasked = r.emailMasked || this.emailMasked;
                this._setLead(this.leadEl, "Your email is now ",
                    this.emailMasked, ".");
                this._status(this.statusEl, "bad", codeProblem("MAIL_UNAVAILABLE"));
            } else {
                this._setLead(this.leadEl, "Your email is now ", r.emailMasked, ".");
                this._status(this.statusEl, "ok",
                    "Email updated. You can send a code to it when the timer ends.");
            }
            this._waitUntil(r.retryAfterSeconds);
            this._refreshButtons();
            return r;
        }

        if (r && r.reason === "ALREADY_VERIFIED") {
            this._confirmed();
            return r;
        }

        this.changeButtonEl.disabled = false;
        this.changeButtonEl.textContent = "SEND CODE";
        this._status(this.statusEl, "bad", codeProblem(r && r.reason));
        if (hadFocus &&
                typeof this.changeButtonEl.focus ===
                    "function") {
            try {
                this.changeButtonEl.focus(
                    { preventScroll: true });
            } catch { this.changeButtonEl.focus(); }
        }
        return r;

    }

    _confirmed() {

        this._stopTicking();
        this.mode = "done";

        const col = this.colEl;
        col.replaceChildren();

        const hero = this._hero(null, "EMAIL CONFIRMED");
        hero.appendChild(this._lead("Thanks. ",
            this.emailMasked || "Your email", " is confirmed on your account."));
        col.appendChild(hero);

        const body = this._el("div", "p3d-acct__form");
        this.continueButton = this._button("p3d-acct__primary", "CONTINUE", () => this.finish());
        body.appendChild(this.continueButton);
        col.appendChild(body);

        this._focus(this.continueButton);

    }

    finish() {
        this.close();
        if (typeof this.onDone === "function") {
            this.onDone();
        }
    }

    later() {
        const confirmed = this.mode === "done";
        this.close();
        if (confirmed) {
            if (typeof this.onDone === "function") this.onDone();
        } else if (typeof this.onLater === "function") {
            this.onLater();
        }
    }

}
