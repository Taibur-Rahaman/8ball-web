// Step345 remaining screens: Account / Support / Blocked /
// TermsPrivacy / Leave / FreeResult / Void / Replay restyle /
// FormErrors+EmptyStates audit fixes. Honest SOON where no
// backend (delete-account, terms acceptance), MODEL named
// only in disclosed practice, 120s reconnect, masking.
// Run: node src/game3d/ui/tests/Step345RemainingScreensTest.js
import fs from "node:fs";
import {
    AccountView, SupportView, BlockedView, TermsPrivacyView,
    SUPPORT_CATEGORIES, validateSupport, maskEmailLine,
    BLOCKED_ROWS, TERMS_SECTIONS, PRIVACY_SECTIONS
} from "../RemainingScreens.js";
import MatchResultView, { accepts } from "../MatchResultView.js";
import { VIEW, isView } from "../ViewState.js";
import {
    makeDocument, allText, findByClass
} from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? " -> " + detail : ""}`);
    }
};
const read = (rel) =>
    fs.readFileSync(new URL(rel, import.meta.url), "utf8");
const main = read("../../main3d.js");
const hud = read("../GameplayHUD.js");
const replays = read("../ReplaysView.js");
const trust = read("../TrustViews.js");
const settings = read("../SettingsView.js");
const one = (root, token) => findByClass(root, token)[0] || null;

// ---- wiring / chrome ----
for (const v of ["ACCOUNT", "SUPPORT", "BLOCKED",
    "TERMS_PRIVACY"]) {
    check(`${v} view + task page no tab bar`,
        isView(VIEW[v]) && main.includes(`[VIEW.${v}]: null`));
}
check("doors: settings rows + login onTerms wired",
    settings.includes('"account"') &&
    settings.includes('"blocked"') &&
    settings.includes('"terms"') &&
    main.includes("loginView.onTerms"));
check("no innerHTML in RemainingScreens",
    !read("../RemainingScreens.js").includes("innerHTML"));

// ---- Account ----
{
    const view = new AccountView({
        doc: makeDocument(),
        getAccount: () => ({
            username: "Pat_1", email: "pat@example.com",
            emailVerified: true
        }),
        onChangeEmail() {}, onChangePassword() {},
        onSignOut() {}, onTerms() {}
    });
    const text = allText(view.element);
    check("account masked email + CONFIRMED + username",
        text.includes("p•••••@example.com") &&
        !text.includes("pat@example.com") &&
        text.includes("CONFIRMED") &&
        text.includes("Signed in as Pat_1"));
    check("delete unwired honest SOON + in-app support (445C)",
        one(view.element, "p3d345-delete").disabled === true &&
        text.includes("DELETE ACCOUNT · SOON") &&
        text.includes("Message support in the app") &&
        !text.includes("arifmjaved5@gmail.com"));
    check("maskEmailLine first letter only",
        maskEmailLine("javed@x.io") === "j•••••@x.io");
    const bare = new AccountView({ doc: makeDocument() });
    check("account without session facts invents none",
        allText(bare.element).includes(
            "not shown on this device"));
}

// ---- Support ----
check("support categories map to backend five",
    SUPPORT_CATEGORIES.every((c) =>
        ["match", "payment", "account", "bug", "other"]
            .includes(c.id)) &&
    SUPPORT_CATEGORIES[2].label.includes("shop") &&
    SUPPORT_CATEGORIES[2].id === "other");
check("validateSupport plain sentences",
    validateSupport({}) === "Choose what it is about." &&
    validateSupport({ category: "payment", message: " " }) ===
        "Tell us what happened." &&
    validateSupport({ category: "payment",
        message: "x".repeat(1001) }).includes("1000") &&
    validateSupport({ category: "account",
        message: "locked out" }) === null);
{
    const sent = [];
    const view = new SupportView({
        doc: makeDocument(),
        supportClient: {
            async reportProblem(body) {
                sent.push(body);
                return { ok: true, report: { id: "r1" } };
            }
        },
        onReportMatch() {}
    });
    const text = allText(view.element);
    check("support design rows + match door + password warning",
        text.includes("Deposits or withdrawals \u00b7 SOON") &&
        text.includes("About a match?") &&
        text.includes("Never send a password"));
    check("send disabled until category + message",
        view._send.disabled === true);
    view.category = "payment";
    view._message.value = "deposit missing";
    view._paintSend();
    check("send enables when valid", view._send.disabled === false);
    const ok = await view.submit();
    check("submit wires existing backend shape",
        ok === true && sent.length === 1 &&
        sent[0].category === "payment" &&
        sent[0].message === "deposit missing");
    const failing = new SupportView({
        doc: makeDocument(),
        supportClient: {
            async reportProblem() {
                return { ok: false, reason: "RATE_LIMITED" };
            }
        }
    });
    failing.category = "other";
    failing._message.value = "hi";
    await failing.submit();
    check("support error is role=alert plain sentence",
        failing._statusEl.getAttribute("role") === "alert" &&
        !allText(failing.element).includes("RATE_LIMITED"));
}

// ---- Blocked ----
check("blocked rows honest paused/open",
    BLOCKED_ROWS.length === 5 &&
    BLOCKED_ROWS[0].state === "Paused" &&
    BLOCKED_ROWS[3].state === "Open");
{
    const view = new BlockedView({
        doc: makeDocument(),
        chatClient: {
            async listBlocks() {
                return { ok: true, blocks: [
                    { username: "Rafi_88" }] };
            },
            async unblockUser() { return { ok: true }; }
        },
        onPractice() {}, onTerms() {}, onLobby() {}
    });
    await view.refresh();
    const text = allText(view.element);
    check("blocked paid-play refused, account not blamed",
        text.includes("PAID PLAY IS PAUSED") &&
        text.includes("Nothing about your account is blocked") &&
        text.includes("Deposits · SOON"));
    check("block list real + matchmaking honesty",
        text.includes("Rafi_88") &&
        text.includes("does not stop matchmaking"));
    const empty = new BlockedView({
        doc: makeDocument(),
        chatClient: {
            async listBlocks() {
                return { ok: true, blocks: [] };
            }
        }
    });
    await empty.refresh();
    check("blocked empty state heading + next step",
        allText(empty.element).includes("Nobody blocked"));
    const broken = new BlockedView({
        doc: makeDocument(),
        chatClient: {
            async listBlocks() { return { ok: false }; }
        }
    });
    await broken.refresh();
    check("blocked load error is alert + retry, not empty",
        allText(broken.element).includes(
            "Couldn't load your block list") &&
        Boolean(one(broken.element, "p3d345-retry")));
}

// ---- Terms / Privacy ----
{
    const view = new TermsPrivacyView({ doc: makeDocument() });
    let text = allText(view.element);
    check("terms reuses html content + 120s + masking",
        TERMS_SECTIONS.length === 12 &&
        text.includes("no real-money play is offered") &&
        text.includes("120 seconds") &&
        text.includes("first 3") &&
        text.includes("abc###") &&
        !text.includes("90 seconds"));
    check("no fake ACCEPT button",
        !text.includes("ACCEPT AND CONTINUE"));
    view._tab = "privacy";
    view.refresh();
    text = allText(view.element);
    check("privacy tab reuses html content",
        PRIVACY_SECTIONS.length === 9 &&
        text.includes("How long we keep it") &&
        text.includes("/privacy.html"));
}

// ---- Leave / FreeResult (HUD source contract) ----
check("leave sheet design rows + 120s note + stacked buttons",
    hud.includes("p3d-exit__rows") &&
    hud.includes("Drops, as for a loss") &&
    hud.includes("held for 120 seconds") &&
    hud.includes("p3d-exit .p3d-over__buttons"));
check("free result MODEL named, none in/out, no rating move",
    hud.includes("FREE PRACTICE") &&
    hud.includes("None in, none out") &&
    hud.includes('"Rating", "No change"'));
check("bot free result never names MODEL",
    hud.includes('discloseComputer === false') &&
    hud.includes('"FREE GAME"'));

// ---- Void ----
check("accepts() still refuses void payloads",
    accepts({ matchId: "m1", reason: "BOTH_PLAYERS_ABANDONED" })
        === false);
{
    const view = new MatchResultView({
        document: makeDocument(),
        authClient: { userId: "u1" },
        onPlayAgain() {}, onReturnToLobby() {}, onHistory() {}
    });
    check("showVoid renders cancelled card, server values only",
        view.showVoid({ matchId: "m1",
            reason: "BOTH_PLAYERS_ABANDONED" }) === true &&
        allText(view.element).includes("MATCH CANCELLED") &&
        allText(view.element).includes("120 seconds") &&
        allText(view.element).includes("FIND ANOTHER TABLE") &&
        allText(view.element).includes("MATCH HISTORY") &&
        !allText(view.element).includes("USDT"));
    check("showVoid with server figures shows them",
        view.showVoid({ matchId: "m1",
            reason: "BOTH_PLAYERS_ABANDONED",
            entryReturnedUnits: 1000000, platformFee: 0,
            balanceUnits: 12400000 }) === true &&
        allText(view.element).includes("Returned, 1.00 USDT") &&
        allText(view.element).includes("12.40 USDT"));
    check("showVoid refuses no-match payload",
        view.showVoid({}) === false);
    check("main wires seated void to card",
        main.includes("matchResultView.showVoid(payload)"));
    // Step 349: private detail fills rows, either order.
    check("detail after void fills entry/balance rows",
        view.showVoid({ matchId: "m2",
            reason: "BOTH_PLAYERS_ABANDONED" }) === true &&
        !allText(view.element).includes("USDT") &&
        view.applyVoidDetail({ matchId: "m2",
            entryReturnedUnits: 1000000,
            balanceUnits: 12400000 }) === true &&
        allText(view.element).includes("Returned, 1.00 USDT") &&
        allText(view.element).includes("12.40 USDT"));
    check("detail before void merges into the card",
        view.applyVoidDetail({ matchId: "m3",
            entryReturnedUnits: 2000000,
            balanceUnits: 3000000 }) === false &&
        view.showVoid({ matchId: "m3",
            reason: "BOTH_PLAYERS_ABANDONED" }) === true &&
        allText(view.element).includes("Returned, 2.00 USDT") &&
        allText(view.element).includes("3.00 USDT"));
    check("foreign-match detail never paints this card",
        view.applyVoidDetail({ matchId: "other",
            entryReturnedUnits: 9000000,
            balanceUnits: 9000000 }) === false &&
        !allText(view.element).includes("9 USDT"));
    check("detail with no honest figure is refused",
        view.applyVoidDetail({ matchId: "m3" }) === false &&
        view.applyVoidDetail({ matchId: "m3",
            entryReturnedUnits: -1,
            balanceUnits: 1.5 }) === false);
    check("main wires private detail, spectator-guarded",
        main.includes(
            'network.socket.on("pool:matchVoidedDetail"') &&
        main.includes("applyVoidDetail(payload)"));
}

// ---- Replay restyle + auth finding ----
check("replay rounded restyle + reduced motion",
    replays.includes("p3d345-replay-in") &&
    replays.includes("prefers-reduced-motion"));
check("replay no raw reason codes in copy",
    !/could not be loaded: \$\{/.test(replays) &&
    !replays.includes("Sharing failed: ${"));
check("share copy signed-in only (auth finding)",
    replays.includes("a signed-in player with it"));
const replayRoutes = read(
    "../../../../server/routes/replays.routes.js");
check("replay routes all authenticated (router.use)",
    replayRoutes.includes("router.use(authenticate)"));

// ---- FormErrors / EmptyStates audit fixes (this batch) ----
check("report status alert on error, mapped words only",
    trust.includes('this.submitState === "error"') &&
    !trust.includes("result.message"));
check("reports empty heading + next step",
    trust.includes('"No reports yet"') &&
    trust.includes("listed here with"));
check("remaining screens reduced motion + alert pattern",
    read("../RemainingScreens.js")
        .includes("prefers-reduced-motion") &&
    read("../RemainingScreens.js").includes('"alert"'));

console.log(
    `Step345RemainingScreensTest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
