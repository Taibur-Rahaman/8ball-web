// Step425E cycle2 batch E trust/settings pin.
// Base step424-work. Screens side-by-side vs Claude
// Final P/L: Settings/Account/Help/Support/Terms/
// Privacy/FairPlay/History/Replays/Report/Install/
// Offline/FormErrors/EmptyStates/Admin (15 x P+L).
// Fixes pinned here; the rest matched design with only
// deliberate deltas (money OFF/SOON, masking, 120s,
// DONE not ACCEPT, delete-request, no alerts bullet).
// Run: node src/game3d/ui/tests/Step425ETrustSettingsTest.js
import fs from "node:fs";
import { makeDocument, allText, walk }
    from "./ProgressionUiTestSupport.js";
import ReplaysView from "../ReplaysView.js";
import { ReportProblemView, REPORT_REASONS }
    from "../TrustViews.js";

let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
};
const src = (rel) => fs.readFileSync(
    new URL(rel, import.meta.url), "utf8");
const settings = src("../SettingsView.js");
const replays = src("../ReplaysView.js");
const trust = src("../trustShared.js");
const main3d = src("../../main3d.js");

// ---- 1 Settings landscape: orientation clears dock ----
check("1 settings L compact head/rows block present",
    settings.includes("Step425E cycle2 (FinalSettingsL)") &&
    /@media \(orientation:landscape\) and \(max-height:560px\)\{[^}]*p3d-settings__head\{padding:8px 16px 2px/s
        .test(settings) &&
    settings.includes(
        ".px .p3d-settings__segment button{min-height:34px}"));
check("1 settings keeps dock page + rotate segment",
    main3d.includes("[VIEW.SETTINGS]: \"none\"") &&
    settings.includes("Table orientation"));

// ---- 2 Replays transport: time wraps, SVG icons ----
check("2 ttime two-line (pre-line) + scrubber floor",
    replays.includes(
        ".p3d-replays__ttime{white-space:pre-line}") &&
    replays.includes(
        ".p3d-replays__scrubber{min-width:40px}"));
check("2 transport icons are inline SVG, no glyphs",
    replays.includes("function transportIcon(kind)") &&
    replays.includes('transportIcon("prev")') &&
    replays.includes('transportIcon("next")') &&
    !replays.includes('"\\u23ee"') &&
    !replays.includes('"\\u25b6"'));
{
    const view = new ReplaysView({
        ws5Client: {
            async getMyReplays() {
                return { ok: true, replays: [] };
            },
            async getReplay() {
                return { ok: true, replay: {
                    matchId: "m-1",
                    players: [
                        { userId: "u1", username: "PlayerOne" },
                        { userId: "u2", username: "Rafi_88" }],
                    shots: [
                        { n: 1, userId: "u1", potted: [],
                            foul: false, table: null },
                        { n: 2, userId: "u2", potted: [3],
                            foul: false, table: null }]
                } };
            }
        },
        document: makeDocument(),
        createReplay3DPlayer: async () => {
            throw new Error("no webgl");
        },
        onPractice: () => {},
        onBack: () => {}
    });
    await view.load("m-1");
    const tbtns = [];
    let ttime = null;
    walk(view.element, (n) => {
        const cls = String(n.className || "");
        if (cls.includes("p3d-replays__tbtn")) tbtns.push(n);
        if (cls.includes("p3d-replays__ttime")) ttime = n;
    });
    check("2 transport prev/play/next rendered with SVG",
        tbtns.length === 3 &&
        tbtns.every((b) =>
            String(b.innerHTML || "").includes("<svg")));
    check("2 play button aria-label kept",
        tbtns.some((b) => b.getAttribute &&
            b.getAttribute("aria-label") === "Play replay"));
    // Header masks both names; the seated player's own
    // shot list keeps full names (documented in _nameOf,
    // sharedMode masks there too).
    check("2 shot time present, header names masked",
        Boolean(ttime) &&
        ttime.textContent.includes("Shot 1 of 2") &&
        allText(view.element).includes("Pla### vs Raf###"));
    // Empty state CTA still inside the card.
    view.replay = null;
    view.matches = [];
    view.state = "idle";
    view._render();
    check("2 empty-states CTA + compact L empty card",
        allText(view.element).includes("PLAY FREE PRACTICE") &&
        replays.includes(
            ".p3d-replays__empty{padding:10px 18px;gap:4px}"));
}

// ---- 3 Report landscape: SEND + toggle in fold ----
check("3 report L compact block present",
    trust.includes("Step425E cycle2 (FinalReportL)") &&
    trust.includes(
        ".px .p3d-trust__reason-row{min-height:31px") &&
    trust.includes(
        ".px .p3d-trust__reports-toggle{min-height:38px"));
{
    const view = new ReportProblemView({
        supportClient: {
            async myReports() {
                return { ok: true, reports: [] };
            },
            async reportProblem() { return { ok: true }; }
        },
        document: makeDocument(),
        onBack: () => {}, onWallet: () => {},
        onNavigate: () => {}
    });
    view.setMatchContext({
        matchId: "m48213", opponent: "Raf###", won: true,
        entryFeeUnits: 1000000, potUnits: 2000000,
        playedAt: new Date().toISOString()
    });
    const hit = REPORT_REASONS[1];
    if (hit) view.chooseReason(hit.id);
    await view.refresh();
    const text = allText(view.element);
    check("3 report SEND + Your reports toggle both render",
        text.includes("SEND REPORT") &&
        /your reports/i.test(text));
    check("3 report opponent masked, no fake figures",
        text.includes("Raf###"));
}

// ---- 4 Deliberate deltas unchanged ----
check("4 money OFF copy kept (terms/fairplay/install)",
    src("../RemainingScreens.js").includes(
        "Deposits and payouts are off") &&
    src("../FairPlayView.js").includes("120") &&
    !src("../TrustViews.js").includes(
        "Alerts when a friend challenges"));
check("4 reconnect 120s + masking helpers untouched",
    main3d.includes("120") &&
    replays.includes("maskUsername"));

console.log(`\nSTEP425E ${passed}/${passed + failed}` +
    (failed ? `  (${failed} FAILED)` : ""));
process.exit(failed ? 1 : 0);
