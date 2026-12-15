// ============================================================
// LOBBY VIEW TEST
// ============================================================
//
// The load-bearing assertions here are negative: the Play button
// must have NO click handler while disabled, no stake input may
// exist, and the view must never reach for a socket, ViewState
// or matchmaking.
//
// A tiny DOM stand-in is used. No real auth, no real wallet
// request, no real matchmaking.
//
// Run: node src/game3d/ui/tests/LobbyViewTest.js

import LobbyView, { STAKE_UNITS, BALANCE_LOADING, BALANCE_UNAVAILABLE }
    from "../LobbyView.js";

import { formatUsdt } from "../../../shared/money.js";

let passed = 0;
let failed = 0;

const real = {
    log: console.log, warn: console.warn, error: console.error
};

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
        appendChild(c) { this.children.push(c); return c; },
        append(...c) { this.children.push(...c); },
        addEventListener(ev, fn) {
            (this.listeners[ev] ||= []).push(fn);
        },
        removeEventListener(ev, fn) {
            this.listeners[ev] =
                (this.listeners[ev] || []).filter((f) => f !== fn);
        },
        listenerCount(ev) {
            return (this.listeners[ev] || []).length;
        },
        click() {
            for (const fn of this.listeners.click || []) {
                fn();
            }
        }
    };

}

function makeDocument() {

    return {
        head: makeNode("head"),
        byId: new Map(),
        createElement: (tag) => makeNode(tag),
        getElementById(id) { return this.byId.get(id) || null; }
    };

}

function walk(node, fn) {

    fn(node);

    for (const child of node.children || []) {
        walk(child, fn);
    }

}

function allText(root) {

    const parts = [];

    walk(root, (n) => {
        if (n.textContent) {
            parts.push(n.textContent);
        }
    });

    return parts.join(" | ");

}

const TOKEN = "eyJhbGciOiJIUzI1NiJ9.access-token-secret";
const REFRESH = "refresh-token-secret";

// No default parameter: `makeAuth(undefined)` must actually
// deliver undefined. A default would silently substitute
// "playerA" and case 18d would test nothing.
function makeAuth(userId) {
    return {
        logoutCalls: 0,
        userId,
        accessToken: TOKEN,
        refreshToken: REFRESH,
        logout() { this.logoutCalls += 1; }
    };
}

function makeWallet(result, { hang = false } = {}) {

    const w = {
        calls: 0,
        release: null,
        async getMyWallet() {
            w.calls += 1;
            if (hang) {
                await new Promise((r) => { w.release = r; });
            }
            if (typeof result === "function") {
                return result();
            }
            return result;
        }
    };

    return w;

}

function makeLobby(auth, wallet, extra = {}) {
    return new LobbyView({
        authClient: auth,
        walletClient: wallet,
        document: makeDocument(),
        ...extra
    });
}

const OK_WALLET = {
    ok: true,
    wallet: {
        availableBalance: 17777777,
        lockedBalance: 0,
        currency: "USDT"
    }
};

real.log("\nLOBBY VIEW\n");

// ============================================================
section("1-4. renders");
// ============================================================

{
    const lobby = makeLobby(makeAuth("playerA"), makeWallet(OK_WALLET));

    check("1  element exists", Boolean(lobby.element));

    // ---- 1b MIGRATED BY CP175 ----
    //
    // This asserted the LEGACY family, .p3d-over, and was right
    // to until CP175 moved the lobby onto the explicit primitive:
    // .p3d-scrim / .p3d-scrim--show / .p3d-panel. The legacy
    // classes are deliberately GONE from this element, not kept
    // as an alias, so the assertion inverts as well as moves.
    //
    // Token-exact, not includes(): "p3d-scrim" is a substring of
    // "p3d-scrim--show", so a substring test would report a
    // hidden element as shown.
    const tokens = (node) =>
        String(node.className).split(/\s+/).filter(Boolean);

    check(
        "1b uses the shared overlay primitive",
        tokens(lobby.element).includes("p3d-scrim") &&
        tokens(lobby.element).includes("p3d-lobby"),
        lobby.element.className
    );

    // The lobby has no open/closed state - there is no
    // _applyVisibility here and ViewState hides it with
    // display:none - so the element is always shown and always
    // carries the modifier.
    check(
        "1c and is always shown, as this view has no closed state",
        tokens(lobby.element).includes("p3d-scrim--show"),
        lobby.element.className
    );

    check(
        "1d the legacy .p3d-over family is gone from the element",
        !tokens(lobby.element).some(
            (t) => t === "p3d-over" || t === "p3d-over--show"),
        lobby.element.className
    );

    check(
        "1e the card carries .p3d-panel and its own class",
        Boolean(lobby.card) &&
        tokens(lobby.card).includes("p3d-panel") &&
        tokens(lobby.card).includes("p3d-lobby__card") &&
        !tokens(lobby.card).includes("p3d-over__card"),
        lobby.card && lobby.card.className
    );

    check("2  balance element exists", Boolean(lobby.balanceEl));
    check("3  stake element exists", Boolean(lobby.stakeEl));

    check(
        "4  play button exists",
        Boolean(lobby.playButton) &&
        lobby.playButton.tagName === "BUTTON"
    );

    // LOG OUT moved to the Profile page (ProfileViewTest H);
    // logout() itself stays here and is exercised below.
    check(
        "4b no LOG OUT button in the lobby - it is on Profile now",
        lobby.logoutButton === undefined &&
        typeof lobby.logout === "function"
    );

    check(
        "4c balance starts loading (not unavailable, not 0)",
        lobby.balanceEl.textContent === BALANCE_LOADING,
        lobby.balanceEl.textContent
    );
}

// ============================================================
section("5-8. play button is inert, stake is fixed");
// ============================================================

{
    let playCalls = 0;

    const lobby = makeLobby(
        makeAuth("playerA"), makeWallet(OK_WALLET),
        { onPlay: () => { playCalls += 1; } }
    );

    check(
        "5  play starts disabled",
        lobby.playButton.disabled === true &&
        lobby.playEnabled === false
    );

    check(
        "6  play has NO click handler attached",
        lobby.playButton.listenerCount("click") === 0,
        `listeners=${lobby.playButton.listenerCount("click")}`
    );

    // Even a forced click - the exact thing a stray
    // `disabled = false` would allow - must do nothing.
    lobby.playButton.click();

    check(
        "7  forced click cannot trigger matchmaking",
        playCalls === 0
    );

    check(
        "7b visibly disabled, pointer-events off",
        lobby.playButton.className.includes("p3d-btn--disabled")
    );

    // The default venue is DOWNTOWN LONDON at 1 USDT since the
    // sixteen city venues (2026-12-07); it was 2 USDT before.
    check(
        "8  stake displays exactly 1 USDT",
        lobby.stakeEl.textContent === "1 USDT" &&
        STAKE_UNITS === 1000000,
        lobby.stakeEl.textContent
    );

    check(
        "8b stake string matches the shared formatter",
        lobby.stakeEl.textContent === formatUsdt(STAKE_UNITS)
    );
}

// ============================================================
section("26. no arbitrary stake input");
// ============================================================

{
    const lobby = makeLobby(makeAuth("playerA"), makeWallet(OK_WALLET));

    let inputs = 0;
    let numeric = 0;

    walk(lobby.element, (n) => {
        if (n.tagName === "INPUT" || n.tagName === "SELECT") {
            inputs += 1;
        }
        if (n.type === "number" || n.type === "range") {
            numeric += 1;
        }
    });

    check(
        "26 no input or select anywhere in the lobby",
        inputs === 0 && numeric === 0,
        `inputs=${inputs} numeric=${numeric}`
    );
}

// ============================================================
section("9-13. balance comes from the server");
// ============================================================

{
    const wallet = makeWallet(OK_WALLET);
    const lobby = makeLobby(makeAuth("playerA"), wallet);

    await lobby.refreshBalance();

    check("9  wallet called exactly once", wallet.calls === 1);

    check(
        "10 displays the server-provided balance",
        lobby.balanceEl.textContent === formatUsdt(17777777),
        lobby.balanceEl.textContent
    );

    check(
        "11 balance is not locally derived",
        // 17777777 cannot be produced from stake/pot arithmetic.
        !["2 USDT", "4 USDT", "0 USDT"]
            .includes(lobby.balanceEl.textContent)
    );
}

{
    const wallet = makeWallet({
        ok: false, reason: "UNAUTHENTICATED"
    });

    const lobby = makeLobby(makeAuth("playerA"), wallet);

    await lobby.refreshBalance();

    check(
        "12 failure shows Balance unavailable",
        lobby.balanceEl.textContent === BALANCE_UNAVAILABLE
    );

    check(
        "13 failure reason not exposed anywhere in the DOM",
        !/UNAUTHENTICATED|NETWORK|MALFORMED|401/
            .test(allText(lobby.element)),
        allText(lobby.element)
    );
}

{
    // A thrown error, not just an ok:false result.
    const wallet = {
        calls: 0,
        async getMyWallet() {
            this.calls += 1;
            throw new Error("ECONNREFUSED 127.0.0.1:3000");
        }
    };

    const lobby = makeLobby(makeAuth("playerA"), wallet);

    await lobby.refreshBalance();

    check(
        "13b thrown error also collapses to unavailable",
        lobby.balanceEl.textContent === BALANCE_UNAVAILABLE &&
        !/ECONNREFUSED|127\.0\.0\.1/.test(allText(lobby.element))
    );
}

// ============================================================
section("14-15. concurrent and repeat refreshes");
// ============================================================

{
    const wallet = makeWallet(OK_WALLET, { hang: true });
    const lobby = makeLobby(makeAuth("playerA"), wallet);

    const a = lobby.refreshBalance();
    const b = lobby.refreshBalance();
    const c = lobby.refreshBalance();

    check(
        "14 concurrent calls issue ONE request",
        wallet.calls === 1,
        `calls=${wallet.calls}`
    );

    check("14b callers share the same promise", a === b && b === c);

    wallet.release();
    await a;

    check(
        "14c still one request after resolution",
        wallet.calls === 1 &&
        lobby.balanceEl.textContent === formatUsdt(17777777)
    );
}

{
    let failFirst = true;

    const wallet = makeWallet(() => {
        if (failFirst) {
            failFirst = false;
            return { ok: false, reason: "NETWORK" };
        }
        return OK_WALLET;
    });

    const lobby = makeLobby(makeAuth("playerA"), wallet);

    await lobby.refreshBalance();

    check(
        "15a first attempt failed",
        lobby.balanceEl.textContent === BALANCE_UNAVAILABLE
    );

    await lobby.refreshBalance();

    check(
        "15 a later refresh works after failure",
        wallet.calls === 2 &&
        lobby.balanceEl.textContent === formatUsdt(17777777),
        `calls=${wallet.calls} text=${lobby.balanceEl.textContent}`
    );
}

// ============================================================
section("16-17, 29. logout");
// ============================================================

{
    const auth = makeAuth("playerA");

    let logoutCallbacks = 0;
    let order = [];

    const lobby = makeLobby(auth, makeWallet(OK_WALLET), {
        onLogout: () => {
            logoutCallbacks += 1;
            order.push("callback");
        }
    });

    const origLogout = auth.logout.bind(auth);

    auth.logout = () => {
        order.push("authClient.logout");
        origLogout();
    };

    lobby.logout();

    check("16 authClient.logout() called", auth.logoutCalls === 1);

    check("17 onLogout callback fired", logoutCallbacks === 1);

    check(
        "17b logout happens BEFORE the callback",
        order.join(",") === "authClient.logout,callback",
        order.join(",")
    );

    check(
        "29 no page reload attempted",
        // location is undefined in this environment; reaching for
        // it would have thrown before this point.
        typeof location === "undefined"
    );

    check(
        "17c balance cleared on logout",
        lobby.balanceEl.textContent === BALANCE_UNAVAILABLE
    );
}

// ============================================================
section("18-21. identity and secrets");
// ============================================================

{
    const lobby = makeLobby(makeAuth("playerA"), makeWallet(OK_WALLET));

    check(
        "19 identifier rendered via textContent",
        lobby.userEl.textContent === "playerA"
    );

    const hostile = makeLobby(
        makeAuth("<img src=x onerror=alert(1)>"),
        makeWallet(OK_WALLET)
    );

    check(
        "19b markup in a username is inert text, not HTML",
        hostile.userEl.textContent ===
            "<img src=x onerror=alert(1)>" &&
        hostile.userEl.children.length === 0
    );

    for (const [label, id] of [
        ["18  null userId", null],
        ["18b empty userId", ""],
        ["18c whitespace userId", "   "],
        ["18d undefined userId", undefined],
        ["18e missing userId property", Symbol.for("omit")]
    ]) {

        const auth = id === Symbol.for("omit")
            ? { logout() {} }
            : makeAuth(id);

        const l = makeLobby(auth, makeWallet(OK_WALLET));

        check(
            `${label} → neutral fallback`,
            l.userEl.textContent === "Player",
            l.userEl.textContent
        );

    }

    const text = allText(lobby.element);

    check(
        "20 access token never appears in the DOM",
        !text.includes(TOKEN) && !text.includes("access-token")
    );

    check(
        "21 refresh token never appears in the DOM",
        !text.includes(REFRESH) && !text.includes("refresh-token")
    );
}

// ============================================================
section("22-25. reaches for nothing outside its dependencies");
// ============================================================

{
    let touched = 0;

    const trap = new Proxy({}, {
        get() { touched += 1; return () => {}; }
    });

    globalThis.__networkManager = trap;
    globalThis.__viewState = trap;
    globalThis.__io = trap;

    const auth = makeAuth("playerA");
    const wallet = makeWallet(OK_WALLET);

    const lobby = makeLobby(auth, wallet);

    await lobby.refreshBalance();
    lobby.setPlayEnabled(false);
    lobby.playButton.click();
    lobby.logout();

    check("22 NetworkManager never accessed", touched === 0);
    check("23 ViewState never accessed", touched === 0);

    check(
        "24 joinMatchmaking never called",
        typeof wallet.joinMatchmaking === "undefined" &&
        !Object.keys(auth).includes("joinMatchmaking")
    );

    check(
        "25 readyPaidMatch never called",
        !Object.keys(auth).includes("readyPaidMatch") &&
        !Object.keys(wallet).includes("readyPaidMatch")
    );

    check(
        "25b only getMyWallet used on the wallet client",
        Object.keys(wallet).filter(
            (k) => typeof wallet[k] === "function"
        ).join(",") === "getMyWallet"
    );

    delete globalThis.__networkManager;
    delete globalThis.__viewState;
    delete globalThis.__io;
}

// ============================================================
section("27-28. setPlayEnabled");
// ============================================================

{
    let playCalls = 0;
    let lastStake = null;

    const lobby = makeLobby(
        makeAuth("playerA"), makeWallet(OK_WALLET),
        {
            onPlay: (stake) => {
                playCalls += 1;
                lastStake = stake;
            }
        }
    );

    lobby.setPlayEnabled(false);

    check(
        "27 setPlayEnabled(false) keeps it disabled and unbound",
        lobby.playButton.disabled === true &&
        lobby.playButton.listenerCount("click") === 0
    );

    lobby.playButton.click();

    check("27b still no callback", playCalls === 0);

    lobby.setPlayEnabled(true);

    check(
        "28 setPlayEnabled(true) enables and binds",
        lobby.playButton.disabled === false &&
        lobby.playButton.listenerCount("click") === 1 &&
        !lobby.playButton.className.includes("--disabled")
    );

    lobby.playButton.click();

    check(
        "28b callback fires with the fixed stake only",
        playCalls === 1 && lastStake === STAKE_UNITS
    );

    // And it can be disarmed again.
    lobby.setPlayEnabled(false);
    lobby.playButton.click();

    check(
        "28c disabling removes the handler again",
        lobby.playButton.listenerCount("click") === 0 &&
        playCalls === 1
    );

    // Repeated enable must not stack handlers.
    lobby.setPlayEnabled(true);
    lobby.setPlayEnabled(true);

    check(
        "28d repeated enable does not stack handlers",
        lobby.playButton.listenerCount("click") === 1
    );
}

// ============================================================
section("29. CP175 - off the legacy overlay family");
// ============================================================
//
// The lobby used .p3d-over / .p3d-over--show / .p3d-over__card,
// declared in GameplayHUD and shared by eight other surfaces. It
// now uses the explicit primitive. The legacy family is NOT
// touched here - the other consumers still depend on it.
//
// The assertion that matters most is 29f: a migration that added
// the new classes while leaving the old declarations behind would
// satisfy everything else and reduce no coupling at all.

{
    const { readFile } = await import("node:fs/promises");

    const readSrc = (rel) => readFile(
        new URL(rel, import.meta.url), "utf8");

    const src = await readSrc("../LobbyView.js");
    const primitive = await readSrc("../overlayPrimitive.js");

    /**
     * The declaration block for a BASE rule, by brace depth.
     *
     * Depth, not indentation: a base rule is one outside any
     * @media or @supports block however it is laid out, and this
     * must not pick up the same selector from inside the mobile
     * block. Returns "" when absent - which is why 29e asserts a
     * non-empty body before anything reads it.
     */
    const ruleBody = (source, selector) => {

        const needle = selector + " {";

        let depth = 0;

        for (let i = 0; i < source.length; i += 1) {

            if (depth === 0 && source.startsWith(needle, i)) {

                let j = i - 1;

                while (j >= 0 &&
                    (source[j] === " " || source[j] === "\t")) {
                    j -= 1;
                }

                if (j < 0 || source[j] === "\n") {

                    const close = source.indexOf("}", i);

                    if (close > i) {
                        return source.slice(i + needle.length, close);
                    }

                }

            }

            if (source[i] === "{") {
                depth += 1;
            } else if (source[i] === "}") {
                depth = Math.max(0, depth - 1);
            }

        }

        return "";

    };

    // ---- 29a-c: the primitive really provides these ----
    check("29a the primitive declares .p3d-scrim",
        ruleBody(primitive, ".p3d-scrim").length > 0 &&
        /position:\s*absolute/.test(
            ruleBody(primitive, ".p3d-scrim")) &&
        /pointer-events:\s*none/.test(
            ruleBody(primitive, ".p3d-scrim")));

    check("29b and .p3d-scrim--show",
        /pointer-events:\s*auto/.test(
            ruleBody(primitive, ".p3d-scrim--show")));

    check("29c and .p3d-panel",
        ruleBody(primitive, ".p3d-panel").length > 0 &&
        /overflow-y:\s*auto/.test(
            ruleBody(primitive, ".p3d-panel")) &&
        /overflow-x:\s*hidden/.test(
            ruleBody(primitive, ".p3d-panel")));

    // ---- 29d: injection order ----
    //
    // Equal specificity means the LATER sheet wins, so the shared
    // one must go in first for the lobby to override it. No
    // !important anywhere.
    {
        const lobby = makeLobby(
            makeAuth("playerA"), makeWallet(OK_WALLET));

        const ids = lobby.doc.head.children.map((n) => n.id);

        const shared = ids.indexOf("p3d-overlay-primitive");
        const own = ids.indexOf("pool3d-lobby-style");

        check("29d the primitive is injected BEFORE this sheet",
            shared > -1 && own > -1 && shared < own,
            JSON.stringify(ids));

        // ---- 29d2 READS CSS, NOT PROSE ----
        //
        // This tested the whole JS source and failed against its
        // own commentary: the note beside ensureOverlayStyles
        // says "No !important", so the scan found the sentence
        // describing the property rather than a declaration
        // breaking it. Exactly the mistake CP170.1 fixed in
        // MobileSafetyTest's E2.
        //
        // The claim is unchanged and the scope is now correct:
        // the CSS literal only, comments stripped. That is
        // STRONGER than the two rule bodies 29f inspects - it
        // covers every rule in the sheet, including the mobile
        // block, so an !important anywhere still fails.
        const cssLiteral = (source) => {

            const open = source.indexOf("const CSS = `");

            if (open === -1) {
                return "";
            }

            const from = open + "const CSS = `".length;
            const close = source.indexOf("`", from);

            return close === -1 ? "" : source.slice(from, close);

        };

        const declarations = cssLiteral(src)
            .replace(/\/\*[\s\S]*?\*\//g, "");

        check("29d2a the stylesheet was extracted and stripped",
            declarations.length > 0 &&
            declarations.includes(".p3d-lobby__card") &&
            !declarations.includes("CP175"),
            "29d2 is vacuous unless this holds");

        check("29d2 and no !important was needed",
            !/!important/.test(declarations),
            declarations.replace(/\s+/g, " ").slice(0, 120));
    }

    // ---- 29e-f: the old declarations are GONE from here ----
    const scrimRule = ruleBody(src, ".p3d-lobby");
    const cardRule = ruleBody(src, ".p3d-lobby__card");

    check("29e both lobby rules were found - 29f is not vacuous",
        scrimRule.length > 0 && cardRule.length > 0,
        `${scrimRule.length} / ${cardRule.length}`);

    for (const prop of [
        "position", "inset", "display", "place-items",
        "pointer-events"
    ]) {

        check(`29f .p3d-lobby does not redeclare ${prop}`,
            !new RegExp(`(^|;|\\s)${prop}\\s*:`).test(scrimRule),
            scrimRule.replace(/\s+/g, " "));

    }

    for (const prop of [
        "overflow-x", "overflow-y", "border", "box-shadow"
    ]) {

        check(`29f2 .p3d-lobby__card does not redeclare ${prop}`,
            !new RegExp(`(^|;|\\s)${prop}\\s*:`).test(cardRule),
            cardRule.replace(/\s+/g, " "));

    }

    check("29g the legacy family is gone from this stylesheet's "
        + "own selectors",
        !/^\s*\.p3d-lobby \.p3d-over__card \{/m.test(src) &&
        !/^\s*\.p3d-over[ .{]/m.test(src),
        "the lobby must no longer style itself through .p3d-over");

    // ---- 29h: what the legacy base used to supply ----
    //
    // The primitive is narrower than .p3d-over was, so these four
    // had to be written out or they would have vanished silently.
    check("29h the lobby now declares its own backdrop and timing",
        /background:\s*rgba\(6, 8, 10, 0\.55\)/.test(scrimRule) &&
        /transition:\s*opacity 280ms ease/.test(scrimRule),
        scrimRule.replace(/\s+/g, " "));

    check("29h2 and its own card background and radius",
        /background:\s*rgba\(20, 15, 12, 0\.94\)/.test(cardRule) &&
        /border-radius:\s*14px/.test(cardRule),
        cardRule.replace(/\s+/g, " "));

    check("29i its own size and alignment are unchanged",
        /width:\s*min\(1100px, 96vw\)/.test(cardRule) &&
        /max-width:\s*96vw/.test(cardRule) &&
        /max-height:\s*92vh/.test(cardRule) &&
        /padding:\s*clamp\(14px, 2vw, 26px\)/.test(cardRule) &&
        /text-align:\s*left/.test(cardRule),
        cardRule.replace(/\s+/g, " "));

    // ---- 29j: CP170 mobile safety, re-pointed not removed ----
    check("29j the mobile card rule still caps the viewport",
        /\.p3d-lobby__card \{[\s\S]{0,300}max-height: 100vh/
            .test(src));

    check("29j2 with the dvh override on the SAME selector",
        /@supports \(max-height: 100dvh\) \{\s*\.p3d-lobby__card \{ max-height: 100dvh; \}/
            .test(src));

    check("29j3 the safe-area padding survived",
        /padding-bottom: calc\(12px \+ env\(safe-area-inset-bottom\)\)/
            .test(src));

    check("29j4 and the 44px touch floors did too",
        (src.match(/min-height: 44px/g) || []).length >= 3,
        String((src.match(/min-height: 44px/g) || []).length));
}

// ============================================================
section("30. nothing is logged");
// ============================================================

{
    const captured = [];

    const cap = (...a) => captured.push(a.join(" "));

    console.log = cap;
    console.warn = cap;
    console.error = cap;

    try {

        const lobby = makeLobby(makeAuth("playerA"), makeWallet(OK_WALLET));

        await lobby.refreshBalance();
        lobby.setPlayEnabled(true);
        lobby.setPlayEnabled(false);
        lobby.logout();

        const bad = makeLobby(makeAuth("playerA"), {
            async getMyWallet() {
                throw new Error("boom " + TOKEN);
            }
        });

        await bad.refreshBalance();

    } finally {
        console.log = real.log;
        console.warn = real.warn;
        console.error = real.error;
    }

    const all = captured.join("\n");

    check(
        "30 no credentials logged",
        !all.includes(TOKEN) && !all.includes(REFRESH),
        all.slice(0, 120)
    );

    check(
        "30b nothing logged at all",
        captured.length === 0,
        `entries=${captured.length}`
    );
}

real.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
