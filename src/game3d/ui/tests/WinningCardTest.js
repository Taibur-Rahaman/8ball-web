// ============================================================
// WINNING CARD + SHARE (client changes 14 Dec §6, 2026-12-15)
// ============================================================
//
// A  model: own full name, level, badge, opponent ALWAYS
//    masked, amount shown by default / hidden on toggle,
//    venue+date, invite link; no balance/wallet field can
//    reach the card; unsettled payload refused
// B  canvas render draws exactly the model lines (fake ctx)
// C  share paths: Web Share file, link fallback, cancel,
//    unsupported; WhatsApp/Facebook sharer URLs; download
// D  MatchResultView: share section winner+settled only,
//    never loser, never pending; chat post + copy via client
//
// Run: node src/game3d/ui/tests/WinningCardTest.js

import MatchResultView from "../MatchResultView.js";
import {
    buildWinningCardModel, winningCardLines, winningCardShareText,
    whatsAppShareUrl, facebookShareUrl, renderWinningCard,
    shareWinningCard, downloadWinningCard
} from "../winningCard.js";
import { makeDocument, allText } from "./ProgressionUiTestSupport.js";

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`); }
}
function section(t) { console.log(`\n  -- ${t} --`); }

const U = 1_000_000;
const payload = {
    matchId: "m-1", winnerId: "me-1", settled: true,
    winnerPayout: 1.8 * U, totalPot: 2 * U, platformFee: 0.2 * U,
    score: 7, opponentScore: 3,
    progression: {
        winner: {
            username: "RahimRocks42", avatar: "eight", level: 12,
            featuredBadge: "Sharpshooter",
            totalWinningsUnits: 999 * U, balance: 555 * U
        },
        loser: { username: "KarimTheGreat", level: 9 }
    }
};
const opts = {
    inviteLink: "https://staging.8ballx.site/?ref=ABC234",
    venue: "Gold Table", date: new Date("2026-12-15T12:00:00Z")
};

section("A model + privacy");
const model = buildWinningCardModel(payload, opts);
check("A1 model built", Boolean(model));
check("A2 own full name", model.winnerName === "RahimRocks42");
check("A3 opponent masked Rah###-style", model.opponentMasked === "Kar###",
    model.opponentMasked);
check("A4 level + featured badge", model.level === 12 &&
    model.featuredBadge === "Sharpshooter");
check("A5 amount shown by default, credited not pot",
    model.amountText === "1.8 USDT", model.amountText);
const hidden = buildWinningCardModel(payload, { ...opts, hideAmount: true });
check("A6 hide toggle removes amount", hidden.amountText === null &&
    !winningCardLines(hidden).join(" ").includes("1.8"));
check("A7 no balance/total-winnings leak",
    !JSON.stringify(model).includes("999") &&
    !JSON.stringify(model).includes("555"));
check("A8 invite link + venue + date on card",
    winningCardLines(model).join("\n").includes("ref=ABC234") &&
    winningCardLines(model).join("\n").includes("Gold Table"));
check("A9 unsettled refused",
    buildWinningCardModel({ ...payload, settled: false }, opts) === null);
const noBadge = buildWinningCardModel({
    ...payload,
    progression: {
        winner: { username: "RahimRocks42", level: 12 },
        loser: { username: "KarimTheGreat" }
    }
}, opts);
check("A10 badge absent degrades gracefully",
    noBadge.featuredBadge === null && noBadge.avatarId === null);
check("A11 score line", winningCardLines(model).includes("7 – 3 balls"));

section("B canvas render");
const drawn = [];
const fakeCtx = {
    createLinearGradient: () => ({ addColorStop() {} }),
    fillRect() {}, strokeRect() {}, save() {}, restore() {},
    beginPath() {}, arc() {}, clip() {}, stroke() {}, drawImage() {},
    fillText(text) { drawn.push(String(text)); }
};
const fakeCanvas = { width: 0, height: 0, getContext: () => fakeCtx };
check("B1 renders", renderWinningCard(fakeCanvas, model) === true &&
    fakeCanvas.width === 1080 && fakeCanvas.height === 1350);
check("B2 draws winner, masked opponent, amount, link",
    drawn.includes("RahimRocks42") && drawn.includes("vs Kar###") &&
    drawn.includes("1.8 USDT") &&
    drawn.some((t) => t.includes("ref=ABC234")));
check("B3 never draws loser full name or pot",
    !drawn.join(" ").includes("KarimTheGreat") &&
    !drawn.includes("2 USDT"));

section("C share paths");
check("C1 share text carries amount + link",
    winningCardShareText(model).includes("1.8 USDT") &&
    winningCardShareText(model).includes("ref=ABC234"));
check("C2 hidden share text has no amount",
    !winningCardShareText(hidden).includes("USDT"));
check("C3 WhatsApp sharer", whatsAppShareUrl(model)
    .startsWith("https://wa.me/?text="));
check("C4 Facebook sharer", facebookShareUrl(model)
    .startsWith("https://www.facebook.com/sharer/sharer.php?u="));

let shared = null;
const navFile = {
    canShare: () => true,
    share: async (data) => { shared = data; }
};
class FakeFile { constructor(parts, name, o) { this.name = name; this.type = o.type; } }
const r1 = await shareWinningCard(model, { size: 1 },
    { nav: navFile, FileCtor: FakeFile });
check("C5 Web Share with PNG file", r1.ok && r1.via === "file" &&
    shared.files[0].name === "8ballx-winning-card.png");
const r2 = await shareWinningCard(model, null, {
    nav: { share: async (d) => { shared = d; } }, FileCtor: FakeFile
});
check("C6 link fallback", r2.ok && r2.via === "link" &&
    shared.url.includes("ref=ABC234"));
const r3 = await shareWinningCard(model, null, {
    nav: { share: async () => {
        const e = new Error("x"); e.name = "AbortError"; throw e;
    } }, FileCtor: FakeFile
});
check("C7 cancel is not an error", !r3.ok && r3.reason === "CANCELLED");
const r4 = await shareWinningCard(model, null, { nav: null });
check("C8 unsupported reported", !r4.ok && r4.reason === "UNSUPPORTED");

let clicked = false;
const docStub = {
    body: { appendChild() {} },
    createElement: () => ({ click() { clicked = true; }, remove() {} })
};
check("C9 download fallback", downloadWinningCard({ size: 1 }, {
    doc: docStub,
    urlApi: { createObjectURL: () => "blob:x", revokeObjectURL() {} }
}) === true && clicked);

section("D MatchResultView share section");
function viewAs(userId, client) {
    const doc = makeDocument();
    const view = new MatchResultView({
        authClient: { userId },
        document: doc,
        winningCardClient: client
    });
    return view;
}
const calls = [];
const client = {
    getInviteLink: async () => opts.inviteLink,
    postToChat: async (matchId, hide) => {
        calls.push(["chat", matchId, hide]); return { ok: true };
    },
    openUrl: (url) => calls.push(["open", url]),
    copyText: async (text) => calls.push(["copy", text])
};
const winView = viewAs("me-1", client);
winView.show(payload);
check("D1 winner sees SHARE WINNING CARD",
    allText(winView.element).includes("SHARE WINNING CARD"));
check("D2 hide toggle present, amount shown by default",
    Boolean(winView.hideAmountInput) &&
    winView.hideAmountInput.checked === false);
check("D3 chat post via client", await winView._postCardToChat() === true &&
    calls.some((c) => c[0] === "chat" && c[1] === "m-1" && c[2] === false));
check("D4 copy invite link", await winView._copyInviteLink() === true &&
    calls.some((c) => c[0] === "copy" && c[1].includes("ref=ABC234")));
await winView._openSharer("whatsapp");
check("D5 WhatsApp opens sharer",
    calls.some((c) => c[0] === "open" && c[1].startsWith("https://wa.me/")));

const loseView = viewAs("op-2", client);
loseView.show({ ...payload, winnerId: "me-1" });
check("D6 loser gets no share section",
    !allText(loseView.element).includes("SHARE WINNING CARD"));

const pendingView = viewAs("me-1", client);
pendingView.show({
    matchId: "m-1", winnerId: "me-1",
    settled: false, settlementPending: true
});
check("D7 pending gets no share section",
    !allText(pendingView.element).includes("SHARE WINNING CARD"));

console.log(`\nWinningCard: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
