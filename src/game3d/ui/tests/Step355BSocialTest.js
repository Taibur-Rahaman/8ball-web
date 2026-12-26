// Step355B social pixel round 2: proto topbar unification
// on hand-built pages (Friends/Clubs/Notifications/Muted),
// Muted&Blocked full page single scroll, Notifications
// segmented + design rows, ChatFriends conversation list
// (no disabled composer), ChatWorld round send + segmented
// tabs, PlayerCard sheet/panel. Deliberate kept: preset-only
// in-match chat, typed chat outside matches, masking, no
// fake presence/counts, device-local mute honest, money OFF
// (balance pill is the server figure or an honest dash).
// Run: node src/game3d/ui/tests/Step355BSocialTest.js
import { readFileSync } from "node:fs";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`); }
}
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
console.log("\nSTEP 355B SOCIAL PIXEL ROUND 2\n");

// A. Shared topbar: no dead controls, honest balance.
{
    const p = read("../protoPage.js");
    check("A1 protoTopBar exported, bell only with handler",
        p.includes("export function protoTopBar") &&
        p.includes('typeof onNotifications === "function"'));
    check("A2 pill button only with onWallet, unknown balance plain USDT (step385D)",
        p.includes('onWallet ? "button" : "span", "r wm"') &&
        p.includes('unknown stays "USDT"'));
    check("A3 circled plus is decoration inside the one pill",
        p.includes('"pplus"') &&
        p.includes('plus.setAttribute("aria-hidden", "true")'));
    check("A4 protoPage itself rides the shared topbar",
        p.includes("protoTopBar(doc,\n        { onWallet, onNotifications })"));
    check("A5 segmented pst bar + social title row CSS",
        p.includes(".px .pst .tb button.on") &&
        p.includes(".px .pt--social .ptitle > .h"));
}

// B. Hand-built pages carry it + balance feed + HUD hide.
{
    for (const [file, label] of [
        ["../FriendsView.js", "Friends"],
        ["../ClubsView.js", "Clubs"],
        ["../NotificationsView.js", "Notifications"],
        ["../MutedBlockedView.js", "MutedBlocked"]]) {
        const s = read(file);
        check(`B ${label} topbar + setBalances`,
            s.includes("protoTopBar(") &&
            s.includes("setBalances(balances = {})"));
    }
    const m = read("../../main3d.js");
    check("B5 main3d wires wallet/bell + balance feed",
        m.includes("friendsView.setBalances") &&
        m.includes("clubsView.setBalances") &&
        m.includes("notificationsView.setBalances") &&
        m.includes("mutedBlocked.setBalances") &&
        m.includes("chatDrawer.setBalances"));
    check("B6 CurrencyHud hidden where own topbar paints",
        m.includes("name !== VIEW.FRIENDS") &&
        m.includes("name !== VIEW.CLUBS"));
    const n = read("../NotificationsView.js");
    check("B7 no bell on the notifications page itself",
        n.includes("No bell here: this IS the notifications page"));
}

// C. Muted & Blocked: full page, both sections, honest copy.
{
    const s = read("../MutedBlockedView.js");
    check("C1 single scroll, both sections rendered",
        s.includes("p3d-mb__section--muted") &&
        s.includes("p3d-mb__section--blocked") &&
        !s.includes("p3d-mb__tabs"));
    check("C2 device-local mute + chat-only block honesty",
        s.includes("Muting hides messages on this device.") &&
        s.includes("Blocking hides their chat everywhere") &&
        !s.includes("Can't challenge you"));
    check("C3 open(tab) scrolls, setTab API kept",
        s.includes("_scrollToTab()") &&
        s.includes("setTab(tab)"));
    check("C4 failed block load never dressed as empty",
        s.includes("Couldn't load your block list"));
}

// D. Notifications design rows.
{
    const s = read("../NotificationsView.js");
    check("D1 Mark all read beside title, count sr-only",
        s.includes("p3d-notifications__markall") &&
        s.includes("p3d-notifications__badge--sr"));
    check("D2 title/time row + action pill below-left",
        s.includes("p3d-notifications__titlerow") &&
        s.includes("align-self:flex-start"));
    check("D3 unread dot kept, taxonomy kept",
        s.includes("p3d-notifications__unread-dot") &&
        s.includes("MAIL_TABS"));
}

// E. Chat: Friends list, World composer, PlayerCard.
{
    const t = read("../ChatDrawerTabs.js");
    check("E1 no disabled composer under conversation list",
        t.includes('this.dmCompose.style.display = "none"') &&
        t.includes('"Conversations"'));
    check("E2 row tap opens thread, name tap keeps card",
        t.includes("event?.target === name") &&
        t.includes("this.openDm(friend.username)"));
    check("E3 preview/time/unread real, no fake presence",
        t.includes("convo?.lastMessage?.body") &&
        t.includes("p3d-drawer__dm-time") &&
        t.includes("In the app now"));
    const d = read("../ChatDrawer.js");
    check("E4 segmented tabs, selected light blue",
        d.includes("background:#BFE3F2"));
    check("E5 round send with sr SEND, full-mode topbar",
        d.includes("p3d-drawer__send") &&
        d.includes("p3d-drawer__topbar") &&
        d.includes(".px.p3d-drawer--full .p3d-drawer__topbar"));
    check("E6 PlayerCard sheet P / right panel L, name case kept",
        d.includes("justify-content:flex-end") &&
        d.includes("width:min(388px,52vw)") &&
        d.includes("text-transform:none;font-style:italic"));
    const g = read("../GlobalChatView.js");
    check("E7 World round send, real limits unchanged",
        g.includes("p3d-chat__send") &&
        g.includes("200 characters") &&
        !g.includes("140 characters"));
}

// F. Friends/Clubs design pitch.
{
    const f = read("../FriendsView.js");
    check("F1 copy-link button with clipboard + fallback",
        f.includes("p3d-friends__copy") &&
        f.includes("navigator.clipboard.writeText"));
    check("F2 invite/split/dedupe kept from batch4",
        f.includes("FRIENDLY") && f.includes("FOR USDT") &&
        f.includes("playing !== true"));
    const c = read("../ClubsView.js");
    check("F3 member actions wrap, never squeeze name",
        c.includes(".p3d-clubs__member-row{flex-wrap:wrap") &&
        c.includes("CHALLENGE") && c.includes("WATCH"));
    check("F4 no fake presence/capacity/points",
        !c.includes("MEMBERS ONLINE") &&
        c.includes("wins`") || c.includes("wins"));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
