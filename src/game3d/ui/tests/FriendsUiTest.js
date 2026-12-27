// ============================================================
// FRIENDS UI (2026-12-07)
// ============================================================
//
// The friends screen (FriendsView) and the lobby's LIVE NOW and
// FRIENDS strips above CHOOSE A MATCH.
//
// What matters: every name, count and online dot is the server's;
// nothing is shown as done before the server said so; refusals are
// words, not codes; and nothing here can start a match or touch
// money.
//
// Run: node src/game3d/ui/tests/FriendsUiTest.js

import { readFileSync } from "node:fs";

import FriendsView, { MESSAGES } from "../FriendsView.js";
import LobbyView, { LOBBY_FRIENDS_SHOWN } from "../LobbyView.js";
import { toActivity } from "../../../network/LobbyClient.js";
import LoginView from "../LoginView.js";

import { makeDocument, allText, findByClass, walk } from
    "./ProgressionUiTestSupport.js";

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

const byToken = (root, token) => {
    const out = [];
    walk(root, (n) => {
        if (String(n.className || "").split(/\s+/).includes(token)) {
            out.push(n);
        }
    });
    return out;
};

const buttons = (root) => {
    const out = [];
    walk(root, (n) => { if (n.tagName === "BUTTON") { out.push(n); } });
    return out;
};

const button = (root, label) =>
    buttons(root).find((b) => b.textContent === label) || null;

const player = (id, username, extra = {}) => ({
    id, username, avatar: null, rating: 1300, level: 4,
    rank: { rank: { id: "gold", name: "GOLD", tone: "#e9c877" } },
    ...extra
});

/** A FriendsClient double that records every call. */
function makeClient(lists, overrides = {}) {
    const client = {
        calls: [],
        lists,
        async getFriends() {
            client.calls.push(["getFriends"]);
            return { ok: true, ...client.lists };
        },
        async search(q) {
            client.calls.push(["search", q]);
            return { ok: true, players: [] };
        },
        async request(username) {
            client.calls.push(["request", username]);
            return { ok: true, status: "REQUESTED" };
        },
        async accept(id) {
            client.calls.push(["accept", id]);
            return { ok: true, status: "FRIENDS" };
        },
        async remove(id) {
            client.calls.push(["remove", id]);
            return { ok: true, removed: "FRIEND" };
        },
        ...overrides
    };
    return client;
}

const LISTS = {
    friends: [
        player("f1", "OnlineOlly", { online: true }),
        player("f2", "QuietQuinn", { online: false })
    ],
    incoming: [player("i1", "AskingAmy")],
    outgoing: [player("o1", "WaitingWes")]
};

console.log("\nFRIENDS UI\n");

// ============================================================
section("A. the friends screen: structure and honesty");
// ============================================================

{
    let backs = 0;
    const view = new FriendsView({
        friendsClient: makeClient(LISTS),
        document: makeDocument(),
        onBack: () => { backs += 1; }
    });

    check("A1 a page root on the shared primitive",
        String(view.element.className).split(/\s+/).includes("p3d-scrim") &&
        String(view.card.className).split(/\s+/).includes("p3d-friends__card"));

    check("A2 titled FRIENDS, starts loading",
        allText(view.element).includes("Friends") &&
        allText(view.element).includes("Loading"));

    view.backButton.click();
    check("A3 back goes back", backs === 1);

    const src = readFileSync(new URL("../FriendsView.js", import.meta.url), "utf8");
    const code = src.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");

    // 2026-12-14: CHALLENGE exists now, but only as an entry
    // the shell wires (onChallenge -> board compose). Unwired,
    // no button; wired, it sends nothing by itself (section G).
    check("A4 CHALLENGE only behind the wired onChallenge entry",
        /onChallenge/.test(code) &&
        !/challengeClient|createChallenge|joinMatch/.test(code));

    // RE-BASELINED 2026-12-20 (Step214 FinalFriends): the
    // design's YOUR GAMES rows show the server's entry
    // figure and the challenge note names USDT - display
    // words only. Still no wallet/stake/match-start path.
    // Step355B: the design topbar pill navigates to the
    // wallet (onWallet callback only); still no stake,
    // match-start or challenge-creation path in the screen.
    check("A5 no money path and no match start anywhere in the screen",
        !/stake|onPlay|joinMatch|createChallenge/i.test(code) &&
        code.includes("onWallet"));

    check("A6 never writes innerHTML", !/innerHTML/.test(src));
}

// ============================================================
section("B. the lists are the server's");
// ============================================================

{
    const client = makeClient(LISTS);
    const view = new FriendsView({ friendsClient: client, document: makeDocument() });

    await view.refresh();

    const text = allText(view.element);

    check("B1 requests to you, with ACCEPT and DECLINE",
        text.includes("REQUESTS") && text.includes("AskingAmy") &&
        Boolean(button(view.element, "ACCEPT")) &&
        Boolean(button(view.element, "DECLINE")));

    check("B2 friends, with how many are online",
        text.includes("FRIENDS · 1 IN THE APP") &&
        text.includes("OnlineOlly") && text.includes("QuietQuinn"));

    check("B3 an online friend has a lit dot, an offline one does not",
        byToken(view.element, "p3d-friends__dot--on").length === 1 &&
        byToken(view.element, "p3d-friends__dot").length === 2);

    check("B4 requests you sent, with CANCEL",
        text.includes("SENT") && text.includes("WaitingWes") &&
        Boolean(button(view.element, "CANCEL")));

    const empty = new FriendsView({
        friendsClient: makeClient({ friends: [], incoming: [], outgoing: [] }),
        document: makeDocument()
    });
    await empty.refresh();
    check("B5 no friends says so, and how to add one",
        allText(empty.element).includes("No friends yet"));

    const broken = new FriendsView({
        friendsClient: makeClient(LISTS, {
            async getFriends() { return { ok: false, reason: "NETWORK" }; }
        }),
        document: makeDocument()
    });
    await broken.refresh();
    check("B6 a failure says so in words, offers RETRY, shows no code",
        broken.state === "error" &&
        allText(broken.element).includes("Couldn't load your friends") &&
        Boolean(broken.retryButton) &&
        !allText(broken.element).includes("NETWORK"));
}

// ============================================================
section("C. search");
// ============================================================

{
    const client = makeClient(LISTS, {
        async search(q) {
            client.calls.push(["search", q]);
            return {
                ok: true,
                players: [
                    player("n1", "NewNed", { relation: "NONE" }),
                    player("i1", "AskingAmy", { relation: "INCOMING" }),
                    player("f1", "OnlineOlly", { relation: "FRIEND" }),
                    player("o1", "WaitingWes", { relation: "REQUESTED" })
                ]
            };
        }
    });
    const view = new FriendsView({ friendsClient: client, document: makeDocument() });
    await view.refresh();

    await view.search("a");
    check("C1 one letter is refused here, without asking the server",
        !client.calls.some((c) => c[0] === "search") &&
        view.statusEl.textContent === MESSAGES.INVALID_QUERY);

    await view.search("x'; DROP");
    check("C2 a query that is not a name prefix is refused here too",
        !client.calls.some((c) => c[0] === "search"));

    await view.search("  Ne  ");
    check("C3 a valid prefix is asked for, trimmed",
        client.calls.some((c) => c[0] === "search" && c[1] === "Ne"));

    const rows = byToken(view.resultsEl, "p3d-friends__row");
    const label = (k) => buttons(rows[k]).map((b) => b.textContent).join(",");

    check("C4 each result offers what its relation allows",
        label(0) === "ADD" && label(1) === "ACCEPT" &&
        label(2) === "FRIENDS" && label(3) === "SENT",
        [0, 1, 2, 3].map(label).join(" | "));

    check("C5 FRIENDS and SENT are labels, not actions",
        buttons(rows[2])[0].disabled === true &&
        buttons(rows[3])[0].disabled === true);
}

// ============================================================
section("D. writes: server first, then a fresh read");
// ============================================================

{
    let changes = 0;
    const client = makeClient(LISTS);
    const view = new FriendsView({
        friendsClient: client,
        document: makeDocument(),
        onChange: () => { changes += 1; }
    });
    await view.refresh();

    const before = client.calls.filter((c) => c[0] === "getFriends").length;

    await view.add(player("n1", "NewNed"));

    check("D1 ADD asks the server by username",
        client.calls.some((c) => c[0] === "request" && c[1] === "NewNed"));

    check("D2 then reads the lists again instead of patching them",
        client.calls.filter((c) => c[0] === "getFriends").length === before + 1);

    check("D3 and only then says it worked, and tells the lobby",
        view.statusEl.textContent === "Request sent to NewNed." && changes === 1);

    const refusing = makeClient(LISTS, {
        async request(u) {
            refusing.calls.push(["request", u]);
            return { ok: false, reason: "PLAYER_NOT_FOUND" };
        }
    });
    const sad = new FriendsView({
        friendsClient: refusing, document: makeDocument(),
        onChange: () => { changes += 1; }
    });
    await sad.refresh();
    await sad.add(player("x", "Nobody"));

    check("D4 a refusal is words, never the code, and no success claimed",
        sad.statusEl.textContent === MESSAGES.PLAYER_NOT_FOUND &&
        !allText(sad.element).includes("PLAYER_NOT_FOUND") &&
        changes === 1);

    // One write at a time.
    let release;
    const slow = makeClient(LISTS, {
        async accept(id) {
            slow.calls.push(["accept", id]);
            await new Promise((r) => { release = r; });
            return { ok: true, status: "FRIENDS" };
        }
    });
    const busy = new FriendsView({ friendsClient: slow, document: makeDocument() });
    await busy.refresh();
    const first = busy.accept(player("i1", "AskingAmy"));
    const second = await busy.accept(player("i1", "AskingAmy"));
    check("D5 a second tap while one write is in flight does nothing",
        second === null &&
        slow.calls.filter((c) => c[0] === "accept").length === 1 &&
        buttons(busy.bodyEl).every((b) => b.disabled === true));
    release();
    await first;

    const remover = makeClient(LISTS);
    const careful = new FriendsView({ friendsClient: remover, document: makeDocument() });
    await careful.refresh();
    await careful._confirmRemove(player("f1", "OnlineOlly"));
    check("D6 unfriending takes a second tap",
        !remover.calls.some((c) => c[0] === "remove") &&
        careful.statusEl.textContent.includes("again"));
    await careful._confirmRemove(player("f1", "OnlineOlly"));
    check("D7 and the second tap removes, by id",
        remover.calls.some((c) => c[0] === "remove" && c[1] === "f1"));
}

// ============================================================
section("E. the lobby: LIVE NOW and FRIENDS above CHOOSE A MATCH");
// ============================================================

const makeLobby = (extra = {}) => new LobbyView({
    authClient: { userId: "me", accessToken: "t", logout() {} },
    walletClient: { async getMyWallet() { return { ok: false }; } },
    document: makeDocument(),
    ...extra
});

{
    const seen = [];
    const lobby = makeLobby({
        onNavigate: (id) => seen.push(id),
        friendsClient: makeClient(LISTS)
    });

    const main = byToken(lobby.element, "p3d-lobby__main")[0];
    const order = (main.children || []).map((c) => String(c.className));

    // 2026-12-08: the match modes come first; the strips follow
    // practice, so an empty friends card no longer leads the screen.
    check("E1 the strips come after the modes and practice, before the venue step",
        order.findIndex((c) => c.includes("p3d-lobby__social")) >
        order.findIndex((c) => c.includes("p3d-lobby__practice")) &&
        order.findIndex((c) => c.includes("p3d-lobby__modes")) <
        order.findIndex((c) => c.includes("p3d-lobby__practice")) &&
        order.findIndex((c) => c.includes("p3d-lobby__social")) <
        order.findIndex((c) => c.includes("p3d-lobby__venue")),
        order.join(" / "));

    check("E2 before any answer: no count, no 'no friends', LIVE NOW hidden",
        lobby.friendsMetaEl.textContent === "" &&
        !allText(lobby.friendsEl).includes("No friends") &&
        lobby.pulseEl.className.includes("p3d-lobby__pulse--off"));

    await lobby.refreshFriends();

    check("E3 the server's friends, online first, with the online count",
        lobby.friendsMetaEl.textContent === "1 REQUEST" &&
        byToken(lobby.friendsListEl, "p3d-lobby__friend").length === 2 &&
        byToken(lobby.friendsListEl, "p3d-lobby__friend--on").length === 1);

    const noRequests = makeLobby({
        friendsClient: makeClient({ ...LISTS, incoming: [] })
    });
    await noRequests.refreshFriends();
    check("E4 without requests the line says who is online",
        noRequests.friendsMetaEl.textContent === "1 ONLINE");

    lobby.friendsAddButton.click();
    byToken(lobby.friendsListEl, "p3d-lobby__friend")[0].click();
    lobby.friendsTitleEl.click();
    check("E5 every part of the strip opens the friends screen, nothing else",
        seen.length === 3 && seen.every((id) => id === "friends"),
        JSON.stringify(seen));

    const many = makeLobby({
        friendsClient: makeClient({
            friends: Array.from({ length: LOBBY_FRIENDS_SHOWN + 3 },
                (_, k) => player(`m${k}`, `Mate${k}`, { online: false })),
            incoming: [], outgoing: []
        })
    });
    await many.refreshFriends();
    check(`E6 at most ${LOBBY_FRIENDS_SHOWN} faces, then +N`,
        byToken(many.friendsListEl, "p3d-lobby__friend").length ===
            LOBBY_FRIENDS_SHOWN + 1 &&
        allText(many.friendsListEl).includes("+3"));

    // A failure after a good answer clears the strip - no stale list.
    let fail = false;
    const flaky = makeLobby({
        friendsClient: makeClient(LISTS, {
            async getFriends() {
                return fail ? { ok: false, reason: "NETWORK" } : { ok: true, ...LISTS };
            }
        })
    });
    await flaky.refreshFriends();
    fail = true;
    await flaky.refreshFriends();
    check("E7 a failed refresh drops the old list rather than show it as current",
        byToken(flaky.friendsListEl, "p3d-lobby__friend").length === 0 &&
        flaky.friendsMetaEl.textContent === "");
}

{
    const answer = { ok: true, online: 12, tables: [
        { size: 2, entryFeeUnits: 1_000_000, playing: 4, waiting: 1 },
        { size: 4, entryFeeUnits: 2_000_000, playing: 0, waiting: 2 }
    ] };
    let next = answer;
    const lobby = makeLobby({
        activityClient: { async getActivity() { return next; } }
    });

    await lobby.refreshActivity();
    check("E8 LIVE NOW shows the server's online count and players in matches",
        lobby.pulseOnlineEl.textContent === "12 online" &&
        lobby.pulsePlayingEl.textContent === "4 in matches" &&
        !lobby.pulseEl.className.includes("--off"));

    next = { ...answer, online: null };
    await lobby.refreshActivity();
    check("E9 no online count from the server: that number is left out, not 0",
        lobby.pulseOnlineEl.textContent === "" &&
        lobby.pulsePlayingEl.textContent === "4 in matches");

    next = { ok: false, reason: "NETWORK" };
    await lobby.refreshActivity();
    // RE-BASELINED Step437 (2026-12-27): Step427A deliberately
    // keeps the last answer on failure; the defect was showing
    // it as live. Kept numbers must read "last known" (venues
    // contract), stale flag set, no online number invented.
    check("E10 no answer: kept numbers labelled last known, not live",
        !lobby.pulseEl.className.includes("p3d-lobby__pulse--off") &&
        lobby._activityStale === true &&
        lobby.pulseOnlineEl.textContent === "" &&
        lobby.pulsePlayingEl.textContent ===
            "4 in matches \u00b7 last known");

    next = { ok: true, online: 0, tables: [] };
    await lobby.refreshActivity();
    check("E11 nothing to report: hidden rather than '0 online'",
        lobby.pulseEl.className.includes("p3d-lobby__pulse--off"));
}

{
    const ok = (online) => toActivity({ success: true, tables: [], online });
    check("E12 the client passes the server's online count through",
        ok(37).online === 37 && ok(0).online === 0);
    check("E13 and turns anything else into null, never a number",
        ok(undefined).online === null && ok(-1).online === null &&
        ok("12").online === null && ok(1.5).online === null);
}

// ============================================================
section("F. Facebook (2026-12-07)");
// ============================================================

{
    const went = [];
    const fbClient = (enabled, linked) => makeClient(
        { ...LISTS, facebookLinked: linked },
        {
            async facebookStatus() { return { ok: true, enabled }; },
            facebookConnectUrl() { return "/api/auth/facebook/start?link=1"; }
        });

    const offer = new FriendsView({
        friendsClient: fbClient(true, false), document: makeDocument(),
        navigate: (url) => went.push(url)
    });
    await offer.refresh();
    check("F1 on and not connected: a CONNECT FACEBOOK card",
        Boolean(offer.facebookButton) &&
        allText(offer.element).includes("Find your Facebook friends"));

    offer.facebookButton.click();
    check("F2 the button is a plain navigation to the server's link route",
        went.length === 1 && went[0] === "/api/auth/facebook/start?link=1",
        JSON.stringify(went));

    const done = new FriendsView({
        friendsClient: fbClient(true, true), document: makeDocument(), navigate: () => {}
    });
    await done.refresh();
    check("F3 connected: says so, offers no button",
        !done.facebookButton && allText(done.element).includes("Facebook connected"));

    const off = new FriendsView({
        friendsClient: fbClient(false, false), document: makeDocument(), navigate: () => {}
    });
    await off.refresh();
    check("F4 sign-in switched off: no Facebook card at all",
        !off.facebookButton && !allText(off.element).includes("Facebook"));

    const tagged = new FriendsView({
        friendsClient: makeClient({
            friends: [player("f9", "FromFb", { online: false, fromFacebook: true })],
            incoming: [], outgoing: []
        }),
        document: makeDocument()
    });
    await tagged.refresh();
    check("F5 a friend added through Facebook is marked so",
        allText(tagged.element).includes("FACEBOOK"));

    // The login screen's button: neutral/loading (no SOON claim)
    // until the shell settles it from the status endpoint.
    const login = new LoginView({
        authClient: { async login() { return { ok: false }; } },
        document: makeDocument()
    });
    const fbButton = login.socialButtons.facebook;
    const socials = [];
    login.onSocial = (id) => socials.push(id);

    fbButton.click();
    check("F6 login: while pending, no SOON and a tap starts nothing",
        socials.length === 0 && !allText(fbButton).includes("SOON") &&
        fbButton.disabled === true);

    login.setProviderEnabled("facebook", true);
    fbButton.click();
    check("F7 switched on: no SOON, and a tap hands 'facebook' to the shell",
        !allText(fbButton).includes("SOON") &&
        socials.length === 1 && socials[0] === "facebook");

    login.setProviderEnabled("google", false);
    login.socialButtons.google.click();
    check("F8 Google settled off stays SOON and starts nothing",
        socials.length === 1 &&
        allText(login.socialButtons.google).includes("Soon"));
}

// ============================================================
section("G. challenge a friend (2026-12-14)");
// ============================================================

{
    const client = makeClient(LISTS);
    const challenged = [];
    const view = new FriendsView({
        friendsClient: client,
        document: makeDocument(),
        onChallenge: (friend, mode) => challenged.push([friend, mode])
    });
    await view.refresh();

    const challengeButtons = buttons(view.element)
        .filter((b) => b.textContent === "CHALLENGE");
    check("G1 one CHALLENGE per friend, none for requests/sent",
        challengeButtons.length === 2,
        String(challengeButtons.length));

    const callsBefore = client.calls.length;
    // Step421C1: first online friend's split is expanded
    // by default (FinalFriends), sends nothing.
    check("G2 FRIENDLY/FOR USDT split visible, sends nothing",
        challenged.length === 0 &&
        buttons(view.element).some((b) =>
            b.className.includes("split-friendly")) &&
        buttons(view.element).some((b) =>
            b.className.includes("split-usdt")) &&
        client.calls.length === callsBefore);
    buttons(view.element)
        .find((b) => b.className.includes("split-friendly")).click();
    check("G2b FRIENDLY hands friend + PRACTICE to the shell",
        challenged.length === 1 &&
        challenged[0][0].username === "OnlineOlly" &&
        challenged[0][1].category === "PRACTICE" &&
        client.calls.length === callsBefore);

    // Wave13-C: arriving from the result screen explains the
    // private flow and posts nothing.
    const callsBeforeHint = client.calls.length;
    view.showChallengeHint();
    check("G4 result-screen hint promises private, sends nothing",
        /only they can join your private challenge/
            .test(view.statusEl.textContent) &&
        client.calls.length === callsBeforeHint &&
        challenged.length === 1);

    const unwired = new FriendsView({
        friendsClient: makeClient(LISTS),
        document: makeDocument()
    });
    await unwired.refresh();
    check("G3 unwired: no CHALLENGE button at all",
        !buttons(unwired.element)
            .some((b) => b.textContent === "CHALLENGE"));
}

// ============================================================
section("H. FinalFriends sections (Step214 reconcile)");
// ============================================================

{
    const lists = {
        friends: [
            player("f1", "LiveLena", { online: true, playing: true }),
            player("f2", "QuietQuinn", { online: false })
        ],
        incoming: [], outgoing: []
    };
    let invites = 0;
    const challenged = [];
    const watched = [];
    const view = new FriendsView({
        friendsClient: makeClient(lists),
        document: makeDocument(),
        onInvite: () => { invites += 1; },
        onWatch: (f) => watched.push(f.username),
        onChallenge: (f) => challenged.push(f),
        profileClient: {
            async getHistory() {
                return { ok: true, history: [
                    { opponent: "QuietQuinn", opponentId: "f2",
                        opponentMasked: false, won: false,
                        entryFeeUnits: 1_000_000,
                        playedAt: "2026-12-19T10:00:00Z" },
                    { opponent: "Str###", opponentId: "x1",
                        opponentMasked: true, won: true,
                        entryFeeUnits: 1_000_000,
                        playedAt: "2026-12-19T11:00:00Z" }
                ] };
            }
        }
    });
    await view.refresh();
    const text = allText(view.element);
    check("H1 invite + live + in-app + your-games sections",
        text.includes("Invite a friend") &&
        text.includes("LIVE NOW") &&
        text.includes("LiveLena") &&
        text.includes("In a match now") &&
        text.includes("FRIENDS \u00b7 0 IN THE APP") &&
        text.split("LiveLena").length === 2 &&
        text.includes("YOUR GAMES WITH FRIENDS") &&
        text.includes("Lost to QuietQuinn") &&
        !text.includes("Str###"));
    check("H2 no coin gift UI anywhere (coins hidden)",
        !/GIFT|COINS/i.test(text));
    button(view.element, "SHARE").click();
    button(view.element, "WATCH").click();
    button(view.element, "CHALLENGE BACK").click();
    check("H3 share/watch/challenge-back hand off, send nothing",
        invites === 1 && watched.join() === "LiveLena" &&
        challenged.length === 1 &&
        challenged[0].id === "f2");
    const empty = new FriendsView({
        friendsClient: makeClient(
            { friends: [], incoming: [], outgoing: [] }),
        document: makeDocument()
    });
    await empty.refresh();
    const emptyText = allText(empty.element);
    check("H4 honest empty live/games, invite falls back to Find",
        emptyText.includes(
            "No friends are in a match right now.") &&
        emptyText.includes("No games with friends yet") &&
        Boolean(button(empty.element, "FIND A PLAYER")));
}


console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
