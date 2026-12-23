// ============================================================
// FEEDBACK SAFETY GUARD
// ============================================================
//
// CP167. CP166 audited seventeen player-facing surfaces by hand
// and found no leak. Hand-verification does not survive the next
// edit, so this is that audit written down as something that
// runs.
//
// ---- THE PROPERTY ----
//
//     untrusted input -> lookup -> known copy OR safe fallback
//                              -> never the input itself
//
// ---- WHAT THIS SUITE FOUND ----
//
// Writing it turned up a real defect, which is why CP167 changed
// production code after CP166 deliberately changed none.
//
// Every one of these maps is `Object.freeze({...})`, and every
// call site read `MAP[key] || FALLBACK`. Object.freeze does not
// detach Object.prototype, so `MAP.toString`, `.constructor`,
// `.valueOf`, `.hasOwnProperty` and `.__proto__` are all TRUTHY -
// and the fallback could never fire for them.
//
//   Feedback.show("toString") took the first branch with
//   entry = Object.prototype.toString, rendering the string
//   "undefined" under the class p3d-feedback--undefined while
//   currentKey() reported "toString".
//
// Five sites carried it: Feedback.show, LobbyView.showFeedback,
// TournamentJoinDialog's error render, TournamentDetailView's
// REFUSAL_TEXT and HudModel's FOUL_LABEL. All five now guard with
// hasOwnProperty.call, matching AppShell.searchFailureKey which
// already did.
//
// Run: node src/game3d/ui/tests/FeedbackSafetyGuardTest.js

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

import { makeDocument as baseDocument }
    from "./ProgressionUiTestSupport.js";

import Feedback, { FEEDBACK } from "../Feedback.js";
import LobbyView from "../LobbyView.js";
import { JOIN_ERROR_TEXT } from "../TournamentJoinDialog.js";
import TournamentDetailView, { isCodeShaped as detailCodeShaped }
    from "../TournamentDetailView.js";
import { isCodeShaped as lobbyCodeShaped }
    from "../TournamentLobbyView.js";
import { FOUL_LABEL } from "../HudModel.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

// tests -> ui -> game3d -> src -> repo root. Four, not three.
const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..", "..", "..", "..");

// ------------------------------------------------------------
// Hostile inputs
// ------------------------------------------------------------
//
// Split in two because they prove different things. LEAKS must
// never be RENDERED. INHERITED must never be TREATED AS KNOWN -
// they are short, harmless-looking strings whose danger is that
// Object.prototype already answers to them.

const LEAKS = Object.freeze([
    "SELECT * FROM users WHERE id='SECRET_USER'",
    "duplicate key value violates unique constraint "
        + "\"wallet_transactions_provider_external_id_key\"",
    "Error: internal failure at "
        + "server/services/MatchService.js:322:19",
    "D:\\Projects\\8ball-web\\server\\services\\"
        + "MatchService.js:322",
    "09ffc370-3f04-404f-9f59-c239e2d4ef5c",
    "Locked balance 999999 is less than escrow amount 888888 "
        + "for user SECRET_USER"
]);

const INHERITED = Object.freeze([
    "toString",
    "constructor",
    "__proto__",
    "valueOf",
    "hasOwnProperty"
]);

const HOSTILE = Object.freeze([...LEAKS, ...INHERITED]);

/** Fragments that must never reach a player, whole or in part. */
const FRAGMENTS = Object.freeze([
    "SELECT", "FROM users", "SECRET_USER",
    "duplicate key", "unique constraint",
    "wallet_transactions",
    "MatchService.js", ":322", "D:\\Projects",
    "09ffc370", "999999", "888888",
    "[native code]", "function Object"
]);

function leaksIn(text) {

    const s = String(text === undefined ? "" : text);

    return FRAGMENTS.filter((f) => s.includes(f));

}

/**
 * The shared harness has no classList or setAttribute, because
 * the views it was written for use neither. Feedback uses both,
 * so they are added here rather than in the shared file - nothing
 * else depends on them and widening the shared fake would change
 * what six other suites are testing against.
 */
function makeDocument() {

    const doc = baseDocument();
    const create = doc.createElement.bind(doc);

    doc.createElement = (tag) => {

        const node = create(tag);
        // Step357b: real DOMTokenList semantics - toggle
        // (HomeView paintZero uses it; a real browser has
        // it, this fake lacked it and crashed LobbyView
        // construction) backed by className so contains()
        // agrees with classes set as a string.
        const read = () => new Set(
            String(node.className || "").split(/\s+/)
                .filter(Boolean));
        const write = (set) => {
            node.className = [...set].join(" ");
        };
        node.classList = {
            add: (...c) => { const s = read();
                c.forEach((x) => s.add(x)); write(s); },
            remove: (...c) => { const s = read();
                c.forEach((x) => s.delete(x)); write(s); },
            contains: (c) => read().has(c),
            toggle: (c, force) => { const s = read();
                const on = force === undefined
                    ? !s.has(c) : Boolean(force);
                if (on) s.add(c); else s.delete(c);
                write(s); return on; }
        };

        node.attrs = {};
        node.setAttribute = (k, v) => { node.attrs[k] = String(v); };
        node.getAttribute = (k) =>
            Object.prototype.hasOwnProperty.call(node.attrs, k)
                ? node.attrs[k]
                : null;

        return node;

    };

    return doc;

}

const makeLobby = () => new LobbyView({
    authClient: { userId: "u1", accessToken: "t", logout() {} },
    walletClient: { async getMyWallet() { return { ok: false }; } },
    document: makeDocument()
});

console.log("\nFEEDBACK SAFETY GUARD\n");

// ============================================================
section("A. the shape predicate");
// ============================================================

for (const code of [
    "TOURNAMENT_FULL", "REQUEST_FAILED", "TIMEOUT", "NETWORK",
    "INSUFFICIENT_FUNDS", "A", "NOT_FOUND"
]) {

    check(`A1 a real code is code-shaped: ${code}`,
        lobbyCodeShaped(code) === true);

}

for (const hostile of HOSTILE) {

    check(`A2 hostile input is NOT code-shaped: `
        + `"${hostile.slice(0, 24)}"`,
        lobbyCodeShaped(hostile) === false,
        hostile);

}

check("A3 non-strings are not code-shaped",
    [null, undefined, 7, {}, [], true]
        .every((v) => lobbyCodeShaped(v) === false));

check("A4 an over-long code is refused - the bound is real",
    lobbyCodeShaped("A".repeat(41)) === false &&
    lobbyCodeShaped("A".repeat(40)) === true);

check("A5 the two copies agree - a drifted twin is a silent hole",
    HOSTILE.concat(["TOURNAMENT_FULL", "X_1"])
        .every((v) => lobbyCodeShaped(v) === detailCodeShaped(v)));

// ============================================================
section("B. Feedback.show - the real class, the real render");
// ============================================================

// ---- B0: TWO RETURN CONTRACTS, NOT ONE ----
//
// This compared show()'s return value against the catalogue TEXT
// and failed, while the render beside it was correct all along.
//
// Feedback.show() returns the resolved KEY - Feedback.js:328,
// "@returns {string} the key actually shown". LobbyView's
// showFeedback() returns the rendered TEXT. Two different
// contracts on two similarly-named methods, and C0 below uses the
// other one, which is why only this assertion was wrong.
//
// Split into three so a future mix-up names which half broke
// instead of collapsing into one opaque false.
{
    const fb = new Feedback({ document: makeDocument() });

    const returned = fb.show("RECONNECTING");

    check("B0 show() returns the resolved KEY",
        returned === "RECONNECTING", String(returned));

    check("B0b and the element renders the catalogue TEXT",
        fb.textEl.textContent === FEEDBACK.RECONNECTING.text,
        String(fb.textEl.textContent));

    check("B0c and currentKey() agrees with the return value",
        fb.currentKey() === "RECONNECTING" &&
        fb.currentKey() === returned,
        String(fb.currentKey()));

    check("B0d the two contracts are genuinely different - a "
        + "mix-up is possible, so B0/B0b are both needed",
        returned !== FEEDBACK.RECONNECTING.text,
        "if these were equal this split would be pointless");
}

// ---- B1: THE DEFECT THIS SUITE FOUND ----
for (const hostile of HOSTILE) {

    const fb = new Feedback({ document: makeDocument() });

    const returned = fb.show(hostile);

    check(`B1 show("${hostile.slice(0, 22)}") resolves to `
        + "SERVER_ERROR",
        returned === "SERVER_ERROR" &&
        fb.currentKey() === "SERVER_ERROR",
        `returned ${returned}, key ${fb.currentKey()}`);

    check(`B1b and renders the generic copy, not "undefined"`,
        fb.textEl.textContent === FEEDBACK.SERVER_ERROR.text,
        String(fb.textEl.textContent));

    check(`B1c with a real tone, not p3d-feedback--undefined`,
        fb.el.classList.contains("p3d-feedback--error") &&
        !fb.el.classList.contains("p3d-feedback--undefined"),
        fb.el.className);

    check(`B1d and leaks nothing`,
        leaksIn(fb.textEl.textContent).length === 0,
        JSON.stringify(leaksIn(fb.textEl.textContent)));

}

// ============================================================
section("C. LobbyView.showFeedback - the real view");
// ============================================================

{
    const lobby = makeLobby();

    check("C0 a KNOWN key still renders its copy and tone",
        lobby.showFeedback("ROOM_UNAVAILABLE") ===
            FEEDBACK.ROOM_UNAVAILABLE.text &&
        lobby.feedbackTone() === "warn",
        lobby.statusEl.textContent);
}

for (const hostile of HOSTILE) {

    const lobby = makeLobby();

    const rendered = lobby.showFeedback(hostile);

    check(`C1 showFeedback("${hostile.slice(0, 22)}") is generic`,
        rendered === FEEDBACK.SERVER_ERROR.text &&
        lobby.statusEl.textContent === FEEDBACK.SERVER_ERROR.text,
        String(rendered));

    check(`C1b tone is error, not undefined`,
        lobby.feedbackTone() === "error",
        lobby.statusEl.className);

    check(`C1c nothing leaked`,
        leaksIn(lobby.statusEl.textContent).length === 0,
        JSON.stringify(leaksIn(lobby.statusEl.textContent)));

}

// ---- C2: THE CP163/CP164 CONTRACT IS UNCHANGED ----
{
    const lobby = makeLobby();

    lobby.showFeedback(LEAKS[0]);

    check("C2 the status element is still .p3d-lobby__status",
        String(lobby.statusEl.className)
            .split(/\s+/).includes("p3d-lobby__status"),
        lobby.statusEl.className);

    const found = [];

    (function walk(n) {
        if (String(n.className).split(/\s+/)
            .includes("p3d-feedback")) {
            found.push(n);
        }
        for (const c of n.children || []) { walk(c); }
    })(lobby.element);

    check("C2b and no second feedback widget was created",
        found.length === 0, String(found.length));
}

// ============================================================
section("D. the frozen lookups reject inherited names");
// ============================================================
//
// The guard every call site now uses, asserted against the REAL
// exported maps. If Object.freeze ever did detach the prototype,
// D1 would go vacuous - D0 is what proves it does not.

const MAPS = [
    ["FEEDBACK", FEEDBACK, "SERVER_ERROR"],
    ["JOIN_ERROR_TEXT", JOIN_ERROR_TEXT, "TOURNAMENT_FULL"],
    ["REFUSAL_TEXT", TournamentDetailView.REFUSAL_TEXT,
        "ELIMINATED"],
    ["FOUL_LABEL", FOUL_LABEL, "SCRATCH"]
];

for (const [name, map] of MAPS) {

    check(`D0 ${name} DOES inherit from Object.prototype - the `
        + "hazard is real, not theoretical",
        INHERITED.every((k) => Boolean(map[k])),
        "if this fails the bracket lookup was already safe");

}

for (const [name, map, realKey] of MAPS) {

    check(`D1 ${name} owns none of the inherited names`,
        INHERITED.every((k) =>
            !Object.prototype.hasOwnProperty.call(map, k)),
        name);

    check(`D1b while still owning its real keys (${realKey})`,
        Object.prototype.hasOwnProperty.call(map, realKey) &&
        Boolean(map[realKey]),
        name);

    check(`D1c and none of the LEAK strings`,
        LEAKS.every((k) =>
            !Object.prototype.hasOwnProperty.call(map, k)),
        name);

}

// ============================================================
section("E. every guarded site actually uses the guard");
// ============================================================
//
// Supplementary to B and C, and the ONLY coverage of the two
// sites whose render path this suite does not drive:
// TournamentJoinDialog's error element and HudModel's foulLabel.
// Both are reported as a gap rather than claimed as covered.

{
    const read = (rel) =>
        fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");

    const GUARDED = [
        ["Feedback.show", "src/game3d/ui/Feedback.js",
            /hasOwnProperty\.call\(FEEDBACK, key\)/],
        ["LobbyView.showFeedback", "src/game3d/ui/LobbyView.js",
            /hasOwnProperty\.call\(FEEDBACK, key\)/],
        ["JOIN_ERROR_TEXT render",
            "src/game3d/ui/TournamentJoinDialog.js",
            /hasOwnProperty\.call\(\s*JOIN_ERROR_TEXT/],
        ["REFUSAL_TEXT lookup",
            "src/game3d/ui/TournamentDetailView.js",
            /hasOwnProperty\.call\(\s*TournamentDetailView\.REFUSAL_TEXT/],
        ["FOUL_LABEL lookup", "src/game3d/ui/HudModel.js",
            /hasOwnProperty\.call\(\s*FOUL_LABEL/]
    ];

    for (const [label, file, pattern] of GUARDED) {

        check(`E1 ${label} guards with hasOwnProperty`,
            pattern.test(read(file)), file);

    }

    // ---- E2 NOW READS CODE, NOT PROSE ----
    //
    // This scanned raw source, and the ONLY match in the whole
    // repository was the comment in Feedback.show explaining the
    // defect - a sentence containing the very pattern it warns
    // about. The executable lookup beside it has been guarded
    // since CP167.
    //
    // Stripping first is the repository's existing answer to
    // exactly this: WithdrawalCancelTest has strip(),
    // ReconciliationWiringTest has executable(), and
    // WithdrawalServiceTest section K carries its own copy. Same
    // three steps here - block comments, then line comments, with
    // the (^|[^:]) guard so a "https://" inside a string is not
    // mistaken for the start of one.
    const strip = (source) => source
        .replace(/\/\*[\s\S]*?\*\//g, "\n")
        .split("\n")
        .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
        .join("\n");

    const BARE = /FEEDBACK\[key\]\s*\|\|/;

    const feedbackRaw = read("src/game3d/ui/Feedback.js");
    const lobbyRaw = read("src/game3d/ui/LobbyView.js");

    const feedbackCode = strip(feedbackRaw);
    const lobbyCode = strip(lobbyRaw);

    check("E2 no bare FEEDBACK[key] fallback remains in "
        + "EXECUTABLE code",
        !BARE.test(feedbackCode) && !BARE.test(lobbyCode),
        BARE.test(feedbackCode) ? "Feedback.js" : "LobbyView.js");

    // ---- E2a: THE STRIPPER DID REAL WORK ----
    //
    // If strip() ever returned its input unchanged, E2 would
    // silently go back to scanning prose and start failing again
    // for the wrong reason - or, worse, keep passing while a real
    // bare lookup hid behind a comment-stripping bug.
    check("E2a the stripper actually removed commentary",
        feedbackCode.length < feedbackRaw.length &&
        lobbyCode.length < lobbyRaw.length,
        `${feedbackRaw.length}->${feedbackCode.length}, ` +
        `${lobbyRaw.length}->${lobbyCode.length}`);

    // Deliberately NOT asserted here: that the raw source still
    // matches. That would pin the test to the wording of a
    // production COMMENT, and a test coupled to prose is the
    // exact mistake this fix exists to undo. E2a proves the
    // stripper ran; E3/E3b prove it strips the right thing.

    check("E3 the scan is not vacuous - it would catch the old "
        + "form in real code",
        BARE.test(strip(
            "const entry = FEEDBACK[key] || FEEDBACK.SERVER_ERROR;"
        )),
        "E2 proves nothing");

    check("E3b and the stripper does not hide a real lookup "
        + "sitting after a comment on the same line",
        BARE.test(strip(
            "const entry = FEEDBACK[key] || FALLBACK; // note"
        )),
        "stripping removed executable code, not just commentary");

    check("E4 the interpolating fallbacks are shape-gated",
        /isCodeShaped\(reason\)/.test(
            read("src/game3d/ui/TournamentLobbyView.js")) &&
        /isCodeShaped\(this\.error\)/.test(
            read("src/game3d/ui/TournamentDetailView.js")));
}

// ============================================================
section("F. cross-surface invariant");
// ============================================================
//
// Every rendered output collected above, from the surfaces this
// suite actually drives, against every fragment.

{
    const rendered = [];

    for (const hostile of HOSTILE) {

        const fb = new Feedback({ document: makeDocument() });
        fb.show(hostile);
        rendered.push(fb.textEl.textContent);

        const lobby = makeLobby();
        rendered.push(lobby.showFeedback(hostile));

        rendered.push(lobbyCodeShaped(hostile)
            ? `Could not enter (${hostile}).`
            : "Could not enter that tournament.");

    }

    const dirty = rendered.filter((t) => leaksIn(t).length > 0);

    check("F1 not one rendered string contains a fragment",
        dirty.length === 0,
        JSON.stringify(dirty.slice(0, 3)));

    check("F2 the detector bites - a raw leak WOULD be caught",
        leaksIn("SELECT * FROM users WHERE id='SECRET_USER'")
            .length > 0 &&
        leaksIn("function Object() { [native code] }").length > 0,
        "F1 is vacuous");

    check("F3 and every surface produced something to inspect",
        rendered.length === HOSTILE.length * 3 &&
        rendered.every((t) => typeof t === "string" && t.length > 0),
        String(rendered.length));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
