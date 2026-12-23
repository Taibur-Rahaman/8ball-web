// ============================================================
// BADGE CHIPS (Wave 4, 2026-12-15): featured badge beside the
// name in the lobby player list + Global Chat; Partner badge
// on spectate seats (lobby Watch strip, HUD seat cards,
// spectator result card) and the winning card. Cosmetic only,
// masking unchanged, inert while nobody is marked / no shelf.
//
// Run: node src/game3d/ui/tests/BadgeChipsTest.js
// ============================================================

import LobbyView from "../LobbyView.js";
import GlobalChatView from "../GlobalChatView.js";

import SpectatorResultView from "../SpectatorResultView.js";
import {
    buildWinningCardModel, winningCardLines
} from "../winningCard.js";
import {
    makeDocument, allText, findByClass
} from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`); }
}

const lobby = () => new LobbyView({
    authClient: { userId: "me", accessToken: "t", logout() {} },
    walletClient: { async getMyWallet() { return { ok: false }; } },
    friendsClient: {
        async getFriends() {
            return {
                ok: true,
                friends: [
                    { username: "RahimRocks42", online: true,
                      featuredBadge: "level-20" },
                    { username: "Nadia_K99", online: false,
                      featuredBadge: null },
                    { username: "KarimTheGreat", online: true,
                      featuredBadge: "not-a-badge" }
                ],
                incoming: []
            };
        }
    },
    document: makeDocument(),
    onWatchMatch: () => {}
});

console.log("A. lobby player list featured chip");
{
    const view = lobby();
    await view.refreshFriends();
    const chips = findByClass(view.friendsListEl,
        "p3d-lobby__featured-badge");
    check("A1 one chip, for the player with a featured badge",
        chips.length === 1, `chips=${chips.length}`);
    check("A2 chip is painted art with the badge name",
        chips[0] && /<svg/.test(chips[0].innerHTML || "") &&
        Boolean(chips[0].title));
    check("A3 names still render, full (friends list rule)",
        allText(view.friendsListEl).includes("RahimRocks42") &&
        allText(view.friendsListEl).includes("Nadia_K99"));
}

console.log("B. lobby Watch strip partner chip");
{
    const view = lobby();
    view.setWatchMatches([{
        matchId: "m1", entryFeeUnits: 512_000_000,
        watcherCount: 0, full: false,
        players: [
            { username: "Rah###", accountType: "influencer",
              partnerBadge: "Partner" },
            { username: "Nad###", accountType: "player",
              partnerBadge: null }
        ]
    }]);
    const chips = findByClass(view.watchEl,
        "p3d-lobby__partner-badge");
    check("B1 one Partner chip beside the masked seat",
        chips.length === 1 && chips[0].textContent === "Partner");
    check("B2 seats stay masked",
        allText(view.watchEl).includes("Rah###") &&
        !allText(view.watchEl).includes("RahimRocks42"));
    view.setWatchMatches([{
        matchId: "m2", entryFeeUnits: 512_000_000,
        watcherCount: 0, full: false,
        players: [{ username: "Rah###" }, { username: "Nad###" }]
    }]);
    check("B3 unmarked seats: no chip, names as before",
        findByClass(view.watchEl,
            "p3d-lobby__partner-badge").length === 0 &&
        allText(view.watchEl).includes("Rah### vs Nad###"));
    // Wave 7: featured badge chip beside each masked seat.
    view.setWatchMatches([{
        matchId: "m3", entryFeeUnits: 512_000_000,
        watcherCount: 0, full: false,
        players: [
            { username: "Rah###", featuredBadge: "level-20" },
            { username: "Nad###", featuredBadge: "box-crown" }
        ]
    }]);
    const featured = findByClass(view.watchEl,
        "p3d-lobby__watch-featured-badge");
    check("B4 one featured chip per seat, painted art",
        featured.length === 2 &&
        featured.every((c) => /<svg/.test(c.innerHTML || "") &&
            Boolean(c.title)),
        `chips=${featured.length}`);
    check("B5 seats stay masked with featured chips",
        allText(view.watchEl).includes("Rah###") &&
        allText(view.watchEl).includes("Nad###") &&
        !allText(view.watchEl).includes("RahimRocks42"));
    view.setWatchMatches([{
        matchId: "m4", entryFeeUnits: 512_000_000,
        watcherCount: 0, full: false,
        players: [
            { username: "Rah###", featuredBadge: "not-a-badge" },
            { username: "Nad###", featuredBadge: null }
        ]
    }]);
    check("B6 unknown / empty shelf: no featured chip",
        findByClass(view.watchEl,
            "p3d-lobby__watch-featured-badge").length === 0 &&
        allText(view.watchEl).includes("Rah###"));
    view.setWatchMatches([{
        matchId: "m5", entryFeeUnits: 512_000_000,
        watcherCount: 0, full: false,
        players: [
            { username: "Rah###", accountType: "influencer",
              partnerBadge: "Partner",
              featuredBadge: "level-20" },
            { username: "Nad###" }
        ]
    }]);
    check("B7 featured and Partner chips coexist on one seat",
        findByClass(view.watchEl,
            "p3d-lobby__watch-featured-badge").length === 1 &&
        findByClass(view.watchEl,
            "p3d-lobby__partner-badge").length === 1);
}

console.log("C. Global Chat featured chip");
{
    const view = new GlobalChatView({
        chatClient: null, document: makeDocument()
    });
    view._renderMessages([
        { id: "1", username: "RahimRocks42", body: "hello",
          kind: "message", featuredBadge: "box-crown" },
        { id: "2", username: "Nadia_K99", body: "hi",
          kind: "message", featuredBadge: null },
        { id: "3", username: null, body: "WINNER: x",
          kind: "system", featuredBadge: "level-20" }
    ]);
    const chips = findByClass(view.listEl,
        "p3d-chat__featured-badge");
    check("C1 one chip on player speech with a badge",
        chips.length === 1 && /<svg/.test(chips[0].innerHTML || ""));
    // RE-BASELINED Step357b: name is its own node now
    // (no trailing colon); both names + bodies, in order,
    // and the system line carries no player name.
    check("C2 message text and names unchanged, in order",
        (() => { const t = allText(view.listEl);
            return t.indexOf("RahimRocks42") > -1 &&
                t.indexOf("RahimRocks42") < t.indexOf("hello") &&
                t.indexOf("hello") < t.indexOf("Nadia_K99") &&
                t.indexOf("Nadia_K99") < t.indexOf("| hi") &&
                t.includes("WINNER: x"); })());
}

console.log("D. HUD seat partner chips");
{
    // GameplayHUD builds with the page's document (GroupCall
    // pattern): bare prototype + the players builder only.
    globalThis.document = makeDocument();
    const { default: GameplayHUD } =
        await import("../GameplayHUD.js");
    const hud = Object.create(GameplayHUD.prototype);
    hud.root = document.createElement("div");
    hud._buildPlayers();
    hud.setSeatPartnerBadges([
        { seatNumber: 1, accountType: "influencer",
          partnerBadge: "Partner" },
        { seatNumber: 2, accountType: "player",
          partnerBadge: null }
    ]);
    check("D1 marked seat chipped, ordinary seat hidden",
        hud.panels[0].partner.textContent === "Partner" &&
        !hud.panels[0].partner.className.includes("--off") &&
        hud.panels[1].partner.textContent === "" &&
        hud.panels[1].partner.className.includes("--off"));
    hud.setSeatPartnerBadges([]);
    check("D2 empty roster resets both chips",
        hud.panels.every((p) =>
            p.partner.textContent === "" &&
            p.partner.className.includes("--off")));
}

console.log("E. spectator result card partner chip");
{
    const card = new SpectatorResultView({
        document: makeDocument(), onClose: () => {}
    });
    card.show({
        winnerName: "RahimRocks42",
        players: [
            { username: "RahimRocks42",
              accountType: "influencer", partnerBadge: "Partner" },
            { username: "Nadia_K99" }
        ]
    });
    const chips = findByClass(card.element,
        "p3d-watchresult__partner-badge");
    check("E1 one Partner chip beside the masked seat",
        chips.length === 1 && chips[0].textContent === "Partner");
    check("E2 masking unchanged, no full names",
        allText(card.element).includes("Rah###") &&
        !allText(card.element).includes("RahimRocks42"));
    card.show({
        winnerName: "Rah###",
        players: [{ username: "Rah###" }, { username: "Nad###" }]
    });
    check("E3 unmarked: no chip, seats line as before",
        findByClass(card.element,
            "p3d-watchresult__partner-badge").length === 0 &&
        allText(card.element).includes("Rah### vs Nad###"));
}

console.log("F. winning card partner badge");
{
    const base = {
        matchId: "m-1", winnerId: "me-1", settled: true,
        winnerPayout: 1_800_000,
        progression: {
            winner: { username: "RahimRocks42", level: 12 },
            loser: { username: "KarimTheGreat" }
        }
    };
    const plain = buildWinningCardModel(base, {});
    check("F1 ordinary winner: no partner badge",
        plain.partnerBadge === null &&
        !winningCardLines(plain).includes("Partner"));
    const marked = buildWinningCardModel({
        ...base,
        progression: {
            winner: { ...base.progression.winner,
                accountType: "influencer",
                partnerBadge: "Partner" },
            loser: base.progression.loser
        }
    }, {});
    check("F2 marked winner: Partner on the card lines",
        marked.partnerBadge === "Partner" &&
        winningCardLines(marked).includes("Partner"));
    check("F3 opponent still masked",
        marked.opponentMasked === "Kar###");
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
