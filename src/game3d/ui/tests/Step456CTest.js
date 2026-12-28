// Step456C cycle24 batch C: verify+fix native transitions,
// board, Knockout direct Choose, marketing honest money-OFF.
// Self-found defect fixed: dock pill + tab indicators were
// measured once at selection time and went stale on rotate /
// resize / font-fit / hidden-copy-becomes-visible (portrait
// pill on landscape dock, tab indicator invisible). Pinned:
// motion.watchIndicator re-glues instant on track resize,
// wired in PageNav + protoPage tabs + tablist hand-built bars.
// Run: node src/game3d/ui/tests/Step456CTest.js
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { slideIndicator, watchIndicator, pageKeyframes }
    from "../motion.js";

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../../../..");
let passed = 0, failed = 0;
function check(label, cond, detail = "") {
    if (cond) { passed += 1; console.log("  PASS", label); }
    else { failed += 1;
        console.log("  FAIL", label, detail ? "-> " + detail : ""); }
}
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

// 1 watchIndicator re-glues on track resize (rotate)
{
    let roCallback = null, observed = null, disconnected = false;
    globalThis.ResizeObserver = class {
        constructor(cb) { roCallback = cb; }
        observe(el) { observed = el; }
        disconnect() { disconnected = true; }
    };
    const track = { id: "dock" };
    const indicator = { style: {}, offsetWidth: 400,
        parentElement: track };
    let box = { x: 10, width: 70 }; // portrait button
    slideIndicator(indicator, box, false);
    check("1 initial placement portrait box",
        indicator.style.transform ===
            "translate3d(10px, 0, 0) scaleX(0.175)" &&
        indicator.style.opacity === "1",
        indicator.style.transform);
    const stop = watchIndicator(indicator, () => box);
    check("2 observer watches the track, not the pill",
        observed === track && typeof roCallback === "function");
    box = { x: 14, width: 153 }; // landscape button after rotate
    roCallback();
    check("3 rotate re-glues to landscape box instant",
        indicator.style.transform ===
            "translate3d(14px, 0, 0) scaleX(0.3825)",
        indicator.style.transform);
    box = null; // PLAY / no current tab
    roCallback();
    check("4 null box hides pill", indicator.style.opacity === "0");
    box = { x: 200, width: 80 }; // visible again (copy swap)
    roCallback();
    check("5 hidden->visible copy places again",
        indicator.style.opacity === "1" &&
        indicator.style.transform ===
            "translate3d(200px, 0, 0) scaleX(0.2)",
        indicator.style.transform);
    stop();
    check("6 stop disconnects observer", disconnected);
    delete globalThis.ResizeObserver;
}

// 7 fake DOM / no measure is a safe no-op
check("7 watchIndicator no-op on fake DOM",
    typeof watchIndicator(null, () => null) === "function" &&
    typeof watchIndicator({ style: {} }, null) === "function");

// 8 wiring pins: all three indicator owners watch
{
    const nav = read("src/game3d/ui/PageNav.js");
    const proto = read("src/game3d/ui/protoPage.js");
    const tablist = read("src/game3d/ui/tablist.js");
    check("8 dock pill watches rotate/resize",
        nav.includes("watchIndicator(") &&
        nav.includes("this.items[this.current]"));
    check("9 protoPage tab copies watch, index tracked",
        proto.includes("watchIndicator(indicator") &&
        proto.includes("copy.index = index"));
    check("10 hand-built tab bars watch, id tracked",
        tablist.includes("watchIndicator(indicator") &&
        tablist.includes("currentId = id"));
}

// 11 transitions vocabulary unchanged (push/pop reverse)
check("11 push/pop exact reverse stacking",
    pageKeyframes("forward").incomingOnTop === true &&
    pageKeyframes("back").incomingOnTop === false &&
    pageKeyframes("forward").incoming[0].transform
        .includes("100%") &&
    pageKeyframes("back").outgoing[1].transform
        .includes("100%"));

// 12 Knockout direct Choose: same page, 4/8/16, no 2
{
    const lobby = read("src/game3d/ui/LobbyView.js");
    check("12 knockouts direct to Choose size 4/8/16",
        /openKnockouts\(\) \{[^}]*cur > 2 \? cur : 4/s
            .test(lobby) &&
        lobby.includes("openChooseTable("));
    check("13 no challenge duplicate in knockout door",
        !/openKnockouts\(\) \{[^}]*challenge/is.test(lobby));
}

// 14 marketing honest money-OFF copy
{
    const mkt = read("src/game3d/ui/MarketingViews.js");
    check("14 Own Your Table interest-only, no income claim",
        mkt.includes('"Interest only"') &&
        mkt.includes("None - not an investment") &&
        mkt.includes("FOUNDING_CAP_PER_COUNTRY = 100"));
    check("15 passport stamps real-record only",
        mkt.includes("passportStamps") &&
        mkt.includes("Stamps from your real record") &&
        mkt.includes("bought or pre-awarded"));
}

console.log(`\nStep456C: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
