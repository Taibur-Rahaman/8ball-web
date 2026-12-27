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
//   F  paging/filter (Step 207): Load more appends without
//      duplicates, scope filter resets, refresh resets,
//      load-more failure keeps rows + retry, adversarial
//      page-2 fields never render
//   G  per-club filter (Step 209): club input + Apply/
//      Clear wiring, implies Club scope, resets paging,
//      Load more carries clubId, All/Global clears it,
//      empty-club state
//   H  club picker (Step 211): populated from clubs with
//      reports, select applies + resets paging, All clubs
//      clears, empty/error states, adversarial fields
//   E  wiring pins: VIEW name, ChatClient endpoint, main3d
//      register/route/probe, no innerHTML in the view
//
// Run: node src/game3d/ui/tests/AdminReportsViewTest.js

import fs from "node:fs";

import AdminReportsView, {
    scopeLabel, isRefused, normalizeAdminReportScope,
    normalizeAdminReportClubId, adminReportKey,
    normalizeAdminReportClubs,
    adminReportClubOptionLabel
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
        !/Hidden 2026-12-20T/.test(text) &&
        text.includes("Hidden "));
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
    // Step 207 (2026-12-20) re-baseline: the scope filter
    // adds All/Global/Club; still no action control and no
    // Load more when the payload says hasMore is absent.
    // Step 209 (2026-12-20) re-baseline: the per-club
    // filter adds Apply club/Clear club; still no
    // unhide/delete/dismiss action control.
    check("B8 read-only: Refresh/Back + filters only",
        labels.length === 7 &&
        labels.includes("Refresh") &&
        labels.includes("Back") &&
        labels.includes("All") &&
        labels.includes("Global") &&
        labels.includes("Club") &&
        labels.includes("Apply club") &&
        labels.includes("Clear club") &&
        !labels.includes("Load more"),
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

// ---- F: paging + scope filter (Step 207) ----
section("F paging/filter");
check("F1 scope normalising",
    normalizeAdminReportScope("club") === "club" &&
    normalizeAdminReportScope("banana") === "all" &&
    normalizeAdminReportScope(undefined) === "all");
check("F2 dedupe key separates scope/club/id",
    adminReportKey({ scope: "global", id: 1 }) !==
        adminReportKey({ scope: "club", clubId: 9, id: 1 }) &&
    adminReportKey({ scope: "club", clubId: 9, id: 1 }) ===
        adminReportKey({ scope: "club", clubId: 9, id: 1 }));
{
    const row = (scope, id, body, extra = {}) => ({
        scope, id, body, username: "u" + id, kind: "TEXT",
        createdAt: "2026-12-20T00:00:00Z", reportCount: 1,
        reasons: [], hidden: false, hiddenAt: null,
        ...(scope === "club" ? { clubId: 7 } : {}), ...extra
    });
    const calls = [];
    let failNextMore = false;
    const pages = {
        "all:0": { ok: true, hasMore: true, reports: [
            row("global", 1, "g-one"),
            row("club", 1, "c-one")] },
        // Page 2 repeats c-one (queue moved) and carries an
        // adversarial field that must never render.
        "all:2": { ok: true, hasMore: true, reports: [
            row("club", 1, "c-one"),
            row("global", 2, "g-two",
                { reporterId: "SENTINEL_PAGE2" })] },
        "all:4": { ok: true, hasMore: false, reports: [
            row("global", 3, "g-three")] },
        "club:0": { ok: true, hasMore: false, reports: [
            row("club", 1, "c-one")] },
        "global:0": { ok: true, hasMore: false, reports: [
            row("global", 1, "g-one"),
            row("global", 2, "g-two")] }
    };
    const view = new AdminReportsView({
        chatClient: {
            listAdminReports: async (limit, offset, scope,
                    clubId) => {
                calls.push([limit, offset, scope, clubId]);
                if (failNextMore && offset > 0) {
                    failNextMore = false;
                    return { ok: false, reason: "NETWORK" };
                }
                return pages[`${scope}:${offset}`] ||
                    { ok: true, hasMore: false, reports: [] };
            }
        },
        pageSize: 2,
        document: makeDocument()
    });
    const tick = () => new Promise((r) => setTimeout(r, 0));
    await view.refresh();
    // Step 209 re-baseline: calls now also record the
    // clubId argument (null when no club filter).
    check("F3 first page fetched with limit/offset/scope",
        JSON.stringify(calls[0]) === "[2,0,\"all\",null]" &&
        view.reports.length === 2 && view.hasMore === true &&
        view.loadMoreButton !== null &&
        String(view.loadMoreButton.textContent) ===
            "Load more",
        JSON.stringify(calls));
    view.loadMoreButton.click();
    await tick();
    check("F4 load more appends, duplicate dropped",
        view.reports.map((r) => r.body).join("|") ===
            "g-one|c-one|g-two" &&
        view.offset === 4 && view.hasMore === true,
        view.reports.map((r) => r.body).join("|"));
    check("F5 adversarial page-2 field never renders",
        !allText(view.element).includes("SENTINEL_PAGE2"));
    failNextMore = true;
    await view.loadMore();
    check("F6 load-more failure keeps rows + retry button",
        view.state === "ready" && view.reports.length === 3 &&
        view.hasMore === true && view.loadMoreButton !== null &&
        allText(view.element).includes("could not be"));
    await view.loadMore();
    check("F7 retry appends last page, button goes away",
        view.reports.map((r) => r.body).join("|") ===
            "g-one|c-one|g-two|g-three" &&
        view.hasMore === false &&
        view.loadMoreButton === null);
    const callsBeforeNoop = calls.length;
    await view.loadMore();
    check("F8 loadMore with hasMore false is a no-op",
        calls.length === callsBeforeNoop);
    view.scopeButtons.club.click();
    await tick();
    check("F9 club filter resets to club page 1",
        view.scope === "club" &&
        view.reports.map((r) => r.body).join("|") === "c-one" &&
        view.offset === 1 && view.hasMore === false &&
        view.scopeButtons.club.getAttribute("aria-pressed") ===
            "true" &&
        view.scopeButtons.all.getAttribute("aria-pressed") ===
            "false",
        JSON.stringify(calls[calls.length - 1]));
    view.scopeButtons.global.click();
    await tick();
    check("F10 global filter resets to global page 1",
        view.scope === "global" &&
        view.reports.every((r) => r.scope === "global") &&
        view.reports.length === 2);
    await view.setScope("all");
    await view.loadMore();
    check("F11 back to all + load more again",
        view.scope === "all" && view.reports.length === 3);
    await view.refresh();
    check("F12 refresh resets paging to first page",
        view.reports.length === 2 && view.offset === 2 &&
        JSON.stringify(calls[calls.length - 1]) ===
            "[2,0,\"all\",null]",
        JSON.stringify(calls[calls.length - 1]));
    const refusedMore = new AdminReportsView({
        chatClient: {
            listAdminReports: async (limit, offset) =>
                offset === 0
                    ? { ok: true, hasMore: true, reports: [
                        row("global", 1, "g-one")] }
                    : { ok: false, status: 403,
                        reason: "NOT_PLATFORM_ADMIN" }
        },
        pageSize: 1,
        document: makeDocument()
    });
    await refusedMore.refresh();
    await refusedMore.loadMore();
    check("F13 refused load-more lands in refused state",
        refusedMore.state === "refused" &&
        refusedMore.reports.length === 0);
}

// ---- G: per-club filter (Step 209) ----
section("G per-club filter");
check("G1 club id normalising: trim, non-string empty",
    normalizeAdminReportClubId("  abc  ") === "abc" &&
    normalizeAdminReportClubId("") === "" &&
    normalizeAdminReportClubId(null) === "" &&
    normalizeAdminReportClubId(7) === "");
{
    const row = (id, body, clubId) => ({
        scope: "club", clubId, id, body,
        username: "u" + id, kind: "TEXT",
        createdAt: "2026-12-20T00:00:00Z", reportCount: 1,
        reasons: [], hidden: false, hiddenAt: null
    });
    const CLUB_A = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const calls = [];
    const pages = {
        "all:0:": { ok: true, hasMore: false, reports: [
            row(1, "a-one", CLUB_A),
            row(2, "b-one", "other-club")] },
        [`club:0:${CLUB_A}`]: { ok: true, hasMore: true,
            reports: [row(1, "a-one", CLUB_A)] },
        [`club:1:${CLUB_A}`]: { ok: true, hasMore: false,
            reports: [row(3, "a-two", CLUB_A)] },
        "club:0:": { ok: true, hasMore: false, reports: [
            row(1, "a-one", CLUB_A),
            row(2, "b-one", "other-club")] },
        "global:0:": { ok: true, hasMore: false,
            reports: [] }
    };
    const view = new AdminReportsView({
        chatClient: {
            listAdminReports: async (limit, offset, scope,
                    clubId) => {
                calls.push([limit, offset, scope, clubId]);
                return pages[
                    `${scope}:${offset}:${clubId || ""}`] ||
                    { ok: true, hasMore: false, reports: [] };
            }
        },
        pageSize: 1,
        document: makeDocument()
    });
    const tick = () => new Promise((r) => setTimeout(r, 0));
    await view.refresh();
    check("G2 no club filter by default",
        view.clubId === "" &&
        JSON.stringify(calls[0]) === "[1,0,\"all\",null]" &&
        view.clubInput !== null &&
        view.clubApplyButton !== null &&
        view.clubClearButton !== null,
        JSON.stringify(calls));
    view.clubInput.value = `  ${CLUB_A}  `;
    view.clubApplyButton.click();
    await tick();
    check("G3 Apply club: trimmed, implies Club, resets",
        view.clubId === CLUB_A && view.scope === "club" &&
        view.offset === 1 &&
        view.reports.map((r) => r.body).join("|") ===
            "a-one" &&
        JSON.stringify(calls[calls.length - 1]) ===
            JSON.stringify([1, 0, "club", CLUB_A]) &&
        view.scopeButtons.club
            .getAttribute("aria-pressed") === "true",
        JSON.stringify(calls[calls.length - 1]));
    await view.loadMore();
    check("G4 Load more carries the club filter",
        view.reports.map((r) => r.body).join("|") ===
            "a-one|a-two" &&
        JSON.stringify(calls[calls.length - 1]) ===
            JSON.stringify([1, 1, "club", CLUB_A]) &&
        view.hasMore === false,
        JSON.stringify(calls[calls.length - 1]));
    const callsBeforeReapply = calls.length;
    await view.setClubId(CLUB_A);
    check("G5 re-applying same club is a no-op",
        calls.length === callsBeforeReapply);
    view.clubClearButton.click();
    await tick();
    check("G6 Clear club: all clubs, Club scope kept",
        view.clubId === "" && view.scope === "club" &&
        view.reports.length === 2 &&
        JSON.stringify(calls[calls.length - 1]) ===
            "[1,0,\"club\",null]",
        JSON.stringify(calls[calls.length - 1]));
    await view.setClubId(CLUB_A);
    view.scopeButtons.global.click();
    await tick();
    check("G7 Global scope clears the club filter",
        view.scope === "global" && view.clubId === "" &&
        view.clubDraft === "" &&
        JSON.stringify(calls[calls.length - 1]) ===
            "[1,0,\"global\",null]",
        JSON.stringify(calls[calls.length - 1]));
    await view.setClubId("unknown-club");
    check("G8 unknown club: empty-club state text",
        view.state === "ready" &&
        view.reports.length === 0 &&
        allText(view.element).includes(
            "No reported messages for this club."));
    view.clubInput.value = CLUB_A;
    for (const fn of view.clubInput.listeners.keydown ||
            []) {
        fn({ key: "Enter" });
    }
    await tick();
    check("G9 Enter in the input applies the filter",
        view.clubId === CLUB_A &&
        view.reports.map((r) => r.body).join("|") ===
            "a-one");
}

// ---- H: club picker (Step 211) ----
section("H club picker");
check("H1 picker rows: allowlist only, garbled dropped",
    JSON.stringify(normalizeAdminReportClubs([
        { clubId: " club-a ", label: " Breakers ",
            reportCount: 5, reporterId: "SENTINEL_R",
            body: "SENTINEL_BODY" },
        { clubId: "club-a", label: "Dupe", reportCount: 9 },
        { label: "No id", reportCount: 3 },
        { clubId: "club-b" },
        "garbage", null
    ])) === JSON.stringify([
        { clubId: "club-a", label: "Breakers",
            reportCount: 5 },
        { clubId: "club-b", label: "Club club-b",
            reportCount: 0 }
    ]) &&
    normalizeAdminReportClubs("nope").length === 0);
check("H2 option label pluralises the count",
    adminReportClubOptionLabel(
        { label: "Breakers", reportCount: 5 }) ===
        "Breakers (5 reports)" &&
    adminReportClubOptionLabel(
        { label: "Sharks", reportCount: 1 }) ===
        "Sharks (1 report)");
{
    const row = (id, body, clubId) => ({
        scope: "club", clubId, id, body,
        username: "u" + id, kind: "TEXT",
        createdAt: "2026-12-20T00:00:00Z", reportCount: 1,
        reasons: [], hidden: false, hiddenAt: null
    });
    const CLUB_A = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const CLUB_B = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";
    const calls = [];
    let clubCalls = 0;
    const pages = {
        "all:0:": { ok: true, hasMore: true, reports: [
            row(1, "a-one", CLUB_A)] },
        "all:1:": { ok: true, hasMore: false, reports: [
            row(2, "b-one", CLUB_B)] },
        [`club:0:${CLUB_A}`]: { ok: true, hasMore: false,
            reports: [row(1, "a-one", CLUB_A)] },
        "club:0:": { ok: true, hasMore: false, reports: [
            row(1, "a-one", CLUB_A),
            row(2, "b-one", CLUB_B)] }
    };
    const view = new AdminReportsView({
        chatClient: {
            listAdminReports: async (limit, offset, scope,
                    clubId) => {
                calls.push([limit, offset, scope, clubId]);
                return pages[
                    `${scope}:${offset}:${clubId || ""}`] ||
                    { ok: true, hasMore: false, reports: [] };
            },
            listAdminReportClubs: async () => {
                clubCalls += 1;
                return { ok: true, clubs: [
                    { clubId: CLUB_A,
                        label: "<b>Breakers</b>",
                        reportCount: 5,
                        reportedMessageCount: 3,
                        reporterId: "SENTINEL_PICKER_R",
                        ownerId: "SENTINEL_PICKER_O" },
                    { clubId: CLUB_B, label: "Sharks",
                        reportCount: 1,
                        reportedMessageCount: 1 }
                ] };
            }
        },
        pageSize: 1,
        document: makeDocument()
    });
    const tick = () => new Promise((r) => setTimeout(r, 0));
    const fireChange = async () => {
        for (const fn of view.clubPicker.listeners.change ||
                []) {
            fn();
        }
        await tick();
    };
    await view.refresh();
    const options = view.clubPicker.children;
    check("H3 picker populated: All clubs + reported clubs",
        clubCalls === 1 && view.clubsLoaded === true &&
        options.length === 3 &&
        options[0].value === "" &&
        String(options[0].textContent) === "All clubs" &&
        options[1].value === CLUB_A &&
        String(options[1].textContent) ===
            "<b>Breakers</b> (5 reports)" &&
        options[2].value === CLUB_B &&
        String(options[2].textContent) ===
            "Sharks (1 report)" &&
        view.clubPicker.value === "",
        options.map((o) =>
            `${o.value}:${o.textContent}`).join("|"));
    check("H4 adversarial picker fields never render",
        !allText(view.element).includes("SENTINEL_PICKER_R") &&
        !allText(view.element).includes("SENTINEL_PICKER_O"));
    await view.loadMore();
    check("H5 paged before picking (offset advanced)",
        view.offset === 2 && view.reports.length === 2);
    view.clubPicker.value = CLUB_A;
    await fireChange();
    check("H6 picking a club applies filter, resets paging",
        view.clubId === CLUB_A && view.scope === "club" &&
        view.offset === 1 &&
        view.reports.map((r) => r.body).join("|") ===
            "a-one" &&
        JSON.stringify(calls[calls.length - 1]) ===
            JSON.stringify([1, 0, "club", CLUB_A]) &&
        view.clubPicker.value === CLUB_A &&
        view.clubInput.value === CLUB_A,
        JSON.stringify(calls[calls.length - 1]));
    view.clubPicker.value = "";
    await fireChange();
    check("H7 All clubs clears the club filter",
        view.clubId === "" && view.scope === "club" &&
        view.reports.length === 2 &&
        JSON.stringify(calls[calls.length - 1]) ===
            "[1,0,\"club\",null]" &&
        view.clubPicker.value === "");
    await view.setClubId("typed-unknown-club");
    check("H8 typed club absent from picker stays shown",
        view.clubPicker.value === "typed-unknown-club" &&
        view.clubPicker.children.some((o) =>
            o.value === "typed-unknown-club"));
}
{
    const empty = new AdminReportsView({
        chatClient: {
            listAdminReports: async () =>
                ({ ok: true, hasMore: false, reports: [] }),
            listAdminReportClubs: async () =>
                ({ ok: true, clubs: [] })
        },
        document: makeDocument()
    });
    await empty.refresh();
    check("H9 empty picker list state",
        empty.clubsLoaded === true &&
        empty.clubPicker.children.length === 1 &&
        String(empty.clubPicker.children[0].textContent) ===
            "All clubs" &&
        allText(empty.element).includes(
            "No clubs with reported messages."));
    const broken = new AdminReportsView({
        chatClient: {
            listAdminReports: async () =>
                ({ ok: true, hasMore: false, reports: [] }),
            listAdminReportClubs: async () => {
                throw new Error("boom");
            }
        },
        document: makeDocument()
    });
    await broken.refresh();
    check("H10 picker failure keeps queue + typed input",
        broken.state === "ready" &&
        broken.clubsError === true &&
        allText(broken.element).includes(
            "Club list could not be loaded.") &&
        broken.clubInput !== null &&
        broken.clubApplyButton !== null);
    const refused = new AdminReportsView({
        chatClient: {
            listAdminReports: async () => ({
                ok: false, status: 403,
                reason: "NOT_PLATFORM_ADMIN"
            }),
            listAdminReportClubs: async () =>
                ({ ok: true, clubs: [
                    { clubId: "x", label: "X",
                        reportCount: 1 }] })
        },
        document: makeDocument()
    });
    await refused.refresh();
    check("H11 refused queue shows no picker clubs",
        refused.state === "refused" &&
        refused.reportClubs.length === 0 &&
        !allText(refused.element).includes("X (1 report)"));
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
    clientSrc.includes("/chat/admin/reports?limit=") &&
    clientSrc.includes("&offset=") &&
    clientSrc.includes("&scope=") &&
    clientSrc.includes("&clubId=") &&
    clientSrc.includes("listAdminReportClubs") &&
    clientSrc.includes("includeClubs=1"));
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
