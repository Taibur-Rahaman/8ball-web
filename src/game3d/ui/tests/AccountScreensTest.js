// ============================================================
// ACCOUNT SCREENS - forgot password, reset password, verify email
// ============================================================
//
// The three pages (design 1.5, 1.6, 1.7) driven with a client
// double and a hand-moved clock, plus the hooks that open them:
// the login's "Forgot password?" and sign-up, the wallet's CONFIRM
// EMAIL line, and the withdrawal words for the 24-hour pause.
//
// What is pinned: what each page sends (and that it sends nothing
// it should not), that it says what the server said - never more -
// and that the forgot page can never tell anyone whether an
// account exists.
//
// Run: node src/game3d/ui/tests/AccountScreensTest.js

import ForgotPasswordView from "../ForgotPasswordView.js";
import ResetPasswordView, { readResetToken, strength, passwordChecks }
    from "../ResetPasswordView.js";
import VerifyEmailView, { codeProblem } from "../VerifyEmailView.js";
import { maskEmail, clockText } from "../AccountScreen.js";
import LoginView from "../LoginView.js";
import WalletPanel from "../WalletPanel.js";
import { explainReason } from "../WithdrawView.js";
import { makeNode as baseNode, walk, allText } from "./ProgressionUiTestSupport.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
}
const section = (t) => console.log(`\n  -- ${t} --\n`);

function makeNode(tag) {
    const el = baseNode(tag);
    el.value = "";
    el.parentNode = null;
    const append = el.appendChild.bind(el);
    el.appendChild = (c) => { c.parentNode = el; return append(c); };
    const appendMany = el.append.bind(el);
    el.append = (...cs) => { for (const c of cs) c.parentNode = el; return appendMany(...cs); };
    const replace = el.replaceChildren.bind(el);
    el.replaceChildren = (...cs) => { for (const c of cs) c.parentNode = el; return replace(...cs); };
    el.removeChild = (c) => { el.children = el.children.filter((x) => x !== c); c.parentNode = null; };
    return el;
}

function makeDocument() {
    const byId = new Map();
    const doc = {
        createElement(tag) {
            const node = makeNode(tag);
            Object.defineProperty(node, "id", {
                get: () => node._id || "",
                set: (v) => { node._id = v; byId.set(v, node); }
            });
            return node;
        },
        getElementById: (id) => byId.get(id) || null
    };
    doc.head = doc.createElement("head");
    doc.body = doc.createElement("body");
    return doc;
}

const byToken = (root, token) => {
    const found = [];
    walk(root, (n) => {
        if (String(n.className || "").split(/\s+/).includes(token)) found.push(n);
    });
    return found;
};
const one = (root, token) => byToken(root, token)[0] || null;
const fire = (node, type, extra = {}) => {
    for (const fn of (node.listeners[type] || [])) fn({ target: node, preventDefault() {}, ...extra });
};
const settle = () => new Promise((r) => setTimeout(r, 0));
const buttonText = (root, text) => {
    let found = null;
    walk(root, (n) => { if (n.tagName === "BUTTON" && n.textContent === text && !found) found = n; });
    return found;
};

/** A ticker double: nothing runs by itself; tests call _tick(). */
const ticker = { every: () => () => {} };

console.log("\nACCOUNT SCREENS\n");

// ============================================================
section("A. shared");
// ============================================================
check("A1 masking matches the server's",
    maskEmail("cueking@gmail.com") === "cue•••@gmail.com" && maskEmail("ab@x.io") === "a•••@x.io");
check("A2 a countdown reads m:ss", clockText(42) === "0:42" && clockText(75) === "1:15" &&
    clockText(0.2) === "0:01" && clockText(-5) === "0:00");

// ============================================================
section("B. forgot password");
// ============================================================
{
    const doc = makeDocument();
    const clock = { t: 1_000_000 };
    const sent = [];
    let back = 0;
    const client = { answer: { ok: true }, async forgotPassword(e) { sent.push(e); return this.answer; } };
    const view = new ForgotPasswordView({ doc, client, now: () => clock.t, ticker, onBack: () => { back += 1; } });

    view.open({ email: "pat_99" });
    check("B1 it opens over the page, and a username is not put in the email box",
        doc.body.children.includes(view.element) && view.inputEl.value === "" &&
        /RESET PASSWORD/.test(allText(view.element)));
    view.close();
    view.open({ email: " pat@x.io " });
    check("B2 an address typed on the login is carried over",
        view.inputEl.value === "pat@x.io" && doc.body.children.length === 1);

    view.inputEl.value = "nope";
    await view.submit();
    check("B3 a malformed address is not sent", sent.length === 0 &&
        /Enter the email address you signed up with/.test(allText(view.statusEl)));

    view.inputEl.value = "  Patrick@X.io ";
    await view.submit();
    const text = allText(view.statusEl);
    check("B4 it sends the trimmed address and says IF an account uses it",
        JSON.stringify(sent) === JSON.stringify(["Patrick@X.io"]) &&
        /Sent\. \|\s+If that email has an account, the link is on its way\. It works once, for 30 minutes\./.test(text), text);
    check("B5 and never whether one does",
        !/no account|not found|doesn't exist|does not exist|we found|registered/i.test(allText(view.element)));
    check("B6 the button waits the minute the server waits",
        view.sendButton.disabled === true && view.sendButton.textContent === "SEND AGAIN IN 1:00");
    await view.submit();
    check("B7 a second send inside the minute is not even attempted", sent.length === 1);
    clock.t += 61_000;
    view._tick();
    check("B8 after it, SEND AGAIN", view.sendButton.disabled === false &&
        view.sendButton.textContent === "SEND AGAIN");

    client.answer = { ok: false, reason: "MAIL_UNAVAILABLE" };
    await view.submit();
    check("B9 a server with no email says so, and the button comes back",
        /Email isn't set up on this server yet/.test(allText(view.statusEl)) &&
        view.sendButton.disabled === false);

    one(view.element, "p3d-acct__back").click();
    check("B10 back closes it and hands back", view.element === null && back === 1 &&
        doc.body.children.length === 0);
}

// ============================================================
section("C. reset password");
// ============================================================
{
    const token = "abcDEF_-123".padEnd(43, "x");
    check("C1 only a 43-character token in #reset= is read",
        readResetToken(`#reset=${token}`) === token && readResetToken(`#reset=${token}x`) === null &&
        readResetToken("#reset=short") === null && readResetToken("#other") === null &&
        readResetToken(`?reset=${token}`) === null);
    check("C2 the rules the page can check, and the strength words",
        passwordChecks("cueking2026!").LENGTH && passwordChecks("cueking2026!").NUMBER_SYMBOL &&
        !passwordChecks("cueking2026").NUMBER_SYMBOL && !passwordChecks("c1!").LENGTH &&
        strength("abc").label === "Weak" && strength("abcdefg1").label === "Fair" &&
        strength("abcdefg1!").label === "Good" && strength("Cueking2026!").label === "Strong");

    const doc = makeDocument();
    const calls = [];
    let forgot = 0, done = 0;
    const client = {
        check: { ok: true, emailMasked: "pat•••@x.io" },
        save: { ok: true, withdrawalsPausedUntil: "2026-12-07T10:00:00.000Z" },
        async checkReset(t) { calls.push(["check", t]); return this.check; },
        async resetPassword(t, p) { calls.push(["reset", t, p]); return this.save; }
    };
    const view = new ResetPasswordView({ doc, client, ticker,
        onForgot: () => { forgot += 1; }, onDone: () => { done += 1; } });

    view.open(token);
    check("C3 it asks the server about the link before anything else",
        JSON.stringify(calls) === JSON.stringify([["check", token]]) &&
        /Checking your link/.test(allText(view.element)));
    await settle();
    check("C4 then shows the form for the masked address",
        /For\s+\|\s+pat•••@x\.io/.test(allText(view.leadEl)) && view.saveButton.disabled === true,
        allText(view.leadEl));

    const type = (input, text) => { input.value = text; fire(input, "input"); };
    type(view.passwordInput, "password");
    const rule = (id) => byToken(view.element, "p3d-acct__rule").find((n) => n.getAttribute("data-rule") === id);
    check("C5 the rules mark what is missing as the player types",
        rule("LENGTH").getAttribute("data-state") === "ok" &&
        rule("NUMBER_SYMBOL").getAttribute("data-state") === "bad" &&
        rule("NOT_CURRENT").getAttribute("data-state") === "todo" && view.saveButton.disabled === true);
    type(view.passwordInput, "Cueking2026!");
    type(view.confirmInput, "Cueking2026");
    check("C6 a mismatch keeps SAVE off and says so",
        view.saveButton.disabled === true && /Doesn't match/.test(allText(view.matchEl)));
    type(view.confirmInput, "Cueking2026!");
    check("C7 a good, matching password: Strong, Matches, SAVE on",
        view.saveButton.disabled === false && /Matches/.test(allText(view.matchEl)) &&
        view.meterLabel.textContent === "Strong");

    view.eyeButton.click();
    check("C8 the eye shows both fields, and says so",
        view.passwordInput.type === "text" && view.confirmInput.type === "text" &&
        view.eyeButton.getAttribute("aria-label") === "Hide password");
    view.eyeButton.click();

    client.save = { ok: false, reason: "SAME_PASSWORD" };
    await view.save();
    check("C9 the current password: that rule turns red, with words",
        rule("NOT_CURRENT").getAttribute("data-state") === "bad" &&
        /That's your current password/.test(allText(view.statusEl)) &&
        JSON.stringify(calls.at(-1)) === JSON.stringify(["reset", token, "Cueking2026!"]));

    type(view.passwordInput, "Another-2027!");
    type(view.confirmInput, "Another-2027!");
    client.save = { ok: true, withdrawalsPausedUntil: "2026-12-07T10:00:00.000Z" };
    await view.save();
    const doneText = allText(view.element);
    check("C10 saved: signed out everywhere, and when withdrawals open again",
        /PASSWORD SAVED/.test(doneText) && /signed out everywhere/.test(doneText) &&
        /Withdrawals open again/.test(doneText) && !!view.loginButton, doneText);
    view.loginButton.click();
    check("C11 LOG IN closes it and hands back", view.element === null && done === 1);

    for (const [reason, words] of [["LINK_EXPIRED", /expired/], ["LINK_USED", /already been used/],
        ["LINK_INVALID", /isn't valid/]]) {
        client.check = { ok: false, reason };
        view.open(token);
        await settle();
        check(`C12 a ${reason} link says so and offers a new one`,
            words.test(allText(view.element)) && !!buttonText(view.element, "SEND A NEW LINK"));
    }
    buttonText(view.element, "SEND A NEW LINK").click();
    check("C13 which opens the forgot page", forgot === 1 && view.element === null);

    client.check = { ok: false, reason: "NETWORK" };
    view.open(token);
    await settle();
    client.check = { ok: true, emailMasked: "pat•••@x.io" };
    buttonText(view.element, "TRY AGAIN").click();
    await settle();
    check("C14 a link that could not be checked can be checked again",
        !!view.saveButton && calls.filter((c) => c[0] === "check").length >= 5);
    view.close();
}

// ============================================================
section("D. verify email");
// ============================================================
{
    const doc = makeDocument();
    const clock = { t: 5_000_000 };
    const calls = [];
    let done = 0, later = 0;
    const client = {
        send: { ok: true, emailMasked: "pat•••@x.io", expiresInSeconds: 600, resendAfterSeconds: 60 },
        verify: { ok: false, reason: "CODE_WRONG", attemptsLeft: 3 },
        change: { ok: true, emailMasked: "new•••@x.io", codeSent: true, retryAfterSeconds: 60 },
        async sendCode() { calls.push(["send"]); return this.send; },
        async verifyCode(c) { calls.push(["verify", c]); return this.verify; },
        async changeEmail(e) { calls.push(["change", e]); return this.change; }
    };
    const view = new VerifyEmailView({ doc, client, ticker, now: () => clock.t,
        onDone: () => { done += 1; }, onLater: () => { later += 1; } });

    view.open({ email: "patrick@x.io", afterSignUp: true });
    check("D1 after sign-up it is CONFIRM EMAIL and asks for a code at once",
        /CONFIRM EMAIL/.test(allText(view.element)) && !/STEP 2 OF 2/.test(allText(view.element)) &&
        JSON.stringify(calls) === JSON.stringify([["send"]]));
    await settle();
    check("D2 then says where the code went, the server's 10 minutes, and counts down to resend",
        /We sent a 6-digit code to\s+\|\s+pat•••@x\.io\s+\|\s+\. It works for 10 minutes\./.test(allText(view.leadEl)) &&
        !/15 minutes/.test(allText(view.element)) &&
        /Send a new code in\s+\|\s+1:00/.test(allText(view.waitEl)) && view.resendButton.style.display === "none",
        allText(view.leadEl) + " / " + allText(view.waitEl));
    check("D3 six numeric boxes, VERIFY off until all six are in",
        view.digitEls.length === 6 && view.digitEls.every((d) => d.getAttribute("inputmode") === "numeric") &&
        view.verifyButton.disabled === true);

    "12345".split("").forEach((ch, i) => { view.digitEls[i].value = ch; fire(view.digitEls[i], "input"); });
    check("D4 five digits: still nothing sent", calls.length === 1 && view.verifyButton.disabled === true);
    view.digitEls[5].value = "9";
    fire(view.digitEls[5], "input");
    await settle();
    check("D5 the sixth digit checks the code at once",
        JSON.stringify(calls.at(-1)) === JSON.stringify(["verify", "123459"]));
    check("D6 a wrong code: the tries the server reports, and the boxes cleared",
        /That code isn't right\. 3 tries left\./.test(allText(view.statusEl)) &&
        view.digitEls.every((d) => d.value === ""));

    view.digitEls[2].value = "";
    fire(view.digitEls[2], "keydown", { key: "Backspace" });
    view.digitEls[0].value = "424242";
    client.verify = { ok: true, emailVerified: true };
    fire(view.digitEls[0], "input");
    await settle();
    check("D7 a whole code landing in the first box (autofill) is spread and checked",
        JSON.stringify(calls.at(-1)) === JSON.stringify(["verify", "424242"]));
    check("D8 confirmed: the page says so", /EMAIL CONFIRMED/.test(allText(view.element)) &&
        !!view.continueButton);
    view.continueButton.click();
    check("D9 CONTINUE closes it and reports done", view.element === null && done === 1 && later === 0);

    client.send = { ok: false, reason: "RESEND_TOO_SOON", retryAfterSeconds: 37 };
    view.open({ email: "patrick@x.io" });
    await settle();
    check("D10 a code sent a moment ago: the page waits the server's 37 seconds",
        /Send a new code in\s+\|\s+0:37/.test(allText(view.waitEl)) && /CONFIRM EMAIL/.test(allText(view.element)) &&
        !/CONFIRM YOUR EMAIL/.test(allText(view.element)));
    clock.t += 38_000;
    view._tick();
    client.send = { ok: true, emailMasked: "pat•••@x.io", expiresInSeconds: 600, resendAfterSeconds: 60 };
    check("D11 then Resend code appears", view.resendButton.style.display === "" &&
        view.resendButton.disabled === false);
    const sends = calls.filter((c) => c[0] === "send").length;
    view.resendButton.click();
    await settle();
    check("D12 and sends a new one", calls.filter((c) => c[0] === "send").length === sends + 1);

    // paste
    client.verify = { ok: false, reason: "CODE_EXPIRED" };
    fire(view.digitEls[3], "paste", { clipboardData: { getData: () => "Code: 987 654" } });
    await settle();
    check("D13 a pasted code fills every box from the first, and is checked",
        JSON.stringify(calls.at(-1)) === JSON.stringify(["verify", "987654"]) &&
        /That code has expired/.test(allText(view.statusEl)));

    // change email
    view.changeButton.click();
    check("D14 Change email swaps the boxes for an address field", !!view.changeInput &&
        /NEW EMAIL/.test(allText(view.element)));
    view.changeInput.value = "bad";
    await view.changeEmail();
    check("D15 a malformed address is not sent", calls.at(-1)[0] !== "change" &&
        /Enter a valid email address/.test(allText(view.statusEl)));
    view.changeInput.value = "taken@x.io";
    client.change = { ok: false, reason: "EMAIL_UNAVAILABLE" };
    await view.changeEmail();
    check("D16 a taken address: can't be used", /That email can't be used/.test(allText(view.statusEl)));
    view.changeInput.value = " new@x.io ";
    client.change = { ok: true, emailMasked: "new•••@x.io", codeSent: true, retryAfterSeconds: 60 };
    await view.changeEmail();
    check("D17 a change sends to the new address and goes back to the boxes",
        JSON.stringify(calls.at(-1)) === JSON.stringify(["change", "new@x.io"]) &&
        view.digitEls.length === 6 && /Code sent to new•••@x\.io/.test(allText(view.statusEl)) &&
        /new•••@x\.io/.test(allText(view.leadEl)));

    one(view.element, "p3d-acct__link--quiet").click();
    check("D18 Do this later closes it without claiming it is done", view.element === null &&
        later === 1 && done === 1);

    client.send = { ok: false, reason: "MAIL_UNAVAILABLE" };
    view.open({});
    await settle();
    check("D19 no email on the server: said plainly, nothing claimed sent",
        /Email isn't set up on this server yet/.test(allText(view.element)) &&
        !/We sent/.test(allText(view.leadEl)));
    view.close();
    check("D20 the words for each refusal", codeProblem("CODE_WRONG", 1) === "That code isn't right. 1 try left." &&
        /Too many wrong tries/.test(codeProblem("CODE_LOCKED")) && /no code waiting/.test(codeProblem("NO_CODE")));

    // Step 337 design structure: icon-only back, shield card with
    // the short text, spam hint in the footer beside Do this later.
    client.send = { ok: true, emailMasked: "pat•••@x.io", expiresInSeconds: 600, resendAfterSeconds: 42 };
    view.open({ email: "patrick@x.io" });
    await settle();
    const back = one(view.element, "p3d-acct__back");
    check("D21 the back button is icon-only, still named for assistive tech",
        !!back && !/Back/.test(allText(back)) &&
        back.getAttribute("aria-label") === "Do this later");
    const why = one(view.element, "p3d-verify__why");
    check("D22 the why-we-ask card: shield, short text, no expiry or spam buried in it",
        !!why && !!one(why, "p3d-verify__shield") &&
        /Why we ask\. Withdrawals go only to accounts with a confirmed email, so a code we send there is how you prove the account is yours\./.test(allText(why).replace(/\s*\|\s*/g, " ")) &&
        !/minutes|spam|Promotions/.test(allText(why)), allText(why));
    const footline = one(view.element, "p3d-verify__footline");
    check("D23 the footer carries the spam hint and Do this later beside it",
        !!footline && /No email\? Check spam, or the Promotions tab in Gmail\./.test(allText(footline)) &&
        !!one(footline, "p3d-verify__later"));
    const sheet = doc.getElementById("p3d-verify-email");
    check("D24 its own sheet: non-italic header/CONFIRM, press and entrance, reduced-motion safe",
        !!sheet && /p3d-acct__step \{[^}]*font: italic 800 28px/.test(sheet.textContent) &&
        /p3d-acct__primary \{[^}]*font: normal 800 18px/.test(sheet.textContent) &&
        /button:active:not\(:disabled\) \{[^}]*scale\(0\.96\)/.test(sheet.textContent) &&
        /@keyframes p3d-verify-up/.test(sheet.textContent) &&
        /prefers-reduced-motion: reduce/.test(sheet.textContent));
    view.close();
}

// ============================================================
section("E. the doors in: login, wallet, withdraw");
// ============================================================
{
    const doc = makeDocument();
    const forgot = [];
    const order = [];
    const auth = {
        async login() { return { user: { id: "u" } }; },
        async register(u, e) { return { user: { id: "u", email: e, emailVerified: false } }; }
    };
    const login = new LoginView({ authClient: auth, document: doc,
        onSuccess: () => order.push("success"),
        onForgot: (typed) => forgot.push(typed),
        onRegistered: (r) => order.push(`registered:${r.user.email}`) });
    const forgotButton = one(login.element, "p3d-login__forgot");
    check("E1 the sign-in form has Forgot password?, which is not a submit button",
        !!forgotButton && forgotButton.type === "button" && forgotButton.textContent === "Forgot password?" &&
        login.form.children.includes(forgotButton));
    login.identifierInput.value = "  pat@x.io ";
    forgotButton.click();
    check("E2 and hands over what was typed", JSON.stringify(forgot) === JSON.stringify(["pat@x.io"]));

    login.showRegister();
    login.regUsernameInput.value = "pat_99";
    login.regEmailInput.value = "pat@x.io";
    login.regPasswordInput.value = "longenough";
    login.regConfirmInput.value = "longenough";
    login.regAgeInput.checked = true;
    await login.register();
    check("E3 a new account: the shell moves on first, then the verify page is asked for",
        JSON.stringify(order) === JSON.stringify(["success", "registered:pat@x.io"]));

    login.notice("Password saved. Log in with your new password.");
    check("E4 the sign-in screen can carry a note", login.messageEl.textContent ===
        "Password saved. Log in with your new password." && /--ok/.test(login.messageEl.className));

    const wdoc = makeDocument();
    let asked = 0;
    const panel = new WalletPanel({ doc: wdoc, onVerifyEmail: () => { asked += 1; } });
    panel.render({ balance: { ok: false }, history: { ok: false } });
    check("E5 unknown: no CONFIRM EMAIL line", byToken(panel.root, "p3d-wallet__email").length === 0);
    panel.setEmailVerified(false);
    panel.render({ balance: { ok: false }, history: { ok: false } });
    const go = one(panel.root, "p3d-wallet__email-go");
    check("E6 unconfirmed: the line, and its button opens the page",
        !!go && /Confirm your email to protect your account/.test(allText(panel.root)) && /Withdrawals are off in this beta/.test(allText(panel.root)));
    go.click();
    check("E7 (it asks the shell)", asked === 1);
    panel.setEmailVerified(true);
    check("E8 confirmed: the line goes at once", byToken(panel.root, "p3d-wallet__email").length === 0);

    const paused = explainReason("WITHDRAWALS_PAUSED", { until: "2026-12-07T10:00:00.000Z" });
    check("E9 a paused withdrawal says until when, and why",
        /paused until .+, 24 hours after your password reset/.test(paused) && /can still play/.test(paused), paused);
    check("E10 and without a time, still says why",
        /paused for 24 hours after a password reset/.test(explainReason("WITHDRAWALS_PAUSED")));
    check("E11 an unconfirmed email is named as the reason",
        /Confirm your email before withdrawing/.test(explainReason("EMAIL_NOT_CONFIRMED")));

    // The withdraw form says so before anyone types an amount.
    const xdoc = makeDocument();
    let wanted = 0;
    const client = {
        async listDestinations() { return { ok: true, destinations: [] }; },
        async listWithdrawals() { return { ok: true, withdrawals: [] }; }
    };
    const wallet = new WalletPanel({ doc: xdoc, client, onVerifyEmail: () => { wanted += 1; } });
    // 14 Dec 2026 (live-check defect fix): openWithdraw now
    // refuses while the server says payouts are off (unknown
    // included). This section exercises the email gate on an
    // OPEN rail, so state that explicitly.
    wallet.setMoneyRails({ depositsEnabled: false, payoutsEnabled: true });
    wallet.setEmailVerified(false);
    wallet.render({ balance: { ok: false }, history: { ok: false } });
    const form = wallet.openWithdraw();
    await settle();
    const gate = one(form.element, "p3d-withdraw__gate");
    check("E12 unconfirmed: the withdraw page leads with CONFIRM EMAIL, and the form is still there",
        !!gate && /need a confirmed email/.test(allText(gate)) &&
        /Withdraw USDT/.test(allText(form.element)));
    buttonText(gate, "CONFIRM EMAIL").click();
    check("E13 which opens the verify page", wanted === 1);
    wallet.setEmailVerified(true);
    check("E14 once confirmed, the notice goes from the open page",
        !one(form.element, "p3d-withdraw__gate") && form.emailConfirmed === true);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
