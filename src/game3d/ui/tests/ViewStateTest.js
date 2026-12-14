// ============================================================
// VIEW STATE TEST
// ============================================================
//
// ViewState controls DOM overlay visibility and nothing else.
// The assertions that matter most are the negative ones: that
// switching views does not detach elements, and that the module
// never reaches for a canvas, a socket or an auth token.
//
// Run: node src/game3d/ui/tests/ViewStateTest.js

import ViewState, { VIEW, isView }
    from "../ViewState.js";

let passed = 0;
let failed = 0;

const quiet = { log: console.log, warn: console.warn };

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        quiet.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        quiet.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    quiet.log(`\n  -- ${t} --`);
}

function hush(fn) {
    console.warn = () => {};
    try {
        return fn();
    } finally {
        console.warn = quiet.warn;
    }
}

/**
 * Minimal element stand-in. Tracks whether anything ever tried to
 * detach it, which is how test 6 catches destruction rather than
 * inferring it from visibility.
 */
function fakeElement(id) {
    return {
        id,
        style: { display: "" },
        removed: 0,
        childCount: 1,
        remove() { this.removed += 1; },
        appendChild() { this.childCount += 1; }
    };
}

function makeAll() {

    const els = {
        LOGIN: fakeElement("login"),
        LOBBY: fakeElement("lobby"),
        MATCH: fakeElement("match"),
        RESULT: fakeElement("result")
    };

    const vs = new ViewState();

    for (const name of Object.keys(els)) {
        vs.register(name, els[name]);
    }

    return { vs, els };
}

const visibleCount = (els) =>
    Object.values(els)
        .filter((e) => e.style.display !== "none")
        .length;

quiet.log("\nVIEW STATE\n");

// ============================================================
section("7. deterministic initial state");
// ============================================================

{
    const { vs, els } = makeAll();

    check(
        "7a nothing is current before show()",
        vs.getCurrentView() === null
    );

    check(
        "7b registering does not reveal a view",
        visibleCount(els) === 0,
        `visible=${visibleCount(els)}`
    );

    check(
        "7c registration order cannot change what is shown",
        vs.isVisible(VIEW.LOGIN) === false &&
        vs.isVisible(VIEW.RESULT) === false
    );
}

// ============================================================
section("1-5. each view can be shown, exactly one at a time");
// ============================================================

{
    const { vs, els } = makeAll();

    for (const name of [
        VIEW.LOGIN, VIEW.LOBBY, VIEW.MATCH, VIEW.RESULT
    ]) {

        const ok = vs.show(name);

        check(
            `1-4 ${name} can be shown`,
            ok === true &&
            vs.getCurrentView() === name &&
            vs.isVisible(name) === true
        );

        check(
            `5  only ${name} is visible`,
            visibleCount(els) === 1,
            `visible=${visibleCount(els)}`
        );

    }

    // Round trip back to the start.
    vs.show(VIEW.LOGIN);

    check(
        "5b returning to LOGIN hides RESULT again",
        vs.isVisible(VIEW.LOGIN) === true &&
        vs.isVisible(VIEW.RESULT) === false &&
        visibleCount(els) === 1
    );
}

// ============================================================
section("6. switching never destroys DOM");
// ============================================================

{
    const { vs, els } = makeAll();

    // A view carrying state - a typed password, a scroll
    // position, an attached listener - must survive.
    els.LOGIN.childCount = 5;

    for (let i = 0; i < 10; i += 1) {
        vs.show(VIEW.LOGIN);
        vs.show(VIEW.LOBBY);
        vs.show(VIEW.MATCH);
        vs.show(VIEW.RESULT);
    }

    const removals = Object.values(els)
        .reduce((n, e) => n + e.removed, 0);

    check(
        "6a no element was ever removed",
        removals === 0,
        `removals=${removals}`
    );

    check(
        "6b element contents survived 40 switches",
        els.LOGIN.childCount === 5
    );

    check(
        "6c hidden views are display:none, not detached",
        els.LOGIN.style.display === "none" &&
        typeof els.LOGIN.remove === "function"
    );
}

// ============================================================
section("8. unknown / unregistered views are safe");
// ============================================================

{
    const { vs, els } = makeAll();

    vs.show(VIEW.LOBBY);

    for (const bad of [
        "SETTINGS", "", null, undefined, 42, "lobby", "__proto__"
    ]) {

        const ok = hush(() => vs.show(bad));

        check(
            `8  show(${JSON.stringify(bad)}) refused`,
            ok === false
        );

    }

    check(
        "8a current view unchanged after every bad call",
        vs.getCurrentView() === VIEW.LOBBY &&
        vs.isVisible(VIEW.LOBBY) === true,
        `current=${vs.getCurrentView()}`
    );

    check(
        "8b screen never went blank",
        visibleCount(els) === 1
    );

    // Registered-but-unknown, and known-but-unregistered.
    const partial = new ViewState();

    // RE-BASELINED 2026-12-15 (Settings, section 2 + 9):
    // SETTINGS is a real view now, so the unknown-name
    // example is a name that is still not a view.
    check(
        "8c register() refuses an unknown name",
        hush(() => partial.register("PREFERENCES", fakeElement("x")))
            === false
    );

    check(
        "8d register() refuses a missing element",
        hush(() => partial.register(VIEW.LOGIN, null)) === false
    );

    check(
        "8e show() of a known but unregistered view refused",
        hush(() => partial.show(VIEW.MATCH)) === false &&
        partial.getCurrentView() === null
    );

    check(
        "8f isView() guards the vocabulary",
        isView("LOGIN") === true &&
        isView("SETTINGS") === true &&
        isView("PREFERENCES") === false &&
        isView("toString") === false
    );
}

// ============================================================
section("9. touches nothing outside the DOM elements");
// ============================================================

{
    // Any access to these would be out of scope for this module.
    let canvasTouched = 0;
    let socketTouched = 0;
    let authTouched = 0;

    const canvas = new Proxy({}, {
        get() { canvasTouched += 1; return () => {}; }
    });

    const socket = new Proxy({}, {
        get() { socketTouched += 1; return () => {}; }
    });

    const auth = new Proxy({}, {
        get() { authTouched += 1; return () => {}; }
    });

    globalThis.__canvas = canvas;
    globalThis.__socket = socket;
    globalThis.__auth = auth;

    const { vs } = makeAll();

    vs.show(VIEW.LOGIN);
    vs.show(VIEW.MATCH);
    vs.hideAll();
    vs.show(VIEW.LOBBY);

    check(
        "9a never touched a canvas",
        canvasTouched === 0
    );

    check(
        "9b never touched a socket",
        socketTouched === 0
    );

    check(
        "9c never touched auth state",
        authTouched === 0
    );

    check(
        "9d no document/window dependency",
        // Ran to completion with neither defined in this file's
        // environment.
        typeof document === "undefined" &&
        typeof window === "undefined"
    );

    delete globalThis.__canvas;
    delete globalThis.__socket;
    delete globalThis.__auth;
}

// ============================================================
section("hideAll");
// ============================================================

{
    const { vs, els } = makeAll();

    vs.show(VIEW.MATCH);
    vs.hideAll();

    check(
        "H1 hideAll clears the current view",
        vs.getCurrentView() === null && visibleCount(els) === 0
    );

    check(
        "H2 a view can still be shown afterwards",
        vs.show(VIEW.RESULT) === true &&
        visibleCount(els) === 1
    );
}

quiet.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
