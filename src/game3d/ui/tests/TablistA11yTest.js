// Step 241 (backlog A9): WAI-ARIA tabs pattern on every
// proto tablist - roving tabindex, Left/Right/Home/End with
// wrap, aria-selected sync, tabpanel labelling.
// Run: node src/game3d/ui/tests/TablistA11yTest.js
import { protoPage } from "../protoPage.js";
import { protoTabs } from "../HomeView.js";
import ShopView from "../ShopView.js";
import LeaderboardView from "../LeaderboardView.js";
import ChallengesBoard from "../ChallengesBoard.js";
import FriendsView from "../FriendsView.js";
import ClubsView from "../ClubsView.js";
import NotificationsView from "../NotificationsView.js";
import MutedBlockedView from "../MutedBlockedView.js";
import MatchResultView from "../MatchResultView.js";
import { makeDocument, makeNode } from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}
function key(button, k) {
    const event = { key: k, prevented: false,
        preventDefault() { this.prevented = true; } };
    for (const fn of button.listeners.keydown || []) fn(event);
    return event;
}
const sel = (b) => b.getAttribute("aria-selected");
const roving = (buttons, onIndex) => buttons.every((b, i) =>
    b.tabIndex === (i === onIndex ? 0 : -1) &&
    sel(b) === (i === onIndex ? "true" : "false"));

// A. protoPage chrome: both copies (header + portrait strip).
{
    let page;
    const picked = [];
    page = protoPage(makeDocument(), {
        title: "Shop", tabs: ["Cues", "Skins", "Badges"],
        activeTab: 1, onBack: () => {},
        onTab: (i) => { picked.push(i); page.setTab(i); }
    });
    const head = page.tabEls.slice(0, 3);
    const strip = page.tabEls.slice(3, 6);
    check("A1 initial roving tabindex + aria-selected, both copies",
        roving(head, 1) && roving(strip, 1));
    check("A2 tab ids unique across copies",
        new Set(page.tabEls.map((b) => b.id)).size === 6 &&
        page.tabEls.every((b) => b.id));
    check("A3 aria-controls points at the per-tab panel id",
        head.every((b, i) =>
            b.getAttribute("aria-controls") === page.tabPanelId(i)) &&
        strip.every((b, i) =>
            b.getAttribute("aria-controls") === page.tabPanelId(i)));
    const ev = key(head[1], "ArrowRight");
    check("A4 ArrowRight selects next, prevents default, moves focus",
        picked.join() === "2" && ev.prevented &&
        head[2].focused === true && roving(head, 2) &&
        roving(strip, 2));
    key(head[2], "ArrowRight");
    check("A5 ArrowRight wraps last -> first",
        picked.join() === "2,0" && head[0].focused === true &&
        roving(head, 0));
    key(head[0], "ArrowLeft");
    check("A6 ArrowLeft wraps first -> last",
        picked.join() === "2,0,2" && roving(head, 2));
    key(strip[2], "Home");
    check("A7 Home jumps to first (strip copy too)",
        picked.join() === "2,0,2,0" && strip[0].focused === true);
    key(strip[0], "End");
    check("A8 End jumps to last",
        picked.join() === "2,0,2,0,2" && strip[2].focused === true);
    head[1].click();
    check("A9 click still selects and repaints roving state",
        picked.join() === "2,0,2,0,2,1" && roving(head, 1) &&
        roving(strip, 1));
    const before = picked.length;
    key(head[1], "Tab");
    key(head[1], "Enter");
    check("A10 non-navigation keys are left alone",
        picked.length === before);
    const dead = protoPage(makeDocument(), {
        title: "Shop", tabs: ["Cues", "Skins"], onBack: () => {}
    });
    check("A11 no onTab: tabs stay disabled, roving still painted",
        dead.tabEls.every((b) => b.disabled === true) &&
        roving(dead.tabEls.slice(0, 2), 0));
}

// B. protoTabs (HomeView primitive, persistent panes).
{
    const doc = makeDocument();
    const panes = [makeNode("div"), makeNode("div"), makeNode("div")];
    const { tabButtons, show } = protoTabs(
        doc, ["One", "Two", "Three"], panes, 0);
    check("B1 initial roving state", roving(tabButtons, 0));
    check("B2 panes are labelled tabpanels",
        panes.every((p, i) =>
            p.getAttribute("role") === "tabpanel" &&
            p.id === tabButtons[i].getAttribute("aria-controls") &&
            p.getAttribute("aria-labelledby") === tabButtons[i].id));
    key(tabButtons[0], "ArrowRight");
    check("B3 arrow moves selection, focus and pane",
        roving(tabButtons, 1) && tabButtons[1].focused === true &&
        panes[1].className.includes("on") &&
        !panes[0].className.includes("on"));
    show(2);
    check("B4 programmatic show() repaints roving state",
        roving(tabButtons, 2));
}

// C. ShopView: per-tab panes wired through protoPage.
{
    const shop = new ShopView({
        document: makeDocument(), onBack: () => {},
        onNavigate: () => {}
    });
    const head = shop._page.tabEls.slice(0, 4);
    check("C1 shop panes are labelled tabpanels",
        shop.panes.every((p, i) =>
            p.getAttribute("role") === "tabpanel" &&
            p.id === head[i].getAttribute("aria-controls") &&
            p.getAttribute("aria-labelledby") === head[i].id));
    key(head[0], "End");
    check("C2 End selects Avatars and shows its pane",
        shop.tab === 3 && roving(head, 3) &&
        shop.panes[3].className.includes("on"));
}

// D. LeaderboardView: one shared panel, label follows tab.
{
    const view = new LeaderboardView({
        document: makeDocument(), onBack: () => {},
        onNavigate: () => {}
    });
    const head = view._page.tabEls.slice(0,
        view._page.tabEls.length / 2);
    // No league client: the board opens on "All time" (index 1).
    check("D1 shared panel wired to the selected tab",
        view.bodyEl.getAttribute("role") === "tabpanel" &&
        view.bodyEl.id === head[1].getAttribute("aria-controls") &&
        view.bodyEl.getAttribute("aria-labelledby") === head[1].id &&
        roving(head, 1) &&
        head.every((b) => b.getAttribute("aria-controls") ===
            view.bodyEl.id));
    key(head[1], "ArrowRight");
    check("D2 arrow re-labels the shared panel",
        view.bodyEl.getAttribute("aria-labelledby") === head[2].id &&
        roving(head, 2));
}

// E. View-local tablists with persistent panes.
{
    const board = new ChallengesBoard({ document: makeDocument() });
    const open = board._tabButtonSets.open;
    const mine = board._tabButtonSets.mine;
    check("E1 challenges initial roving state, both copies",
        open.every((b) => b.tabIndex === 0 && sel(b) === "true") &&
        mine.every((b) => b.tabIndex === -1 && sel(b) === "false"));
    check("E2 challenges panes are labelled tabpanels",
        ["open", "mine"].every((id) =>
            board.panes[id].getAttribute("role") === "tabpanel" &&
            board.panes[id].id ===
                board.tabButtons[id].getAttribute("aria-controls") &&
            board.panes[id].getAttribute("aria-labelledby") ===
                board.tabButtons[id].id));
    key(open[0], "ArrowRight");
    check("E3 challenges arrow selects Mine + pane",
        board.tab === "mine" && mine[0].focused === true &&
        board.panes.mine.className.includes("on"));
}
{
    const view = new FriendsView({ document: makeDocument() });
    const ids = ["friends", "requests", "find", "recent"];
    check("E4 friends panes are labelled tabpanels",
        ids.every((id) =>
            view.panes[id].getAttribute("role") === "tabpanel" &&
            view.panes[id].getAttribute("aria-labelledby") ===
                view.tabButtons[id].id));
    key(view.tabButtons.friends, "End");
    check("E5 friends End selects Recent",
        view.tab === "recent" &&
        view.tabButtons.recent.tabIndex === 0 &&
        view.tabButtons.friends.tabIndex === -1 &&
        sel(view.tabButtons.recent) === "true");
}

// F. View-local tablists with one shared re-rendered panel.
{
    const view = new ClubsView({ document: makeDocument() });
    check("F1 clubs body is the shared tabpanel",
        view.bodyEl.getAttribute("role") === "tabpanel" &&
        view.bodyEl.getAttribute("aria-labelledby") ===
            view.tabButtons[view.tab].id);
    key(view.tabButtons[view.tab], "ArrowRight");
    check("F2 clubs arrow moves tab and panel label",
        view.bodyEl.getAttribute("aria-labelledby") ===
            view.tabButtons[view.tab].id &&
        view.tabButtons[view.tab].tabIndex === 0);
}
{
    const view = new NotificationsView({ document: makeDocument() });
    check("F3 notifications list is the shared tabpanel",
        view.listEl.getAttribute("role") === "tabpanel" &&
        view.listEl.getAttribute("aria-labelledby") ===
            view.tabButtons[view.tab].id);
    key(view.tabButtons[view.tab], "ArrowRight");
    check("F4 notifications arrow moves tab and panel label",
        view.listEl.getAttribute("aria-labelledby") ===
            view.tabButtons[view.tab].id &&
        sel(view.tabButtons[view.tab]) === "true");
}
{
    const view = new MutedBlockedView({ doc: makeDocument(), host: makeNode("div") });
    view.open();
    check("F5 muted/blocked body is the shared tabpanel",
        view.body.getAttribute("role") === "tabpanel" &&
        view.body.getAttribute("aria-labelledby") ===
            view.tabButtons.muted.id &&
        roving([view.tabButtons.muted, view.tabButtons.blocked], 0));
    key(view.tabButtons.muted, "ArrowRight");
    check("F6 muted/blocked arrow selects Blocked",
        view.tab === "blocked" &&
        view.body.getAttribute("aria-labelledby") ===
            view.tabButtons.blocked.id &&
        view.tabButtons.blocked.focused === true);
    view.close();
}

// G. MatchResultView: disabled Share tab is skipped.
{
    const view = new MatchResultView({
        authClient: { userId: "op-2" }, document: makeDocument() });
    view.show({
        matchId: "m-1", winnerId: "me-1", settled: true,
        status: "SETTLED", totalPot: 20_000_000,
        winnerStake: 10_000_000, loserStake: 10_000_000,
        winnerPayout: 18_000_000, platformFee: 2_000_000
    });
    check("G1 loser: Share disabled, panes labelled",
        view.tabButtons[1].disabled === true &&
        view.resultPaneEl.getAttribute("role") === "tabpanel" &&
        view.sharePaneEl.getAttribute("aria-labelledby") ===
            view.tabButtons[1].id &&
        roving(view.tabButtons, 0));
    key(view.tabButtons[0], "ArrowRight");
    check("G2 arrow skips the disabled tab (wraps to itself)",
        view._tab === 0 && roving(view.tabButtons, 0));
}

console.log(`\nTablistA11yTest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
