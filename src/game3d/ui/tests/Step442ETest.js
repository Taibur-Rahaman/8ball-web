// Step442E cycle13 batch E: trust/settings/admin/branding/
// legal/help/support/install/fullscreen.
// Pins cycle13 fixes: support label prefix vs server bound,
// admin fee/cap untouched-save + load/save rejects + double
// save, fullscreen scroll/pinch/minimal-ui, install dead
// storage, branding upload type/empty, announcement +
// adjust double-click, SW install best-effort legal,
// reconnect expiry timer, reality user switch, settings
// persistence throw. Money OFF, legal placeholders honest.
// Run: node src/game3d/ui/tests/Step442ETest.js
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import InstallPrompt from "../InstallPrompt.js";
import { armFirstTapFullscreen, isStandaloneApp }
    from "../fullscreenApp.js";
import RealityCheck from "../RealityCheck.js";
import ProtoAdminView from "../ProtoAdminView.js";
import SettingsView from "../SettingsView.js";
import ReconnectOverlay from "../ReconnectOverlay.js";
import { SupportView, SUPPORT_CATEGORIES }
    from "../RemainingScreens.js";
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

// ---- support composed length ----
{
    let sent = null;
    const v = new SupportView({ doc: makeDocument(),
        supportClient: { async reportProblem(m) {
            sent = m; return { ok: true }; } } });
    v.category = "other";
    v._categoryEntry = SUPPORT_CATEGORIES[2];
    v._message.value = "x".repeat(990);
    check("1 shop label prefix over server 1000 blocked, nothing sent",
        await v.submit() === false && sent === null &&
        /15 characters too long/.test(v._errorEl.textContent));
    v._message.value = "coins missing";
    check("2 shortened retry sends with label (busy not stuck)",
        await v.submit() === true &&
        sent.message === "A purchase from the shop\ncoins missing");
}

// ---- admin fee/cap/rejects ----
{
    const bands = { BRONZE: { min: .3, max: .4 },
        SILVER: { min: .25, max: .35 },
        GOLD: { min: .15, max: .25 },
        DIAMOND: { min: .13, max: .2 } }; // cap 87
    for (const bps of [1050, 2500]) {
        let saved = null;
        const v = new ProtoAdminView({ document: makeDocument(),
            adminClient: {
                async getConfig() { return { ok: true, config:
                    { platformFeeBps: bps,
                        aiWinTargetBands: bands } }; },
                async getOverview() { return { ok: true }; },
                async getAudit() { return { ok: true, audit: [] }; },
                async putConfig(c) { saved = c;
                    return { ok: true }; } } });
        await v.load();
        check(`3 fee ${bps} shown exact, untouched Save off`,
            allText(v.element).includes(`${bps / 100}%`) &&
            v.feeSaveButton.disabled === true &&
            v.capSaveButton.disabled === true && saved === null);
    }
    const v2 = new ProtoAdminView({ document: makeDocument(),
        adminClient: {
            async getConfig() { throw new Error("net"); },
            async getOverview() { return { ok: false }; },
            async getAudit() { return { ok: false }; } } });
    let err = null;
    try { await v2.load(); } catch (e) { err = e; }
    check("4 admin load reject lands in error, not stuck loading",
        err === null && v2.state === "error");
    let puts = 0;
    const v3 = new ProtoAdminView({ document: makeDocument(),
        adminClient: {
            async getConfig() { return { ok: true, config:
                { platformFeeBps: 1000,
                    aiWinTargetBands: bands } }; },
            async getOverview() { return { ok: true }; },
            async getAudit() { return { ok: true, audit: [] }; },
            async putConfig() { puts += 1;
                await new Promise((r) => setTimeout(r, 20));
                throw new Error("net"); } } });
    await v3.load();
    err = null;
    await Promise.all([
        v3._save({ platformFeeBps: 1000 }, "Platform fee")
            .catch((e) => { err = e; }),
        v3._save({ platformFeeBps: 1000 }, "Platform fee")
            .catch((e) => { err = e; })]);
    check("5 admin save reject reported, double save = one PUT",
        err === null && puts === 1 &&
        /could not be saved/.test(v3.status));
}

// ---- fullscreen scroll/pinch/minimal-ui ----
function fsEnv(mm) {
    const listeners = {}, docL = {}, calls = [];
    const doc = { fullscreenElement: null,
        documentElement: { requestFullscreen: async () => {
            calls.push(1);
            doc.fullscreenElement = doc.documentElement;
            (docL.fullscreenchange || []).forEach((f) => f());
        } },
        addEventListener: (t, f) => { (docL[t] ||= []).push(f); },
        removeEventListener: () => {} };
    const win = { matchMedia: mm ||
            ((q) => ({ matches: q.includes("coarse") })),
        addEventListener: (t, f) => { (listeners[t] ||= []).push(f); },
        removeEventListener: () => {} };
    const fire = async (type, extra = {}) => {
        for (const f of listeners[type] || []) {
            await f({ target: { tagName: "DIV" }, type, ...extra });
        }
    };
    return { win, doc, nav: { maxTouchPoints: 5 }, calls, fire };
}
{
    const e = fsEnv(); armFirstTapFullscreen(e);
    await e.fire("touchstart", { touches: [{ clientX: 10, clientY: 700 }] });
    await e.fire("touchend", { touches: [],
        changedTouches: [{ clientX: 10, clientY: 200 }] });
    check("6 scroll touchend does not enter fullscreen",
        e.calls.length === 0);
    await e.fire("touchend", { touches: [{ clientX: 1, clientY: 1 }],
        changedTouches: [{ clientX: 2, clientY: 2 }] });
    check("7 pinch touchend does not enter", e.calls.length === 0);
    await e.fire("touchstart", { touches: [{ clientX: 50, clientY: 50 }] });
    await e.fire("touchend", { touches: [],
        changedTouches: [{ clientX: 52, clientY: 51 }] });
    check("8 plain first tap still enters", e.calls.length === 1);
    check("9 minimal-ui counts as installed app",
        isStandaloneApp({ matchMedia: (q) =>
            ({ matches: q.includes("minimal-ui") }) }, {}) === true);
    const e2 = fsEnv((q) => ({ matches: q.includes("coarse") ||
        q.includes("minimal-ui") }));
    check("10 minimal-ui install does not arm first-tap",
        armFirstTapFullscreen(e2).isArmed() === false);
}

// ---- install dead storage ----
{
    const dead = { getItem() { return null; },
        setItem() { throw new Error("quota"); } };
    const p = new InstallPrompt({ window: null, document: null,
        navigator: {}, storage: dead });
    p.mode = "prompt";
    p.deferred = { async prompt() {},
        userChoice: Promise.resolve({ outcome: "dismissed" }) };
    await p._go();
    p.mode = "prompt"; p.deferred = {};
    check("11 dismissed install stays snoozed with dead storage",
        p.visible === false);
    const p2 = new InstallPrompt({ window: null, document: null,
        navigator: {}, storage: dead });
    p2.mode = "prompt";
    p2.deferred = { async prompt() {},
        userChoice: Promise.resolve({ outcome: "accepted" }) };
    await p2._go();
    check("12 accepted install reads installed with dead storage",
        p2.installed === true);
}

// ---- reconnect / reality / settings ----
{
    let cleared = 0;
    const v = new ReconnectOverlay({ document: makeDocument(),
        setIntervalFn: () => 7,
        clearIntervalFn: () => { cleared += 1; } });
    v.showSelf({ deadline: Date.now() - 5000, onRetry() {} });
    v._tick();
    check("13 reconnect timer stops at 0s",
        v.countdownEl.textContent === "0 s" &&
        v._timer === null && cleared >= 1);
    v.hide();
}
{
    const now = Date.now();
    const doc = makeDocument();
    doc.body = doc.createElement("body");
    doc.documentElement = doc.createElement("html");
    const rc = new RealityCheck({ doc, auth: { userId: "u1" },
        client: { async getSession() { return { ok: true,
            stakedUnits: 0, paidOutUnits: 0, netUnits: 0 }; } },
        isLobbyOnScreen: () => true, storage: null,
        now: () => now });
    rc.user = "u1"; rc.startedAt = now - 32 * 60000;
    rc.nextAt = now - 1;
    await rc.show();
    rc.auth = { userId: "u2" };
    rc.tick();
    check("14 reality card closes on account switch",
        rc.element === null && rc.user === "u2");
}
{
    const v = new SettingsView({ document: makeDocument(),
        onChange() { throw new Error("persist"); } });
    const before = v.preferences.haptics;
    let err = null;
    try { v._change({ haptics: !before }); } catch (e) { err = e; }
    check("15 settings save throw reverts switch + says so",
        err === null && v.preferences.haptics === before &&
        /Could not save/.test(v.status));
}

// ---- admin html + SW (source pins) ----
{
    const admin = read("public/admin/index.html");
    check("16 branding upload rejects empty / non-image client-side",
        admin.includes("That file is empty") &&
        admin.includes("not a PNG, JPG or WebP"));
    check("17 announcement validates + disables while publishing",
        admin.includes("createAnnouncement(this)") &&
        admin.includes("Nothing was published"));
    check("18 balance adjust disables against double-click",
        admin.includes("adjustBalance('${p.id}',this)") &&
        admin.includes("btn.disabled = true"));
    const sw = read("public/sw.js");
    check("19 SW legal precache best-effort, offline must-have",
        sw.includes("Promise.allSettled") &&
        !sw.includes("cache.addAll"));
    check("20 legal beta no brackets + money OFF, no 900 (445C)",
        !read("public/terms.html").includes("[Sir/legal fill:") &&
        /beta demo/.test(read("public/terms.html")) &&
        !/font-weight:\s*900/.test(
            read("src/game3d/ui/ProtoAdminView.js") +
            read("src/game3d/ui/SettingsView.js") +
            read("public/admin/index.html")));
}

console.log(`\nStep442E: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
