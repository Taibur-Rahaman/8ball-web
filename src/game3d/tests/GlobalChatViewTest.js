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
//   I  own messages (Step 184): no Report/Block on the
//      signed-in player's own messages (case-insensitive),
//      both kept on other players' and while identity is
//      unknown; unblock restores messages via a refetch.
//
// Run: node src/game3d/tests/GlobalChatViewTest.js

import GlobalChatView, {
    shouldAutoScroll,
    escapeHtml,
    isWinningCardMessage,
    isOwnChatMessage
} from "../ui/GlobalChatView.js";
import { makeDocument, findByClass } from "../ui/tests/ProgressionUiTestSupport.js";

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
    check("D4 a challenge line renders as a challenge card",
        /p3d-chat__msg--challenge/.test(node.className) &&
        findByClass(node, "p3d-chat__challenge-body")[0]
            .textContent.includes("1 USDT 1v1 Duel") &&
        findByClass(node, "p3d-chat__challenge-kick")[0]
            .textContent === "Open challenge");

    view.messages = [system];
    view._renderStrip();
    view._appendMessage(challenge);
    check("D5 a live challenge arrival updates the strip",
        view.stripEl.textContent === challenge.body);
}

// ---- E: report / block / hidden (2026-12-13, plan P5) ----

section("E report / block / hidden");

{
    const calls = [];
    const fakeClient = {
        async getHistory() {
            return { ok: true, messages: [], slowMode: false };
        },
        async reportMessage(messageId) {
            calls.push({ method: "reportMessage", messageId });
            return { ok: true, reportCount: 3, hidden: true };
        },
        async blockUser(username) {
            calls.push({ method: "blockUser", username });
            return { ok: true, blocked: true, username };
        },
        async unblockUser(username) {
            calls.push({ method: "unblockUser", username });
            return { ok: true, blocked: false, username };
        },
        async listBlocks() {
            calls.push({ method: "listBlocks" });
            return {
                ok: true,
                blocks: [{ username: "Alice",
                    blockedAt: new Date().toISOString() }]
            };
        }
    };

    const message = {
        id: "m1",
        username: "Alice",
        body: "hello there",
        kind: "message",
        createdAt: new Date().toISOString()
    };
    const system = {
        id: "m0",
        username: null,
        body: "Slow mode is on.",
        kind: "system",
        createdAt: new Date().toISOString()
    };
    const challenge = {
        id: "m2",
        username: "Bob",
        body: "Bob threw a 1 USDT 1v1 Duel challenge — join it from the CHALLENGES board.",
        kind: "challenge",
        createdAt: new Date().toISOString()
    };

    const view = new GlobalChatView({
        document: makeDocument(),
        chatClient: fakeClient
    });

    const msgNode = view._messageNode(message);
    const msgButtons = findByClass(msgNode, "p3d-chat__mini")
        .map((n) => n.textContent);
    check("E1 no per-row Report/Block (name-tap card owns them)",
        msgButtons.length === 0 &&
        findByClass(msgNode, "p3d-chat__name").length === 1,
        JSON.stringify(msgButtons));
    check("E2 a system line carries neither action",
        findByClass(view._messageNode(system), "p3d-chat__mini")
            .length === 0);
    check("E3 a challenge card carries neither action",
        findByClass(view._messageNode(challenge), "p3d-chat__mini")
            .length === 0);

    view._renderMessages([system, message, challenge]);
    check("E4 three messages render",
        view.messages.length === 3 &&
        view.listEl.children.length === 3);

    const reported = await view.report("m1");
    check("E5 reporting calls the client with the message id",
        calls.some((c) => c.method === "reportMessage" &&
            c.messageId === "m1"),
        JSON.stringify(calls));
    check("E6 a hidden report removes the message at once",
        reported.ok === true &&
        !view.messages.some((m) => m.id === "m1") &&
        view.listEl.children.length === 2,
        `messages=${view.messages.length} ` +
        `children=${view.listEl.children.length}`);

    view._removeMessage("m-nope");
    check("E7 removing an unknown id is a no-op",
        view.messages.length === 2 &&
        view.listEl.children.length === 2);

    const blocked = await view.block("Bob");
    check("E8 blocking calls the client with the username",
        calls.some((c) => c.method === "blockUser" &&
            c.username === "Bob"),
        JSON.stringify(calls));
    check("E9 blocking removes the author's messages",
        blocked.ok === true &&
        !view.messages.some((m) => m.username === "Bob") &&
        view.listEl.children.length === 1,
        `messages=${view.messages.length} ` +
        `children=${view.listEl.children.length}`);

    const opened = view.toggleBlocks();
    await view._loadBlocks();
    check("E10 the BLOCKED button opens the panel",
        opened === true &&
        view.blocksEl.style.display === "");
    const rows = findByClass(view.blocksEl, "p3d-chat__blockrow");
    check("E11 the panel lists the blocked username",
        rows.length === 1 &&
        rows[0].children[0].textContent === "Alice",
        `rows=${rows.length}`);
    const unblockBtn = findByClass(view.blocksEl, "p3d-chat__mini")
        .find((n) => n.textContent === "UNBLOCK");
    check("E12 the panel offers UNBLOCK per row",
        Boolean(unblockBtn));
    await view.unblock("Alice");
    check("E13 unblocking calls the client with the username",
        calls.some((c) => c.method === "unblockUser" &&
            c.username === "Alice"),
        JSON.stringify(calls));

    const closed = view.toggleBlocks();
    check("E14 the BLOCKED button closes the panel",
        closed === false &&
        view.blocksEl.style.display === "none");

    // The live hide: a chat:messageHidden arrival removes the
    // message without touching the reader's scroll position.
    const handlers = {};
    const fakeSocket = {
        connected: true,
        on(event, fn) { handlers[event] = fn; },
        emit() {}
    };
    const liveView = new GlobalChatView({
        document: makeDocument(),
        chatClient: fakeClient,
        getSocket: () => fakeSocket
    });
    liveView._renderMessages([message]);
    liveView._bindSocket();
    check("E15 the view binds the messageHidden handler",
        typeof handlers["chat:messageHidden"] === "function");
    handlers["chat:messageHidden"]({ id: "m1" });
    check("E16 a live hide removes the message",
        liveView.messages.length === 0 &&
        // 2026-12-15: the one remaining child is the
        // empty-state line, not a message.
        liveView.listEl.children.length === 1 &&
        /p3d-chat__empty/.test(
            liveView.listEl.children[0].className));
}

// ---- F: winning cards, kind 'winning' + legacy system ----

section("F winning cards");

{
    const view = new GlobalChatView({
        document: makeDocument(),
        chatClient: {
            listRecent: async () => ({ messages: [] }),
            listBlocks: async () => ({ blocks: [] })
        },
        getSocket: () => null
    });
    const winning = {
        id: "w1", username: "RahimRocks42",
        body: "RahimRocks42 beat Kar### and won 1.8 USDT — " +
            "share your own winning card after a match.",
        kind: "winning",
        createdAt: new Date().toISOString()
    };
    const legacy = {
        id: "w0", username: "OldWinner",
        body: "WINNER: OldWinner beat Kar### — " +
            "share your own winning card after a match.",
        kind: "system",
        createdAt: new Date().toISOString()
    };
    const plainSystem = {
        id: "s1", username: null, body: "Slow mode is on.",
        kind: "system",
        createdAt: new Date().toISOString()
    };
    const forged = {
        id: "m9", username: "Cheat",
        body: "WINNER: Cheat beat everyone",
        kind: "message",
        createdAt: new Date().toISOString()
    };

    check("F1 kind winning is a winning card",
        isWinningCardMessage(winning) === true);
    check("F2 legacy system/WINNER row still is",
        isWinningCardMessage(legacy) === true);
    check("F3 plain system and player WINNER text are not",
        isWinningCardMessage(plainSystem) === false &&
        isWinningCardMessage(forged) === false &&
        isWinningCardMessage(null) === false);

    const node = view._messageNode(winning);
    check("F4 winning kind renders the gold card, body only",
        /p3d-chat__msg--winning/.test(node.className) &&
        !/p3d-chat__msg--system/.test(node.className) &&
        node.textContent === winning.body &&
        findByClass(node, "p3d-chat__mini").length === 0,
        node.className);
    const legacyNode = view._messageNode(legacy);
    check("F5 legacy row renders the same gold card",
        /p3d-chat__msg--winning/.test(legacyNode.className) &&
        legacyNode.textContent === legacy.body,
        legacyNode.className);

    view.messages = [winning];
    view._renderStrip();
    check("F6 winning card keeps the strip slot system had",
        view.stripEl.textContent === winning.body);
}

// ---- G: empty state + challenge entry + width (2026-12-15) ----

section("G empty state, challenge entry, desktop width");

{
    const sent = [];
    let composeTaps = 0;
    const doc = makeDocument();
    const view = new GlobalChatView({
        document: doc,
        chatClient: {
            async getHistory() {
                return { ok: true, messages: [], slowMode: false };
            },
            async send(text) { sent.push(text); return { ok: true }; }
        },
        getSocket: () => ({
            connected: true,
            on() {},
            emit(event, payload) { sent.push([event, payload]); }
        }),
        onComposeChallenge: () => { composeTaps += 1; }
    });

    check("G1 no empty line before history has loaded",
        findByClass(view.listEl, "p3d-chat__empty").length === 0);

    await view.refresh();
    const empty = findByClass(view.listEl, "p3d-chat__empty");
    check("G2 empty history shows the empty-state text",
        empty.length === 1 &&
        empty[0].textContent.includes("No messages yet"),
        empty[0] && empty[0].textContent);

    view._appendMessage({
        id: "g1", username: "Alice", body: "hi",
        kind: "message", createdAt: new Date().toISOString()
    });
    check("G3 the first message replaces the empty line",
        findByClass(view.listEl, "p3d-chat__empty").length === 0 &&
        view.listEl.children.length === 1);

    view._removeMessage("g1");
    check("G4 removing the last message brings it back",
        findByClass(view.listEl, "p3d-chat__empty").length === 1);

    check("G5 the challenge entry is visible when wired",
        view.challengeRow.style.display === "" &&
        view.challengeButton.textContent === "THROW A CHALLENGE");
    view.challengeButton.click();
    check("G6 tapping it only opens compose - nothing is sent",
        composeTaps === 1 && sent.length === 0,
        `taps=${composeTaps} sent=${JSON.stringify(sent)}`);

    const unwired = new GlobalChatView({ document: makeDocument(), onNameTap: () => {} });
    check("G7 unwired, the entry is hidden, never a dead button",
        unwired.challengeRow.style.display === "none");

    const css = doc.head.children
        .map((n) => n.textContent).join("\n");
    check("G8 desktop card widened past the old 640px column",
        css.includes("width: min(900px, 96vw)") &&
        !css.includes("width: min(640px, 96vw)"));
    check("G9 mobile block untouched (full-height, safe-area)",
        css.includes("@media (max-width: 560px)") &&
        css.includes("height: 100vh") &&
        css.includes("env(safe-area-inset-bottom)"));
}

// ---- H: level-gate glyph + footer stacking ----

section("H gate glyph + footer stacking");

{
    const doc = makeDocument();
    const view = new GlobalChatView({
        document: doc, embedded: true
    });
    view._applyGate({ canPost: false, minLevel: 3, level: 2 });
    check("H1 gate line starts with a real lock glyph",
        view.gateText.textContent.startsWith("\u{1F512} ") &&
        view.gateText.textContent.includes(
            "World chat opens at level 3") &&
        !view.gateText.textContent.includes("\u00f9"),
        view.gateText.textContent);
    check("H2 lock row glyph is the lock, not garbled",
        view.lockRow.children[0].textContent === "\u{1F512}",
        view.lockRow.children[0].textContent);
    check("H3 read-only status set while gated",
        view.statusEl.textContent ===
            "World chat is read-only until Level 3." &&
        view.bodyEl.className.includes("gate"));

    const css = doc.head.children
        .map((n) => n.textContent).join("\n");
    check("H4 message list is the shrinkable row (no 14em floor)",
        css.includes(".px .p3d-chat__body .p3d-chat__list") &&
        css.includes("min-height:0; overflow-y:auto") &&
        css.includes(".px .p3d-chat__body > * { flex:none; }"));
    check("H5 status/compose/lock stack, never overlay",
        css.includes(
            ".px .p3d-chat__status, .px .p3d-chat__compose, " +
            ".px .lkrow { flex:none; position:static; }"));
    check("H6 lock row only when gated, compose only when open",
        css.includes(
            ".px .p3d-chat__body:not(.gate) .lkrow { display:none; }") &&
        css.includes(
            ".px .p3d-chat__body.gate .lkrow { display:flex; }") &&
        css.includes(
            ".px .p3d-chat__body.gate .p3d-chat__compose { display:none; }") &&
        css.includes(
            ".px .p3d-chat__body:not(.gate) .p3d-chat__compose { display:flex; }"));

    view._applyGate({ canPost: true, minLevel: 3, level: 5 });
    check("H7 gate lifts cleanly at level",
        !view.bodyEl.className.includes("gate") &&
        view.input.disabled === false);
}

// ---- I: own messages carry no Report/Block (Step 184) ----

section("I own-message actions + unblock restore");

{
    const at = new Date().toISOString();
    const own = {
        id: "i1", username: "Alice", body: "my own words",
        kind: "message", createdAt: at
    };
    const other = {
        id: "i2", username: "Bob", body: "someone else",
        kind: "message", createdAt: at
    };
    const system = {
        id: "i3", username: null, body: "Slow mode is on.",
        kind: "system", createdAt: at
    };
    const challenge = {
        id: "i4", username: "Alice",
        body: "Alice threw a 1 USDT 1v1 Duel challenge — join it from the CHALLENGES board.",
        kind: "challenge", createdAt: at
    };
    const winning = {
        id: "i5", username: "Alice",
        body: "Alice beat Kar### and won 1.8 USDT",
        kind: "winning", createdAt: at
    };
    // Step353 batch4: rows carry no Report/Block buttons;
    // the name tap (PlayerCard) is the action surface.
    const actionsOf = (view, message) =>
        findByClass(view._messageNode(message), "p3d-chat__name")
            .filter((n) => n.tagName === "BUTTON")
            .map((n) => n.textContent);

    // Identity is a getter read at render time: the view is
    // built before sign-in, so it starts unknown, learns the
    // name on login, and follows an account switch.
    let me = null;
    const view = new GlobalChatView({
        document: makeDocument(),
        getCurrentUsername: () => me,
        onNameTap: () => {}
    });

    check("I1 unknown identity keeps the name tap (server decides)",
        actionsOf(view, own).length === 1,
        JSON.stringify(actionsOf(view, own)));
    check("I2 pure check: unknown/empty identity is never own",
        isOwnChatMessage(own, null) === false &&
        isOwnChatMessage(own, "") === false &&
        isOwnChatMessage(own, "   ") === false &&
        isOwnChatMessage(null, "Alice") === false &&
        isOwnChatMessage({ username: null }, "Alice") === false);

    me = "Alice"; // login after the view already exists
    check("I3 own message (exact case) has neither action",
        actionsOf(view, own).length === 0,
        JSON.stringify(actionsOf(view, own)));
    check("I4 another player's message keeps the name tap",
        actionsOf(view, other).length === 1,
        JSON.stringify(actionsOf(view, other)));

    me = "aLiCe"; // usernames are unique case-insensitively
    check("I5 own message (different case) has neither action",
        actionsOf(view, own).length === 0 &&
        isOwnChatMessage(own, "ALICE") === true &&
        isOwnChatMessage(other, "alice") === false);

    check("I6 system/challenge/winning rows unchanged (no actions)",
        actionsOf(view, system).length === 0 &&
        actionsOf(view, challenge).length === 0 &&
        actionsOf(view, winning).length === 0);

    // A live arrival after login, and a history re-render,
    // both honour the identity known by then.
    view._renderMessages([own, other]);
    const rows = view.listEl.children;
    check("I7 history render: no row buttons, name taps only",
        findByClass(rows[0], "p3d-chat__mini").length === 0 &&
        findByClass(rows[1], "p3d-chat__mini").length === 0 &&
        findByClass(rows[1], "p3d-chat__name").length === 1);
    view._appendMessage({
        id: "i6", username: "ALICE", body: "live own words",
        kind: "message", createdAt: at
    });
    check("I8 live own arrival has neither action",
        findByClass(view.listEl.children[2], "p3d-chat__mini")
            .length === 0);

    me = "Bob"; // account switch: Alice is now "another player"
    check("I9 after an account switch the name tap follows identity",
        actionsOf(view, own).length === 1 &&
        actionsOf(view, other).length === 0);

    const unwired = new GlobalChatView({ document: makeDocument(), onNameTap: () => {} });
    check("I10 no getter wired keeps the name tap",
        actionsOf(unwired, own).length === 1);
    const throwing = new GlobalChatView({
        document: makeDocument(),
        getCurrentUsername: () => { throw new Error("boom"); },
        onNameTap: () => {}
    });
    check("I11 a throwing getter degrades to unknown, never breaks",
        actionsOf(throwing, own).length === 1);

    // Unblock restores the player's messages at once via a
    // history refetch, instead of waiting for a manual refresh.
    let history = [];
    let historyCalls = 0;
    const restoreView = new GlobalChatView({
        document: makeDocument(),
        getCurrentUsername: () => "Alice",
        chatClient: {
            async getHistory() {
                historyCalls += 1;
                return { ok: true, messages: history, slowMode: false };
            },
            async unblockUser(username) {
                history = [other];
                return { ok: true, blocked: false, username };
            },
            async listBlocks() {
                return { ok: true, blocks: [] };
            }
        }
    });
    restoreView._renderMessages([]);
    const unblocked = await restoreView.unblock("Bob");
    check("I12 unblock refetches history and restores messages",
        unblocked.ok === true && historyCalls === 1 &&
        restoreView.messages.length === 1 &&
        restoreView.messages[0].username === "Bob" &&
        restoreView.statusEl.textContent === "Unblocked Bob.",
        `calls=${historyCalls} ` +
        `messages=${JSON.stringify(restoreView.messages)} ` +
        `status=${restoreView.statusEl.textContent}`);
    check("I13 restored other-player message is back, name tappable",
        findByClass(restoreView.listEl.children[0],
            "p3d-chat__name").length === 1);

    // A failed restore fetch must not fail the unblock.
    const flakyView = new GlobalChatView({
        document: makeDocument(),
        chatClient: {
            async getHistory() {
                return { ok: false, reason: "NETWORK" };
            },
            async unblockUser(username) {
                return { ok: true, blocked: false, username };
            }
        }
    });
    const flaky = await flakyView.unblock("Bob");
    check("I14 failed restore fetch still reports unblocked",
        flaky.ok === true &&
        flakyView.statusEl.textContent === "Unblocked Bob.",
        flakyView.statusEl.textContent);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
