// ============================================================
// VERIFY EMAIL (design 1.5) - a 6-digit code to the address
// ============================================================
//
// Opens straight after sign-up ("STEP 2 OF 2") and from the
// wallet's CONFIRM EMAIL row. Opening asks the server to send a
// code; the server decides whether one may go yet (one a minute)
// and the page counts down to when "Resend code" works.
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
     * @param {boolean} [o.afterSignUp] - "STEP 2 OF 2" in the header
     */
    open({ email = null, afterSignUp = false } = {}) {

        this.close();
        this.busy = false;
        this.resendAt = 0;
        this.emailMasked = email ? maskEmail(email) : null;

        const col = this._frame({
            label: afterSignUp ? "STEP 2 OF 2" : "CONFIRM YOUR EMAIL",
            back: () => this.later(),
            backLabel: "Do this later"
        });
        this.colEl = col;

        const hero = this._hero("mail", "CHECK YOUR EMAIL");
        this.leadEl = this._lead("Sending a 6-digit code to ",
            this.emailMasked || "your email", "…");
        hero.appendChild(this.leadEl);
        col.appendChild(hero);

        this.formEl = this._el("div", "p3d-acct__form");
        this.formEl.style.gap = "18px";
        this.formEl.style.paddingTop = "30px";
        col.appendChild(this.formEl);

        const foot = this._el("div", "p3d-acct__foot");
        this.laterButton = this._button("p3d-acct__link p3d-acct__link--quiet",
            "Do this later", () => this.later());
        foot.appendChild(this.laterButton);
        col.appendChild(foot);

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

        form.appendChild(this._el("p", "p3d-acct__note",
            "Why we ask. Withdrawals go only to accounts with a confirmed email, so a code we send there is how you prove the account is yours. No email? Check spam, or the Promotions tab in Gmail. The code expires after 10 minutes."));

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
            this.waitEl.replaceChildren(this._el("span", null, "Send a new code in "),
                this._el("b", null, clockText(left)));
            this.waitEl.style.display = "";
            this.resendButton.style.display = "none";
            this.resendButton.disabled = true;
        } else {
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

    _sentTo(masked) {
        if (masked) this.emailMasked = masked;
        this._setLead(this.leadEl, "We sent a 6-digit code to ", this.emailMasked || "your email");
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
            this._sentTo(r.emailMasked);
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
            return null;
        }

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
            this._sentTo(r.emailMasked);
            if (r.codeSent) {
                this._status(this.statusEl, "ok", `Code sent to ${r.emailMasked}.`);
            } else if (r.mailUnavailable) {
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
        return r;

    }

    _confirmed() {

        this._stopTicking();
        this.mode = "done";

        const col = this.colEl;
        col.replaceChildren();

        const hero = this._hero("check", "EMAIL CONFIRMED");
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
