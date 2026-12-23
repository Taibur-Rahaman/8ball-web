// COSMETICS + FRIENDS BUTTONS (live sweep 2026-12-15).
// Local seed/stub data only - no live account, no network, no DB:
// RankingService is driven through a fake db object.
//
//   A. Seasons rewards: human labels, never raw ids.
//   B. Lobby balance: loading != unavailable, tap chip retries;
//      disabled DEPOSIT is a labelled pill, not a blank circle.
//   C. Leaderboard duplicates: one row per id; distinct ids with
//      colliding starred names (seed/demo accounts) both stay.
//   D. Friends rows: playing -> LIVE · WATCH, non-playing ->
//      CHALLENGE, each tap hands the right friend on.

import { readFileSync } from "node:fs";
import { rewardText } from "../SeasonsView.js";
import LobbyView, {
    BALANCE_LOADING, BALANCE_UNAVAILABLE
} from "../LobbyView.js";
import FriendsView from "../FriendsView.js";
import { dedupeEntries } from "../LeaderboardView.js";
import RankingService from
    "../../../../server/services/RankingService.js";
import { makeDocument, allText } from "./ProgressionUiTestSupport.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else {
        failed += 1;
        console.log("  FAIL", label, detail ? `- ${detail}` : "");
    }
}

console.log("A. season reward labels");
check("A1 every tier reward reads in human words, no coin denomination (Step353 batch5)",
    rewardText({ coins: 500, cueSkin: null, frame: "frame-bronze" }) ===
        "Bronze profile frame" &&
    rewardText({ coins: 1000, cueSkin: "midnight", frame: "frame-silver" }) ===
        "Midnight cue skin · Silver profile frame" &&
    rewardText({ coins: 2500, cueSkin: "royal-gold", frame: "frame-gold" }) ===
        "Royal Gold cue skin · Gold profile frame" &&
    rewardText({ coins: 5000, cueSkin: "neon", frame: "frame-diamond" }) ===
        "Neon Pulse cue skin · Diamond profile frame");
check("A2 no raw cosmetic id survives, even an unknown one",
    !/frame-|royal-gold|future-skin/.test(
        rewardText({ coins: 1, cueSkin: "future-skin", frame: "frame-x" })));

console.log("B. lobby balance + deposit circle");
{
    let calls = 0;
    const walletClient = {
        async getMyWallet() {
            calls += 1;
            return calls === 1
                ? { ok: false, reason: "NETWORK" }
                : { ok: true, wallet: { availableBalance: 2_500_000 } };
        }
    };
    const lobby = new LobbyView({
        authClient: { userId: "me", accessToken: "t", logout() {} },
        walletClient,
        document: makeDocument()
    });
    check("B1 first paint is loading, not unavailable, not 0",
        lobby.balanceEl.textContent === BALANCE_LOADING &&
        lobby._balanceState === "loading",
        lobby.balanceEl.textContent);
    await lobby.refreshBalance();
    check("B2 a failed read is unavailable with the retry named",
        lobby.balanceEl.textContent === BALANCE_UNAVAILABLE &&
        lobby._balanceState === "unavailable",
        lobby.balanceEl.textContent);
    check("B3 the balance chip is a labelled retry control",
        lobby.balanceBlockEl.listenerCount("click") === 1 &&
        lobby.balanceBlockEl.getAttribute("role") === "button");
    lobby.balanceBlockEl.click();
    // The click starts the (de-duped) re-read; join it.
    await lobby.refreshBalance();
    check("B4 tapping the chip re-reads and shows the server figure",
        calls === 2 && lobby._balanceState === "known" &&
        lobby.balanceEl.textContent.includes("2.5"),
        `${calls} ${lobby.balanceEl.textContent}`);
    check("B5 deposits off: DEPOSIT SOON, disabled, no listener, labelled",
        lobby.depositButton.textContent === "DEPOSIT SOON" &&
        lobby.depositButton.disabled === true &&
        lobby.depositButton.listenerCount("click") === 0 &&
        lobby.depositButton.getAttribute("aria-label") ===
            "Deposits coming soon");
    const theme = read("../arenaTheme.js");
    check("B6 disabled deposit is a labelled pill, not a blank circle",
        /\.p3d-lobby__wallet > \.p3d-btn--disabled \{[^}]*width: auto;[^}]*font-size: 11px;/.test(theme) &&
        /\.p3d-lobby__wallet > \.p3d-btn--disabled::before \{ content: none; \}/.test(theme));
}

console.log("C. leaderboard duplicates");
{
    check("C1 client dedupe: same id once, order kept, id-less kept",
        dedupeEntries([
            { id: "a" }, { id: "b" }, { id: "a" }, { username: "x" }
        ]).map((e) => e.id || e.username).join() === "a,b,x");

    const row = (id, username, rating) => ({
        id, username, avatar: null, level: 1, exp: 0, rating,
        wins: 0, losses: 0, matches_played: 0, current_streak: 0,
        best_streak: 0, total_winnings: 0, highest_stake: 0,
        account_type: "player", created_at: null,
        featured_badge: null
    });
    // Seed/demo shape: distinct accounts whose starred names
    // collide, plus one literally duplicated id row.
    const rows = [
        row("id-1", "player_1234", 1500),
        row("id-2", "player_9234", 1490),
        row("id-1", "player_1234", 1500)
    ];
    const fakeDb = {
        async query(sql) {
            if (String(sql).includes("FROM users")) {
                return { rows };
            }
            throw new Error("no such table in fake db");
        }
    };
    const board = await RankingService.getLeaderboard(fakeDb, {});
    check("C2 server: duplicated id collapses to one row",
        board.entries.filter((e) => e.id === "id-1").length === 1,
        JSON.stringify(board.entries.map((e) => e.id)));
    check("C3 distinct seed accounts with colliding starred names both stay",
        board.entries.length === 2 &&
        board.entries[0].username === "pla***234" &&
        board.entries[1].username === "pla***234" &&
        board.entries[0].position === 1 &&
        board.entries[1].position === 2,
        JSON.stringify(board.entries.map(
            (e) => `${e.position}:${e.username}`)));
    const ranking = read(
        "../../../../server/services/RankingService.js");
    check("C4 the board query is one row per user (lateral LIMIT 1)",
        /LEFT JOIN LATERAL \([\s\S]*?LIMIT 1\s*\) fb ON TRUE/.test(ranking));
}

console.log("D. friends CHALLENGE / LIVE · WATCH");
{
    const friend = (id, username, over = {}) => ({
        id, username, avatar: null, rating: 1210, level: 4,
        rank: null, online: true, playing: false, ...over
    });
    const challenged = [];
    const watched = [];
    const view = new FriendsView({
        document: makeDocument(),
        friendsClient: {
            getFriends: async () => ({
                ok: true,
                friends: [
                    friend("playing-1", "LiveLena", { playing: true }),
                    friend("idle-1", "IdleIvan"),
                    friend("off-1", "OfflineOmar", { online: false })
                ],
                incoming: [], outgoing: [], online: 2
            }),
            facebookStatus: async () => ({ ok: true, enabled: false })
        },
        onChallenge: (f) => challenged.push(f.id),
        onWatch: (f) => watched.push(f.id)
    });
    await view.refresh();
    const buttons = [];
    const walk = (n) => {
        if (!n) return;
        if (n.tagName === "BUTTON") buttons.push(n);
        for (const c of n.children || []) walk(c);
    };
    walk(view.element);
    const byLabel = (label) =>
        buttons.filter((b) => b.textContent === label);
    const text = allText(view.element);
    // RE-BASELINED 2026-12-20 (FinalFriends reconcile):
    // LIVE NOW section + WATCH button, in-match sub-line.
    check("D1 playing friend shows LIVE NOW + one WATCH",
        text.includes("LIVE NOW") &&
        text.includes("In a match now") &&
        byLabel("WATCH").length === 1);
    // Step353 batch4: playing friend deduped to LIVE NOW
    // only, so CHALLENGE rows are the two non-playing.
    check("D2 non-playing friends show CHALLENGE (one per friend row)",
        byLabel("CHALLENGE").length === 2);
    byLabel("WATCH")[0].click();
    check("D3 WATCH tap hands the playing friend on",
        watched.join() === "playing-1");
    // CHALLENGE expands the FRIENDLY/FOR USDT split first;
    // FRIENDLY hands the friend on as private PRACTICE.
    byLabel("CHALLENGE")[0].click();
    buttons.length = 0;
    walk(view.element);
    buttons.find((b) =>
        b.className.includes("split-friendly")).click();
    check("D4 CHALLENGE+FRIENDLY hands that non-playing friend on",
        challenged.join() === "idle-1");
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
