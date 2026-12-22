// ============================================================
// FORGOT PASSWORD (design 1.6)
// ============================================================
//
// One field and one button. The server answers the same for every
// address - an account or not - so this page can only ever say
// "IF an account uses this address, a link is on its way". It never
// says an account exists, and it never says one doesn't.
//
// After a send the button waits a minute before it can send again:
// the server ignores a second request for the same account inside
// that minute anyway, so an enabled button would promise an email
// that is not coming.

import AccountScreen, { EMAIL_RULE, maskEmail, clockText, commonProblem }
    from "./AccountScreen.js";

export const RESEND_WAIT_MS = 60_000;

export function forgotProblem(reason) {
    if (reason === "INVALID_EMAIL") {
        return "Enter the email address you signed up with.";
    }
    return commonProblem(reason);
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

        const hero = this._hero("key", "RESET PASSWORD");
        hero.appendChild(this._lead(
            "Enter the email on your account. We\u2019ll send a link to set a new password."));
        col.appendChild(hero);

        const form = this._el("form", "p3d-acct__form");
        form.setAttribute("novalidate", "novalidate");
        form.addEventListener("submit", (event) => {
            if (event && event.preventDefault) event.preventDefault();
            this.submit();
        });

        const field = this._el("label", "p3d-acct__field");
        field.appendChild(this._icon("mail", "p3d-acct__field-icon"));
        const input = this._el("input", "p3d-acct__input");
        input.type = "email";
        input.name = "email";
        input.autocomplete = "email";
        input.placeholder = "Email";
        input.setAttribute("aria-label", "Email");
        input.value = typeof email === "string" && EMAIL_RULE.test(email.trim())
            ? email.trim() : "";
        field.appendChild(input);
        form.appendChild(field);

        const send = this._el("button", "b l w xl p3d-acct__primary", "SEND RESET LINK");
        send.type = "submit";
        form.appendChild(send);

        const status = this._el("div", "p3d-acct__slot");
        status.style.display = "none";
        form.appendChild(status);

        col.appendChild(form);

        const foot = this._el("div", "p3d-acct__foot");
        foot.appendChild(this._button("p3d-acct__link", "Back to log in", () => this.back()));
        col.appendChild(foot);

        this.inputEl = input;
        this.sendButton = send;
        this.statusEl = status;

        this._mount();
        this._focus(input);
        return this.element;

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
            this._status(this.statusEl, "ok",
                "Sent. If that email has an account, the link is on its way. " +
                "It works once, for 30 minutes.");
            this._tick();
            this._startTick(() => this._tick());
        } else {
            this.sendButton.disabled = false;
            this.sendButton.textContent = this.sentAt ? "SEND AGAIN" : "SEND RESET LINK";
            this._status(this.statusEl, "bad", forgotProblem(r && r.reason));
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
