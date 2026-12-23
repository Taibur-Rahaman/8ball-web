// Step352: live recheck FAILs - (1) Replays/My Matches had
// no in-app Back (lazy hideBackButton default + HUD cover)
// and Escape did nothing; (2) venue Next arrow never
// advanced (viewport pointer capture stole its click).
// Run: node src/game3d/ui/tests/Step352LiveRecheckFixTest.js
import { readFileSync } from "node:fs";
import ProtoPopups from "../ProtoPopups.js";
import ReplaysView from "../ReplaysView.js";
import { STAKE_TIERS } from "../../../match/StakeConfig.js";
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
    check("B1 BACK TO LOBBY rendered, not display:none",
        view.backButton.textContent === "BACK TO LOBBY" &&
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

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
