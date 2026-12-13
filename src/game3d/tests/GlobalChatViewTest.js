// ============================================================
// GLOBAL CHAT VIEW (2026-12-12, Phase 1)
// ============================================================
//
// The view is DOM-built, but the two rules a player feels
// most are pure, so they are tested here without a browser:
//
//   A  shouldAutoScroll: a new message pulls the list to the
//      bottom only when the player is already at (or near)
//      the bottom. Reading older messages is never
//      interrupted by a new arrival.
//   B  escapeHtml: message text is never parsed as HTML.
//   C  the module still exports the view itself, and the
//      view builds without a document.
//   D  the pinned strip (Worker D): it shows the latest LIVE
//      challenge line, else the latest system line, else a
//      pointer at the board - never a "coming soon" promise.
//      Challenge lines also render in the list with their own
//      class.
//
// Run: node src/game3d/tests/GlobalChatViewTest.js

import GlobalChatView, {
    shouldAutoScroll,
    escapeHtml
} from "../ui/GlobalChatView.js";
import { makeDocument } from "../ui/tests/ProgressionUiTestSupport.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

console.log("\nGLOBAL CHAT VIEW\n");

// ---- A: auto-scroll ----

section("A auto-scroll");

{
    // At the very bottom: 1000 - 900 - 100 = 0.
    check("A1 at the bottom, scroll",
        shouldAutoScroll({
            scrollTop: 900, clientHeight: 100, scrollHeight: 1000
        }) === true);
    // 20px above the bottom: inside the 48px near zone.
    check("A2 20px above the bottom, scroll",
        shouldAutoScroll({
            scrollTop: 880, clientHeight: 100, scrollHeight: 1000
        }) === true);
    // Exactly at the 48px edge: still near.
    check("A3 exactly 48px above the bottom, scroll",
        shouldAutoScroll({
            scrollTop: 852, clientHeight: 100, scrollHeight: 1000
        }) === true);
    // 49px above the bottom: outside the near zone.
    check("A4 49px above the bottom, do not scroll",
        shouldAutoScroll({
            scrollTop: 851, clientHeight: 100, scrollHeight: 1000
        }) === false);
    // At the top, reading history: never scroll.
    check("A5 at the top, do not scroll",
        shouldAutoScroll({
            scrollTop: 0, clientHeight: 100, scrollHeight: 1000
        }) === false);
    // A short list with nothing to scroll: scroll (a no-op).
    check("A6 nothing to scroll, scroll",
        shouldAutoScroll({
            scrollTop: 0, clientHeight: 500, scrollHeight: 400
        }) === true);
    // A tighter near zone is honoured when asked for.
    check("A7 custom near zone of 10px",
        shouldAutoScroll({
            scrollTop: 880, clientHeight: 100, scrollHeight: 1000
        }, 10) === false);
}

// ---- B: escaping ----

section("B escaping");

{
    check("B1 angle brackets escaped",
        escapeHtml("<script>alert(1)</script>") ===
        "&lt;script&gt;alert(1)&lt;/script&gt;");
    check("B2 ampersand escaped first",
        escapeHtml("fish & chips") === "fish &amp; chips");
    check("B3 quotes escaped",
        escapeHtml('say "hi"') === "say &quot;hi&quot;");
    check("B4 plain text untouched",
        escapeHtml("Good luck everyone!") === "Good luck everyone!");
    check("B5 a URL is text, not a link",
        escapeHtml("see https://example.com") ===
        "see https://example.com");
}

// ---- C: the module ----

section("C module");

{
    check("C1 the view class is exported",
        typeof GlobalChatView === "function");
    check("C2 a view builds without a document",
        (() => {
            const view = new GlobalChatView({ document: null });
            return view.element === null && view.messages.length === 0;
        })());
}

// ---- D: the pinned strip shows live challenge lines ----

section("D pinned strip");

{
    const challenge = {
        id: "m1",
        username: "Alice",
        body: "Alice threw a 1 USDT 1v1 Duel challenge — join it from the CHALLENGES board.",
        kind: "challenge",
        createdAt: new Date().toISOString()
    };
    const system = {
        id: "m0",
        username: null,
        body: "Slow mode is on.",
        kind: "system",
        createdAt: new Date().toISOString()
    };

    const view = new GlobalChatView({ document: makeDocument() });

    check("D1 with no messages the strip points at the board",
        view.stripEl.textContent.includes("CHALLENGES board") &&
        !/coming soon/i.test(view.stripEl.textContent),
        view.stripEl.textContent);

    view.messages = [system];
    view._renderStrip();
    check("D2 a system line shows when no challenge exists",
        view.stripEl.textContent === "Slow mode is on." &&
        /p3d-chat__strip--system/.test(view.stripEl.className));

    view.messages = [system, challenge];
    view._renderStrip();
    check("D3 the latest challenge line wins over a system line",
        view.stripEl.textContent === challenge.body &&
        /p3d-chat__strip--challenge/.test(view.stripEl.className));

    const node = view._messageNode(challenge);
    check("D4 a challenge line renders with its own class",
        /p3d-chat__msg--challenge/.test(node.className) &&
        node.children[0].textContent.includes("Alice") &&
        node.children[1].textContent.includes("1 USDT 1v1 Duel"));

    view.messages = [system];
    view._renderStrip();
    view._appendMessage(challenge);
    check("D5 a live challenge arrival updates the strip",
        view.stripEl.textContent === challenge.body);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
