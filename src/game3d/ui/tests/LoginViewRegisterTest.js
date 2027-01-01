// LoginViewRegisterTest - the create-account form on the login
// screen. A tiny DOM stand-in, the same shape LoginViewTest uses.
//
// Pins: the form is hidden until asked for; local checks mirror
// AuthService.register and stop bad input before any request; a
// good submission calls authClient.register once and reaches the
// same onSuccess as a sign in; server messages are shown only when
// they are the known player-facing ones; and nothing here touches
// login, the wallet, matchmaking or the view state.
import LoginView, { GENERIC_FAILURE, REGISTER_FAILURE }
    from "../LoginView.js";

let passed = 0;
let failed = 0;
let lastFocused = null;
const real = { log: console.log };
function check(name, cond, detail = "") {
    if (cond) { passed += 1; real.log(`  PASS  ${name}`); }
    else { failed += 1; real.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`); }
}
function section(t) { real.log(`\n  -- ${t} --`); }

function makeNode(tag) {
    return {
        tagName: String(tag).toUpperCase(),
        className: "", textContent: "", children: [], listeners: {},
        style: {}, value: "", disabled: false, type: "", attributes: {},
        setAttribute(k, v) { this.attributes[k] = v; },
        focus() { lastFocused = this; },
        appendChild(c) { this.children.push(c); return c; },
        append(...c) { this.children.push(...c); },
        addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
        fire(ev, arg) { for (const fn of this.listeners[ev] || []) fn(arg); }
    };
}
function makeDocument() {
    const head = makeNode("head");
    return {
        head, byId: new Map(),
        createElement: (tag) => makeNode(tag),
        getElementById(id) { return this.byId.get(id) || null; }
    };
}
function makeAuth(behaviour) {
    return {
        calls: [], logins: 0,
        async login() { this.logins += 1; return {}; },
        async register(username, email, password, options) {
            this.calls.push({ username, email, password, options });
            return behaviour(username, email, password);
        }
    };
}
const OK = () => ({ accessToken: "at", user: { id: "u9", username: "newbie" } });
const serverSays = (message) => () => { throw new Error(message); };
const network = () => { const e = new Error("Could not reach /api."); e.isNetworkError = true; throw e; };

function makeView(auth, onSuccess = null) {
    return new LoginView({ authClient: auth, onSuccess, document: makeDocument() });
}
function fill(view, { username = "newbie_7", email = "new@player.bd", password = "goodpass1", confirm, age = true } = {}) {
    view.regUsernameInput.value = username;
    view.regEmailInput.value = email;
    view.regPasswordInput.value = password;
    view.regConfirmInput.value = confirm === undefined ? password : confirm;
    view.regAgeInput.checked = age;
}
const fieldError = (view, key) => view.regFields[key].error.textContent;
const fieldInvalid = (view, key) =>
    view.regFields[key].wrap.className.includes("p3d-field--invalid") &&
    view.regFields[key].input.attributes["aria-invalid"] === "true";

real.log("\nLOGIN VIEW - CREATE ACCOUNT\n");

section("A. the form exists and starts hidden");
{
    const view = makeView(makeAuth(OK));
    check("A1 sign-in shows, create-account is hidden",
        view.mode === "signin" &&
        view.registerForm.style.display === "none" &&
        view.form.style.display !== "none");
    check("A2 four inputs with the right types",
        view.regUsernameInput.type === "text" &&
        view.regEmailInput.type === "email" &&
        view.regPasswordInput.type === "password" &&
        view.regConfirmInput.type === "password");
    check("A3 the password fields ask the browser for a NEW password",
        view.regPasswordInput.autocomplete === "new-password" &&
        view.regConfirmInput.autocomplete === "new-password");
    check("A4 the form is novalidate and its button is a submit",
        view.registerForm.attributes.novalidate === "novalidate" &&
        view.registerButton.type === "submit");
    check("A5 the switch offers to create an account",
        view.switchButton.textContent === "Create an account" &&
        view.switchButton.type === "button");
}

section("B. switching");
{
    const view = makeView(makeAuth(OK));
    view.switchButton.fire("click");
    check("B1 clicking the switch shows create-account and hides sign in",
        view.mode === "register" &&
        view.registerForm.style.display === "" &&
        view.form.style.display === "none" &&
        view.switchButton.textContent === "I already have an account");
    view.switchButton.fire("click");
    check("B2 clicking again goes back",
        view.mode === "signin" &&
        view.registerForm.style.display === "none" &&
        view.form.style.display === "");
}

section("C. local checks stop bad input before any request");
{
    // 2026-12-07: each problem is shown under its own box, not in
    // the line at the bottom of the card.
    const cases = [
        ["C1 a two-letter username", { username: "ab" }, "username"],
        ["C2 a username with a space", { username: "new player" }, "username"],
        ["C3 a 31-character username", { username: "a".repeat(31) }, "username"],
        ["C4 an email without a domain", { email: "new@player" }, "email"],
        ["C5 a 7-character password", { password: "short12" }, "password"],
        ["C6 passwords that do not match", { confirm: "different1" }, "confirm"],
        ["C7 the 18+ box left unticked", { age: false }, "age"]
    ];
    for (const [label, input, key] of cases) {
        const auth = makeAuth(OK);
        const view = makeView(auth);
        view.showRegister();
        fill(view, input);
        const r = await view.register();
        const others = Object.keys(view.regFields)
            .filter((k) => k !== key && fieldError(view, k) !== "");
        check(`${label} is refused locally, beside its own box`,
            r === null && auth.calls.length === 0 &&
            fieldError(view, key).length > 0 && fieldInvalid(view, key) &&
            others.length === 0 && view.messageEl.textContent === "",
            `${key}: "${fieldError(view, key)}" others ${JSON.stringify(others)}`);
    }

    const auth = makeAuth(OK);
    const view = makeView(auth);
    view.showRegister();
    fill(view, { username: "x", email: "nope", age: false });
    lastFocused = null;
    await view.register();
    check("C8 several problems are all shown at once",
        fieldError(view, "username") !== "" && fieldError(view, "email") !== "" &&
        fieldError(view, "age") !== "" && fieldError(view, "password") === "" &&
        auth.calls.length === 0);
    check("C9 and the player is taken to the first of them",
        lastFocused === view.regUsernameInput);

    view.regUsernameInput.value = "fixed_name";
    view.regUsernameInput.fire("input");
    check("C10 typing in a box clears that box's error, and only that one",
        fieldError(view, "username") === "" && !fieldInvalid(view, "username") &&
        fieldError(view, "email") !== "");

    view.regAgeInput.checked = true;
    view.regAgeInput.fire("change");
    check("C11 ticking the box clears its error",
        fieldError(view, "age") === "");

    const v2 = makeView(makeAuth(OK));
    v2.showRegister();
    fill(v2, { confirm: "" });
    await v2.register();
    check("C12 an empty repeat box asks for the password again",
        /again/i.test(fieldError(v2, "confirm")), fieldError(v2, "confirm"));
}

section("D. a good submission");
{
    const auth = makeAuth(OK);
    let success = null;
    const view = makeView(auth, (r) => { success = r; });
    view.showRegister();
    fill(view, { username: "  newbie_7  ", email: " new@player.bd " });
    const r = await view.register();
    check("D1 register is called once, trimmed",
        auth.calls.length === 1 &&
        auth.calls[0].username === "newbie_7" &&
        auth.calls[0].email === "new@player.bd" &&
        auth.calls[0].password === "goodpass1",
        JSON.stringify(auth.calls));
    const spaced = await (async () => {
        const a = makeAuth(OK); const v = makeView(a); v.showRegister();
        fill(v, { password: " spaced pass ", confirm: " spaced pass " });
        await v.register();
        return a.calls[0] ? a.calls[0].password : null;
    })();
    check("D2 the password is sent as typed (not trimmed)",
        spaced === " spaced pass ", JSON.stringify(spaced));
    check("D3 success reaches the same onSuccess as a sign in, with the server's result",
        success && success.user && success.user.id === "u9" && r === success);
    check("D4 login is never called by the create-account path", auth.logins === 0);
    check("D6 the ticked 18+ box is sent to the server as ageConfirmed: true",
        auth.calls[0] && auth.calls[0].options &&
        auth.calls[0].options.ageConfirmed === true,
        JSON.stringify(auth.calls[0] && auth.calls[0].options));
    check("D5 the button stays disabled after success (the view is leaving)",
        view.registerButton.disabled === true && view.submitButton.disabled === true);
}

section("E. server answers");
{
    const shown = async (behaviour) => {
        const view = makeView(makeAuth(behaviour));
        view.showRegister();
        fill(view);
        await view.register();
        return { text: view.messageEl.textContent, busy: view.busy, button: view.registerButton.disabled };
    };
    const dup = await shown(serverSays("An account with those details already exists."));
    check("E1 a duplicate account shows the server's player-facing message",
        dup.text === "An account with those details already exists.");
    check("E2 and the form is usable again", dup.busy === false && dup.button === false);
    const leak = await shown(serverSays('duplicate key value violates unique constraint "users_email_key"'));
    check("E3 an internal database message is NOT shown; a generic one is",
        leak.text === REGISTER_FAILURE && !/constraint|duplicate key/.test(leak.text), leak.text);
    const net = await shown(network);
    check("E4 a network failure says the server cannot be reached",
        /Cannot reach the game server/.test(net.text), net.text);
    check("E5 the create-account failure text is not the sign-in one",
        REGISTER_FAILURE !== GENERIC_FAILURE);

    const ageRefused = makeView(makeAuth(serverSays("Please confirm you are 18 or older.")));
    ageRefused.showRegister();
    fill(ageRefused);
    await ageRefused.register();
    check("E6 the server's 18+ refusal is shown beside the box, not at the bottom",
        fieldError(ageRefused, "age") === "Please confirm you are 18 or older." &&
        ageRefused.messageEl.textContent === "");

    const nameRefused = makeView(makeAuth(serverSays(
        "Username must be 3-30 characters, letters, numbers or underscore.")));
    nameRefused.showRegister();
    fill(nameRefused);
    await nameRefused.register();
    check("E7 the server's username rule goes beside the username box",
        /3-30/.test(fieldError(nameRefused, "username")) &&
        nameRefused.messageEl.textContent === "");

    const dupView = makeView(makeAuth(serverSays("An account with those details already exists.")));
    dupView.showRegister();
    fill(dupView);
    await dupView.register();
    check("E8 the duplicate-account message is NOT pinned to one box " +
        "(that would say which detail is taken)",
        Object.keys(dupView.regFields).every((k) => fieldError(dupView, k) === ""));
}

section("F. wiring");
{
    const view = makeView({ async login() { return {}; } });
    view.showRegister();
    fill(view);
    const r = await view.register();
    check("F1 an auth client without register() fails safely, no throw",
        r === null && view.messageEl.textContent === REGISTER_FAILURE);

    const auth = makeAuth(OK);
    const v2 = makeView(auth);
    v2.showRegister();
    fill(v2);
    let prevented = 0;
    v2.registerForm.fire("submit", { preventDefault() { prevented += 1; } });
    await new Promise((res) => setTimeout(res, 0));
    check("F2 submitting the form prevents navigation and registers once",
        prevented === 1 && auth.calls.length === 1);

    const v3 = makeView(makeAuth(OK));
    v3.showRegister();
    fill(v3);
    v3.reset();
    check("F3 reset clears every create-account field and returns to sign in",
        v3.regUsernameInput.value === "" && v3.regEmailInput.value === "" &&
        v3.regPasswordInput.value === "" && v3.regConfirmInput.value === "" &&
        v3.regAgeInput.checked === false &&
        v3.mode === "signin");
}

section("G. only the form in use is in the page");
{
    // A stand-in with parent links, remove() and replaceWith(), so
    // the swap runs the way a browser runs it. A hidden form used to
    // stay in the page, and a lookup by placeholder ("Password")
    // then found three fields - which broke every e2e sign-in.
    function makeLiveNode(tag) {
        const node = makeNode(tag);
        node.parentNode = null;
        const adopt = (c) => {
            if (c.parentNode) c.remove();
            c.parentNode = node;
            return c;
        };
        node.appendChild = (c) => { node.children.push(adopt(c)); return c; };
        node.append = (...cs) => { for (const c of cs) node.children.push(adopt(c)); };
        node.remove = () => {
            const parent = node.parentNode;
            if (!parent) return;
            parent.children.splice(parent.children.indexOf(node), 1);
            node.parentNode = null;
        };
        node.replaceWith = (other) => {
            const parent = node.parentNode;
            if (!parent) return;
            if (other.parentNode) other.remove();
            parent.children.splice(parent.children.indexOf(node), 1, other);
            other.parentNode = parent;
            node.parentNode = null;
        };
        return node;
    }
    const doc = { ...makeDocument(), createElement: (tag) => makeLiveNode(tag) };
    const view = new LoginView({ authClient: makeAuth(OK), document: doc });
    const inPage = (node) => {
        for (let n = node; n; n = n.parentNode) {
            if (n === view.element) return true;
        }
        return false;
    };
    const passwordFields = () => {
        const found = [];
        const walk = (n) => {
            if (n.type === "password") found.push(n.name);
            for (const c of n.children || []) walk(c);
        };
        walk(view.element);
        return found;
    };

    check("G1 on open only the sign-in form is in the page",
        inPage(view.form) && !inPage(view.registerForm) &&
        passwordFields().join() === "password",
        JSON.stringify(passwordFields()));

    view.showRegister();
    check("G2 create-account takes its place - no sign-in password left behind",
        inPage(view.registerForm) && !inPage(view.form) &&
        passwordFields().join() === "new-password,confirm-password",
        JSON.stringify(passwordFields()));

    view.showSignIn();
    check("G3 back to sign in leaves one password field again",
        inPage(view.form) && !inPage(view.registerForm) &&
        passwordFields().join() === "password",
        JSON.stringify(passwordFields()));

    view.showRegister();
    fill(view);
    view.reset();
    check("G4 reset() also leaves only the sign-in form",
        inPage(view.form) && !inPage(view.registerForm) &&
        view.regPasswordInput.value === "",
        JSON.stringify(passwordFields()));
}

section("I. labels, SHOW/HIDE and the 18+ box");
{
    const view = makeView(makeAuth(OK));
    view.showRegister();
    const labelOf = (key) => view.regFields[key].wrap.children
        .find((c) => c.tagName === "LABEL");
    const linked = ["username", "email", "password", "confirm"].every((key) => {
        const label = labelOf(key);
        return label && label.textContent.length > 0 &&
            label.attributes.for === view.regFields[key].input.attributes.id;
    });
    check("I1 every box has a visible label tied to it (for/id)", linked);
    check("I2 the labels say what goes in each box",
        labelOf("username").textContent === "Username \u00b7 shown to other players" &&
        labelOf("email").textContent === "Email" &&
        labelOf("password").textContent === "Password" &&
        labelOf("confirm").textContent === "Repeat password");
    // Step 337: the 18+ line carries the design's Terms and
    // Privacy Policy link, so its text is nested spans.
    const ageText = (n) => (n.textContent || "") +
        (n.children || []).map(ageText).join("");
    check("I3 the 18+ box is a checkbox, unticked to begin with, and says so",
        view.regAgeInput.type === "checkbox" && view.regAgeInput.checked !== true &&
        ageText(view.regFields.age.wrap.children[0])
            .includes("I\u2019m 18 or older and I accept the " +
                "Terms and Privacy Policy."));

    const eye = view.showPasswordButton;
    check("I4 SHOW is a plain button (never submits) inside the password box",
        eye.type === "button" && eye.textContent === "SHOW" &&
        view.regFields.password.control.children.includes(eye) &&
        eye.attributes["aria-pressed"] === "false");
    eye.fire("click");
    check("I5 it shows both passwords, and says HIDE",
        view.regPasswordInput.type === "text" && view.regConfirmInput.type === "text" &&
        eye.textContent === "HIDE" && eye.attributes["aria-pressed"] === "true");
    eye.fire("click");
    check("I6 and hides them again",
        view.regPasswordInput.type === "password" && view.regConfirmInput.type === "password" &&
        eye.textContent === "SHOW");
    eye.fire("click");
    view.showSignIn();
    view.showRegister();
    check("I7 leaving create-account hides a password left showing",
        view.regPasswordInput.type === "password" && view.regConfirmInput.type === "password");
}

section("H. Google and Facebook buttons: pending, then settled");
{
    const auth = makeAuth(OK);
    let created = [];
    const doc = makeDocument();
    const make = doc.createElement;
    doc.createElement = (tag) => { created.push(String(tag).toLowerCase()); return make(tag); };
    const view = new LoginView({ authClient: auth, document: doc });
    const google = view.socialButtons && view.socialButtons.google;
    const facebook = view.socialButtons && view.socialButtons.facebook;
    const label = (b) => b.children.map((c) => c.children && c.children.length ? c.children.map((x) => x.textContent).join(" ") : c.textContent).join(" ").replace(/\s+/g, " ").trim();

    check("H1 both buttons exist, as plain buttons (never submit)",
        Boolean(google && facebook) &&
        google.type === "button" && facebook.type === "button");
    // 2026-12-14 SOON-flash fix: before the status answer lands the
    // state is unknown, so neither button may claim SOON / not
    // available - that flash lied on every cold load of an enabled
    // provider. Neutral/loading: name only, disabled, aria-busy.
    check("H2 initially neutral/loading: no SOON, no not-available",
        label(google) === "G Continue with Google" &&
        label(facebook) === "f Continue with Facebook" &&
        !/SOON|not available yet/.test(label(google) + label(facebook)) &&
        google.attributes["aria-label"] === "Continue with Google" &&
        facebook.attributes["aria-label"] === "Continue with Facebook" &&
        google.disabled === true && facebook.disabled === true &&
        google.attributes["aria-busy"] === "true" &&
        facebook.attributes["aria-busy"] === "true",
        label(google) + " / " + label(facebook));
    // Step 337: the one image is the design's hero lamp art;
    // still no provider logo, script or frame.
    check("H3 only the hero lamp image; no logo or script is loaded",
        created.filter((t) => t === "img").length === 1 &&
        !created.some((t) => t === "svg" || t === "script" ||
            t === "iframe" || t === "link"));

    view.identifierInput.value = "kept_name";
    view.passwordInput.value = "kept-pass";
    google.fire("click");
    check("H3b a tap while pending starts and says nothing",
        view.messageEl.textContent === "" && auth.logins === 0 &&
        auth.calls.length === 0, view.messageEl.textContent);

    // The shell settles both off (status disabled, or its
    // fetch-failed fallback): only now may SOON appear.
    view.setProviderEnabled("google", false);
    view.setProviderEnabled("facebook", false);
    check("H3c settled off: SOON + not-available, tappable again",
        label(google) === "G Continue with Google Soon" &&
        label(facebook) === "f Continue with Facebook Soon" &&
        /not available yet/.test(google.attributes["aria-label"]) &&
        google.disabled === false && facebook.disabled === false &&
        google.attributes["aria-busy"] === "false");
    google.fire("click");
    check("H4 a tap says plainly it is not available",
        /^Google sign-in isn't available yet\. Sign in with your username or email for now\.$/
            .test(view.messageEl.textContent) &&
        /--info/.test(view.messageEl.className),
        view.messageEl.textContent);
    check("H5 ...starts nothing: no sign in, no account created",
        auth.logins === 0 && auth.calls.length === 0);
    check("H6 ...and keeps what was typed",
        view.identifierInput.value === "kept_name" &&
        view.passwordInput.value === "kept-pass");

    view.showRegister();
    facebook.fire("click");
    check("H7 on create-account it points to the email form",
        /^Facebook sign-in isn't available yet\. Create your account with an email for now\.$/
            .test(view.messageEl.textContent),
        view.messageEl.textContent);

    // Settled on (the live Google case): SOON and not-available go,
    // a tap hands the provider to the shell, Facebook stays SOON.
    const socials = [];
    view.onSocial = (id) => socials.push(id);
    view.setProviderEnabled("google", true);
    // Step 337: create-account draws the short Google/Facebook
    // pair (FinalCreateAccount); aria-label keeps the full name.
    check("H7b settled on: short register label, no SOON on Google",
        label(google) === "G Google" &&
        google.attributes["aria-label"] === "Continue with Google" &&
        google.disabled === false &&
        google.attributes["aria-busy"] === "false" &&
        label(facebook) === "f Facebook Soon");
    // Step503: consent checkbox first, then tap hands over.
    google.fire("click");
    check("H7c0 tap without consent is blocked", socials.length === 0);
    view.socialConsentInput.checked = true;
    google.fire("click");
    check("H7c ...and a tap hands 'google' to the shell",
        socials.length === 1 && socials[0] === "google");

    const card = view.element.children[0].children[1];
    check("H8 the block sits outside both forms, so it shows in either",
        card.children.includes(view.socialEl) &&
        !view.form.children.includes(view.socialEl) &&
        !view.registerForm.children.includes(view.socialEl));
}

real.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
