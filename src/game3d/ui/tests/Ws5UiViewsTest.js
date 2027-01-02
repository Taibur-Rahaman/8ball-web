// ============================================================
// WS5 UI VIEWS — SEASONS / CLUBS / REPLAYS (2026-12-13)
// ============================================================
//
// The three WS5 views, wired to Ws5Client the way
// ChallengesBoard and GlobalChatView are wired to theirs:
//
//   A  SeasonsView pure helpers: tierName, formatSeasonEnd,
//      rewardText.
//   B  SeasonsView render: season + my tier + reward, API
//      failure never throws, and no hidden-point / wallet /
//      USDT figure is ever rendered, whatever the payload
//      carries.
//   C  ClubsView pure helpers: challengeStatusLabel,
//      challengeText.
//   D  ClubsView render + flows: create/join/leave, chat,
//      challenge throw/accept/result, API failure never
//      throws, and no money figure is ever rendered.
//   E  ReplaysView pure helpers: formatChance, shotLine,
//      coachLineText.
//   F  ReplaysView render + flows: load, step through shots,
//      slow-mo, share, coach, API failure never throws, and
//      no stake / payout figure is ever rendered.
//   G  Wiring: the three VIEW names exist, the lobby menu and
//      the bottom menu carry them, and main3d registers them,
//      routes to them and shows the menu on their pages.
//   H  Club-chat Block (Step 186): Block on other members'
//      messages only (own hidden case-insensitively, system
//      lines never), click blocks by username via ChatClient
//      and drops the author's lines, refusals surface.
//   I  Club-chat Report (Step 187): Report beside Block on
//      other members' messages with a public id, click
//      reports via ChatClient.reportClubMessage, hidden
//      removes the line at once, refusals surface in Global
//      Chat's words.
//   K  Club-chat live message (Step 195): refresh binds
//      one clubChat:message handler; the event appends
//      node-level (draft/scroll survive, no refetch),
//      deduped by id against history and the author's
//      refetch; another club / junk ignored; close()
//      removes the handler; re-entry rebinds once.
//   J  Club-chat live hide (Step 191): refresh binds one
//      clubChat:messageHidden handler and joins my club's
//      room once; the event removes the line live without
//      a refetch or re-render (compose text survives);
//      another club's event is ignored; close() removes the
//      handler and leaves the room; re-entry rebinds and
//      rejoins without stacking; a club change leaves the
//      old room first.
//
// Run: node src/game3d/ui/tests/Ws5UiViewsTest.js

import fs from "node:fs";

import SeasonsView, {
    tierName, formatSeasonEnd, rewardText, ownedFrameText
} from "../SeasonsView.js";
import ClubsView, {
    challengeStatusLabel, challengeText
} from "../ClubsView.js";
import ReplaysView, {
    formatChance, shotLine, coachLineText
} from "../ReplaysView.js";
import ViewState, { VIEW } from "../ViewState.js";
import PageNav, { PAGE_NAV_ITEMS } from "../PageNav.js";
import { NAV_ICONS } from "../LobbyView.js";
import LobbyView from "../LobbyView.js";

import {
    makeDocument, allText, findByClass
} from "./ProgressionUiTestSupport.js";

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

/** Every button under root, in render order. */
function buttons(root) {
    const found = [];
    const walk = (node) => {
        if (node.tagName === "BUTTON") {
            found.push(node);
        }
        for (const child of node.children || []) {
            walk(child);
        }
    };
    walk(root);
    return found;
}

function buttonNamed(root, text) {
    return buttons(root).find(
        (b) => String(b.textContent).includes(text));
}

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");

console.log("\nWS5 UI VIEWS — SEASONS / CLUBS / REPLAYS\n");

// ---- shared fake payloads ----
//
// The adversarial fields are the point: the server must never
// send them, but if it ever did, the views must not print
// them. Sentinels are strings no honest field contains.

const SEASON_PAYLOAD = Object.freeze({
    ok: true,
    seasonId: "2026-12",
    endsAt: "2027-01-01T00:00:00.000Z",
    rewards: {
        BRONZE: { coins: 500, cueSkin: null, frame: "frame-bronze" },
        SILVER: { coins: 1000, cueSkin: "midnight", frame: "frame-silver" },
        GOLD: { coins: 2500, cueSkin: "royal-gold", frame: "frame-gold" },
        DIAMOND: { coins: 5000, cueSkin: "neon", frame: "frame-diamond" }
    },
    // Adversarial: must never be rendered.
    hiddenPoint: "HIDDEN-SENTINEL-999",
    hiddenSkill: 424242,
    walletBalance: "WALLET-SENTINEL-888",
    usdtBalance: "USDT-SENTINEL-777"
});

const MY_SEASON_PAYLOAD = Object.freeze({
    ok: true,
    seasonId: "2026-12",
    endsAt: "2027-01-01T00:00:00.000Z",
    rating: 1372,
    tier: "GOLD",
    reward: { coins: 2500, cueSkin: "royal-gold", frame: "frame-gold" },
    hiddenPoint: "HIDDEN-SENTINEL-999",
    walletBalance: "WALLET-SENTINEL-888",
    usdtBalance: "USDT-SENTINEL-777"
});

function makeSeasonsClient(overrides = {}) {
    return {
        seasonCalls: 0,
        meCalls: 0,
        async getSeason() {
            this.seasonCalls += 1;
            return overrides.season !== undefined
                ? overrides.season
                : { ...SEASON_PAYLOAD };
        },
        async getMySeason() {
            this.meCalls += 1;
            return overrides.me !== undefined
                ? overrides.me
                : { ...MY_SEASON_PAYLOAD };
        }
    };
}

// ============================================================
section("A. SeasonsView pure helpers");
// ============================================================

{
    check("A1 tier names read as words",
        tierName("BRONZE") === "Bronze" &&
        tierName("SILVER") === "Silver" &&
        tierName("GOLD") === "Gold" &&
        tierName("DIAMOND") === "Diamond" &&
        tierName(null) === "Bronze");

    check("A2 season end: date + days left while it runs",
        formatSeasonEnd("2027-01-01T00:00:00.000Z",
            Date.parse("2026-12-13T00:00:00.000Z")) ===
            "Ends 1 Jan 2027 · 19 days left");

    check("A3 one day left reads as one day, not days",
        formatSeasonEnd("2026-12-14T00:00:00.000Z",
            Date.parse("2026-12-13T12:00:00.000Z")) ===
            "Ends 14 Dec 2026 · 1 day left");

    check("A4 a past end reads as ended",
        formatSeasonEnd("2026-12-01T00:00:00.000Z",
            Date.parse("2026-12-13T00:00:00.000Z")) ===
            "Season ended 1 Dec 2026");

    check("A5 a bad date says nothing rather than a wrong date",
        formatSeasonEnd("not-a-date") === "" &&
        formatSeasonEnd(null) === "");

    check("A6 a reward reads as cue skin + frame, coin denomination hidden (Step353 batch5),",
        rewardText({ coins: 2500, cueSkin: "royal-gold", frame: "frame-gold" }) ===
            "Royal Gold cue skin · Gold profile frame");

    check("A7 a reward with no skin names only what it has",
        rewardText({ coins: 500, cueSkin: null, frame: "frame-bronze" }) ===
            "Bronze profile frame" &&
        rewardText({ coins: 1000, cueSkin: "midnight", frame: "frame-silver" }) ===
            "Midnight cue skin · Silver profile frame" &&
        rewardText({ coins: 5000, cueSkin: "neon", frame: "frame-diamond" }) ===
            "Neon Pulse cue skin · Diamond profile frame" &&
        rewardText(null) === "No reward for this tier.");

    check("A7b an unknown cosmetic id is humanised, never raw",
        rewardText({ coins: 0, cueSkin: "future-skin", frame: "frame-platinum" }) ===
            "Future Skin cue skin · Platinum profile frame");
}

// ============================================================
section("B. SeasonsView render + failure + no hidden data");
// ============================================================

{
    const view = new SeasonsView({
        ws5Client: makeSeasonsClient(),
        document: makeDocument()
    });
    await view.refresh();
    const text = allText(view.element);
    check("B1 the season, its end and the four tier rewards render",
        text.includes("Season 2026-12") &&
        text.includes("Ends 1 Jan 2027") &&
        text.includes("Bronze") && text.includes("Silver") &&
        text.includes("Gold") && text.includes("Diamond") &&
        !text.includes("Coins") && text.includes("Bronze profile frame"));

    check("B2 my rating, my tier and my tier reward render",
        text.includes("Gold · 1372 rating") &&
        text.includes("Your tier reward at season end") &&
        text.includes("Royal Gold cue skin") &&
        !text.includes("royal-gold") && !text.includes("frame-gold"));

    check("B3 my tier is marked on the rewards table",
        findByClass(view.element, "p3d-seasons__reward--mine").length === 2,
        String(findByClass(view.element, "p3d-seasons__reward--mine").length));

    check("B4 no hidden-point, wallet or USDT figure is rendered, " +
        "even though the payloads carry them",
        !text.includes("HIDDEN-SENTINEL-999") &&
        !text.includes("424242") &&
        !text.includes("WALLET-SENTINEL-888") &&
        !text.includes("USDT-SENTINEL-777"));

    check("B5 the reset note names the visible rating only",
        text.includes("your visible rating resets to 1000"));
}

{
    // API failure: never throws, leaves an error line.
    const failing = new SeasonsView({
        ws5Client: {
            async getSeason() { return { ok: false, reason: "NETWORK_ERROR" }; },
            async getMySeason() { return { ok: false, reason: "NETWORK_ERROR" }; }
        },
        document: makeDocument()
    });
    let result = null;
    let threw = false;
    try {
        result = await failing.refresh();
    } catch {
        threw = true;
    }
    check("B6 a failed season call never throws and reports itself",
        threw === false && result && result.ok === false &&
        allText(failing.element).includes("could not be loaded"));

    // A throwing client: same contract.
    const throwing = new SeasonsView({
        ws5Client: {
            async getSeason() { throw new Error("boom"); },
            async getMySeason() { throw new Error("boom"); }
        },
        document: makeDocument()
    });
    threw = false;
    try {
        result = await throwing.refresh();
    } catch {
        threw = true;
    }
    check("B7 a throwing client never throws either",
        threw === false && result && result.ok === false);

    // No client at all.
    const none = new SeasonsView({ document: makeDocument() });
    threw = false;
    try {
        result = await none.refresh();
    } catch {
        threw = true;
    }
    check("B8 no client is a reported failure, not a crash",
        threw === false && result && result.reason === "NO_CLIENT");
}

{
    // My season fails but the season itself loads: the season
    // still renders, my section says it could not load.
    const view = new SeasonsView({
        ws5Client: makeSeasonsClient({
            me: { ok: false, reason: "UNAVAILABLE" }
        }),
        document: makeDocument()
    });
    await view.refresh();
    const text = allText(view.element);
    check("B9 a failed my-season leaves the season up and says so",
        text.includes("Season 2026-12") &&
        text.includes("Your season could not be loaded"));
}

// ============================================================
{
    // Owned season frames (migration 073): named, equip
    // offered on owned rows only (Step445A supersedes the
    // old display-only pin), adversarial fields ignored.
    const view = new SeasonsView({
        ws5Client: makeSeasonsClient({
            me: {
                ...MY_SEASON_PAYLOAD,
                ownedFrames: [
                    { seasonId: "2026-11", frameId: "frame-gold",
                        grantedAt: "2026-12-01T00:00:00.000Z",
                        userId: "OTHER-USER-SENTINEL" },
                    { seasonId: "2026-10",
                        frameId: "frame-silver" },
                    { seasonId: "not-a-season",
                        frameId: "frame-diamond" },
                    null,
                    { seasonId: "2026-09", frameId: 42 }
                ]
            }
        }),
        document: makeDocument()
    });
    await view.refresh();
    const text = allText(view.element);
    check("B10 owned frames render by name + season, equip on owned only",
        text.includes("YOUR FRAMES") &&
        text.includes("Gold profile frame · Season 2026-11") &&
        text.includes("Silver profile frame · Season 2026-10") &&
        !text.includes("frame-gold") &&
        !text.includes("OTHER-USER-SENTINEL") &&
        !text.includes("Diamond profile frame · Season") &&
        findByClass(view.element,
            "p3d-seasons__frame-equip").length === 2 &&
        !text.includes("IN USE"));
    check("B10b ownedFrameText refuses malformed rows",
        ownedFrameText(null) === "" &&
        ownedFrameText({ seasonId: "2026-13",
            frameId: "frame-gold" }) === "" &&
        ownedFrameText({ seasonId: "2026-11",
            frameId: "frame-platinum" }) ===
            "Platinum profile frame · Season 2026-11");
}

{
    const view = new SeasonsView({
        ws5Client: makeSeasonsClient({
            me: { ...MY_SEASON_PAYLOAD, ownedFrames: [] }
        }),
        document: makeDocument()
    });
    await view.refresh();
    check("B11 no frames yet says so honestly",
        allText(view.element).includes(
            "No season frames yet"));
}

section("C. ClubsView pure helpers");
// ============================================================

{
    check("C1 challenge statuses read as plain words",
        challengeStatusLabel("open") ===
            "Open — waiting for the other club" &&
        challengeStatusLabel("accepted") ===
            "Accepted — play it, then record the result" &&
        challengeStatusLabel("played") === "Played" &&
        challengeStatusLabel("weird") === "weird");

    check("C2 a challenge reads as both clubs, format, status",
        challengeText(
            { fromClubId: "a", toClubId: "b", format: "duel", status: "open" },
            (id) => (id === "a" ? "Rack Kings" : "Cue Crew")) ===
            "Rack Kings vs Cue Crew · duel · Open — waiting for the other club");

    check("C3 a played challenge names its winner",
        challengeText(
            { fromClubId: "a", toClubId: "b", format: "bracket",
              status: "played", winnerClubId: "b" },
            (id) => (id === "a" ? "Rack Kings" : "Cue Crew")) ===
            "Rack Kings vs Cue Crew · bracket · Played · winner Cue Crew");
}

// ---- shared fake club payloads ----

const MY_CLUB = Object.freeze({
    id: "club-a",
    name: "Rack Kings",
    ownerId: "me-1",
    memberCount: 3,
    members: [
        { userId: "me-1", role: "owner", joinedAt: "2026-12-01T00:00:00.000Z" },
        { userId: "u-2", role: "member", joinedAt: "2026-12-02T00:00:00.000Z" }
    ],
    wins: 4,
    matches: 6,
    createdAt: "2026-12-01T00:00:00.000Z",
    hiddenPoint: "HIDDEN-SENTINEL-999",
    walletBalance: "WALLET-SENTINEL-888"
});

const BOARD = Object.freeze([
    { clubId: "club-a", name: "Rack Kings", wins: 4, matches: 6, members: 3 },
    { clubId: "club-b", name: "Cue Crew", wins: 2, matches: 5, members: 12 },
    { clubId: "club-c", name: "Spin Doctors", wins: 1, matches: 2, members: 5 }
]);

const CLUB_CHAT = Object.freeze({
    ok: true,
    messages: [
        { username: "PlayerTwo", body: "Good game last night", kind: "message",
          createdAt: "2026-12-12T10:00:00.000Z" },
        { body: "Club challenge: Rack Kings beat Cue Crew (duel).",
          kind: "system", createdAt: "2026-12-12T11:00:00.000Z" }
    ],
    slowMode: false
});

function makeClubsClient(overrides = {}) {
    const calls = [];
    const client = {
        calls,
        myClub: overrides.myClub !== undefined ? overrides.myClub : MY_CLUB,
        board: overrides.board !== undefined ? overrides.board : BOARD,
        chat: overrides.chat !== undefined ? overrides.chat : CLUB_CHAT,
        openChallenges: overrides.openChallenges !== undefined
            ? [...overrides.openChallenges] : [],
        async getMyClub() {
            calls.push("getMyClub");
            return overrides.getMyClub !== undefined
                ? overrides.getMyClub
                : { ok: true, club: client.myClub };
        },
        async getClubLeaderboard() {
            calls.push("getClubLeaderboard");
            return overrides.getClubLeaderboard !== undefined
                ? overrides.getClubLeaderboard
                : { ok: true, leaderboard: [...client.board] };
        },
        async createClub(name) {
            calls.push(`createClub:${name}`);
            return overrides.createClub !== undefined
                ? overrides.createClub
                : { ok: true, club: { ...MY_CLUB, name } };
        },
        async joinClub(clubId) {
            calls.push(`joinClub:${clubId}`);
            return overrides.joinClub !== undefined
                ? overrides.joinClub
                : { ok: true, club: { ...MY_CLUB, id: clubId } };
        },
        async leaveClub(clubId) {
            calls.push(`leaveClub:${clubId}`);
            return overrides.leaveClub !== undefined
                ? overrides.leaveClub
                : { ok: true, club: { ...MY_CLUB } };
        },
        async getClubChat(clubId) {
            calls.push(`getClubChat:${clubId}`);
            return overrides.getClubChat !== undefined
                ? overrides.getClubChat
                : { ...client.chat };
        },
        async postClubChat(clubId, text) {
            calls.push(`postClubChat:${clubId}:${text}`);
            return overrides.postClubChat !== undefined
                ? overrides.postClubChat
                : { ok: true, message: { username: "Me", body: text, kind: "message" } };
        },
        async getClubChallenges() {
            calls.push("getClubChallenges");
            if (overrides.getClubChallenges !== undefined) {
                return overrides.getClubChallenges;
            }
            return { ok: true,
                challenges: [...client.openChallenges] };
        },
        async throwClubChallenge(clubId, toClubId, format) {
            calls.push(`throw:${clubId}:${toClubId}:${format}`);
            if (overrides.throwClubChallenge !== undefined) {
                return overrides.throwClubChallenge;
            }
            const challenge = {
                id: "ch-1", fromClubId: clubId, toClubId,
                format, status: "open", winnerClubId: null };
            client.openChallenges.push(challenge);
            return { ok: true, challenge };
        },
        async acceptClubChallenge(challengeId) {
            calls.push(`accept:${challengeId}`);
            client.openChallenges = client.openChallenges.filter(
                (c) => c.id !== challengeId);
            return overrides.acceptClubChallenge !== undefined
                ? overrides.acceptClubChallenge
                : { ok: true, challenge: {
                    id: challengeId, fromClubId: "club-a", toClubId: "club-b",
                    format: "duel", status: "accepted", winnerClubId: null } };
        },
        async recordClubChallengeResult(challengeId, winnerClubId) {
            calls.push(`result:${challengeId}:${winnerClubId}`);
            return overrides.recordClubChallengeResult !== undefined
                ? overrides.recordClubChallengeResult
                : { ok: true, challenge: {
                    id: challengeId, fromClubId: "club-a", toClubId: "club-b",
                    format: "duel", status: "played", winnerClubId } };
        }
    };
    return client;
}

// ============================================================
section("D. ClubsView render + flows + no money data");
// ============================================================

{
    const client = makeClubsClient();
    const view = new ClubsView({ ws5Client: client, document: makeDocument() });
    await view.refresh();
    const text = allText(view.element);
    check("D1 my club renders: name, members, weekly pts",
        text.includes("Rack Kings") &&
        text.includes("3 of 50 members") &&
        text.includes("You lead, level with Cue Crew"));

    // Final Clubs design: landing first for a member
    // (my-club card + Club Clash), chat is its tab.
    check("D2 club landing is first for a member",
        view.tab === "home" && text.includes("CLUB CLASH") &&
        text.includes("CHAT") &&
        text.includes("Good game last night"));
    view.tabButtons.leaderboard.click();
    const boardText = allText(view.element);
    check("D2b the leaderboard tab renders every club, in order",
        boardText.includes("THIS WEEK") &&
        boardText.includes("ALL TIME") &&
        boardText.indexOf("Rack Kings") < boardText.indexOf("Cue Crew"));
    view.tabButtons.chat.click();
    const chatText = allText(view.element);

    check("D3 club chat renders: a member line and a system line",
        chatText.includes("PlayerTwo") &&
        chatText.includes("Good game last night") &&
        chatText.includes("Club challenge: Rack Kings beat Cue Crew (duel)."));

    check("D4 the chat rules are stated on the screen",
        chatText.includes("Same rules as Global Chat") &&
        chatText.includes("max 200 characters"));

    check("D5 the no-fee rule is stated on the screen",
        chatText.includes("no entry fee"));

    check("D6 no hidden-point or wallet figure is rendered",
        !text.includes("HIDDEN-SENTINEL-999") &&
        !text.includes("WALLET-SENTINEL-888"));

    // "JOIN CLUB" belongs to the closed question; a club's own
    // button says JOIN, and only the Find tab has those.
    check("D7 no JOIN button on a club's own pages",
        !buttons(view.element).some((b) => b.textContent === "JOIN"));

    check("D8 the chat tab has its field, the challenge form is there",
        Boolean(view.chatInput) && Boolean(view.sendButton) &&
        chatText.includes("Challenge a club"));
    view.tabButtons.members.click();
    check("D8b a member can leave from the members tab",
        buttons(view.element).some(
            (b) => allText(b).includes("Leave club")));
    view.tabButtons.chat.click();

    // ---- challenge flow: throw, then record the result ----
    // The DOM stub gives a select no value, so the target and
    // format are picked the way a player would before throwing.
    view.targetSelect.value = "club-b";
    view.formatSelect.value = "duel";
    const throwButton = buttonNamed(view.element, "THROW CHALLENGE");
    throwButton.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    check("D9 throwing a challenge sends only the two club ids " +
        "and the format, and shows the challenge",
        client.calls.some((c) => c === "throw:club-a:club-b:duel") &&
        allText(view.element).includes("Rack Kings vs Cue Crew"));

    // The thrown challenge is open, so it offers no result
    // yet. Accept it (as the challenged club would), and the
    // two winner buttons appear.
    await view._acceptChallenge("ch-1");
    const wonButton = buttonNamed(view.element, "Rack Kings WON");
    check("D10 an accepted challenge offers both winners",
        client.calls.includes("accept:ch-1") &&
        wonButton !== undefined &&
        buttonNamed(view.element, "Cue Crew WON") !== undefined);

    wonButton.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    check("D11 recording the result sends only the challenge " +
        "id and the winning club id",
        client.calls.includes("result:ch-1:club-a") &&
        allText(view.element).includes("Rack Kings won the club challenge."));
}

{
    // Accept flow: the challenged club accepts by id.
    const client = makeClubsClient();
    const view = new ClubsView({ ws5Client: client, document: makeDocument() });
    await view.refresh();
    await view._acceptChallenge("ch-9");
    check("D12 accepting by id sends only the challenge id",
        client.calls.includes("accept:ch-9") &&
        view.challenges.some((c) => c.id === "ch-9" && c.status === "accepted"));

    // Chat send: only the text goes. Landing is first
    // now, so open the chat tab like a player would.
    view.tabButtons.chat.click();
    view.chatInput.value = "Hello club";
    await view._sendChat();
    check("D13 sending a chat message sends only its text",
        client.calls.includes("postClubChat:club-a:Hello club"));

    // Leave.
    await view._leaveClub();
    check("D14 leaving sends only the club id",
        client.calls.includes("leaveClub:club-a"));

    // Empty message is refused before any call.
    const before = client.calls.length;
    view.chatInput.value = "   ";
    await view._sendChat();
    check("D15 an empty chat message is refused without a call",
        client.calls.length === before &&
        allText(view.element).includes("Type a message first."));
}

{
    // No club yet: create form + join buttons, no chat section.
    const client = makeClubsClient({ myClub: null });
    const view = new ClubsView({ ws5Client: client, document: makeDocument() });
    await view.refresh();
    const text = allText(view.element);
    check("D16 with no club: Find Clubs first, create + join, no chat feed",
        view.tab === "find" &&
        text.includes("START YOUR OWN CLUB") &&
        buttonNamed(view.element, "CREATE CLUB") !== undefined &&
        buttonNamed(view.element, "JOIN") !== undefined &&
        !text.includes("REQUEST 50 COINS GIFT"));

    view.createInput.value = "New Crew";
    await view._createClub();
    check("D17 creating a club sends only its name",
        client.calls.includes("createClub:New Crew"));
}

{
    // API failure: never throws, leaves an error line.
    const view = new ClubsView({
        ws5Client: {
            async getMyClub() { return { ok: false, reason: "NETWORK_ERROR" }; },
            async getClubLeaderboard() { return { ok: false, reason: "NETWORK_ERROR" }; }
        },
        document: makeDocument()
    });
    let result = null;
    let threw = false;
    try {
        result = await view.refresh();
    } catch {
        threw = true;
    }
    check("D18 a failed clubs call never throws and reports itself",
        threw === false && result && result.ok === false &&
        allText(view.element).includes("could not be loaded"));
}

{
    // Wave 11: the open list loads on refresh - an incoming
    // challenge shows with its ACCEPT button, no id sharing.
    const client = makeClubsClient({
        openChallenges: [
            { id: "ch-in", fromClubId: "club-b",
              fromClubName: "Cue Crew", toClubId: "club-a",
              toClubName: "Rack Kings", format: "duel",
              status: "open", winnerClubId: null,
              hiddenPoint: "HIDDEN-SENTINEL-999",
              walletBalance: "WALLET-SENTINEL-888" },
            { id: "ch-out", fromClubId: "club-a",
              fromClubName: "Rack Kings", toClubId: "club-c",
              toClubName: "Spin Doctors", format: "bracket",
              status: "open", winnerClubId: null }
        ]
    });
    const view = new ClubsView({ ws5Client: client, document: makeDocument() });
    await view.refresh();
    const text = allText(view.element);
    check("D19 refresh loads the open list: incoming + outgoing render",
        client.calls.includes("getClubChallenges") &&
        text.includes("Incoming challenge") &&
        text.includes("Cue Crew vs Rack Kings") &&
        text.includes("Outgoing challenge") &&
        text.includes("Rack Kings vs Spin Doctors") &&
        !text.includes("HIDDEN-SENTINEL-999") &&
        !text.includes("WALLET-SENTINEL-888"));

    // Two ACCEPT buttons exist (accept-by-id first, then the
    // incoming card's); the card's is the last one.
    const acceptButtons = buttons(view.element).filter(
        (b) => b.textContent === "ACCEPT");
    const acceptButton = acceptButtons[acceptButtons.length - 1];
    acceptButton.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    check("D20 accepting from the list reuses the accept path",
        client.calls.includes("accept:ch-in") &&
        view.challenges.some(
            (c) => c.id === "ch-in" && c.status === "accepted") &&
        buttonNamed(view.element, "Rack Kings WON") !== undefined);

    // The accepted challenge leaves the server open list; a
    // refresh must keep it here so the result can be recorded.
    await view.refresh();
    check("D21 refresh keeps the accepted challenge for its result",
        view.challenges.some(
            (c) => c.id === "ch-in" && c.status === "accepted") &&
        buttonNamed(view.element, "Cue Crew WON") !== undefined &&
        allText(view.element).includes("Outgoing challenge"));
}

{
    // A failed list call never throws and never blanks the view.
    const client = makeClubsClient({
        getClubChallenges: { ok: false, reason: "NETWORK_ERROR" }
    });
    const view = new ClubsView({ ws5Client: client, document: makeDocument() });
    let threw = false;
    try {
        await view.refresh();
    } catch {
        threw = true;
    }
    check("D22 a failed challenge-list call never throws",
        threw === false && view.tab === "home" &&
        allText(view.bodyEl).includes("CLUB CLASH"));
}

{
    const ws5 = read("../../../network/Ws5Client.js");
    check("D23 Ws5Client lists club challenges on the clubs route",
        /getClubChallenges:/.test(ws5) &&
        ws5.includes("/clubs/challenges?limit="));
}

// ============================================================
section("E. ReplaysView pure helpers");
// ============================================================

{
    check("E1 chances read as whole percents",
        formatChance(0.62) === "62%" &&
        formatChance(1) === "100%" &&
        formatChance(0) === "0%" &&
        formatChance(null) === "—");

    const nameOf = (id) => (id === "me-1" ? "PlayerOne" : "PlayerTwo");
    check("E2 a shot line names the shot, the player, the pots",
        shotLine({ n: 3, userId: "me-1", potted: [2, 5] }, nameOf) ===
            "Shot 3 · PlayerOne · potted 2, 5");
    check("E3 a shot with no pot, and a foul, read plainly",
        shotLine({ n: 4, userId: "u-2", potted: [], foul: false }, nameOf) ===
            "Shot 4 · PlayerTwo · no pot" &&
        shotLine({ n: 5, userId: "me-1", potted: [], foul: true }, nameOf) ===
            "Shot 5 · PlayerOne · no pot · foul");

    check("E4 a coach line names the ball, the pocket, the chance",
        coachLineText({
            shotNumber: 4, targetBall: 3, pocket: "corner",
            ghost: { x: 0.3, z: 0.4 },
            direction: { x: 0.1, z: -0.2 },
            objectDir: { x: 0.5, z: 0.5 },
            power: 0.7, chance: 0.62, cutDeg: 12
        }) === "Shot 4: pot ball 3 into the corner pocket — 62% " +
            "chance, power 0.70, 12° cut. Aim the cue ball at " +
            "the dashed ghost ball touching ball 3.");
}

// ---- shared fake replay payloads ----

const REPLAY = Object.freeze({
    matchId: "m-123",
    players: [
        { userId: "me-1", username: "PlayerOne" },
        { userId: "u-2", username: "PlayerTwo" }
    ],
    shots: [
        { n: 1, userId: "me-1", dir: { x: 0, z: 1 }, power: 0.8, spin: 0,
          called: 2, first: null, potted: [2], foul: false, reason: null,
          kept: true, over: false, at: "2026-12-12T10:00:00.000Z",
          table: null, stakeUnits: "STAKE-SENTINEL-111",
          payoutUnits: "PAYOUT-SENTINEL-222" },
        { n: 2, userId: "u-2", dir: { x: 0.5, z: 0.5 }, power: 0.6, spin: 0,
          called: 5, first: null, potted: [], foul: false, reason: null,
          kept: true, over: false, at: "2026-12-12T10:01:00.000Z",
          table: null, hiddenPoint: "HIDDEN-SENTINEL-999" },
        { n: 3, userId: "me-1", dir: { x: -0.2, z: 1 }, power: 0.9, spin: 0,
          called: 8, first: null, potted: [8], foul: false, reason: null,
          kept: true, over: true, at: "2026-12-12T10:02:00.000Z",
          table: null }
    ],
    shotCount: 3,
    recordedAt: "2026-12-12T10:02:00.000Z"
});

const COACH = Object.freeze({
    ok: true,
    matchId: "m-123",
    shots: [
        { shotNumber: 2, targetBall: 5, pocket: "side",
          ghost: { x: 0.3, z: 0.4 }, direction: { x: 0.1, z: -0.2 },
          objectDir: { x: 0.5, z: 0.5 }, power: 0.7, chance: 0.62,
          cutDeg: 12, hiddenPoint: "HIDDEN-SENTINEL-999",
          walletAddress: "WALLET-SENTINEL-888" }
    ],
    missed: 1,
    skippedNoTable: 0
});

function makeReplaysClient(overrides = {}) {
    const calls = [];
    return {
        calls,
        async getReplay(matchId) {
            calls.push(`getReplay:${matchId}`);
            return overrides.getReplay !== undefined
                ? overrides.getReplay
                : { ok: true, replay: REPLAY };
        },
        async getSlowMoLastShot(matchId) {
            calls.push(`getSlowMo:${matchId}`);
            return overrides.getSlowMoLastShot !== undefined
                ? overrides.getSlowMoLastShot
                : { ok: true, matchId,
                    shot: REPLAY.shots[2], slowMoFactor: 0.25,
                    phases: ["aim", "strike", "travel", "contact", "settle"] };
        },
        async shareReplay(matchId) {
            calls.push(`share:${matchId}`);
            return overrides.shareReplay !== undefined
                ? overrides.shareReplay
                : { ok: true, token: "tok-abc", matchId };
        },
        async getCoach(matchId) {
            calls.push(`getCoach:${matchId}`);
            return overrides.getCoach !== undefined
                ? overrides.getCoach
                : { ...COACH };
        }
    };
}

// ============================================================
section("F. ReplaysView render + flows + no money data");
// ============================================================

{
    const client = makeReplaysClient();
    const view = new ReplaysView({ ws5Client: client, document: makeDocument() });
    const result = await view.load("m-123");
    const text = allText(view.element);
    check("F1 loading a replay sends only the match id",
        result && result.ok === true &&
        client.calls.includes("getReplay:m-123"));

    check("F2 the match renders: both players, the shot count",
        text.includes("Pla### vs Pla###") &&
        text.includes("3 shots"));

    check("F3 every recorded shot renders, shot by shot",
        text.includes("Shot 1 · PlayerOne · potted 2") &&
        text.includes("Shot 2 · PlayerTwo · no pot") &&
        text.includes("Shot 3 · PlayerOne · potted 8 · match over"));

    // RE-BASELINED Step357b: counter is SHOT n OF m in the
    // player bar; scrub aria-label keeps Shot n of m.
    check("F4 the first shot is current, with a step counter",
        text.includes("SHOT 1 OF 3") &&
        findByClass(view.element, "p3d-replays__shotcount")
            .some((n) => n.textContent === "SHOT 1 OF 3") &&
        findByClass(view.element, "p3d-replays__shot--current").length === 1);

    check("F5 no stake, payout or hidden-point figure is rendered",
        !text.includes("STAKE-SENTINEL-111") &&
        !text.includes("PAYOUT-SENTINEL-222") &&
        !text.includes("HIDDEN-SENTINEL-999"));

    // Step through the shots.
    buttons(view.element).find((b)=>b.getAttribute&&b.getAttribute("aria-label")==="Next shot").click();
    await new Promise((r)=>setTimeout(r,0)); // Step421F1 async seek
    check("F6 stepping forward moves the current shot",
        view.currentShot === 1 &&
        allText(view.element).includes("SHOT 2 OF 3") &&
        findByClass(view.element, "p3d-replays__shot--current").length === 1);
    buttons(view.element).find((b)=>b.getAttribute&&b.getAttribute("aria-label")==="Previous shot").click();
    await new Promise((r)=>setTimeout(r,0));
    check("F7 stepping back moves it back",
        view.currentShot === 0 &&
        allText(view.element).includes("SHOT 1 OF 3") &&
        findByClass(view.element, "p3d-replays__shot--current").length === 1);

    // Slow-mo.
    await view.slowMoLastShot();
    check("F8 slow-mo shows the factor, the phases and the last shot",
        client.calls.includes("getSlowMo:m-123") &&
        allText(view.element).includes("0.25× speed") &&
        allText(view.element).includes("aim → strike → travel → contact → settle") &&
        allText(view.element).includes("Shot 3 · PlayerOne · potted 8"));

    // Share.
    await view.shareReplay();
    // RE-BASELINED 2026-12-15 (P1-4 recipient UI): the
    // minted link is the page link the recipient opens
    // (#replay-share=<token>), not the raw API path that
    // showed them JSON. The API path still parses when
    // pasted (ShareSlowMoTest A2).
    check("F9 sharing mints a token link, and the link is the page link",
        client.calls.includes("share:m-123") &&
        allText(view.element).includes("/#replay-share=tok-abc"));

    // Coach.
    await view.loadCoach();
    const coachText = allText(view.element);
    check("F10 the coach lines render with ball, pocket, chance",
        client.calls.includes("getCoach:m-123") &&
        coachText.includes("SHOT COACH") &&
        coachText.includes("Shot 2: pot ball 5 into the side pocket") &&
        coachText.includes("62% chance") &&
        coachText.includes("1 missed shot"));

    check("F11 the coach lines carry no hidden-point or wallet data",
        !coachText.includes("HIDDEN-SENTINEL-999") &&
        !coachText.includes("WALLET-SENTINEL-888"));
}

{
    // Failure: unknown match, and a throwing client.
    const view = new ReplaysView({
        ws5Client: makeReplaysClient({
            getReplay: { ok: false, reason: "REPLAY_NOT_FOUND" }
        }),
        document: makeDocument()
    });
    let result = null;
    let threw = false;
    try {
        result = await view.load("m-missing");
    } catch {
        threw = true;
    }
    check("F12 an unknown match never throws and says so",
        threw === false && result && result.ok === false &&
        result.reason === "REPLAY_NOT_FOUND" &&
        allText(view.element).includes("could not be loaded"));

    const throwing = new ReplaysView({
        ws5Client: {
            async getReplay() { throw new Error("boom"); }
        },
        document: makeDocument()
    });
    threw = false;
    try {
        result = await throwing.load("m-123");
    } catch {
        threw = true;
    }
    check("F13 a throwing client never throws either",
        threw === false && result && result.ok === false);

    const empty = new ReplaysView({
        ws5Client: makeReplaysClient(),
        document: makeDocument()
    });
    check("F14 an empty match id is refused without a call",
        (await empty.load("   ")).reason === "EMPTY_MATCH_ID");

    // RE-BASELINED 2026-12-15 (replay list): refresh() is
    // load-on-entry for the own-matches list now, not a
    // no-op - with no match loaded it still loads the list
    // (this client has no list call, so the list is the
    // honest empty state) and reports ok.
    check("F15 refresh with no match loaded loads the list",
        (await empty.refresh()).ok === true &&
        Array.isArray(empty.matches));
}

// ============================================================
section("G. wiring: views, menus, main3d");
// ============================================================

{
    check("G1 the three views exist in ViewState",
        VIEW.SEASONS === "SEASONS" &&
        VIEW.CLUBS === "CLUBS" &&
        VIEW.REPLAYS === "REPLAYS");

    const vs = new ViewState();
    const doc = makeDocument();
    const el = () => {
        const n = doc.createElement("div");
        return n;
    };
    const seasonsEl = el();
    const clubsEl = el();
    const replaysEl = el();
    check("G2 the three views register and show, hiding each other",
        vs.register(VIEW.SEASONS, seasonsEl) === true &&
        vs.register(VIEW.CLUBS, clubsEl) === true &&
        vs.register(VIEW.REPLAYS, replaysEl) === true &&
        vs.show(VIEW.SEASONS) === true &&
        vs.isVisible(VIEW.SEASONS) === true &&
        vs.isVisible(VIEW.CLUBS) === false &&
        vs.show(VIEW.CLUBS) === true &&
        vs.isVisible(VIEW.SEASONS) === false &&
        vs.isVisible(VIEW.CLUBS) === true);
}

{
    // 2026-12-13: NOTIFICATIONS joined the bottom menu after
    // REPLAYS, so the full list was eleven then. RE-BASELINED
    // 2026-12-15 (affiliate tracking, plan §7): INVITE joined
    // last, twelve now; the three WS5 entries are still
    // there, in order, each with its icon.
    // Wave 24-B: CLUBS is a bar entry; SEASONS/REPLAYS are
    // drawer destinations with icons.
    check("G3 bar carries CLUBS; all three keep their icons",
        PAGE_NAV_ITEMS.map((i) => i.id).join() ===
            "leaderboard,shop,play,clubs,profile" &&
        ["seasons", "clubs", "replays"].every((id) =>
            typeof NAV_ICONS[id] === "string" &&
            NAV_ICONS[id].startsWith("<svg")));
}

{
    // The lobby menu carries them too, with icons, in order.
    const lobby = new LobbyView({
        authClient: { userId: "playerA", accessToken: "t", logout() {} },
        walletClient: {
            async getMyWallet() {
                return { ok: true, wallet: {
                    availableBalance: 0, lockedBalance: 0, currency: "USDT"
                } };
            }
        },
        document: makeDocument(),
        onNavigate: () => {}
    });
    const ids = Object.keys(lobby.navEls);
    // 2026-12-13: NOTIFICATIONS joined the lobby menu after
    // REPLAYS. RE-BASELINED 2026-12-15 (affiliate tracking,
    // plan §7): INVITE joined last, so the WS5 three are the
    // five-from-last now, same order.
    // RE-BASELINED 2026-12-15 (Settings section 2 + 9):
    // SETTINGS joined last, six-from-last now, same order.
    check("G4 home carries clubs icon + season bar; drawer replays",
        ids.includes("clubs") && ids.includes("seasons") &&
        Boolean(lobby.drawer.items.replays), ids.join());
    check("G5 each navigates with one click handler",
        ["seasons", "clubs"].every((id) =>
            lobby.navEls[id].listenerCount("click") === 1) &&
        lobby.drawer.items.replays.listenerCount("click") === 1);
}

{
    const main = read("../../main3d.js");
    // Wave 8 perf: the three views are lazy (dynamic import
    // through ui/lazyView.js) - same construction on
    // Ws5Client, deferred off first paint.
    check("G6 main3d builds the three views on Ws5Client (lazy)",
        /import\("\.\/ui\/SeasonsView\.js"\)/.test(main) &&
        /import\("\.\/ui\/ClubsView\.js"\)/.test(main) &&
        /import\("\.\/ui\/ReplaysView\.js"\)/.test(main) &&
        /import\("\.\.\/network\/Ws5Client\.js"\)/.test(main) &&
        /new SeasonsView\(\{\s*ws5Client: Ws5Client,/.test(main) &&
        /new ClubsView\(\{\s*ws5Client: Ws5Client,/.test(main) &&
        /new ReplaysView\(\{\s*ws5Client: Ws5Client,/.test(main));

    check("G7 main3d registers the three views with ViewState",
        /viewState\.register\(VIEW\.SEASONS, seasonsView\.element\);/.test(main) &&
        /viewState\.register\(VIEW\.CLUBS, clubsView\.element\);/.test(main) &&
        /viewState\.register\(VIEW\.REPLAYS, replaysView\.element\);/.test(main));

    check("G8 the lobby routes to them, refetching on entry",
        /if \(id === "seasons"\) \{\s*viewState\.show\(VIEW\.SEASONS\);\s*seasonsView\.refresh\(\);/.test(main) &&
        /if \(id === "clubs"\) \{\s*viewState\.show\(VIEW\.CLUBS\);\s*clubsView\.refresh\(\);/.test(main) &&
        /if \(id === "replays"\) \{\s*viewState\.show\(VIEW\.REPLAYS\);\s*replaysView\.refresh\(\);/.test(main));

    // Step343: chrome.json Clubs tabBar:true; Replays is a
    // Step341 task page (null). No-tab pages keep their Back
    // (Step338 Venues / Step340 Wallet precedent) - hiding
    // Replays/Notifications Back trapped both pages, so they
    // left the hide list; tab pages stay hidden.
    check("G9 menu per chrome.json; no-tab pages keep Back, " +
        "tab pages hide BACK TO LOBBY",
        /\[VIEW\.SEASONS\]: "none",/.test(main) &&
        /\[VIEW\.CLUBS\]: "clubs",/.test(main) &&
        /\[VIEW\.REPLAYS\]: null/.test(main) &&
        /for \(const page of \[profileView, leaderboardView, friendsView,\s*challengesBoard,\s*seasonsView, clubsView, coachDrillsView\]\)/.test(main));

    // 2026-12-15: registration without mounting shipped these
    // pages unreachable (show() flipped display on elements
    // outside the document). Pin the mounts themselves.
    check("G10 main3d mounts the three views into the container",
        /seasonsView\.mount\(container\);/.test(main) &&
        /clubsView\.mount\(container\);/.test(main) &&
        /replaysView\.mount\(container\);/.test(main));
}

// ============================================================
section("H. club-chat Block (Step 186)");
// ============================================================

{
    const tick = async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        await new Promise((resolve) => setTimeout(resolve, 0));
    };
    const blockButtons = (view) => buttons(view.element)
        .filter((b) => String(b.textContent).trim() === "Block");
    const chat = {
        ok: true,
        messages: [
            { username: "MePlayer", body: "my own line",
              kind: "message" },
            { username: "PlayerTwo", body: "other line one",
              kind: "message" },
            { username: "PlayerTwo", body: "other line two",
              kind: "message" },
            { body: "Club challenge: Rack Kings won.",
              kind: "system" },
            { username: "PlayerTwo", body: "a card, not speech",
              kind: "challenge" },
            { username: null, body: "nameless line",
              kind: "message" }
        ],
        slowMode: false
    };
    const makeBlockClient = (result) => {
        const calls = [];
        return {
            calls,
            async blockUser(username) {
                calls.push(username);
                if (result instanceof Error) throw result;
                return result;
            }
        };
    };

    // Identity known (different case): Block on the other
    // member's two lines only - not own, system, card or
    // nameless. These payloads carry no message id, so no
    // Report either (Step 187: no id, no real route to
    // hit - section I pins Report where ids exist).
    let identity = "meplayer";
    const blockClient = makeBlockClient(
        { ok: true, blocked: true, username: "PlayerTwo" });
    const view = new ClubsView({
        ws5Client: makeClubsClient({ chat }),
        chatClient: blockClient,
        getCurrentUsername: () => identity,
        document: makeDocument()
    });
    await view.refresh();
    view.tabButtons.chat.click(); // landing first; open chat
    check("H1 Block on other members only: own (any case), " +
        "system, card and nameless lines carry none",
        blockButtons(view).length === 2);
    // RE-BASELINED Step 187 (2026-12-19): club Report is
    // real now (POST /api/clubs/:id/chat/:messageId/report),
    // so the old "no Report anywhere" pin is replaced by
    // its surviving half - a line with no public id still
    // carries no Report button. Section I pins the rest.
    check("H2 no Report button on id-less club lines " +
        "(no id, no real route to hit)",
        !buttons(view.element).some((b) =>
            String(b.textContent).trim() === "Report"));

    // Identity learned after construction counts at render
    // time; unknown identity keeps every player button and
    // the server decides (Step 184 rule).
    identity = null;
    view._render();
    check("H3 unknown identity keeps Block on own-named lines too",
        blockButtons(view).length === 3);
    identity = "MEPLAYER";
    view._render();
    check("H4 identity learned after construction hides own again",
        blockButtons(view).length === 2);

    // Click: blocks by username only, drops the author's
    // lines at once, keeps everyone else's, says so.
    blockButtons(view)[0].click();
    await tick();
    const afterBlock = allText(view.element);
    check("H5 clicking Block sends only the username",
        blockClient.calls.join() === "PlayerTwo");
    check("H6 a successful block drops the author's lines, " +
        "keeps own/system lines, and reports it",
        !afterBlock.includes("other line one") &&
        !afterBlock.includes("other line two") &&
        afterBlock.includes("my own line") &&
        afterBlock.includes("Club challenge: Rack Kings won.") &&
        view.statusEl.textContent.includes("Blocked PlayerTwo") &&
        blockButtons(view).length === 0);

    // Refusal surfaces in plain words; nothing is removed.
    const refused = new ClubsView({
        ws5Client: makeClubsClient({ chat }),
        chatClient: makeBlockClient(
            { ok: false, reason: "CANNOT_BLOCK_SELF" }),
        getCurrentUsername: () => null,
        document: makeDocument()
    });
    await refused.refresh();
    refused.tabButtons.chat.click(); // landing first; open chat
    blockButtons(refused)[0].click();
    await tick();
    check("H7 a server refusal surfaces and removes nothing",
        refused.statusEl.textContent ===
            "You can't block yourself." &&
        allText(refused.element).includes("my own line"));

    // A throwing client and an unwired client both surface
    // a status, never throw.
    const throwing = new ClubsView({
        ws5Client: makeClubsClient({ chat }),
        chatClient: makeBlockClient(new Error("boom")),
        getCurrentUsername: () => "MePlayer",
        document: makeDocument()
    });
    await throwing.refresh();
    throwing.tabButtons.chat.click(); // landing first; open chat
    blockButtons(throwing)[0].click();
    await tick();
    check("H8 a throwing block client surfaces a status",
        throwing.statusEl.textContent.includes("Try again") &&
        allText(throwing.element).includes("other line one"));

    const unwired = new ClubsView({
        ws5Client: makeClubsClient({ chat }),
        getCurrentUsername: () => { throw new Error("boom"); },
        document: makeDocument()
    });
    await unwired.refresh();
    unwired.tabButtons.chat.click(); // landing first; open chat
    check("H9 a throwing identity getter degrades to unknown",
        blockButtons(unwired).length === 3);
    blockButtons(unwired)[0].click();
    await tick();
    check("H10 an unwired chat client surfaces a status",
        unwired.statusEl.textContent.includes("Try again"));

    // main3d wires the real ChatClient + live username.
    const main = read("../../main3d.js");
    check("H11 main3d wires chatClient + getCurrentUsername " +
        "into ClubsView",
        /new ClubsView\(\{[\s\S]*?chatClient: ChatClient,[\s\S]*?getCurrentUsername: \(\) => AuthClient\.username,/.test(main));
}

// ============================================================
section("I. club-chat Report (Step 187)");
// ============================================================

{
    const tick = async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        await new Promise((resolve) => setTimeout(resolve, 0));
    };
    const reportButtons = (view) => buttons(view.element)
        .filter((b) => String(b.textContent).trim() === "Report");
    const blockButtons = (view) => buttons(view.element)
        .filter((b) => String(b.textContent).trim() === "Block");
    const chat = {
        ok: true,
        messages: [
            { id: "club-club-a-1", username: "MePlayer",
              body: "my own line", kind: "message" },
            { id: "club-club-a-2", username: "PlayerTwo",
              body: "other line one", kind: "message" },
            { id: "club-club-a-3", username: "PlayerTwo",
              body: "other line two", kind: "message" },
            { id: "club-club-a-4",
              body: "Club challenge: Rack Kings won.",
              kind: "system" },
            { id: "club-club-a-5", username: "PlayerTwo",
              body: "a card, not speech", kind: "challenge" },
            { id: "club-club-a-6", username: null,
              body: "nameless line", kind: "message" }
        ],
        slowMode: false
    };
    const makeReportClient = (result) => {
        const calls = [];
        return {
            calls,
            async blockUser() {
                return { ok: true, blocked: true };
            },
            async reportClubMessage(clubId, messageId) {
                calls.push(`${clubId}:${messageId}`);
                if (result instanceof Error) throw result;
                return result;
            }
        };
    };

    // Identity known (different case): Report beside Block
    // on the other member's two lines only - not own,
    // system, card or nameless.
    let identity = "meplayer";
    const reportClient = makeReportClient(
        { ok: true, reportCount: 1, hidden: false });
    const view = new ClubsView({
        ws5Client: makeClubsClient({ chat }),
        chatClient: reportClient,
        getCurrentUsername: () => identity,
        document: makeDocument()
    });
    await view.refresh();
    view.tabButtons.chat.click(); // landing first; open chat
    check("I1 Report on other members only: own (any case), " +
        "system, card and nameless lines carry none",
        reportButtons(view).length === 2 &&
        blockButtons(view).length === 2);

    // Unknown identity keeps Report on own-named lines too;
    // the server refuses CANNOT_REPORT_OWN (Step 184 rule).
    identity = null;
    view._render();
    check("I2 unknown identity keeps Report on own-named lines",
        reportButtons(view).length === 3);
    identity = "MEPLAYER";
    view._render();
    check("I3 identity learned after construction hides own again",
        reportButtons(view).length === 2);

    // Click: reports this club's message by public id only,
    // status mirrors Global Chat's count wording, and the
    // line stays (not hidden yet).
    reportButtons(view)[0].click();
    await tick();
    check("I4 clicking Report sends club id + message id only",
        reportClient.calls.join() === "club-a:club-club-a-2");
    check("I5 a counted report says so and keeps the line",
        view.statusEl.textContent === "Reported (1 of 3)." &&
        allText(view.element).includes("other line one"));

    // The hiding report removes the line at once.
    const hiding = new ClubsView({
        ws5Client: makeClubsClient({ chat }),
        chatClient: makeReportClient(
            { ok: true, reportCount: 3, hidden: true }),
        getCurrentUsername: () => "MePlayer",
        document: makeDocument()
    });
    await hiding.refresh();
    hiding.tabButtons.chat.click(); // landing first; open chat
    reportButtons(hiding)[0].click();
    await tick();
    const afterHide = allText(hiding.element);
    check("I6 a hiding report removes the line at once, " +
        "keeps the rest, and says so in Global's words",
        !afterHide.includes("other line one") &&
        afterHide.includes("other line two") &&
        afterHide.includes("my own line") &&
        hiding.statusEl.textContent ===
            "Reported — that message is now hidden." &&
        reportButtons(hiding).length === 1);

    // Refusals surface in Global Chat's exact words and
    // remove nothing.
    for (const [reason, words] of [
        ["ALREADY_REPORTED", "You already reported that message."],
        ["CANNOT_REPORT_OWN", "You can't report your own message."],
        ["MESSAGE_NOT_FOUND", "That message is gone."]
    ]) {
        const refused = new ClubsView({
            ws5Client: makeClubsClient({ chat }),
            chatClient: makeReportClient({ ok: false, reason }),
            getCurrentUsername: () => null,
            document: makeDocument()
        });
        await refused.refresh();
        refused.tabButtons.chat.click(); // landing first; open chat
        reportButtons(refused)[0].click();
        await tick();
        check(`I7 ${reason} surfaces in Global's words, ` +
            "removes nothing",
            refused.statusEl.textContent === words &&
            allText(refused.element).includes("my own line"));
    }

    // A throwing client and an unwired client both surface
    // a status, never throw.
    const throwing = new ClubsView({
        ws5Client: makeClubsClient({ chat }),
        chatClient: makeReportClient(new Error("boom")),
        getCurrentUsername: () => "MePlayer",
        document: makeDocument()
    });
    await throwing.refresh();
    throwing.tabButtons.chat.click(); // landing first; open chat
    reportButtons(throwing)[0].click();
    await tick();
    check("I8 a throwing report client surfaces a status",
        throwing.statusEl.textContent.includes("Try again") &&
        allText(throwing.element).includes("other line one"));

    const unwired = new ClubsView({
        ws5Client: makeClubsClient({ chat }),
        getCurrentUsername: () => "MePlayer",
        document: makeDocument()
    });
    await unwired.refresh();
    unwired.tabButtons.chat.click(); // landing first; open chat
    reportButtons(unwired)[0].click();
    await tick();
    check("I9 an unwired chat client surfaces a status",
        unwired.statusEl.textContent.includes("Try again"));

    // The client method hits the real club route, and the
    // view renders text only (no innerHTML anywhere).
    const chatClient = read("../../../network/ChatClient.js");
    const clubsView = read("../ClubsView.js");
    check("I10 ChatClient.reportClubMessage posts to the " +
        "club report route",
        /reportClubMessage\(clubId, messageId, reason\)/.test(chatClient) &&
        chatClient.includes("/chat/${encodeURIComponent(messageId)}/report"));
    check("I11 ClubsView still renders text only",
        !clubsView.includes("innerHTML"));
}

// ============================================================
section("J. club-chat live hide announce (Step 191)");
// ============================================================

{
    const chat = {
        ok: true,
        messages: [
            { id: "club-club-a-1", username: "MePlayer",
              body: "my own line", kind: "message" },
            { id: "club-club-a-2", username: "PlayerTwo",
              body: "hide me live", kind: "message" },
            { id: "club-club-a-3", username: "PlayerTwo",
              body: "keep me live", kind: "message" }
        ],
        slowMode: false
    };
    const makeSocket = () => {
        const socket = {
            handlers: new Map(),
            emitted: [],
            on(event, fn) {
                const list = socket.handlers.get(event) || [];
                list.push(fn);
                socket.handlers.set(event, list);
            },
            off(event, fn) {
                const list = (socket.handlers.get(event) || [])
                    .filter((f) => f !== fn);
                socket.handlers.set(event, list);
            },
            emit(event, payload) {
                socket.emitted.push({ event, payload });
            },
            fire(event, payload) {
                for (const fn of
                        socket.handlers.get(event) || []) {
                    fn(payload);
                }
            },
            handlerCount(event) {
                return (socket.handlers.get(event) || []).length;
            },
            sent(event) {
                return socket.emitted.filter(
                    (e) => e.event === event);
            }
        };
        return socket;
    };

    const socket = makeSocket();
    const client = makeClubsClient({ chat });
    const view = new ClubsView({
        ws5Client: client,
        getCurrentUsername: () => "MePlayer",
        getSocket: () => socket,
        document: makeDocument()
    });
    await view.refresh();
    view.tabButtons.chat.click(); // landing first; open chat
    check("J1 refresh binds one hide handler and joins " +
        "my club's room once",
        socket.handlerCount("clubChat:messageHidden") === 1 &&
        socket.sent("clubChat:join").length === 1 &&
        socket.sent("clubChat:join")[0].payload.clubId ===
            "club-a",
        JSON.stringify(socket.emitted));

    // Re-entry refresh: no second handler. The join IS
    // re-emitted (Step 193): it is idempotent server-side,
    // and the chat drawer's club tab shares this socket
    // and leaves the room when it closes - re-joining on
    // sync stops that leave stranding this view.
    await view.refresh();
    view.tabButtons.chat.click(); // landing first; open chat
    check("J2 a second refresh stacks no handler and " +
        "re-joins idempotently",
        socket.handlerCount("clubChat:messageHidden") === 1 &&
        socket.sent("clubChat:join").length === 2);

    // Another club's hide event is ignored; a malformed
    // payload is ignored too.
    socket.fire("clubChat:messageHidden",
        { clubId: "club-b", id: "club-club-a-2" });
    socket.fire("clubChat:messageHidden", {});
    socket.fire("clubChat:messageHidden", null);
    check("J3 another club's event (and junk) removes nothing",
        allText(view.element).includes("hide me live") &&
        view.chatMessages.length === 3);

    // My club's event removes the line live: no refetch, no
    // re-render - the compose box and its draft survive.
    const inputBefore = view.chatInput;
    view.chatInput.value = "draft not sent";
    const fetchesBefore = client.calls
        .filter((c) => c.startsWith("getClubChat")).length;
    socket.fire("clubChat:messageHidden",
        { clubId: "club-a", id: "club-club-a-2" });
    const afterHide = allText(view.element);
    check("J4 the live event removes the line at once, " +
        "keeps the rest",
        !afterHide.includes("hide me live") &&
        afterHide.includes("keep me live") &&
        afterHide.includes("my own line") &&
        view.chatMessages.length === 2);
    check("J5 removal is node-level: no refetch, compose " +
        "box and draft untouched",
        client.calls.filter((c) =>
            c.startsWith("getClubChat")).length ===
            fetchesBefore &&
        view.chatInput === inputBefore &&
        view.chatInput.value === "draft not sent");

    // The same event again is a no-op, not an error.
    socket.fire("clubChat:messageHidden",
        { clubId: "club-a", id: "club-club-a-2" });
    check("J6 a repeat event changes nothing",
        view.chatMessages.length === 2 &&
        allText(view.element).includes("keep me live"));

    // close(): handler removed, room left, later events
    // (even if a stale handler fired) remove nothing -
    // there is no handler left to fire.
    view.close();
    check("J7 close removes the handler and leaves the room",
        socket.handlerCount("clubChat:messageHidden") === 0 &&
        socket.sent("clubChat:leave").length === 1 &&
        socket.sent("clubChat:leave")[0].payload.clubId ===
            "club-a");
    socket.fire("clubChat:messageHidden",
        { clubId: "club-a", id: "club-club-a-3" });
    check("J8 after close, a hide event removes nothing",
        allText(view.element).includes("keep me live") &&
        view.chatMessages.length === 2);

    // Re-entry: refresh rebinds exactly one handler and
    // rejoins; live removal works again.
    await view.refresh();
    view.tabButtons.chat.click(); // landing first; open chat
    check("J9 re-entry rebinds once and rejoins the room",
        socket.handlerCount("clubChat:messageHidden") === 1 &&
        socket.sent("clubChat:join").length === 3);
    socket.fire("clubChat:messageHidden",
        { clubId: "club-a", id: "club-club-a-3" });
    check("J10 live removal works after re-entry",
        !allText(view.element).includes("keep me live"));

    // Club change: leave the old room before joining the
    // new one.
    client.myClub = { ...MY_CLUB, id: "club-b",
        name: "Sharks" };
    await view.refresh();
    view.tabButtons.chat.click(); // landing first; open chat
    const roomEvents = socket.emitted
        .filter((e) => e.event.startsWith("clubChat:"))
        .map((e) => `${e.event}:${e.payload.clubId}`)
        .join("|");
    check("J11 a club change leaves the old room first",
        roomEvents.endsWith(
            "clubChat:leave:club-a|clubChat:join:club-b"),
        roomEvents);

    // No socket / throwing getter: refresh still works,
    // history fetch remains the delivery path.
    const noSocket = new ClubsView({
        ws5Client: makeClubsClient({ chat }),
        getCurrentUsername: () => "MePlayer",
        document: makeDocument()
    });
    await noSocket.refresh();
    noSocket.tabButtons.chat.click(); // landing first; open chat
    const throwingSocket = new ClubsView({
        ws5Client: makeClubsClient({ chat }),
        getCurrentUsername: () => "MePlayer",
        getSocket: () => { throw new Error("boom"); },
        document: makeDocument()
    });
    await throwingSocket.refresh();
    throwingSocket.tabButtons.chat.click(); // landing first; open chat
    check("J12 no socket (or a throwing getter) refreshes " +
        "fine and renders history",
        allText(noSocket.element).includes("hide me live") &&
        allText(throwingSocket.element)
            .includes("hide me live"));

    // Back button closes the live binding too.
    const socket2 = makeSocket();
    let backed = false;
    const backView = new ClubsView({
        ws5Client: makeClubsClient({ chat }),
        getCurrentUsername: () => "MePlayer",
        getSocket: () => socket2,
        onBack: () => { backed = true; },
        document: makeDocument()
    });
    await backView.refresh();
    backView.tabButtons.chat.click(); // landing first; open chat
    backView.backButton.click();
    check("J13 Back drops the handler, leaves the room, " +
        "and still navigates",
        backed === true &&
        socket2.handlerCount("clubChat:messageHidden") === 0 &&
        socket2.sent("clubChat:leave").length === 1);

    // main3d wires the live socket into ClubsView.
    const main = read("../../main3d.js");
    check("J14 main3d wires getSocket into ClubsView",
        /new ClubsView\(\{[\s\S]*?getSocket: \(\) => network\.socket,/.test(main));
}

// ============================================================
section("K. club-chat live message announce (Step 195)");
// ============================================================

{
    const chat = {
        ok: true,
        messages: [
            { id: "club-club-a-1", username: "MePlayer",
              body: "my own line", kind: "message" },
            { id: "club-club-a-2", username: "PlayerTwo",
              body: "history line", kind: "message" }
        ],
        slowMode: false
    };
    const makeSocket = () => {
        const socket = {
            handlers: new Map(),
            emitted: [],
            on(event, fn) {
                const list = socket.handlers.get(event) || [];
                list.push(fn);
                socket.handlers.set(event, list);
            },
            off(event, fn) {
                const list = (socket.handlers.get(event) || [])
                    .filter((f) => f !== fn);
                socket.handlers.set(event, list);
            },
            emit(event, payload) {
                socket.emitted.push({ event, payload });
            },
            fire(event, payload) {
                for (const fn of
                        socket.handlers.get(event) || []) {
                    fn(payload);
                }
            },
            handlerCount(event) {
                return (socket.handlers.get(event) || []).length;
            },
            sent(event) {
                return socket.emitted.filter(
                    (e) => e.event === event);
            }
        };
        return socket;
    };
    const liveMsg = (id, body, extra = {}) => ({
        clubId: "club-a",
        message: {
            id, username: "PlayerTwo", body,
            kind: "message",
            createdAt: "2026-12-19T10:00:00.000Z",
            featuredBadge: null, ...extra
        }
    });

    const socket = makeSocket();
    const client = makeClubsClient({ chat });
    const view = new ClubsView({
        ws5Client: client,
        getCurrentUsername: () => "MePlayer",
        getSocket: () => socket,
        document: makeDocument()
    });
    await view.refresh();
    view.tabButtons.chat.click(); // landing first; open chat
    await view.refresh();
    view.tabButtons.chat.click(); // landing first; open chat
    check("K1 refresh binds exactly one message handler",
        socket.handlerCount("clubChat:message") === 1 &&
        socket.handlerCount("clubChat:messageHidden") === 1);

    socket.fire("clubChat:message",
        { ...liveMsg("club-club-a-9", "other club"),
          clubId: "club-b" });
    socket.fire("clubChat:message", {});
    socket.fire("clubChat:message", null);
    socket.fire("clubChat:message",
        { clubId: "club-a", message: { body: "no id" } });
    socket.fire("clubChat:message",
        { clubId: "club-a", message: { id: "x-1" } });
    check("K2 another club / junk appends nothing",
        view.chatMessages.length === 2 &&
        !allText(view.element).includes("other club"));

    // Live append: node-level, draft + scroll survive, no
    // refetch, adversarial fields dropped, body as text.
    const inputBefore = view.chatInput;
    view.chatInput.value = "draft not sent";
    view._chatListEl.scrollTop = 42;
    view._chatListEl.clientHeight = 100;
    view._chatListEl.scrollHeight = 1000;
    const fetchesBefore = client.calls
        .filter((c) => c.startsWith("getClubChat")).length;
    socket.fire("clubChat:message",
        liveMsg("club-club-a-3", "<b>live hello</b>", {
            userId: "u-secret", balance: "WALLET-999",
            hiddenPoint: "HIDDEN-999" }));
    const afterLive = allText(view.element);
    check("K3 the live line appends at once, as text",
        afterLive.includes("<b>live hello</b>") &&
        view.chatMessages.length === 3 &&
        view.chatMessages.at(-1).id === "club-club-a-3");
    check("K4 only public fields are stored or rendered",
        Object.keys(view.chatMessages.at(-1)).sort().join() ===
            "body,createdAt,featuredBadge,id,kind,publicUid,username" &&
        !afterLive.includes("WALLET-999") &&
        !afterLive.includes("HIDDEN-999") &&
        !afterLive.includes("u-secret"));
    check("K5 append is node-level: no refetch, draft, " +
        "compose node and scroll untouched",
        client.calls.filter((c) =>
            c.startsWith("getClubChat")).length ===
            fetchesBefore &&
        view.chatInput === inputBefore &&
        view.chatInput.value === "draft not sent" &&
        view._chatListEl.scrollTop === 42);
    check("K6 the live row carries Report/Block like history",
        allText(view._chatNodes.get("club-club-a-3"))
            .includes("Report") &&
        allText(view._chatNodes.get("club-club-a-3"))
            .includes("Block"));

    // Dedupe: same live event again, and a history id.
    socket.fire("clubChat:message",
        liveMsg("club-club-a-3", "<b>live hello</b>"));
    socket.fire("clubChat:message",
        liveMsg("club-club-a-2", "history line"));
    check("K7 repeat / already-fetched ids never double",
        view.chatMessages.length === 3 &&
        view.chatMessages.filter(
            (m) => m.id === "club-club-a-3").length === 1);

    // Author race: my live line lands first, then the
    // post-response refetch serves it in history - still
    // exactly one copy after the refresh render.
    socket.fire("clubChat:message", {
        clubId: "club-a",
        message: { id: "club-club-a-4", username: "MePlayer",
            body: "mine live", kind: "message",
            createdAt: null, featuredBadge: null }
    });
    chat.messages = [...chat.messages,
        { id: "club-club-a-3", username: "PlayerTwo",
          body: "<b>live hello</b>", kind: "message" },
        { id: "club-club-a-4", username: "MePlayer",
          body: "mine live", kind: "message" }];
    await view.refresh();
    view.tabButtons.chat.click(); // landing first; open chat
    check("K8 live-then-refetch keeps one copy of each",
        view.chatMessages.filter(
            (m) => m.id === "club-club-a-4").length === 1 &&
        view.chatMessages.filter(
            (m) => m.id === "club-club-a-3").length === 1 &&
        socket.handlerCount("clubChat:message") === 1);

    // close(): handler removed, later events append
    // nothing; re-entry rebinds exactly once.
    view.close();
    check("K9 close removes the message handler",
        socket.handlerCount("clubChat:message") === 0 &&
        socket.handlerCount("clubChat:messageHidden") === 0);
    socket.fire("clubChat:message",
        liveMsg("club-club-a-5", "after close"));
    check("K10 after close, a live event appends nothing",
        !view.chatMessages.some(
            (m) => m.id === "club-club-a-5"));
    await view.refresh();
    view.tabButtons.chat.click(); // landing first; open chat
    socket.fire("clubChat:message",
        liveMsg("club-club-a-5", "after close"));
    check("K11 re-entry rebinds once, live append works",
        socket.handlerCount("clubChat:message") === 1 &&
        view.chatMessages.some(
            (m) => m.id === "club-club-a-5") &&
        allText(view.element).includes("after close"));

    // Empty state: first live line replaces the placeholder.
    const socket2 = makeSocket();
    const emptyView = new ClubsView({
        ws5Client: makeClubsClient({
            chat: { ok: true, messages: [], slowMode: false } }),
        getCurrentUsername: () => "MePlayer",
        getSocket: () => socket2,
        document: makeDocument()
    });
    await emptyView.refresh();
    emptyView.tabButtons.chat.click(); // landing first; open chat
    socket2.fire("clubChat:message",
        liveMsg("club-club-a-1", "first live"));
    check("K12 first live line replaces the empty state",
        allText(emptyView.element).includes("first live") &&
        !allText(emptyView.element)
            .includes("No messages yet"));

    // The live list keeps history's last-50 bound.
    for (let i = 0; i < 55; i += 1) {
        socket2.fire("clubChat:message",
            liveMsg(`club-club-a-bulk-${i}`, `bulk ${i}`));
    }
    check("K13 live appends cap at the last 50",
        emptyView.chatMessages.length === 50 &&
        emptyView.chatMessages.at(-1).body === "bulk 54" &&
        !allText(emptyView.element).includes("first live"));
}


console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
