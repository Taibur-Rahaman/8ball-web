// ============================================================
// LAZY VIEW (Wave 8 perf, 2026-12-15)
// ============================================================
//
// Run: node src/game3d/ui/tests/LazyViewTest.js

import { createLazyView } from "../lazyView.js";
import ViewState, { VIEW } from "../ViewState.js";
import { makeDocument, makeNode } from "./ProgressionUiTestSupport.js";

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

console.log("\nLAZY VIEW\n");

const doc = makeDocument();

// A. placeholder first, real element swapped in on entry,
//    re-registered + re-shown, refresh delegated.
{
    const viewState = new ViewState();
    const container = makeNode("div");
    let loads = 0;
    const calls = [];
    const realElement = makeNode("div");
    realElement.className = "p3d-scrim p3d-seasons";
    const backButton = makeNode("button");

    const lazy = createLazyView({
        doc, viewState, viewName: VIEW.SEASONS,
        load: async () => {
            loads += 1;
            return {
                element: realElement,
                backButton,
                refresh: (...a) => calls.push(["refresh", ...a])
            };
        }
    });

    lazy.mount(container);
    viewState.register(VIEW.SEASONS, lazy.element);
    viewState.show(VIEW.SEASONS);

    check("A1 placeholder is what boot registers/mounts",
        container.children.includes(lazy.element) &&
        viewState.views.get(VIEW.SEASONS) === lazy.element &&
        loads === 0);

    await lazy.refresh();

    check("A2 first entry loads once and delegates refresh",
        loads === 1 && calls.length === 1 &&
        calls[0][0] === "refresh");
    check("A3 real element swapped in, placeholder gone",
        container.children.includes(realElement) &&
        !container.children.includes(lazy.element));
    check("A4 real element re-registered and visible as current",
        viewState.views.get(VIEW.SEASONS) === realElement &&
        viewState.getCurrentView() === VIEW.SEASONS &&
        realElement.style.display !== "none");
    check("A5 back button hidden like the eager pages",
        backButton.style.display === "none");

    await lazy.refresh();
    check("A6 second entry reuses the loaded view",
        loads === 1 && calls.length === 2);
}

// B. preload loads without delegating; load()/open() delegate.
{
    const calls = [];
    const lazy = createLazyView({
        doc,
        load: async () => ({
            element: makeNode("div"),
            load: () => calls.push("load"),
            open: () => calls.push("open")
        })
    });
    const host = makeNode("div");
    lazy.mount(host);
    await lazy.preload();
    check("B1 preload swaps in without calling entry methods",
        calls.length === 0 &&
        host.children.length === 1 &&
        host.children[0] !== lazy.element);
    await lazy.load();
    await lazy.open();
    check("B2 load/open delegate after preload",
        calls.join() === "load,open");
}

// C. a failed load is retried on next entry, not cached.
{
    let attempts = 0;
    const lazy = createLazyView({
        doc,
        load: async () => {
            attempts += 1;
            if (attempts === 1) {
                throw new Error("chunk gone");
            }
            return {
                element: makeNode("div"),
                refresh: () => "ok"
            };
        }
    });
    lazy.mount(makeNode("div"));
    const first = await lazy.refresh();
    const second = await lazy.refresh();
    check("C1 failure resolves null, retry succeeds",
        first === null && second === "ok" && attempts === 2);
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
