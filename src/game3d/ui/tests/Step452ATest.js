// Step452A cycle20 batch A pin: action-failure focus/scroll
// glitches left after Step451A. Busy renders retain the
// focused label, same-value rails re-reads do not rebuild,
// tab switch keeps scroll, hidden back chip never parks
// focus. Money OFF. Run: node src/game3d/ui/tests/Step452ATest.js
import { readFileSync } from "node:fs";
import TournamentDetailView from "../TournamentDetailView.js";
import TournamentLobbyView from "../TournamentLobbyView.js";
import ForgotPasswordView from "../ForgotPasswordView.js";
import { ChallengeSentView, IncomingChallengeView }
    from "../MissingPages223.js";
import { makeDocument, makeNode, allText, findByClass }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
const check = (n, c, d = "") => { if (c) { passed++;
    console.log(`  PASS  ${n}`); } else { failed++;
    console.log(`  FAIL  ${n} ${d}`); } };
const read = (r) => readFileSync(new URL(r, import.meta.url), "utf8");
const buttons = (root) => { const out = [];
    const walk = (n) => { if (!n) return;
        if (String(n.tagName).toUpperCase() === "BUTTON") out.push(n);
        for (const c of n.children || []) walk(c); };
    walk(root); return out; };

// ---- Bracket: same-value rails re-read does not rebuild ----
{
    const view = Object.create(TournamentDetailView.prototype);
    view.doc = makeDocument();
    view.element = makeNode("div");
    view.tournament = { entryFeeUnits: 1_000_000 };
    view.moneyRails = null;
    view._paintBalance = () => {};
    let renders = 0;
    view._renderPreserving = () => { renders++; };
    view.setMoneyRails(null);
    view.setMoneyRails(null);
    check("bracket same rails: no rebuild", renders === 0);
    view.setMoneyRails({ depositsEnabled: false,
        payoutsEnabled: false });
    check("bracket changed rails: one preserving render",
        renders === 1);
    view.setMoneyRails({ depositsEnabled: false,
        payoutsEnabled: false });
    check("bracket same rails again: no rebuild",
        renders === 1 && view.entrySoon === true);
}

// ---- Knockouts: MY BRACKET pill paints in place ----
{
    const view = Object.create(TournamentLobbyView.prototype);
    view.doc = makeDocument();
    view.koMineEl = makeNode("div");
    view.tournaments = [{ id: "k8a", you: { registered: false } }];
    let opened = null;
    view.onOpen = (id) => { opened = id; };
    view._paintKoMine();
    const pill = view.myBracketButton;
    check("ko MY BRACKET disabled when not entered",
        pill.disabled === true);
    view.tournaments = [{ id: "k8a", you: { registered: true } }];
    view._paintKoMine();
    check("ko MY BRACKET same node, enabled in place",
        view.myBracketButton === pill &&
        pill.disabled === false);
    pill.click();
    check("ko MY BRACKET opens current bracket once",
        opened === "k8a");
}

// ---- Waiting: cancel failure hands focus back ----
{
    const api = { permission: "default",
        async requestPermission() {
            api.permission = "granted"; return "granted"; } };
    const doc = makeDocument();
    const view = new ChallengeSentView({
        document: doc, notificationApi: api,
        onBack() {}, onCancel: async () => ({ ok: false }) });
    view.show({ id: "m1", status: "OPEN",
        category: "PRACTICE", entryFeeUnits: 0, size: 2,
        isPrivate: true, canCancel: true,
        invitedUsername: "Raf###",
        expiresAt: new Date(Date.now() + 521_000)
            .toISOString() }, "Raf###",
        { balanceUnits: 12_400_000 });
    const cancel = view._cancelBtn;
    doc.activeElement = cancel;
    await view._cancel();
    check("waiting cancel-fail refocuses cancel",
        cancel.disabled === false && cancel.focused === true &&
        allText(view.element).includes("Could not cancel"));
    const turnOn = findByClass(view.element,
        "mp-waiting-turnon")[0];
    view._notifyBusy = true;
    view._paintNotify();
    check("waiting TURN ON busy: aria-busy, never disabled",
        turnOn.disabled === false &&
        turnOn.getAttribute("aria-busy") === "true");
    view.stop();
}

// ---- Forgot: failure hands focus back to send ----
{
    const doc = makeDocument();
    doc.body = makeNode("body");
    const view = new ForgotPasswordView({ doc,
        client: { async forgotPassword() {
            return { ok: false, reason: "REQUEST_FAILED" }; } },
        onBack() {} });
    view.open({ email: "player@example.com" });
    doc.activeElement = view.sendButton;
    await view.submit();
    check("forgot fail re-enables + refocuses send",
        view.sendButton.disabled === false &&
        view.sendButton.focused === true);
}

// ---- Incoming: accept failure, hidden back chip ----
{
    const doc = makeDocument();
    const orig = doc.createElement.bind(doc);
    doc.createElement = (tag) => { const n = orig(tag);
        n.focus = () => { n._focused = true;
            doc.activeElement = n; }; return n; };
    const view = new IncomingChallengeView({
        document: doc, onBack: () => {},
        onAccept: async () => ({ ok: false,
            reason: "REQUEST_FAILED" }),
        onDecline: async () => ({ ok: true }) });
    view.show({ id: "i1", status: "OPEN",
        creatorUsername: "Rafi_88", creatorRating: 1187,
        entryFeeUnits: 1_000_000, size: 2, canJoin: true,
        canDecline: true,
        expiresAt: new Date(Date.now() + 521_000)
            .toISOString() },
        { balanceUnits: 42_400_000, myRating: 1234 });
    const accept1 = buttons(view.element)
        .find((b) => allText(b).includes("ACCEPT"));
    accept1.focus();
    accept1.click();
    await new Promise((r) => setTimeout(r, 20));
    const accept2 = buttons(view.element)
        .find((b) => allText(b).includes("ACCEPT"));
    check("incoming accept-fail refocuses successor Accept",
        accept2 !== accept1 && accept2.disabled === false &&
        accept2._focused === true);
    view.stop();
}

// ---- source guards: preserving action renders ----
const chal = read("../ChallengesBoard.js");
for (const meth of ["_join", "_enter", "_rematch",
        "_cancel", "_decline"]) {
    const seg = chal.slice(chal.indexOf(`async ${meth}(`));
    const body = seg.slice(0, seg.indexOf("\n    async ", 10) > 0
        ? seg.indexOf("\n    async ", 10) : 4000);
    check(`challenges ${meth} renders preserving`,
        body.includes("this._renderPreserving();") &&
        !body.includes("this._render();"));
}
check("challenges pending focus label retained",
    chal.includes("_pendingFocusLabel"));
const lobby = read("../TournamentLobbyView.js");
check("ko tab/carousel/register render preserving",
    (lobby.match(/_renderPreserving\(\)/g) || []).length >= 6 &&
    lobby.includes("scroll 200 -> 0"));
const shared = read("../missingPages223Shared.js");
check("shared rails same-guard + visible park",
    shared.includes("same-value re-read must not rebuild") &&
    shared.includes("_parkedFocusNode"));
const scope = ["ChallengesBoard", "TournamentLobbyView",
    "TournamentDetailView", "MissingPages223",
    "ForgotPasswordView"]
    .map((f) => read(`../${f}.js`)).join("\n");
check("money OFF no enabled true in scope",
    !/depositsEnabled:\s*true|payoutsEnabled:\s*true/
        .test(scope));
check("no weight 900 in scope (splash manual reload excluded)",
    !/font-weight:\s*900/.test(scope));

console.log(`\nSTEP452A ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
