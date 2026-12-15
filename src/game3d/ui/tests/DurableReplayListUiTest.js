// ============================================================
// DURABLE REPLAY LIST UI (2026-12-15, Wave 5)
// ============================================================
//
// The own-matches list is durable + paginated server-side;
// the screen pages it with LOAD MORE:
//   A. Page one renders with LOAD MORE + "Showing X of Y";
//      clicking appends page two (de-duplicated), the button
//      leaves at the end of the list.
//   B. An older reply with no paging fields (or a failed
//      next page) never breaks the list already shown.
//   C. Ws5Client carries the paged call beside the pinned
//      first-page call.
//
// Run: node src/game3d/ui/tests/DurableReplayListUiTest.js

import fs from "node:fs";

import ReplaysView from "../ReplaysView.js";
import {
    makeDocument, allText
} from "./ProgressionUiTestSupport.js";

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

function section(t) {
    console.log(`\n  -- ${t} --`);
}

function buttons(root) {
    const found = [];
    const walk = (node) => {
        if (node.tagName === "BUTTON") {
            found.push(node);
        }
        for (const child of node.children || []) {
            walk(child);
        }
    };
    walk(root);
    return found;
}

const buttonNamed = (root, text) =>
    buttons(root).find((b) => String(b.textContent).includes(text));

const summary = (matchId, username) => ({
    matchId,
    players: [{ userId: "u1", username: "Me" },
        { userId: "u2", username }],
    shotCount: 9,
    recordedAt: "2026-12-14T10:00:00.000Z",
    bestShot: null
});

console.log("\nDURABLE REPLAY LIST UI\n");

section("A. LOAD MORE pages the durable list");
{
    const calls = [];
    const client = {
        async getMyReplays() {
            calls.push("getMyReplays");
            return {
                ok: true,
                replays: [summary("m-3", "Newest"),
                    summary("m-2", "Middle")],
                total: 3, limit: 20, offset: 0,
                hasMore: true, nextOffset: 2
            };
        },
        async getMyReplaysPage(limit, offset) {
            calls.push(`getMyReplaysPage:${limit}:${offset}`);
            // m-2 repeated: a match finishing between pages
            // shifts offsets; the screen must not repeat it.
            return {
                ok: true,
                replays: [summary("m-2", "Middle"),
                    summary("m-1", "Oldest")],
                total: 3, limit, offset,
                hasMore: false, nextOffset: null
            };
        }
    };
    const view = new ReplaysView({
        ws5Client: client, document: makeDocument()
    });
    await view.loadList();
    check("A1 page one renders with LOAD MORE + showing count",
        allText(view.element).includes("Newest") &&
        Boolean(buttonNamed(view.element, "LOAD MORE")) &&
        allText(view.element).includes("Showing 2 of 3"),
        allText(view.element));

    buttonNamed(view.element, "LOAD MORE").click();
    // The click handler is async; let it settle.
    await new Promise((resolve) => setTimeout(resolve, 0));
    check("A2 next page appends de-duplicated, button leaves",
        calls.join() === "getMyReplays,getMyReplaysPage:20:2" &&
        view.matches.map((m) => m.matchId).join() === "m-3,m-2,m-1" &&
        allText(view.element).includes("Oldest") &&
        !buttonNamed(view.element, "LOAD MORE"),
        calls.join());

    const again = await view.loadMoreList();
    check("A3 no cursor, no further page is fetched",
        again.ok === false && calls.length === 2);
}

section("B. older replies / failed pages stay safe");
{
    const legacy = new ReplaysView({
        ws5Client: {
            async getMyReplays() {
                return { ok: true,
                    replays: [summary("m-1", "Only")] };
            }
        },
        document: makeDocument()
    });
    await legacy.loadList();
    check("B1 a reply without paging fields shows no LOAD MORE",
        allText(legacy.element).includes("Only") &&
        !buttonNamed(legacy.element, "LOAD MORE"));

    const failing = new ReplaysView({
        ws5Client: {
            async getMyReplays() {
                return {
                    ok: true,
                    replays: [summary("m-2", "Kept")],
                    total: 5, nextOffset: 1
                };
            },
            async getMyReplaysPage() {
                return { ok: false, reason: "NETWORK_ERROR" };
            }
        },
        document: makeDocument()
    });
    await failing.loadList();
    const result = await failing.loadMoreList();
    check("B2 a failed next page leaves the shown list intact",
        result.ok === false &&
        failing.matches.map((m) => m.matchId).join() === "m-2" &&
        failing.matchesNextOffset === 1);
}

section("C. client wiring");
{
    const src = fs.readFileSync(
        new URL("../../../network/Ws5Client.js", import.meta.url),
        "utf8");
    check("C1 first-page call unchanged, paged call beside it",
        /getMyReplays: \(\) => request\("\/replays\/mine"\)/.test(src) &&
        /getMyReplaysPage: \(limit = 20, offset = 0\)/.test(src) &&
        src.includes("/replays/mine?limit="));
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
