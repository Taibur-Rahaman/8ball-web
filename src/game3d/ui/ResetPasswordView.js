// ============================================================
// RESET PASSWORD (design 1.7) - opened from the emailed link
// ============================================================
//
// The link is https://<game>/#reset=<token>. main3d reads the
// token from the fragment, clears it from the address bar, and
// opens this page with it.
//
// The page first asks the server whether the link is still good
// (and for which masked address), then offers the form. The rules
// shown are the server's (AccountRecoveryService.passwordProblems):
// at least 8 characters, a number and a symbol, and not the
// current password - that last one only the server can check, so
// its mark stays neutral until the server answers. The strength
// bar is guidance for the player, not a rule.
//
// On success the server has signed the account out everywhere and
// paused withdrawals for 24 hours; the page says both, and LOG IN
// hands back to the app.

import AccountScreen, { commonProblem } from "./AccountScreen.js";

export const PASSWORD_MIN = 8;

export const RULES = Object.freeze([
    { id: "LENGTH", text: "At least 8 characters" },
    { id: "NUMBER_SYMBOL", text: "A number and a symbol" },
    { id: "NOT_CURRENT", text: "Different from your last password" }
]);

/** Which of the client-checkable rules a password meets. */
export function passwordChecks(pw) {
    const text = typeof pw === "string" ? pw : "";
    return {
        LENGTH: text.length >= PASSWORD_MIN && text.length <= 128,
        NUMBER_SYMBOL: /\d/.test(text) && /[^A-Za-z0-9\s]/.test(text)
    };
}

/** 0-4 and a word. Guidance only - the server holds the rules. */
export function strength(pw) {
    const text = typeof pw === "string" ? pw : "";
    if (!text) {
        return { score: 0, label: "" };
    }
    const score = [
        text.length >= PASSWORD_MIN,
        /\d/.test(text),
        /[^A-Za-z0-9\s]/.test(text),
        text.length >= 12 || (/[a-z]/.test(text) && /[A-Z]/.test(text))
    ].filter(Boolean).length;
    const label = ["Weak", "Weak", "Fair", "Good", "Strong"][score];
    return { score: Math.max(1, score), label };
}

/**
 * The token in a reset link's fragment (#reset=<43 base64url
 * characters>), or null. Anything else in the fragment is ignored.
 */
export function readResetToken(hash) {
    const m = /^#reset=([A-Za-z0-9_-]{43})$/.exec(String(hash || ""));
    return m ? m[1] : null;
}

export function linkProblem(reason) {
    switch (reason) {
        case "LINK_EXPIRED":
            return "This link has expired. Reset links work for 30 minutes.";
        case "LINK_USED":
            return "This link has already been used, or a newer one was sent. " +
                "Use the newest email, or ask for another link.";
        case "LINK_INVALID":
        case "MALFORMED":
            return "This link isn't valid. Ask for a new one.";
        default:
            return null;
    }
}

export function untilText(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) {
        return "24 hours from now";
    }
    try {
        return d.toLocaleString(undefined, {
            weekday: "short", hour: "2-digit", minute: "2-digit"
        });
    } catch {
        return d.toISOString().slice(0, 16).replace("T", " ") + " UTC";
    }
}

export default class ResetPasswordView extends AccountScreen {

    /**
     * @param {object} options
     * @param {object} options.client - checkReset(token), resetPassword(token, pw)
     * @param {Function} [options.onBack] - leave without changing anything
     * @param {Function} [options.onForgot] - ask for a new link
     * @param {Function} [options.onDone] - after a successful reset: log in
     */
    constructor(options = {}) {
        super(options);
        this.client = options.client || null;
        this.onBack = options.onBack || null;
        this.onForgot = options.onForgot || null;
        this.onDone = options.onDone || null;
        this.token = null;
        this.busy = false;
        this.serverSaid = null;
    }

    /** Opens the page for a link's token and checks it. */
    open(token) {

        this.close();
        this.token = typeof token === "string" ? token : "";
        this.busy = false;
        this.serverSaid = null;

        const col = this._frame({ back: () => this.back(), backLabel: "Back to log in" });
        this.colEl = col;

        const hero = this._hero(null, "SET A NEW\nPASSWORD", { left: true });
        this.leadEl = this._lead("Checking your link…");
        hero.appendChild(this.leadEl);
        col.appendChild(hero);

        this.bodyEl = this._el("div", "p3d-acct__form");
        col.appendChild(this.bodyEl);

        this._mount();
        this.check();
        return this.element;

    }

    async check() {

        let r;
        try {
            r = this.client ? await this.client.checkReset(this.token)
                : { ok: false, reason: "REQUEST_FAILED" };
        } catch {
            r = { ok: false, reason: "REQUEST_FAILED" };
        }

        if (!this.element) {
            return r;
        }

        if (r && r.ok) {
            this._setLead(this.leadEl, "For ", r.emailMasked);
            this._buildForm();
        } else {
            this._showProblem(r && r.reason);
        }

        return r;

    }

    _showProblem(reason) {

        const known = linkProblem(reason);
        this._setLead(this.leadEl, known ? "This link can't be used." : "We couldn't check your link.");

        const body = this.bodyEl;
        body.replaceChildren();

        const slot = this._el("div", "p3d-acct__slot");
        body.appendChild(slot);
        this._status(slot, "bad", known || commonProblem(reason));

        if (known) {
            body.appendChild(this._button("p3d-acct__primary", "SEND A NEW LINK", () => {
                this.close();
                if (typeof this.onForgot === "function") this.onForgot();
            }));
        } else {
            body.appendChild(this._button("p3d-acct__primary", "TRY AGAIN", () => {
                this._setLead(this.leadEl, "Checking your link…");
                body.replaceChildren();
                this.check();
            }));
        }

    }

    _passwordField(labelText, autocomplete, withEye) {
        const label = this._el("label", "p3d-acct__label");
        label.appendChild(this._el("span", "p3d-acct__label-text", labelText));
        const field = this._el("span", "p3d-acct__field");
        const input = this._el("input", "p3d-acct__input");
        input.type = "password";
        input.autocomplete = autocomplete;
        input.value = "";
        field.appendChild(input);
        let extra = null;
        if (withEye) {
            extra = this._button("p3d-acct__eye", undefined, () => this._toggleShown());
            extra.setAttribute("aria-label", "Show password");
            extra.setAttribute("aria-pressed", "false");
            extra.appendChild(this._icon("eye"));
        } else {
            extra = this._el("span", "p3d-acct__match");
            extra.setAttribute("aria-live", "polite");
        }
        field.appendChild(extra);
        label.appendChild(field);
        return { label, input, extra };
    }

    _buildForm() {

        const body = this.bodyEl;
        body.replaceChildren();
        body.style.gap = "12px";

        const form = this._el("form", "p3d-acct__form");
        form.style.paddingTop = "0";
        form.style.gap = "12px";
        form.setAttribute("novalidate", "novalidate");
        form.addEventListener("submit", (event) => {
            if (event && event.preventDefault) event.preventDefault();
            this.save();
        });

        const pw = this._passwordField("NEW PASSWORD", "new-password", true);
        const meter = this._el("div", "p3d-acct__meter");
        const bars = this._el("span", "p3d-acct__bars");
        this.barEls = [0, 1, 2, 3].map(() => {
            const b = this._el("span", "p3d-acct__bar");
            bars.appendChild(b);
            return b;
        });
        this.meterLabel = this._el("span", "p3d-acct__meter-label", "");
        meter.append(bars, this.meterLabel);
        this.meterEl = meter;

        const rules = this._el("ul", "p3d-acct__rules");
        this.ruleEls = {};
        for (const rule of RULES) {
            const li = this._el("li", "p3d-acct__rule");
            li.setAttribute("data-rule", rule.id);
            const mark = this._el("span", "p3d-acct__rule-mark");
            li.append(mark, this._el("span", null, rule.text));
            rules.appendChild(li);
            this.ruleEls[rule.id] = { li, mark };
        }

        const confirm = this._passwordField("TYPE IT AGAIN", "new-password", false);
        confirm.label.style.marginTop = "6px";

        const save = this._el("button", "b l w xl p3d-acct__primary", "SET NEW PASSWORD");
        save.type = "submit";
        save.style.marginTop = "8px";

        const status = this._el("div", "p3d-acct__slot");
        status.style.display = "none";

        const note = this._el("p", "p3d-acct__note",
            "Setting a new password signs you out on every other device. Withdrawals pause " +
            "for 24 hours after a password change.");

        form.append(pw.label, meter, rules, confirm.label, save, status, note);
        body.appendChild(form);

        this.passwordInput = pw.input;
        this.eyeButton = pw.extra;
        this.confirmInput = confirm.input;
        this.matchEl = confirm.extra;
        this.saveButton = save;
        this.statusEl = status;

        const onInput = () => {
            this.serverSaid = null;
            this._status(this.statusEl, null);
            this._refresh();
        };
        pw.input.addEventListener("input", onInput);
        confirm.input.addEventListener("input", onInput);

        this._refresh();
        this._focus(pw.input);

    }

    _toggleShown() {
        const shown = this.passwordInput.type === "password";
        this.passwordInput.type = shown ? "text" : "password";
        this.confirmInput.type = shown ? "text" : "password";
        this.eyeButton.setAttribute("aria-label", shown ? "Hide password" : "Show password");
        this.eyeButton.setAttribute("aria-pressed", shown ? "true" : "false");
        this.eyeButton.replaceChildren(this._icon(shown ? "eyeOff" : "eye"));
    }

    _mark(id, state) {
        const rule = this.ruleEls[id];
        rule.li.className = state === "ok" ? "p3d-acct__rule p3d-acct__rule--ok"
            : state === "bad" ? "p3d-acct__rule p3d-acct__rule--bad" : "p3d-acct__rule";
        rule.li.setAttribute("data-state", state);
        rule.mark.replaceChildren(this._icon(state === "ok" ? "check"
            : state === "bad" ? "cross" : "dot"));
    }

    /** Redraws the meter, the rules, the match line and the button. */
    _refresh() {

        const pw = this.passwordInput.value || "";
        const again = this.confirmInput.value || "";
        const checks = passwordChecks(pw);
        const s = strength(pw);

        this.meterEl.className = s.label
            ? `p3d-acct__meter p3d-acct__meter--${s.score}` : "p3d-acct__meter";
        this.meterEl.setAttribute("aria-label",
            s.label ? `Password strength: ${s.label.toLowerCase()}` : "Password strength");
        this.barEls.forEach((bar, i) => {
            bar.className = s.label && i < s.score ? "p3d-acct__bar p3d-acct__bar--on" : "p3d-acct__bar";
        });
        this.meterLabel.textContent = s.label;

        const serverBad = this.serverSaid || [];
        this._mark("LENGTH", serverBad.includes("LENGTH") ? "bad"
            : checks.LENGTH ? "ok" : (pw ? "bad" : "todo"));
        this._mark("NUMBER_SYMBOL", serverBad.includes("NUMBER_SYMBOL") ? "bad"
            : checks.NUMBER_SYMBOL ? "ok" : (pw ? "bad" : "todo"));
        this._mark("NOT_CURRENT", serverBad.includes("NOT_CURRENT") ? "bad" : "todo");

        const matches = again.length > 0 && again === pw;
        this.matchEl.replaceChildren();
        this.matchEl.className = "p3d-acct__match";
        if (again.length > 0) {
            this.matchEl.className = matches ? "p3d-acct__match p3d-acct__match--ok"
                : "p3d-acct__match p3d-acct__match--bad";
            if (matches) this.matchEl.appendChild(this._icon("check"));
            this.matchEl.appendChild(this._el("span", null, matches ? "Matches" : "Doesn't match"));
        }

        this.saveButton.disabled = this.busy ||
            !(checks.LENGTH && checks.NUMBER_SYMBOL && matches);

    }

    async save() {

        if (this.busy || !this.element || this.saveButton.disabled) {
            return null;
        }

        const password = this.passwordInput.value;

        this.busy = true;
        this.saveButton.disabled = true;
        this.saveButton.textContent = "SAVING…";

        let r;
        try {
            r = this.client ? await this.client.resetPassword(this.token, password)
                : { ok: false, reason: "REQUEST_FAILED" };
        } catch {
            r = { ok: false, reason: "REQUEST_FAILED" };
        }

        this.busy = false;

        if (!this.element) {
            return r;
        }

        if (r && r.ok) {
            this._done(r.withdrawalsPausedUntil);
            return r;
        }

        this.saveButton.textContent = "SAVE PASSWORD";

        if (linkProblem(r && r.reason)) {
            this._showProblem(r.reason);
            return r;
        }

        if (r && r.reason === "SAME_PASSWORD") {
            this.serverSaid = ["NOT_CURRENT"];
            this._status(this.statusEl, "bad",
                "That's your current password. Choose a different one.");
        } else if (r && r.reason === "WEAK_PASSWORD") {
            const p = Array.isArray(r.problems) ? r.problems : [];
            this.serverSaid = [
                ...(p.includes("LENGTH") || p.includes("TOO_LONG") ? ["LENGTH"] : []),
                ...(p.includes("NUMBER") || p.includes("SYMBOL") ? ["NUMBER_SYMBOL"] : [])
            ];
            this._status(this.statusEl, "bad",
                "That password doesn't meet the rules above.");
        } else {
            this._status(this.statusEl, "bad", commonProblem(r && r.reason));
        }

        this._refresh();
        return r;

    }

    _done(pausedUntil) {

        const target = this.colEl;

        // The header (with its back arrow) goes too: after a reset
        // there is nothing to go back to.
        target.replaceChildren();

        const hero = this._hero("check", "PASSWORD SAVED");
        hero.appendChild(this._lead(
            "You've been signed out everywhere. Log in with your new password."));
        target.appendChild(hero);

        const body = this._el("div", "p3d-acct__form");
        const slot = this._el("div", "p3d-acct__slot");
        body.appendChild(slot);
        this._status(slot, "ok",
            `Withdrawals open again ${untilText(pausedUntil)}. You can play and deposit as normal.`);
        this.loginButton = this._button("p3d-acct__primary", "LOG IN", () => this.finish());
        body.appendChild(this.loginButton);
        target.appendChild(body);

        this._focus(this.loginButton);

    }

    finish() {
        this.close();
        if (typeof this.onDone === "function") {
            this.onDone();
        }
    }

    back() {
        this.close();
        if (typeof this.onBack === "function") {
            this.onBack();
        }
    }

}

