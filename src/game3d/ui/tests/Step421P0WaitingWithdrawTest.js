// Step421P0 (Batch2 P0s): dedicated Waiting page wired
// into the challenge-sent flow + Withdraw REVIEW footer.
// Waiting: big clock/checklist/TURN ON (real browser
// permission, honest push-not-open copy)/red cancel via
// existing client. Sent state auto-shows Waiting from
// board throw/rematch AND NewChallenge SEND; started or
// no-payload falls back to the board. Withdraw: opaque
// sticky footer masks summary, REVIEW solid SOON
// disabled, clear of dock. Money OFF kept.
import { readFileSync } from "node:fs";
import { waitingModel, notificationState }
    from "../MissingPages223.js";

let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const waiting = read("../MissingPages223.js");
const shared = read("../missingPages223Shared.js");
const board = read("../ChallengesBoard.js");
const newChallenge = read("../NewChallengePage.js");
const popups = read("../ProtoPopups.js");
const lobby = read("../LobbyView.js");
const main = read("../../main3d.js");
const withdraw = read("../WithdrawView.js");

// A. Waiting model + notification state (pure).
const model = waitingModel({ entryFeeUnits: 1_000_000, size: 2,
    isPrivate: true, invitedUsername: "Rafi_88", canCancel: true,
    expiresAt: new Date(Date.now() + 521_000).toISOString() });
check("A1 waiting held/win/countdown/cancel label",
    model.who === "Rafi_88" && model.winnerUnits === 1_800_000 &&
    /^08:4\d$/.test(model.countdown) &&
    model.cancelLabel === "CANCEL AND GET 1 USDT BACK" &&
    model.canCancel === true);
check("A2 notificationState real states only",
    notificationState(null) === "unsupported" &&
    notificationState({}) === "unsupported" &&
    notificationState({ permission: "default",
        requestPermission() {} }) === "default" &&
    notificationState({ permission: "granted",
        requestPermission() {} }) === "granted" &&
    notificationState({ permission: "denied",
        requestPermission() {} }) === "denied" &&
    notificationState({ permission: "weird",
        requestPermission() {} }) === "unsupported");
check("A3 open challenge never claims notified",
    waiting.includes("Open on the board") &&
    waiting.includes("has been notified"));

// B. TURN ON card: real permission, honest copy.
check("B1 TURN ON requests real permission, ON when granted",
    waiting.includes('"TURN ON"') &&
    waiting.includes("api.requestPermission()") &&
    waiting.includes('notifyState === "granted" ? "ON"') &&
    waiting.includes("waiting-turn-on"));
check("B2 no fake hear-back/push promise",
    waiting.includes("Push is not ") &&
    waiting.includes("check Challenges") &&
    !waiting.includes("Hear back when the app is closed") &&
    waiting.includes("Blocked in your browser settings"));
check("B3 checklist clock row + red cancel + big clock CSS",
    waiting.includes('"Waiting for the answer"') &&
    waiting.includes("mp-check--clock") &&
    waiting.includes("mp-btn--danger") &&
    shared.includes(".mp-waiting-count{font-size:64px}") &&
    shared.includes(".mp-waiting-turnon{flex:none;min-height:44px"));

// C. Sent flow wiring.
check("C1 board throw auto-opens Waiting, started stays",
    board.includes("Step421P0: sent state IS the dedicated Waiting") &&
    board.includes("!result.started && result.challenge") &&
    board.includes("cancel: (x) => this._cancel(x)"));
check("C2 board rematch auto-opens Waiting",
    board.includes("Step421P0: rematch sent -> Waiting page too"));
check("C3 NewChallenge SEND -> challenge-sent payload",
    newChallenge.includes('popups.navigate("challenge-sent", {') &&
    newChallenge.includes("challenge: result.challenge") &&
    newChallenge.includes("local.friendName"));
check("C4 payload passes popups -> lobby -> main",
    popups.includes("navigate(id, payload = null)") &&
    lobby.includes("_goHome(id, payload = null)") &&
    lobby.includes("this.onNavigate(id, payload)") &&
    main.includes("lobbyView.onNavigate = (id, payload = null)"));
check("C5 main Waiting door, cancel via existing client",
    main.includes("const openChallengeSent =") &&
    main.includes("ChallengeClient.cancel(c.id)") &&
    main.includes('if (id === "challenge-sent")') &&
    main.includes("VIEW.CHALLENGE_SENT"));
check("C6 no-payload fallback is the board, cancel returns result",
    main.includes("No payload = honest board fallback") &&
    (board.match(/return result;/g) || []).length >= 3);

// D. Withdraw footer.
check("D1 opaque sticky footer + skirt masks slit",
    withdraw.includes(".p3d-withdraw__footer { position:sticky") &&
    withdraw.includes("background:#0d120d") &&
    withdraw.includes(".p3d-withdraw__footer::after") &&
    withdraw.includes("var(--p3d-pagenav-clear,90px)"));
check("D2 REVIEW solid SOON disabled, never translucent",
    withdraw.includes("Review withdrawal \\u00b7 SOON") &&
    withdraw.includes("withdraw-review-soon") &&
    withdraw.includes(".p3d-withdraw__pinned[disabled]") &&
    withdraw.includes("opacity:1; filter:none"));
check("D3 footer structure back+review, money OFF copy kept",
    withdraw.includes("footer.append(back, submit)") &&
    withdraw.includes('"withdraw-footer"') &&
    withdraw.includes("Coin and network are not open yet") &&
    withdraw.includes("Shown before you confirm") &&
    withdraw.includes("submit.disabled = true"));
check("D4 landscape right-column review + compact banner",
    withdraw.includes("width:calc(50% - 9px)") &&
    withdraw.includes("align-self:flex-end") &&
    withdraw.includes("Compact the deliberate SOON banner"));

console.log(`\nStep421P0: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
