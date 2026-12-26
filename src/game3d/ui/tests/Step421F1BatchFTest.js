// ============================================================
// STEP 421 F1 - Batch F (all P1 + P2) pins
// Leave / BreakConfirm / Replay / FormErrors / Admin +
// Account / Blocked / Void / KoResult / KnockoutJoin /
// Offline / EmptyStates / Seasons / Reconnect / OppAway.
// Money OFF, masking first3+###, reconnect 120s unchanged.
// Run: node src/game3d/ui/tests/Step421F1BatchFTest.js
// ============================================================
import fs from "node:fs";
import { makeDocument, allText, walk }
    from "./ProgressionUiTestSupport.js";
import { matchInfoFor } from "../matchInfo.js";
import LimitsView from "../LimitsView.js";
import LoginView from "../LoginView.js";
import ReplaysView from "../ReplaysView.js";
import MatchResultView from "../MatchResultView.js";
import { AccountView, BlockedView }
    from "../RemainingScreens.js";
import { SplashOverlay } from "../MissingPages223.js";
import ReconnectOverlay from "../ReconnectOverlay.js";

let passed = 0;
let failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
};
const src = (rel) => fs.readFileSync(
    new URL(rel, import.meta.url), "utf8");
const buttons = (root) => {
    const out = [];
    walk(root, (n) => { if (n.tagName === "BUTTON") out.push(n); });
    return out;
};
const fire = (node, type) => {
    for (const fn of (node.listeners?.[type] || [])) {
        fn({ target: node, preventDefault() {} });
    }
};
const flush = async () => {
    for (let i = 0; i < 6; i += 1) {
        await new Promise((r) => setTimeout(r, 0));
    }
};

// ---- Leave: real opponent-gets figure, no settings rows ----
{
    const info = matchInfoFor({ entryFeeUnits: 1_000_000 });
    check("Leave entry/opponent-gets real (1.00 -> 1.80)",
        info.entryText === "1.00 USDT" &&
        info.opponentGetsText === "1.80 USDT",
        JSON.stringify(info));
    const hud = src("../GameplayHUD.js");
    check("Leave sheet has no Sound/Music/Rules rows",
        !hud.includes('"Sound"') &&
        !hud.includes("Long press to shoot"));
    check("Leave button LEAVE AND LOSE + amount, masked opp",
        hud.includes("LEAVE AND LOSE ${amt} USDT") &&
        hud.includes("maskUsername(model.localSeat === 1"));
    check("Leave landscape two-column sheet",
        hud.includes("Step421F1 FinalLeave") &&
        hud.includes(".p3d-exit__rows{grid-column:1"));
}

// ---- BreakConfirm: sheet before request, no SOON when wired ----
{
    let sent = 0;
    const view = new LimitsView({
        doc: makeDocument(),
        client: {
            async getLimits() { return { ok: true, limit: null }; },
            async setLimit() { return { ok: true }; }
        },
        onSelfExclusionRequest: async () => {
            sent += 1; return { ok: true };
        }
    });
    view.mount(null);
    await view.load();
    const text0 = allText(view.element);
    let soonAttr = false;
    walk(view.element, (n) => {
        if (n.getAttribute?.("data-soon") === "TAKE A BREAK") {
            soonAttr = true;
        }
    });
    check("Break card wired: no SOON tag on break card",
        !soonAttr && text0.includes("TAKE A BREAK"));
    const req = buttons(view.element).find((b) =>
        /REQUEST/.test(b.textContent));
    check("Break REQUEST button present", Boolean(req));
    if (req) fire(req, "click");
    await flush();
    check("Break sheet opens, nothing sent yet",
        sent === 0 &&
        /Start a 24-hour break\?/.test(allText(view.element)) &&
        /Staff action the request/.test(allText(view.element)));
    const notNow = buttons(view.element).find((b) =>
        b.textContent.trim() === "Not now");
    if (notNow) fire(notNow, "click");
    await flush();
    check("Break NOT NOW sends zero", sent === 0);
    const req2 = buttons(view.element).find((b) =>
        /REQUEST/.test(b.textContent));
    if (req2) fire(req2, "click");
    await flush();
    const confirm = buttons(view.element).find((b) =>
        b.textContent.trim() === "Start the break");
    check("Break confirm present + enabled",
        Boolean(confirm) && !confirm.disabled);
    if (confirm) fire(confirm, "click");
    await flush();
    check("Break confirm sends exactly once", sent === 1);
    check("Break sheet landscape two-column",
        src("../LimitsView.js").includes(
            ".p3d-sheet__confirm{grid-column:2}"));
}

// ---- Replay: board-first, transport, honest fallback, CTA ----
{
    const view = new ReplaysView({
        ws5Client: {
            async getMyReplays() { return { ok: true, replays: [] }; },
            async getReplay() {
                return { ok: true, replay: {
                    matchId: "m-1",
                    players: [{ userId: "u1", username: "Me" }],
                    shots: [{ n: 1, userId: "u1", potted: [],
                        foul: false, table: null }]
                } };
            }
        },
        document: makeDocument(),
        createReplay3DPlayer: async () => {
            throw new Error("no webgl");
        },
        onPractice: () => {}
    });
    await view.load("m-1");
    const text = allText(view.element);
    check("Replay board-first fallback + transport",
        text.includes("No recorded table for this shot") &&
        text.includes("SHOT 1 OF 1") &&
        text.includes("Rebuilt from the server"));
    let scrubber = null;
    walk(view.element, (n) => {
        if (String(n.className || "").includes(
                "p3d-replays__scrubber")) scrubber = n;
    });
    check("Replay scrubber present", Boolean(scrubber));
    const boardAt = text.indexOf("No recorded table");
    const listAt = text.indexOf("SHOT 1");
    check("Replay board before shot list",
        boardAt >= 0 && (listAt === -1 || boardAt < listAt + 40));
    view.replay = null;
    view.matches = [];
    view.state = "idle";
    view._render();
    check("EmptyStates CTA inside card",
        buttons(view.element).some((b) =>
            b.textContent.trim() === "PLAY FREE PRACTICE"));
}

// ---- FormErrors: disabled until valid, live errors, ring ----
{
    const view = new LoginView({
        authClient: {}, document: makeDocument()
    });
    check("Sign-in disabled until both boxes filled",
        view.submitButton.disabled === true);
    view.identifierInput.value = "me@example.com";
    fire(view.identifierInput, "input");
    check("Sign-in still disabled without password",
        view.submitButton.disabled === true);
    view.passwordInput.value = "secret123";
    fire(view.passwordInput, "input");
    check("Sign-in enabled when valid",
        view.submitButton.disabled === false);
    view.showRegister();
    check("Register disabled until valid",
        view.registerButton.disabled === true);
    view.regUsernameInput.value = "ab!";
    fire(view.regUsernameInput, "input");
    check("Register live error + still disabled",
        view.regFields.username.wrap.className
            .includes("p3d-field--invalid") &&
        view.registerButton.disabled === true);
    view.regUsernameInput.value = "player_one";
    view.regEmailInput.value = "me@example.com";
    view.regPasswordInput.value = "secret123";
    view.regConfirmInput.value = "secret123";
    view.regAgeInput.checked = true;
    fire(view.regConfirmInput, "input");
    fire(view.regAgeInput, "change");
    check("Register enabled when every rule passes",
        view.registerButton.disabled === false);
    const login = src("../LoginView.js");
    check("FormErrors red outline+ring wins over focus",
        login.includes(
            ".p3d-field--invalid .in.p3d-login__input:focus") &&
        login.includes("rgba(255,122,114,.38)"));
}

// ---- Admin: layout pins, no fake data ----
{
    const admin = src("../ProtoAdminView.js");
    check("Admin padded unclipped cards + minmax + SAVE width",
        admin.includes("p3d-admin__card") &&
        admin.includes("clip-path:none") &&
        admin.includes("repeat(2,minmax(0,1fr))") &&
        admin.includes(".p3d-admin__save { width:100%"));
    check("Admin nav clearance + own scroll",
        admin.includes("--p3d-pagenav-clear") &&
        admin.includes("overflow-y:auto"));
}

// ---- Account / Blocked ----
{
    const account = new AccountView({
        doc: makeDocument(),
        getAccount: () => ({ username: "me",
            email: "me@example.com", emailVerified: true }),
        onTerms: () => {},
        onDeleteAccountRequest: async () => ({ ok: true })
    });
    const text = allText(account.element);
    check("Account delete trimmed, honesty kept",
        text.includes("does not delete anything") &&
        !text.includes("You can ask for your account"));
    check("Account terms compact link kept",
        buttons(account.element).some((b) =>
            b.textContent.trim() === "TERMS AND PRIVACY" &&
            String(b.className).includes("p3d345-terms-link")));
    const blocked = new BlockedView({
        doc: makeDocument(),
        onPractice: () => {}, onTerms: () => {},
        onLobby: () => {}
    });
    await flush();
    check("Blocked money-OFF copy + buttons",
        allText(blocked.element).includes("PAID PLAY IS PAUSED") &&
        buttons(blocked.element).some((b) =>
            b.textContent.trim() === "PLAY FREE PRACTICE"));
    const rem = src("../RemainingScreens.js");
    check("Account/Blocked landscape placement",
        rem.includes(".p3d345-account>.pbd>.p3d345-card--danger") &&
        rem.includes(".p3d345-blocked .p3d345-actions{grid-column:2"));
}

// ---- Void venue chip from exact entry tier ----
{
    const view = new MatchResultView({
        authClient: { userId: "u1" }, document: makeDocument()
    });
    view.showVoid({ matchId: "m-9",
        reason: "BOTH_PLAYERS_ABANDONED",
        entryReturnedUnits: 1_000_000,
        balanceUnits: 5_000_000 });
    const text = allText(view.element);
    check("Void chip DOWNTOWN LONDON - 1v1, 120s kept",
        text.includes("DOWNTOWN LONDON") &&
        text.includes("1v1") &&
        text.includes("120 seconds"), text.slice(0, 240));
    const view2 = new MatchResultView({
        authClient: { userId: "u1" }, document: makeDocument()
    });
    view2.showVoid({ matchId: "m-10", reason: "X",
        entryReturnedUnits: 1_234_567 });
    check("Void non-tier entry: no guessed venue",
        !allText(view2.element).includes("DOWNTOWN LONDON"));
}

// ---- KoResult gold, no XP; Join rows; Seasons; Offline ----
{
    const ko = src("../TournamentResultView.js");
    check("KoResult gold win title, XP boxes dropped",
        ko.includes(".p3d-tres__verdict--win { color: #f0d79a") &&
        !ko.includes('"XP EARNED"'));
    const join = src("../TournamentJoinDialog.js");
    check("KnockoutJoin wide L sheet, Starts, no balance rows",
        join.includes("width:min(860px") &&
        join.includes('"OPEN", "REGISTRATION"') &&
        !join.includes('"Your balance"'));
    const seasons = src("../SeasonsView.js");
    check("Seasons tier names, no Passed, L nav inset",
        seasons.includes('el("span", "no", tier)') &&
        !seasons.includes('"Passed"') &&
        seasons.includes("--p3d-pagenav-clear"));
    const splash = new SplashOverlay({ document: makeDocument() });
    splash.showOffline();
    check("Offline explainer shown",
        splash.offlineNoteEl.style.display === "" &&
        splash.offlineNoteEl.textContent
            .includes("safe on the server"));
    splash.hideOffline();
    check("Offline explainer hides with state",
        splash.offlineNoteEl.style.display === "none");
}

// ---- Reconnect shorter, 120s; OppAway smaller cards ----
{
    const overlay = new ReconnectOverlay({
        document: makeDocument()
    });
    overlay.showSelf({ opponentName: "Raf###",
        onRetry: () => {} });
    const text = allText(overlay.element);
    check("Reconnect merged line, 120s, masked opponent",
        text.includes("holding the table") &&
        text.includes("120") && text.includes("Raf###"));
    check("Reconnect compact card CSS",
        src("../trustShared.js").includes("Step421F1: shorter"));
    const arena = src("../arenaTheme.js");
    check("OppAway player cards smaller",
        arena.includes("width: min(158px, calc(50% - 30px))") &&
        arena.includes("width: 32px; height: 32px"));
}

console.log(`\nStep421F1BatchF: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
