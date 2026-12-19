// ============================================================
// ADMIN REPORTED-MESSAGES REVIEW VIEW (Step 203)
// ============================================================
//
//   A  pure helpers: scopeLabel, isRefused
//   B  render: allowlisted fields only - adversarial payload
//      fields (reporter/author ids, email, balance, hidden
//      point) never render; markup in body/reasons stays
//      text; no delete/hide/dismiss control exists
//   C  states: loading, empty, refused (401/403), error,
//      refresh refetches
//   D  nav gating: drawer entry hidden by default, revealed
//      only by setAdminReportsVisible(true), routes
//      "admin-reports"
//   E  wiring pins: VIEW name, ChatClient endpoint, main3d
//      register/route/probe, no innerHTML in the view
//
// Run: node src/game3d/ui/tests/AdminReportsViewTest.js

import fs from "node:fs";

import AdminReportsView, {
    scopeLabel, isRefused
} from "../AdminReportsView.js";
import NavDrawer from "../NavDrawer.js";
import { VIEW, isView } from "../ViewState.js";
import {
    makeDocument, allText, findByClass, walk
} from "./ProgressionUiTestSupport.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(
            `  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const read = (rel) =>
    fs.readFileSync(new URL(rel, import.meta.url), "utf8");

function buttons(root) {
    const found = [];
    walk(root, (n) => {
        if (n.tagName === "BUTTON") found.push(n);
    });
    return found;
}

console.log("\nADMIN REPORTS VIEW\n");

// ---- A: pure helpers ----
section("A helpers");
check("A1 global scope", scopeLabel({ scope: "global" }) ===
    "Global");
check("A2 club scope with id",
    scopeLabel({ scope: "club", clubId: 7 }) === "Club 7");
check("A3 club scope without id",
    scopeLabel({ scope: "club" }) === "Club");
check("A4 403 is refused",
    isRefused({ ok: false, status: 403 }) === true);
check("A5 401 is refused",
    isRefused({ ok: false, status: 401 }) === true);
check("A6 NOT_PLATFORM_ADMIN is refused", isRefused(
    { ok: false, reason: "NOT_PLATFORM_ADMIN" }) === true);
check("A7 network failure is not refused",
    isRefused({ ok: false, reason: "NETWORK" }) === false);
check("A8 success is not refused",
    isRefused({ ok: true }) === false);

// ---- B: render, allowlist only ----
section("B render");
const PAYLOAD = {
    ok: true,
    limit: 50,
    reports: [
        {
            scope: "global", id: 11, username: "loudmouth",
            body: "<img src=x onerror=alert(1)> free coins",
            kind: "TEXT", createdAt: "2026-12-20T00:00:00Z",
            reportCount: 4,
            reasons: ["spam <b>link</b>", "scam"],
            hidden: true, hiddenAt: "2026-12-20T01:00:00Z",
            // Adversarial: must never render.
            reporterId: "SENTINEL_REPORTER",
            userId: "SENTINEL_AUTHOR",
            email: "SENTINEL_EMAIL",
            balance: "SENTINEL_BALANCE",
            hiddenPoint: "SENTINEL_POINT"
        },
        {
            scope: "club", clubId: 7, id: 12,
            username: "clubber", body: "gg wp",
            kind: "TEXT", createdAt: "2026-12-20T02:00:00Z",
            reportCount: 1, reasons: [],
            hidden: false, hiddenAt: null
        }
    ]
};

{
    let calls = 0;
    const view = new AdminReportsView({
        chatClient: {
            listAdminReports: async () => {
                calls += 1;
                return PAYLOAD;
            }
        },
        onBack: () => {},
        document: makeDocument()
    });
    check("B1 idle shows loading state",
        allText(view.element).includes(
            "Loading reported messages"));
    await view.refresh();
    const text = allText(view.element);
    check("B2 ready state", view.state === "ready");
    check("B3 global row fields render",
        text.includes("Global") &&
        text.includes("loudmouth") &&
        text.includes("4 reports") &&
        text.includes("Hidden 2026-12-20T01:00:00Z"));
    check("B4 club row fields render",
        text.includes("Club 7") &&
        text.includes("clubber") &&
        text.includes("1 report") &&
        !text.includes("1 reports"));
    check("B5 reasons render as text",
        text.includes("Reason: spam <b>link</b>") &&
        text.includes("Reason: scam"));
    check("B6 body markup stays literal text",
        text.includes(
            "<img src=x onerror=alert(1)> free coins"));
    check("B7 adversarial fields never render",
        !text.includes("SENTINEL_REPORTER") &&
        !text.includes("SENTINEL_AUTHOR") &&
        !text.includes("SENTINEL_EMAIL") &&
        !text.includes("SENTINEL_BALANCE") &&
        !text.includes("SENTINEL_POINT"));
    const labels = buttons(view.element)
        .map((b) => String(b.textContent));
    check("B8 read-only: only Refresh/Back controls",
        labels.length === 2 &&
        labels.includes("Refresh") &&
        labels.includes("Back"),
        labels.join(","));
    check("B9 two rows rendered",
        findByClass(view.element,
            "p3d-admin-reports__row").length === 2);
    view.refreshButton.click();
    await new Promise((r) => setTimeout(r, 0));
    check("B10 refresh button refetches", calls === 2);
}

// ---- C: states ----
section("C states");
async function viewWith(result) {
    const view = new AdminReportsView({
        chatClient: {
            listAdminReports: async () => result
        },
        document: makeDocument()
    });
    await view.refresh();
    return view;
}
{
    const empty = await viewWith(
        { ok: true, reports: [], limit: 50 });
    check("C1 empty state",
        empty.state === "ready" &&
        allText(empty.element).includes(
            "No reported messages."));
    const refused = await viewWith({
        ok: false, status: 403,
        reason: "NOT_PLATFORM_ADMIN"
    });
    check("C2 403 refused state, no rows",
        refused.state === "refused" &&
        allText(refused.element).includes(
            "needs a platform admin account") &&
        findByClass(refused.element,
            "p3d-admin-reports__row").length === 0);
    const unauth = await viewWith(
        { ok: false, reason: "UNAUTHENTICATED" });
    check("C3 unauthenticated refused state",
        unauth.state === "refused");
    const error = await viewWith(
        { ok: false, reason: "NETWORK" });
    check("C4 error state with retry hint",
        error.state === "error" &&
        allText(error.element).includes(
            "could not be loaded"));
    const throwing = new AdminReportsView({
        chatClient: {
            listAdminReports: async () => {
                throw new Error("boom");
            }
        },
        document: makeDocument()
    });
    await throwing.refresh();
    check("C5 throwing client never throws out",
        throwing.state === "error");
    const garbled = await viewWith({ ok: true });
    check("C6 missing reports array reads as empty",
        garbled.state === "ready" &&
        allText(garbled.element).includes(
            "No reported messages."));
}

// ---- D: nav gating ----
section("D nav gating");
{
    const nav = [];
    const drawer = new NavDrawer({
        onNavigate: (id) => nav.push(id),
        document: makeDocument()
    });
    check("D1 admin section hidden by default",
        drawer._adminSection.className.includes(
            "p3d-navdrawer__admin--hidden"));
    drawer.setAdminReportsVisible(true);
    check("D2 revealed for confirmed admin",
        !drawer._adminSection.className.includes("--hidden"));
    drawer.items["admin-reports"].click();
    check("D3 entry routes admin-reports",
        nav.length === 1 && nav[0] === "admin-reports");
    drawer.setAdminReportsVisible(false);
    check("D4 hides again on false",
        drawer._adminSection.className.includes("--hidden"));
    drawer.setAdminReportsVisible("yes");
    check("D5 non-true never reveals",
        drawer._adminSection.className.includes("--hidden"));
}

// ---- E: wiring pins ----
section("E wiring");
check("E1 VIEW.ADMIN_REPORTS exists",
    VIEW.ADMIN_REPORTS === "ADMIN_REPORTS" &&
    isView(VIEW.ADMIN_REPORTS));
const viewSrc = read("../AdminReportsView.js");
check("E2 view never uses innerHTML",
    !viewSrc.includes(".innerHTML"));
check("E3 view invents no action endpoint",
    !/method:\s*"(POST|PUT|DELETE|PATCH)"/.test(viewSrc));
const clientSrc = read("../../../network/ChatClient.js");
check("E4 ChatClient hits the Step 201 endpoint",
    clientSrc.includes("/chat/admin/reports?limit="));
const mainSrc = read("../../main3d.js");
check("E5 main3d registers + routes the view",
    mainSrc.includes("VIEW.ADMIN_REPORTS, " +
        "adminReportsView.element") &&
    mainSrc.includes('id === "admin-reports"') &&
    mainSrc.includes("adminReportsView.refresh()"));
check("E6 main3d probe reveals both drawers only on ok",
    mainSrc.includes("ChatClient.listAdminReports(1)") &&
    mainSrc.includes(
        "lobbyView.setAdminReportsVisible(true)") &&
    mainSrc.includes(
        "pageDrawer.setAdminReportsVisible(true)"));
const lobbySrc = read("../LobbyView.js");
check("E7 lobby delegates visibility to its drawer",
    lobbySrc.includes("setAdminReportsVisible(visible)") &&
    lobbySrc.includes("this.drawer.setAdminReportsVisible("));

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
