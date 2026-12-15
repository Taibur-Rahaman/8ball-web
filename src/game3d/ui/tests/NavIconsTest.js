// ============================================================
// NAV ICONS - the lobby's tab bar shows an icon and a name
// ============================================================
//
// Javed asked for an icon on every bottom-bar entry (PLAY,
// LEADERBOARD, PROFILE, WALLET, TOURNAMENT, FRIENDS), with the
// text kept. 2026-12-12 added two more entries the same way:
// GLOBAL CHAT and CHALLENGES, each with its own icon and label.
// These checks pin what that change may and may not do:
//
//   * every entry gets exactly one icon, hidden from screen
//     readers (the label already names the entry);
//   * the label text is untouched, SOON included, so nothing
//     that reads or matches the names sees a difference;
//   * the icons are static line drawings in currentColor - no
//     script, no handler attribute, no link to anything outside
//     the page;
//   * the CSS puts the icon first, and on phones stacks icon
//     over name with SOON pinned to the icon's corner so FRIENDS
//     lines up with the rest.
//
// Run: node src/game3d/ui/tests/NavIconsTest.js

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import LobbyView from "../LobbyView.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(HERE, "..", rel), "utf8");

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

function makeNode(tag) {
    return {
        tagName: String(tag).toUpperCase(),
        className: "",
        textContent: "",
        innerHTML: "",
        attributes: {},
        children: [],
        listeners: {},
        style: {},
        appendChild(c) { this.children.push(c); return c; },
        append(...c) { this.children.push(...c); },
        setAttribute(k, v) { this.attributes[k] = String(v); },
        addEventListener(ev, fn) {
            (this.listeners[ev] ||= []).push(fn);
        }
    };
}

function makeDocument() {
    return {
        head: makeNode("head"),
        byId: new Map(),
        createElement: (tag) => makeNode(tag),
        getElementById(id) { return this.byId.get(id) || null; }
    };
}

const hasClass = (n, cls) =>
    String(n.className).split(/\s+/).includes(cls);

function textOf(root) {
    const parts = [];
    const walk = (n) => {
        if (n.textContent) { parts.push(n.textContent); }
        for (const c of n.children || []) { walk(c); }
    };
    walk(root);
    return parts.join(" | ");
}

const lobby = new LobbyView({
    authClient: { userId: "playerA", accessToken: "t", logout() {} },
    walletClient: {
        async getMyWallet() {
            return { ok: true, wallet: {
                availableBalance: 0, lockedBalance: 0, currency: "USDT"
            } };
        }
    },
    document: makeDocument(),
    onNavigate: () => {}
});

console.log("\nNAV ICONS\n");

const LABELS = {
    play: "PLAY",
    leaderboard: "LEADERBOARD",
    profile: "PROFILE",
    wallet: "WALLET",
    tournament: "TOURNAMENT",
    friends: "FRIENDS",
    // 2026-12-12: GLOBAL CHAT (GlobalChatView, /api/chat + socket)
    // and CHALLENGES (ChallengesBoard, /api/challenges) are real
    // screens now, with their own nav entries and icons.
    // 2026-12-13: SEASONS (SeasonsView, /api/seasons), CLUBS
    // (ClubsView, /api/clubs) and REPLAYS (ReplaysView,
    // /api/replays + /api/coach) are real screens now, with
    // their own nav entries and icons.
    chat: "GLOBAL CHAT",
    challenges: "CHALLENGES",
    seasons: "SEASONS",
    clubs: "CLUBS",
    replays: "REPLAYS",
    // 2026-12-15: COACH (CoachDrillsView, /api/drills +
    // /api/coach) is a real screen now.
    coach: "COACH",
    // 2026-12-13: NOTIFICATIONS (NotificationsView,
    // /api/notifications) is a real screen now, with its own
    // nav entry and icon.
    notifications: "NOTIFICATIONS",
    // 2026-12-15: INVITE (AffiliateView, /api/affiliate,
    // client changes §7) is a real screen now, with its own
    // nav entry and icon. The label is INVITE - what the
    // screen does - while the id stays affiliate.
    affiliate: "INVITE",
    // 2026-12-15: SETTINGS (SettingsView, client changes
    // section 2 + 9) is a real screen now, with its own
    // nav entry and icon.
    settings: "SETTINGS"
};

// ============================================================
section("A. every entry has one icon, and keeps its name");
// ============================================================

{
    const ids = Object.keys(lobby.navEls);

    // RE-BASELINED 2026-12-15 (affiliate §7): INVITE joined
    // last, thirteen entries now, exact order preserved.
    // RE-BASELINED 2026-12-15 (Settings section 2 + 9):
    // SETTINGS joined last, fourteen entries now.
    check("A1 the fifteen entries are still there, in order",
        ids.join() === Object.keys(LABELS).join(), ids.join());

    for (const id of ids) {
        const node = lobby.navEls[id];
        const icons = node.children.filter(
            (c) => hasClass(c, "p3d-lobby__nav-icon"));

        check(`A2 ${id}: exactly one icon`,
            icons.length === 1, String(icons.length));

        const icon = icons[0] || makeNode("span");

        check(`A3 ${id}: the icon is hidden from screen readers`,
            icon.attributes["aria-hidden"] === "true",
            JSON.stringify(icon.attributes));

        check(`A4 ${id}: the icon carries no text of its own`,
            icon.textContent === "", icon.textContent);

        check(`A5 ${id}: the entry still reads as its name`,
            node.textContent === LABELS[id], node.textContent);
    }

    // 2026-12-07: FRIENDS has a screen now, so no SOON badge.
    check("A6 FRIENDS reads as its name alone - it navigates now",
        textOf(lobby.navEls.friends) === "FRIENDS",
        textOf(lobby.navEls.friends));
}

// ============================================================
section("B. the icons are static drawings and nothing more");
// ============================================================

{
    const icons = Object.values(lobby.navEls).map((node) =>
        (node.children.find(
            (c) => hasClass(c, "p3d-lobby__nav-icon")) || {}).innerHTML
        || "");

    check("B1 each is a single inline <svg>",
        icons.every((s) => /^<svg [^>]*viewBox="0 0 24 24"/.test(s) &&
            s.endsWith("</svg>") &&
            (s.match(/<svg/g) || []).length === 1));

    check("B2 drawn in currentColor, so they follow the tab's colour",
        icons.every((s) => s.includes("currentColor") &&
            !/#[0-9a-f]{3,8}\b|rgb\(/i.test(s)));

    check("B3 no script, no on* handler, no link to anything",
        icons.every((s) => !/<script|\son[a-z]+=|href|url\(|<image|<use/i
            .test(s)));

    // 2026-12-13: twelve drawings now - NOTIFICATIONS joined
    // the menu with its own bell icon.
    // RE-BASELINED 2026-12-15 (affiliate §7): thirteen
    // entries, thirteen different drawings.
    // RE-BASELINED 2026-12-15 (Settings section 2 + 9):
    // fourteen entries, fourteen different drawings.
    check("B4 fifteen different drawings",
        new Set(icons).size === 15);

    const source = read("LobbyView.js");

    // Two assignments since 2026-12-07: the nav icons, and each
    // venue card's city scene (venueArt.js, checked as inert by
    // VenueArtTest). Both are our own frozen markup; nothing a
    // player or the server sends ever reaches innerHTML.
    // 2026-12-08: a third, the mode cards' drawings. modeArtSvg takes
    // the mode's player count (a number from the frozen LOBBY_MODES)
    // and returns shapes; no text from a player or the server.
    check("B5 innerHTML only ever receives our own markup: " +
        "NAV_ICONS, the venue art and the mode drawings",
        (source.match(/\.innerHTML\s*=/g) || []).length === 3 &&
        /art\.innerHTML = modeArtSvg\(mode\.size\);/.test(source) &&
        /icon\.innerHTML = NAV_ICONS\[item\.id\];/.test(source) &&
        /scene\.innerHTML = art\.svg;/.test(source) &&
        /const art = venueArt\(tier\.environment\);/.test(source) &&
        /const NAV_ICONS = Object\.freeze\(\{/.test(source));
}

// ============================================================
section("C. layout: icon first; on phones, icon over name");
// ============================================================

{
    const lobbyCss = read("LobbyView.js");
    const theme = read("arenaTheme.js");

    check("C1 the icon is ordered before the label text",
        /\.p3d-lobby__nav-icon \{[^}]*order: -1;/.test(lobbyCss));

    check("C2 on the side rail, icon and name sit in a row",
        /\.p3d-lobby__nav-item \{\s*display: flex;\s*align-items: center;/
            .test(lobbyCss));

    const phone = theme.slice(theme.indexOf("@media (max-width: 900px)"));

    check("C3 on phones the entry stacks: bar, icon, name",
        /\.p3d-lobby__nav-item \{[^}]*flex-direction: column;/.test(phone) &&
        /\.p3d-lobby__nav-item::before \{ order: -2;/.test(phone) &&
        /\.p3d-lobby__nav-icon \{ width: 23px; height: 23px; \}/.test(phone));

    check("C4 SOON is pinned to the icon's corner, so FRIENDS lines up",
        /\.p3d-lobby__nav-item--soon \.p3d-lobby__soon \{ position: absolute;/
            .test(phone) &&
        /\.p3d-lobby__nav-item \{\s*position: relative;/.test(phone));
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
