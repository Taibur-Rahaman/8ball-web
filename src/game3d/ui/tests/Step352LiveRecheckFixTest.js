// Step352: live recheck FAILs - (1) Replays/My Matches had
// no in-app Back (lazy hideBackButton default + HUD cover)
// and Escape did nothing; (2) venue Next arrow never
// advanced (viewport pointer capture stole its click).
// Run: node src/game3d/ui/tests/Step352LiveRecheckFixTest.js
import { readFileSync } from "node:fs";
import ProtoPopups from "../ProtoPopups.js";
import ReplaysView from "../ReplaysView.js";
import { STAKE_TIERS } from "../../../match/StakeConfig.js";
import { VENUE_SWIPE_CSS } from "../venueSwipe.js";
import { makeDocument, allText, walk, findByClass }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`); }
}
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
await new ProtoPopups({ document: makeDocument(), icons: {},
    getState: () => ({}) }).preload();

console.log("\nSTEP 352 LIVE RECHECK FIXES\n");

// A. main3d wiring pins.
{
    const main = read("../../main3d.js");
    const replays = main.slice(main.indexOf("const replaysView"),
        main.indexOf("const coachDrillsView"));
    const notif = main.slice(main.indexOf("const notificationsView"),
        main.indexOf("const adminReportsView"));
    check("A1 Replays lazy view keeps Back visible",
        replays.includes("hideBackButton: false"));
    check("A2 Notifications same trap fixed",
        notif.includes("hideBackButton: false"));
    check("A3 HUD hidden on Replays + Notifications",
        main.includes("name !== VIEW.REPLAYS &&") &&
        main.includes("name !== VIEW.NOTIFICATIONS &&"));
}

// B. Replays Back + Escape behaviour.
{
    const doc = makeDocument();
    const keyHandlers = [];
    doc.addEventListener = (ev, fn) => {
        if (ev === "keydown") keyHandlers.push(fn);
    };
    let backs = 0;
    const view = new ReplaysView({
        ws5Client: { async getMyReplays() {
            return { ok: true, replays: [] }; } },
        document: doc, onBack: () => { backs += 1; }
    });
    // Step353 batch 1: icon-only back; label sr-only.
    check("B1 BACK TO LOBBY rendered, not display:none",
        allText(view.backButton) === "BACK TO LOBBY" &&
        view.backButton.getAttribute("aria-label") ===
            "Back to lobby" &&
        view.backButton.style.display !== "none");
    view.backButton.click();
    check("B2 Back click calls onBack", backs === 1);
    const esc = (target) => keyHandlers.forEach((fn) =>
        fn({ key: "Escape", target }));
    view.element.style.display = "";
    esc({ tagName: "BODY" });
    check("B3 Escape while shown returns", backs === 2);
    view.element.style.display = "none";
    esc({ tagName: "BODY" });
    check("B4 Escape while hidden does nothing", backs === 2);
    view.element.style.display = "";
    esc({ tagName: "INPUT" });
    check("B5 Escape in text field does not exit", backs === 2);
}

// C. Venue Next arrow: no pointer capture on buttons.
{
    const venues = STAKE_TIERS.map((tier) => ({
        id: tier.id, name: tier.name,
        short: tier.name.split(" ")[0], subtitle: "",
        entryUnits: tier.entryFeeUnits, artSvg: "", online: null
    }));
    const pop = new ProtoPopups({
        document: makeDocument(), icons: {},
        getState: () => ({ identity: {},
            balanceUnits: 100_000_000_000_000,
            balanceText: "100000", venueIndex: 0,
            formatSize: 2, venues }),
        navigate() {}, playVenue: () => false
    });
    pop.open("play-setup");
    const byDataset = (key, value) => {
        const found = [];
        walk(pop.element, (n) => {
            if (n.dataset && String(n.dataset[key]) ===
                String(value)) found.push(n);
        });
        return found;
    };
    const viewport = findByClass(pop.element, "vs-viewport")[0];
    const next = byDataset("venueNav", "next")[0];
    let captures = 0;
    viewport.setPointerCapture = () => { captures += 1; };
    const down = (target) => (viewport.listeners.pointerdown || [])
        .forEach((fn) => fn({ button: 0, pointerId: 1,
            clientX: 300, target }));
    down({ closest: (sel) => sel === "button" ? next : null });
    check("C1 pointerdown on Next arrow: no capture steal",
        captures === 0);
    down({ closest: () => null });
    check("C2 pointerdown on track still captures for drag",
        captures === 1);
    const before = allText(byDataset("venueKind", "current")[0]);
    next.click();
    await new Promise((r) => setTimeout(r, 350));
    const after = allText(byDataset("venueKind", "current")[0]);
    check("C3 Next click advances selection",
        before !== after && after.includes("Table 2 of 16"),
        `${before} -> ${after}`);
}

// D. Step353: mouse press on Next arrow must not move it
// out from under the pointer. The arrow is centred with
// top:50% + transform:translateY(-50%); the Step338 press
// motion `.vs-arrow:active{transform:scale(.94)}` replaced
// that transform, so on mousedown the arrow dropped half
// its height, mouseup landed above it, and the click
// retargeted to .vs-viewport (keyboard Enter and peek
// clicks were unaffected). DOM-level geometry simulation
// driven by the real CSS text (no layout engine here);
// real-mouse proof was the Playwright harness run recorded
// in step353-venue-next-mouse-fix.md.
{
    const activeRule = VENUE_SWIPE_CSS.split("}")
        .find((rule) => rule.includes(".vs-arrow:active"));
    const activeTransform = activeRule
        ?.match(/transform:([^;]+)/)?.[1] || "";
    check("D1 arrow :active keeps translateY(-50%) centring",
        activeTransform.includes("translateY(-50%)"),
        `active transform: ${activeTransform || "(none)"}`);
    // Step356: D1 only inspected the FIRST :active rule;
    // the later play-setup override had bare scale(.94)
    // and re-broke mouse Next in portrait/wide live.
    // Every arrow :active rule must keep the centring.
    const activeRules = VENUE_SWIPE_CSS.split("}")
        .filter((rule) => rule.includes(".vs-arrow:active"));
    check("D1b every arrow :active rule keeps centring",
        activeRules.length >= 3 && activeRules.every(
            (rule) => /transform:[^;]*translateY\(-50%\)/
                .test(rule)),
        `${activeRules.length} rules`);
    // Geometry: viewport 200 tall, arrow 54 tall, pointer
    // on the arrow centre (y=100) for down/up/click.
    const H = 54, pointerY = 100;
    const scale = Number(
        activeTransform.match(/scale\(([\d.]+)\)/)?.[1] || 1);
    const boxTop = pointerY -
        (activeTransform.includes("translateY(-50%)")
            ? H / 2 : 0);
    const pressedCentre = boxTop + H / 2;
    const pressedTop = pressedCentre - H * scale / 2;
    const pressedBottom = pressedCentre + H * scale / 2;
    const pointerInside = pointerY >= pressedTop &&
        pointerY <= pressedBottom;
    check("D2 pointer stays inside arrow while pressed",
        pointerInside,
        `pressed rect y ${pressedTop.toFixed(1)}..` +
        `${pressedBottom.toFixed(1)}, pointer y ${pointerY}`);

    const venues = STAKE_TIERS.map((tier) => ({
        id: tier.id, name: tier.name,
        short: tier.name.split(" ")[0], subtitle: "",
        entryUnits: tier.entryFeeUnits, artSvg: "", online: null
    }));
    const pop = new ProtoPopups({
        document: makeDocument(), icons: {},
        getState: () => ({ identity: {},
            balanceUnits: 100_000_000_000_000,
            balanceText: "100000", venueIndex: 0,
            formatSize: 2, venues }),
        navigate() {}, playVenue: () => false
    });
    pop.open("play-setup");
    const byDataset = (key, value) => {
        const found = [];
        walk(pop.element, (n) => {
            if (n.dataset && String(n.dataset[key]) ===
                String(value)) found.push(n);
        });
        return found;
    };
    const viewport = findByClass(pop.element, "vs-viewport")[0];
    const next = byDataset("venueNav", "next")[0];
    let captures = 0;
    viewport.setPointerCapture = () => { captures += 1; };
    // Real mouse sequence at the arrow centre:
    // pointerdown on the arrow, pointerup wherever the
    // pressed geometry leaves the pointer, then click on
    // the nearest common ancestor of the down/up targets.
    (viewport.listeners.pointerdown || []).forEach((fn) =>
        fn({ button: 0, pointerId: 1, clientX: 346,
            clientY: pointerY,
            target: { closest: (sel) =>
                sel === "button" ? next : null } }));
    (viewport.listeners.pointerup || []).forEach((fn) =>
        fn({ button: 0, pointerId: 1, clientX: 346,
            clientY: pointerY,
            target: pointerInside ? next : viewport }));
    if (pointerInside) next.click();
    await new Promise((r) => setTimeout(r, 350));
    const after = allText(byDataset("venueKind", "current")[0]);
    check("D3 mouse down/up/click on Next centre advances",
        captures === 0 && after.includes("Table 2 of 16"),
        `captures=${captures} current=${after}`);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
