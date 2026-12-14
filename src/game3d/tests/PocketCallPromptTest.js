// ============================================================
// POCKET CALL PROMPT - it must actually be said (2026-12-14)
// ============================================================
//
// Live-check defect: in practice after the groups were set,
// the pocket rings showed but no CALL YOUR POCKET banner
// appeared. Two ways the one-second prompt was lost:
//   1. noteGate closed (GROUPS DECIDED holding the middle of
//      the screen on the shot that set the groups) - the
//      prompt was dropped for good instead of waiting.
//   2. A continuation turn never crosses visible false->true,
//      so reset() returned the rings with no prompt at all.
//
// Run: node src/game3d/tests/PocketCallPromptTest.js

// DOM stub: same shape as PocketCallUITest's.
function makeElement() {
    const classes = new Set();
    const el = {
        className: "",
        textContent: "",
        style: {},
        children: [],
        classList: {
            add: (n) => classes.add(n),
            remove: (n) => classes.delete(n),
            toggle(name, on) {
                if (on) { classes.add(name); }
                else { classes.delete(name); }
            },
            contains: (name) => classes.has(name)
        },
        addEventListener() {},
        removeEventListener() {},
        appendChild(child) { el.children.push(child); return child; },
        append(...kids) { el.children.push(...kids); },
        replaceChildren(...kids) { el.children = [...kids]; }
    };
    return el;
}

globalThis.document = {
    head: makeElement(),
    getElementById: () => null,
    createElement: () => makeElement()
};

const { default: PocketCallUI } = await import("../ui/PocketCallUI.js");

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flashing = (ui) =>
    ui.root.classList.contains("p3d-call--flash");

// ---- 1. gate closed at first, then frees: prompt still said ----
{
    const ui = new PocketCallUI(makeElement());
    let gateOpen = false;
    ui.noteGate = () => gateOpen;
    ui.setTitle("CALL YOUR POCKET");
    ui.setVisible(true);

    await sleep(200);
    check("P1 while GROUPS DECIDED holds the spot, no overlap",
        !flashing(ui));

    gateOpen = true;
    await sleep(450);
    check("P2 once the spot frees, CALL YOUR POCKET is said",
        flashing(ui) &&
        ui.title.textContent === "CALL YOUR POCKET");
    ui.setVisible(false);
}

// ---- 2. continuation: reset while visible re-prompts ----
{
    const ui = new PocketCallUI(makeElement());
    ui.setVisible(true);
    await sleep(200);
    check("P3 first call prompts", flashing(ui));

    await sleep(1100);
    check("P4 the note lets go after its second", !flashing(ui));

    ui.setSelected(2);
    await sleep(1100);
    ui.reset();
    await sleep(200);
    check("P5 continuation reset prompts again",
        flashing(ui) && ui.selected === null);
    ui.setVisible(false);
}

// ---- 3. a named pocket is not nagged ----
{
    const ui = new PocketCallUI(makeElement());
    let gateOpen = false;
    ui.noteGate = () => gateOpen;
    ui.setVisible(true);
    ui.setSelected(1);
    // The "Called:" flash is said at once, by design; let it go.
    await sleep(1100);
    gateOpen = true;
    await sleep(600);
    check("P6 named while gated: no late prompt",
        !flashing(ui));
    ui.setVisible(false);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
