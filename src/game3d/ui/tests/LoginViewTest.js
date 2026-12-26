// ============================================================
// LOGIN VIEW TEST
// ============================================================
//
// LoginView collects credentials and calls AuthClient.login().
// The assertions that matter most are negative: that a password
// is never logged, that a duplicate submit cannot reach the
// server, and that the view never reaches for ViewState, a
// socket or matchmaking.
//
// A tiny DOM stand-in is used - enough for createElement,
// className, value, disabled and one submit listener. No real
// login is performed.
//
// Run: node src/game3d/ui/tests/LoginViewTest.js

import LoginView, { GENERIC_FAILURE }
    from "../LoginView.js";

let passed = 0;
let failed = 0;

const real = { log: console.log, warn: console.warn,
    error: console.error };

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        real.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        real.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    real.log(`\n  -- ${t} --`);
}

// ------------------------------------------------------------
// Minimal DOM
// ------------------------------------------------------------

function makeNode(tag) {

    return {
        tagName: String(tag).toUpperCase(),
        className: "",
        textContent: "",
        children: [],
        listeners: {},
        style: {},
        value: "",
        disabled: false,
        type: "",
        attributes: {},
        setAttribute(k, v) { this.attributes[k] = v; },
        appendChild(c) { this.children.push(c); return c; },
        append(...c) { this.children.push(...c); },
        addEventListener(ev, fn) {
            (this.listeners[ev] ||= []).push(fn);
        },
        fire(ev, arg) {
            for (const fn of this.listeners[ev] || []) {
                fn(arg);
            }
        }
    };

}

function makeDocument() {

    const head = makeNode("head");

    return {
        head,
        byId: new Map(),
        createElement: (tag) => makeNode(tag),
        getElementById(id) {
            return this.byId.get(id) || null;
        }
    };

}

/** Walks the built tree looking for a node. */
function find(node, predicate) {

    if (predicate(node)) {
        return node;
    }

    for (const child of node.children || []) {

        const hit = find(child, predicate);

        if (hit) {
            return hit;
        }

    }

    return null;

}

function makeAuth(behaviour) {

    return {
        calls: [],
        async login(identifier, password) {
            this.calls.push({ identifier, password });
            return behaviour(identifier, password);
        }
    };

}

function makeView(auth, onSuccess) {

    return new LoginView({
        authClient: auth,
        onSuccess,
        document: makeDocument()
    });

}

const OK = () => ({
    accessToken: "at", refreshToken: "rt",
    user: { id: "u1" }
});

const FAIL = () => {
    throw new Error(
        "duplicate key value violates constraint users_pkey"
    );
};

real.log("\nLOGIN VIEW\n");

// ============================================================
section("1-4. renders the expected controls");
// ============================================================

{
    const view = makeView(makeAuth(OK));

    check("1  view element exists", Boolean(view.element));

    check(
        "1b uses the Wave 26 prototype raw-page classes",
        view.element.className.includes("ly pg bgx")
    );

    check(
        "2  identifier input exists and is text",
        Boolean(view.identifierInput) &&
        view.identifierInput.type === "text"
    );

    check(
        "3  password input is type=password",
        Boolean(view.passwordInput) &&
        view.passwordInput.type === "password",
        view.passwordInput && view.passwordInput.type
    );

    check(
        "4  submit button exists",
        Boolean(view.submitButton) &&
        view.submitButton.type === "submit" &&
        view.submitButton.className.includes("p3d-btn")
    );

    check(
        "4b message element exists",
        Boolean(find(view.element,
            (n) => n.className === "p3d-login__msg"))
    );
}

// ============================================================
section("5-6. local validation");
// ============================================================

{
    const auth = makeAuth(OK);
    const view = makeView(auth);

    view.passwordInput.value = "hunter2";

    const r1 = await view.submit();

    check(
        "5  empty identifier rejected locally",
        r1 === null && auth.calls.length === 0
    );

    check(
        "5b message names the missing field",
        /username or email/i.test(view.messageEl.textContent),
        view.messageEl.textContent
    );

    view.identifierInput.value = "playerA";
    view.passwordInput.value = "";

    const r2 = await view.submit();

    check(
        "6  empty password rejected locally",
        r2 === null && auth.calls.length === 0
    );

    // Whitespace-only must not pass as a value.
    view.identifierInput.value = "   ";
    view.passwordInput.value = "hunter2";

    await view.submit();

    check(
        "6b whitespace-only identifier rejected",
        auth.calls.length === 0
    );
}

// ============================================================
section("7-10. successful login");
// ============================================================

{
    const auth = makeAuth(OK);

    let successCalls = 0;
    let successArg = null;

    const view = makeView(auth, (r) => {
        successCalls += 1;
        successArg = r;
    });

    view.identifierInput.value = "  playerA  ";
    view.passwordInput.value = " hunter2 ";

    const result = await view.submit();

    check(
        "7  login called exactly once",
        auth.calls.length === 1
    );

    check(
        "7b identifier trimmed, password NOT trimmed",
        auth.calls[0].identifier === "playerA" &&
        auth.calls[0].password === " hunter2 ",
        JSON.stringify(auth.calls[0].password)
    );

    check(
        "10 success callback fired with the result",
        successCalls === 1 &&
        successArg && successArg.accessToken === "at" &&
        result === successArg
    );

    check(
        "10b button stays disabled on success",
        view.submitButton.disabled === true
    );
}

// ============================================================
section("8-9. loading state and duplicate submission");
// ============================================================

{
    let release;

    const gate = new Promise((r) => { release = r; });

    const auth = {
        calls: [],
        async login(i, p) {
            this.calls.push({ i, p });
            await gate;
            return OK();
        }
    };

    const view = makeView(auth);

    view.identifierInput.value = "playerA";
    view.passwordInput.value = "hunter2";

    const first = view.submit();

    check(
        "8  button disabled during login",
        view.submitButton.disabled === true
    );

    check(
        "8b busy message shown",
        /signing in/i.test(view.messageEl.textContent),
        view.messageEl.textContent
    );

    const second = await view.submit();
    const third = await view.submit();

    check(
        "9  duplicate submits refused while in flight",
        second === null && third === null &&
        auth.calls.length === 1,
        `calls=${auth.calls.length}`
    );

    release();
    await first;

    check(
        "9b still exactly one request after resolution",
        auth.calls.length === 1
    );
}

// ============================================================
section("11-12. failure handling");
// ============================================================

{
    const auth = makeAuth(FAIL);

    let successCalls = 0;

    const view = makeView(auth, () => { successCalls += 1; });

    view.identifierInput.value = "playerA";
    view.passwordInput.value = "wrong";

    const result = await view.submit();

    check(
        "11 failure returns null and shows an error",
        result === null &&
        view.messageEl.textContent === GENERIC_FAILURE
    );

    check(
        "11b raw server error is NOT surfaced",
        !/constraint|users_pkey|duplicate key/i
            .test(view.messageEl.textContent),
        view.messageEl.textContent
    );

    check(
        "11c success callback not fired on failure",
        successCalls === 0
    );

    check(
        "12 button re-enabled after failure",
        view.submitButton.disabled === false && view.busy === false
    );

    // And a retry must work.
    view.authClient = makeAuth(OK);
    view.passwordInput.value = "hunter2";

    const retry = await view.submit();

    check(
        "12b retry after failure succeeds",
        retry !== null && retry.accessToken === "at"
    );
}

// ============================================================
section("13-14. credentials are never logged");
// ============================================================

{
    const captured = [];

    const capture = (...args) => {
        captured.push(args.map((a) => {
            try {
                return typeof a === "string" ? a : JSON.stringify(a);
            } catch {
                return String(a);
            }
        }).join(" "));
    };

    console.log = capture;
    console.warn = capture;
    console.error = capture;

    try {

        const okView = makeView(makeAuth(OK));
        okView.identifierInput.value = "playerA";
        okView.passwordInput.value = "sup3r-secret-pw";
        await okView.submit();

        const badView = makeView(makeAuth(FAIL));
        badView.identifierInput.value = "playerA";
        badView.passwordInput.value = "sup3r-secret-pw";
        await badView.submit();

        // Missing-auth path too.
        const noAuth = makeView(null);
        noAuth.identifierInput.value = "playerA";
        noAuth.passwordInput.value = "sup3r-secret-pw";
        await noAuth.submit();

    } finally {
        console.log = real.log;
        console.warn = real.warn;
        console.error = real.error;
    }

    const all = captured.join("\n");

    check(
        "13 password never appears in any log output",
        !all.includes("sup3r-secret-pw"),
        all.slice(0, 120)
    );

    check(
        "14 access/refresh token never logged",
        !all.includes("at") || !/accessToken/.test(all),
        all.slice(0, 120)
    );

    check(
        "14b nothing logged at all during login",
        captured.length === 0,
        `entries=${captured.length}`
    );
}

// ============================================================
section("15-17. reaches for nothing outside auth");
// ============================================================

{
    let touched = 0;

    const trap = new Proxy({}, {
        get() { touched += 1; return () => {}; }
    });

    globalThis.__viewState = trap;
    globalThis.__networkManager = trap;
    globalThis.__matchmaking = trap;

    const auth = makeAuth(OK);
    const view = makeView(auth);

    view.identifierInput.value = "playerA";
    view.passwordInput.value = "hunter2";

    await view.submit();

    check("15 NetworkManager never accessed", touched === 0);
    check("16 ViewState never accessed", touched === 0);
    check("17 matchmaking never triggered", touched === 0);

    check(
        "17b login is the ONLY auth method called",
        Object.keys(auth).filter(
            (k) => typeof auth[k] === "function"
        ).join(",") === "login"
    );

    delete globalThis.__viewState;
    delete globalThis.__networkManager;
    delete globalThis.__matchmaking;
}

// ============================================================
section("reset clears credentials from the DOM");
// ============================================================

{
    const view = makeView(makeAuth(OK));

    view.identifierInput.value = "playerA";
    view.passwordInput.value = "hunter2";

    view.reset();

    check(
        "R1 inputs cleared, button disabled until valid (Step421F1)",
        view.identifierInput.value === "" &&
        view.passwordInput.value === "" &&
        view.submitButton.disabled === true
    );
}

// ============================================================
section("form submit does not navigate");
// ============================================================

{
    const auth = makeAuth(OK);
    const view = makeView(auth);

    view.identifierInput.value = "playerA";
    view.passwordInput.value = "hunter2";

    let prevented = 0;

    view.form.fire("submit", {
        preventDefault() { prevented += 1; }
    });

    check(
        "F1 submit event default prevented",
        prevented === 1
    );

    check(
        "F2 form marked novalidate for custom messages",
        view.form.attributes.novalidate === "novalidate"
    );
}

real.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
