// Step443E cycle14 batch E: trust/settings/admin/support/
// help/legal/install/fullscreen. Pins cycle14 fixes: async
// races (settings revert, support draft, blocked list,
// report match switch, proto-admin load, account delete),
// report radio tabindex + composed bound, fullscreen
// touch-laptop + touchcancel, SW cache quota, admin page
// corrupt session + serialized render, reconnect retry
// debounce, install prompt reject, reality show guard.
// Money OFF, legal placeholders honest, MODEL labelled,
// masking first3+###, 120s reconnect.
// Run: node src/game3d/ui/tests/Step443ETest.js
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import InstallPrompt from "../InstallPrompt.js";
import { armFirstTapFullscreen, isTouchDevice }
    from "../fullscreenApp.js";
import RealityCheck from "../RealityCheck.js";
import ProtoAdminView from "../ProtoAdminView.js";
import SettingsView from "../SettingsView.js";
import ReconnectOverlay from "../ReconnectOverlay.js";
import { SupportView, BlockedView, AccountView,
    SUPPORT_CATEGORIES } from "../RemainingScreens.js";
import { ReportProblemView } from "../TrustViews.js";
import { makeDocument, allText }
    from "./ProgressionUiTestSupport.js";

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../../../..");
let passed = 0, failed = 0;
function check(label, cond, detail = "") {
    if (cond) { passed += 1; console.log("  PASS", label); }
    else {
        failed += 1;
        console.log("  FAIL", label, detail ? "-> " + detail : "");
    }
}
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));

// 1 settings: slow reject must not wipe a later saved change
{
    let rejectA;
    const v = new SettingsView({ document: makeDocument(),
        onChange: (patch) => "sound" in patch
            ? new Promise((_, rej) => { rejectA = rej; })
            : Promise.resolve() });
    v._change({ sound: false });
    v._change({ haptics: false });
    await tick();
    rejectA(new Error("net"));
    await tick();
    check("1 settings reject reverts only its own key",
        v.preferences.sound === true &&
        v.preferences.haptics === false &&
        /Could not save/.test(v.status),
        JSON.stringify(v.preferences));
}
// 2 support draft typed during send survives; SEND paint bound
{
    let resolveSend;
    const v = new SupportView({ doc: makeDocument(),
        supportClient: { reportProblem: () =>
            new Promise((r) => { resolveSend = r; }) } });
    v.category = "account";
    v._message.value = "first message";
    const p = v.submit();
    await tick();
    v.refresh();
    v._message.value = "NEW draft";
    v._draft = "NEW draft";
    resolveSend({ ok: true });
    await p;
    check("2 support success keeps newer draft",
        v._draft === "NEW draft" &&
        v._message.value === "NEW draft");
    v.category = "other";
    v._categoryEntry = SUPPORT_CATEGORIES[2];
    v._message.value = "x".repeat(990);
    v._paintSend();
    check("3 support SEND off + overage named while typing",
        v._send.disabled === true &&
        /15 characters too long/.test(v._errorEl.textContent));
}
// 4 blocked overlapping refresh lists each player once
{
    const resolvers = [];
    const v = new BlockedView({ doc: makeDocument(),
        chatClient: {
            listBlocks: () => new Promise((r) => resolvers.push(r)),
            unblockUser: async () => ({ ok: true }) } });
    await tick();
    const p2 = v.refresh();
    await tick();
    const payload = { ok: true, blocks: [{ username: "abc###" }] };
    resolvers.forEach((r) => r(payload));
    await p2;
    await tick(20);
    const text = allText(v.element);
    check("4 blocked list not duplicated by race",
        (text.match(/abc###/g) || []).length === 1, text);
}
// 5-7 report radio, composed, match switch
{
    const v = new ReportProblemView({ document: makeDocument(),
        supportClient: { async reportProblem() {
                return { ok: true }; },
            async myReports() {
                return { ok: true, reports: [] }; } } });
    check("5 report radiogroup reachable with none chosen",
        Object.values(v.reasonButtons)[0].tabIndex === 0);
    v.chooseReason("cheated");
    v.message = "x".repeat(990);
    await v.submit();
    check("6 report composed overage named",
        v.submitState === "error" &&
        /23 characters too long/.test(v.statusText),
        v.statusText);
    const resolvers = [];
    const v2 = new ReportProblemView({ document: makeDocument(),
        supportClient: {
            reportProblem: () =>
                new Promise((r) => resolvers.push(r)),
            async myReports() {
                return { ok: true, reports: [] }; } } });
    v2.chooseReason("other");
    v2.message = "hi";
    const p1 = v2.submit();
    await tick();
    v2.setMatchId("match-2");
    v2.chooseReason("other");
    v2.message = "second";
    const p2 = v2.submit();
    await tick();
    resolvers[0]({ ok: true, report: { id: 1 } });
    await p1;
    await tick();
    const midState = v2.submitState;
    resolvers[1]({ ok: false, reason: "NETWORK" });
    await p2;
    check("7 stale report result ignored after match switch",
        midState === "sending" && v2.submitState === "error" &&
        v2.matchId === "match-2",
        `${midState}/${v2.submitState}`);
}
// 8-9 fullscreen touch laptop + touchcancel + plain tap still arms
{
    const winFine = { matchMedia: () => ({ matches: false }) };
    check("8 touch laptop (fine pointer) not armed",
        isTouchDevice(winFine, { maxTouchPoints: 10 }) === false &&
        isTouchDevice({}, { maxTouchPoints: 5 }) === true);
    const listeners = {};
    let calls = 0;
    const doc = { fullscreenElement: null,
        documentElement: { requestFullscreen: async () => {
            calls += 1;
            doc.fullscreenElement = doc.documentElement;
        } },
        addEventListener() {}, removeEventListener() {} };
    const win = {
        matchMedia: (q) => ({ matches: q.includes("coarse") }),
        addEventListener: (t, f) => {
            (listeners[t] ||= []).push(f); },
        removeEventListener() {} };
    const h = armFirstTapFullscreen(
        { win, doc, navigator: { maxTouchPoints: 5 } });
    const fire = (t, e) => (listeners[t] || []).forEach(
        (f) => f({ type: t, target: { tagName: "DIV" }, ...e }));
    fire("touchstart", { touches: [{ clientX: 10, clientY: 10 }] });
    fire("touchcancel",
        { touches: [], changedTouches: [{ clientX: 10, clientY: 300 }] });
    fire("touchend",
        { touches: [], changedTouches: [{ clientX: 12, clientY: 12 }] });
    await tick();
    const afterCancel = calls;
    fire("touchstart", { touches: [{ clientX: 50, clientY: 50 }] });
    fire("touchend",
        { touches: [], changedTouches: [{ clientX: 52, clientY: 51 }] });
    await tick();
    check("9 touchcancel does not arm; plain tap still does",
        afterCancel === 0 && calls === 1 && !h.isArmed(),
        `cancel=${afterCancel} tap=${calls}`);
}
// 10 SW quota + admin page source pins
{
    const sw = read("public/sw.js");
    check("10 SW cache.put quota cannot fail the asset",
        (sw.match(/quota/g) || []).length >= 2 &&
        /serve uncached, never fail/.test(sw) &&
        /serve the network copy anyway/.test(sw));
    const admin = read("public/admin/index.html");
    check("11 admin corrupt session + serialized render",
        /sessionUser/.test(admin) &&
        /function saveSession\(\)\{ try/.test(admin) &&
        /let rendering = false, queuedRender/.test(admin) &&
        /drawerGen/.test(admin) &&
        !/JSON\.parse\(sessionStorage\.getItem\("adminUser"\)/
            .test(admin));
}
// 12 proto-admin stale load
{
    const bands = { BRONZE: { min: .3, max: .4 },
        SILVER: { min: .25, max: .35 },
        GOLD: { min: .15, max: .25 },
        DIAMOND: { min: .1, max: .2 } };
    const resolvers = [];
    const v = new ProtoAdminView({ document: makeDocument(),
        adminClient: {
            getConfig: () => new Promise((r) => resolvers.push(r)),
            async getOverview() { return { ok: true }; },
            async getAudit() { return { ok: true, audit: [] }; } } });
    const p1 = v.load();
    const p2 = v.load();
    await tick();
    resolvers[1]({ ok: true, config:
        { platformFeeBps: 1200, aiWinTargetBands: bands } });
    await tick(20);
    resolvers[0]({ ok: true, config:
        { platformFeeBps: 1000, aiWinTargetBands: bands } });
    await Promise.all([p1, p2]);
    check("12 proto-admin stale load cannot overwrite newer",
        v.config.platformFeeBps === 1200,
        String(v.config.platformFeeBps));
}
// 13 account delete switch
{
    let account = { username: "first",
        email: "f@example.com", emailVerified: true };
    let resolveDel;
    const v = new AccountView({ doc: makeDocument(),
        getAccount: () => account,
        onDeleteAccountRequest: () =>
            new Promise((r) => { resolveDel = r; }) });
    await v._deleteTap();
    const p = v._deleteTap();
    await tick();
    account = { username: "second",
        email: "s@example.com", emailVerified: true };
    v.refresh();
    resolveDel({ ok: true });
    await p;
    check("13 delete result not shown to switched account",
        v.deleteState === "idle" &&
        !allText(v.element).includes("Delete request sent"));
}
// 14 reconnect retry debounce
{
    let retries = 0;
    const v = new ReconnectOverlay({ document: makeDocument(),
        onRetry: () => { retries += 1; } });
    v.showSelf({ deadline: Date.now() + 120000 });
    for (let i = 0; i < 5; i += 1) {
        (v.retryButton.listeners?.click || [])
            .forEach((f) => f());
    }
    v.hide();
    check("14 reconnect retry debounced to one attempt",
        retries === 1, String(retries));
}
// 15 install prompt reject snoozes
{
    const listeners = {};
    const win = {
        addEventListener: (t, f) => {
            (listeners[t] ||= []).push(f); },
        matchMedia: () => ({ matches: false }),
        localStorage: null };
    const ip = new InstallPrompt({ window: win,
        document: makeDocument(),
        navigator: { userAgent: "Chrome Android",
            maxTouchPoints: 5 },
        storage: null });
    ip.start();
    (listeners.beforeinstallprompt || []).forEach((f) => f({
        preventDefault() {},
        prompt: async () => { throw new Error("policy"); },
        userChoice: Promise.resolve({ outcome: "dismissed" }) }));
    const outcome = await ip.install();
    check("15 install prompt reject snoozes like dismissed",
        outcome === null && ip._snoozedSession === true &&
        ip.visible === false);
}
// 16 reality show guard
{
    const doc = makeDocument();
    doc.body = doc.createElement("body");
    doc.documentElement = doc.createElement("html");
    const rc = new RealityCheck({ doc, auth: { userId: "u1" },
        client: { async getSession() {
            return { ok: true, stakedUnits: 0,
                paidOutUnits: 0, netUnits: 0 }; } },
        isLobbyOnScreen: () => true, storage: null });
    const shown = await rc.show();
    check("16 reality card needs a session start",
        shown === null && rc.element === null);
}
// 17-20 manifest / money OFF / legal / font pins
{
    const m = JSON.parse(read("public/manifest.webmanifest"));
    const missing = [...m.icons, ...m.screenshots]
        .map((x) => x.src)
        .filter((src) => {
            const rel = src.replace(/^\//, "public/");
            const b64 = rel.replace(/\/([^/]+)$/,
                "-b64/$1.b64");
            return !existsSync(path.join(root, rel)) &&
                !existsSync(path.join(root, b64));
        });
    check("17 manifest fullscreen + icons/screenshots present",
        m.display === "fullscreen" &&
        m.display_override.includes("standalone") &&
        m.orientation === "any" && missing.length === 0,
        missing.join(","));
    check("18 money OFF copy in manifest + legal beta (445C)",
        /deposits and payouts are off/.test(m.description) &&
        !read("public/terms.html").includes("[Sir/legal fill:") &&
        !read("public/privacy.html").includes("[Sir/legal fill:") &&
        /beta demo/.test(read("public/terms.html")) &&
        /120 seconds/.test(read("public/terms.html")) &&
        /labelled computer opponent/.test(read("public/terms.html")) /* 447 re-baseline: Sir 27Dec MODEL word removed, disclosed computer */ &&
        /first 3 characters plus ###/
            .test(read("public/privacy.html")));
    const files = ["src/game3d/ui/SettingsView.js",
        "src/game3d/ui/RemainingScreens.js",
        "src/game3d/ui/TrustViews.js",
        "src/game3d/ui/ProtoAdminView.js",
        "src/game3d/ui/ReconnectOverlay.js",
        "src/game3d/ui/RealityCheck.js",
        "src/game3d/ui/InstallPrompt.js",
        "src/game3d/ui/fullscreenApp.js",
        "public/admin/index.html", "public/sw.js"];
    check("19 no weight-900 in batch-E files",
        files.every((f) => !/font-weight:\s*900/.test(read(f))));
    check("20 no money-rail switch added",
        !/depositsEnabled\s*[:=]\s*true|payoutsEnabled\s*[:=]\s*true/
            .test(files.map(read).join("\n")));
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
