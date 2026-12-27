// ============================================================
// RESET PASSWORD - after-link section of FinalResetPassword
// (139), opened from the emailed link
// ============================================================
//
// The design board shows the whole reset journey on one screen;
// this page is its AFTER YOU TAP THE LINK section (the request
// section is ForgotPasswordView). The link is
// https://<game>/#reset=<token>. main3d reads the token from the
// fragment, clears it from the address bar, and opens this page
// with it.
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

// Step 337: FinalResetPassword geometry (390x844 / 844x390),
// scoped to this variant only. Non-italic title/CTA, icon-only
// square back, divider + AFTER YOU TAP THE LINK, dark
// SET NEW PASSWORD (the board's lime is spent on SEND RESET
// LINK in the request section), footer signs-out line plus the
// 24-hour withdrawal pause truth. Landscape keeps the board's
// right column for the fields; lead + rules sit left.
export const RESET_STYLE_ID = "p3d-acct-reset-337";
const DISPLAY = "var(--arena-font-display,'Barlow Condensed',system-ui,sans-serif)";
const BODY = "var(--arena-font-body,'Barlow',system-ui,sans-serif)";
const S = ".px.ly.pg.p3d-acct.p3d-acct--reset";
const CSS = `
${S} { background:
    radial-gradient(90% 34% at 50% -4%, rgba(255,214,140,.11), rgba(255,214,140,0) 70%),
    radial-gradient(140% 60% at 50% 112%, rgba(18,70,46,.38), rgba(18,70,46,0) 70%),
    #070A07; color:#EEF1E8; font-family:${BODY}; }
${S} .p3d-acct__glow { display:none; }
${S} .p3d-acct__col { max-width:480px; padding:14px 16px 20px;
    animation:p3d-reset-in .55s cubic-bezier(.2,.8,.2,1) both; }
@keyframes p3d-reset-in { from { opacity:0; transform:translateY(8px); }
    to { opacity:1; transform:none; } }
${S} .p3d-acct__head { min-height:46px; gap:12px; align-items:center; }
${S} .p3d-acct__back { width:46px; min-width:46px; height:46px; min-height:46px;
    padding:0; border-radius:12px; border:1px solid #283528; background:#0d120d;
    color:#EEF1E8; justify-content:center; transition:border-color .15s, background .15s; }
${S} .p3d-acct__back:hover { border-color:#3d5238; background:#121a10; }
${S} .p3d-acct__back svg { width:20px !important; height:20px !important; }
${S} .p3d-acct__title { margin:0; font:italic 800 28px/1.15 ${DISPLAY}; /* Step441A */ letter-spacing:.02em; color:#EEF1E8; }
${S} .p3d-acct__lead { margin:10px 0 0; font-size:14.5px; font-weight:400; line-height:23px; color:#A9B2A2; }
${S} .p3d-acct__lead b { color:#EEF1E8; }
${S} .p3d-acct__col > .p3d-acct__form { flex:1; display:flex; flex-direction:column;
    gap:12px; padding-top:0; min-height:0; }
${S} .p3d-acct__form--reset { flex:1; display:flex; flex-direction:column;
    gap:12px; padding-top:0; }
${S} .p3d-acct__after { margin-top:18px; }
${S} .p3d-acct__after::before { content:""; display:block; height:1px;
    background:#283528; margin-bottom:18px; }
${S} .p3d-acct__after-text { font:700 11px/1.2 ${BODY}; letter-spacing:.16em; color:#A9B2A2; }
${S} .p3d-acct__label { gap:6px; flex:none; }
${S} .p3d-acct__field { margin:0; }
${S} .p3d-acct__label-text { font:600 13px/1.25 ${BODY}; letter-spacing:0; color:#A9B2A2; }
${S} .p3d-acct__field { height:50px; padding:0 8px 0 16px; border-radius:14px;
    border:1px solid #283528; background:#0F150F;
    box-shadow:inset 0 2px 6px rgba(0,0,0,.55); transition:border-color .15s, box-shadow .15s; }
${S} .p3d-acct__field:focus-within { border-color:#C6FF5A;
    box-shadow:inset 0 2px 6px rgba(0,0,0,.55), 0 0 0 1px rgba(198,255,90,.55); }
${S} .p3d-acct__input { font:400 15px/1.2 ${BODY}; color:#EEF1E8; }
${S} .p3d-acct__input::placeholder { color:#7F887A; letter-spacing:0; }
${S} .p3d-acct__eye { width:44px; height:44px; /* Step442A tap */ color:#A9B2A2; }
${S} .p3d-acct__meter { margin-top:-4px; }
${S} .p3d-acct__rules { gap:5px; font-size:13px; margin-top:-2px; }
${S} .p3d-acct__primary { border:0; flex:none; height:52px; min-height:52px; border-radius:14px;
    font:800 18px/1 ${DISPLAY}; font-style:normal; letter-spacing:.06em; color:#0A1205;
    background:linear-gradient(180deg,#D9FF8C 0%,#C6FF5A 45%,#A6E23A 100%);
    box-shadow:inset 0 1px 0 rgba(255,255,255,.6), 0 4px 0 #5E8A1C,
        0 12px 20px rgba(198,255,90,.14);
    transition:filter .15s, transform .16s cubic-bezier(.3,1.6,.5,1), border-color .15s; }
${S} .p3d-acct__primary:hover:not(:disabled) { filter:brightness(1.05); }
${S} .p3d-acct__primary:active:not(:disabled) { transform:scale(.96);transition-duration:.06s; }
${S} .p3d-acct__primary:disabled { filter:saturate(.45) brightness(.72); box-shadow:none; }
${S} .p3d-acct__dark { color:#EEF1E8; border:1px solid #2F3F2F; flex:none;
    background:linear-gradient(180deg,#182118 0%,#0E140E 100%);
    box-shadow:inset 0 1px 0 rgba(255,255,255,.07), 0 3px 0 #040604; }
${S} .p3d-acct__dark:hover:not(:disabled) { filter:none; border-color:#4C6A1E; }
${S} .p3d-acct__dark:disabled { filter:none; color:#A9B2A2; box-shadow:none; }
${S} .p3d-acct__status { padding:13px 16px; border-radius:14px; gap:10px;
    font-size:13.5px; font-weight:400; line-height:1.45; }
${S} .p3d-acct__status--ok { background:#101A0C; border:1px solid #4C6A1E; color:#EEF1E8; }
${S} .p3d-acct__status--ok .p3d-acct__status-icon { color:#C6FF5A; }
${S} .p3d-acct__note { margin-top:auto; padding:14px 0 0; border:0; border-radius:0; background:none; flex:none;
    font-size:12.5px; line-height:1.45; color:#A9B2A2; text-align:left; }
${S} .p3d-acct__reset-info { border:1px solid #283528; border-radius:14px;
    background:linear-gradient(180deg,#141D14,#0D120D); padding:13px 15px;
    display:flex; flex-direction:column; gap:7px; }
${S} .p3d-acct__reset-info b { font:800 13px/1.2 ${BODY};
    letter-spacing:.08em; color:#EEF1E8; text-transform:uppercase; }
${S} .p3d-acct__reset-info span { font-size:13px; line-height:1.45;
    color:#A9B2A2; }
${S} .p3d-acct__reset-info span::before { content:"✓  ";
    color:#C6FF5A; font-weight:800; }
${S} .p3d-acct__hero { padding-top:36px; gap:12px; }
${S} .p3d-acct__ring { display:flex; width:76px; height:76px; }
${S} .p3d-acct__hero .p3d-acct__title { font-size:30px; }
${S} .p3d-acct__hero .p3d-acct__lead { margin:0; }
@media (min-width:700px) and (min-aspect-ratio:1/1) {
    ${S} { padding:0; }
    ${S} .p3d-acct__col { display:grid; width:100%; max-width:none; height:100%;
        min-height:0; margin:0; padding:10px 14px 14px;
        grid-template-columns:1fr 1fr;
        grid-template-rows:auto auto auto auto auto auto auto 1fr;
        column-gap:14px; row-gap:0; justify-content:stretch; }
    ${S} .p3d-acct__col::before { content:none; }
    ${S} .p3d-acct__head { grid-column:1 / -1; grid-row:1; min-height:38px; gap:10px; }
    ${S} .p3d-acct__back { width:44px; min-width:44px; height:44px; min-height:44px; /* Step442A tap */ }
    ${S} .p3d-acct__title { font-size:24px; }
    ${S} .p3d-acct__lead { grid-column:1; grid-row:2 / span 2; align-self:start; margin-top:10px; max-width:none; }
    ${S} .p3d-acct__col > .p3d-acct__form,
    ${S} .p3d-acct__form--reset { display:contents; }
    ${S} .p3d-acct__after { grid-column:2; grid-row:2; margin-top:10px; }
    ${S} .p3d-acct__after::before { content:none; }
    ${S} .p3d-acct__label:first-of-type { grid-column:2; grid-row:3; margin-top:0; }
    ${S} .p3d-acct__meter { grid-column:2; grid-row:4; margin-top:8px; }
    ${S} .p3d-acct__rules { grid-column:1; grid-row:3; margin-top:16px; }
    /* Step421A1: left column carries the link facts card
       (was near-empty under the rules in landscape). */
    ${S} .p3d-acct__reset-info { grid-column:1; grid-row:4 / span 3;
        align-self:start; margin-top:16px; }
    ${S} .p3d-acct__label:last-of-type { grid-column:2; grid-row:5; margin-top:10px !important; }
    ${S} .p3d-acct__dark { grid-column:2; grid-row:6; margin-top:10px !important; }
    ${S} .p3d-acct__form--reset > .p3d-acct__slot { grid-column:2; grid-row:7;
        align-self:start; margin-top:10px; }
    ${S} .p3d-acct__note { grid-column:2; grid-row:8; align-self:start;
        margin-top:0; padding-top:10px; }
    /* Problem / saved states sit under the lead, left column. */
    ${S} .p3d-acct__col > .p3d-acct__form > .p3d-acct__slot {
        grid-column:1; grid-row:3; align-self:start; margin-top:14px; }
    ${S} .p3d-acct__col > .p3d-acct__form > .p3d-acct__primary {
        grid-column:1; grid-row:4; justify-self:start; width:auto;
        min-width:200px; padding:0 20px; margin-top:12px; }
    ${S} .p3d-acct__hero { grid-column:1 / -1; grid-row:2; }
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
    ${S} .p3d-acct__after { margin-top:16px; }
}
@media (prefers-reduced-motion:reduce) {
    ${S} .p3d-acct__col { animation:none; }
    ${S} * { transition:none !important; }
}
`;

function ensureStyle(doc) {
    if (!doc || (doc.getElementById && doc.getElementById(RESET_STYLE_ID))) {
        return;
    }
    const style = doc.createElement("style");
    style.id = RESET_STYLE_ID;
    style.textContent = CSS;
    (doc.head || doc.documentElement || doc.body).appendChild(style);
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

        const col = this._frame({ back: () => this.back(),
            backLabel: "Back to log in", variant: "reset" });
        ensureStyle(this.doc);
        this.element.setAttribute("aria-label", "reset password");
        this.colEl = col;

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
        if (head) {
            head.appendChild(this._el("h1", "p3d-acct__title", "RESET PASSWORD"));
        }

        this.leadEl = this._lead("Checking your link…");
        col.appendChild(this.leadEl);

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

    _passwordField(labelText, placeholder, autocomplete, withEye) {
        const label = this._el("label", "p3d-acct__label");
        label.appendChild(this._el("span", "p3d-acct__label-text", labelText));
        const field = this._el("span", "p3d-acct__field");
        const input = this._el("input", "p3d-acct__input");
        input.type = "password";
        input.autocomplete = autocomplete;
        input.placeholder = placeholder;
        input.setAttribute("aria-label", labelText);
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

        const form = this._el("form",
            "p3d-acct__form p3d-acct__form--reset");
        form.setAttribute("novalidate", "novalidate");
        form.addEventListener("submit", (event) => {
            if (event && event.preventDefault) event.preventDefault();
            this.save();
        });

        const after = this._el("div", "p3d-acct__after");
        after.appendChild(this._el("div", "p3d-acct__after-text",
            "AFTER YOU TAP THE LINK"));

        const pw = this._passwordField("New password", "At least 8 characters",
            "new-password", true);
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

        const confirm = this._passwordField("Type it again", "The same password",
            "new-password", false);

        const save = this._el("button",
            "b l w xl p3d-acct__primary p3d-acct__dark", "SET NEW PASSWORD");
        save.type = "submit";

        const status = this._el("div", "p3d-acct__slot");
        status.style.display = "none";

        const note = this._el("p", "p3d-acct__note",
            "Setting a new password signs you out on every other device. " +
            "Withdrawals pause for 24 hours after a password change.");

        // Step421A1: honest link facts fill the landscape
        // left column (server: RESET_TTL_MS 30 min, once).
        const info = this._el("div", "p3d-acct__reset-info");
        info.append(
            this._el("b", null, "About this link"),
            this._el("span", null,
                "It works once, for 30 minutes."),
            this._el("span", null,
                "Your password stays the same until you " +
                "set a new one here."),
            this._el("span", null,
                "Didn't ask for this? Close this page - " +
                "nothing changes."));
        form.append(after, pw.label, meter, rules, info,
            confirm.label, save, status, note);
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

        this.saveButton.textContent = "SET NEW PASSWORD";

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
