// ============================================================
// CHOOSING AN AVATAR (2026-12-08)
// ============================================================
//
// Drawn avatars, picked in the profile, stored by the server
// as a short id, shown on the profile, the leaderboard and the
// match cards. RE-BASELINED 2026-12-15 (plan §4): the original
// twelve are default-free forever; five earnable avatars joined
// (2 seasonal, 2 box, 1 good-shot), shown locked with
// how-to-earn until owned.
//
// Run: node src/game3d/ui/tests/AvatarTest.js

import fs from "node:fs";

import { AVATARS, AVATAR_IDS, isAvatar, paintAvatar } from "../avatars.js";
import ProfileView from "../ProfileView.js";

import {
    makeDocument, allText, findByClass, makeProfileClient, PROFILE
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

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");

console.log("\nCHOOSING AN AVATAR\n");

section("A. the set");

{
    check("A1 seventeen avatars: twelve default-free + five earnable",
        AVATAR_IDS.length === 17 &&
        AVATAR_IDS.filter((id) => AVATARS[id].tier === "default")
            .length === 12);
    check("A2 every id is one the server accepts (PATCH /api/profile/me's pattern)",
        AVATAR_IDS.every((id) => /^[a-z0-9-]{1,24}$/.test(id)) &&
        /AVATAR_PATTERN = \/\^\[a-z0-9-\]\{1,24\}\$\//.test(read("../../../../server/routes/profile.routes.js")));
    check("A3 each has a name and its own drawing",
        AVATAR_IDS.every((id) => AVATARS[id].name.length > 2 && AVATARS[id].svg.startsWith("<svg")) &&
        new Set(AVATAR_IDS.map((id) => AVATARS[id].svg)).size === 17);
    check("A4 the drawings load nothing: no script, link, image or outside address",
        AVATAR_IDS.every((id) => !/<script|<image|href|url\(\s*["']?http|on\w+=/i.test(AVATARS[id].svg)));
    check("A5 only ids from the set count; object keys such as constructor do not",
        isAvatar("eight") && !isAvatar("constructor") && !isAvatar("toString") &&
        !isAvatar(null) && !isAvatar(7) && !isAvatar("<svg>"));
}

/** The drawing as it is in the table: a painted copy has its own gradient name. */
const plain = (html) => String(html).replace(/(av-[a-z-]+?)-\d+/g, "$1");

section("B. painting one");

{
    const doc = makeDocument();
    const node = doc.createElement("div");
    node.textContent = "J";

    check("B1 a known id draws its emblem", paintAvatar(node, "crown", "J") === true &&
        plain(node.innerHTML) === AVATARS.crown.svg && node.textContent === "");

    // Two copies with one gradient name: a browser takes the first
    // it finds, and when that one is on a hidden page the other has
    // a black ground.
    const again = doc.createElement("div");
    paintAvatar(again, "crown", "J");
    const ground = (html) => html.match(/id="([^"]+)"/)[1];
    check("B1b every copy has a ground colour of its own",
        ground(node.innerHTML) !== ground(again.innerHTML) &&
        again.innerHTML.includes(`url(#${ground(again.innerHTML)})`));

    const hostile = '<img src=x onerror=alert(1)>';
    check("B2 anything else is shown as the initials, as text, never as markup",
        paintAvatar(node, hostile, "J") === false && node.textContent === "J" && node.innerHTML === "" &&
        paintAvatar(node, null, "J") === false && paintAvatar(node, "not-in-set", "AB") === false &&
        node.textContent === "AB");
    check("B3 no element is not an error", paintAvatar(null, "crown") === false);

    const src = read("../avatars.js").split("\n")
        .filter((l) => !l.trim().startsWith("//") && !l.trim().startsWith("*")).join("\n");
    check("B4 the only markup ever written is this file's own table",
        (src.match(/innerHTML\s*=\s*[^;]+;/g) || []).every((m) =>
            /innerHTML = ownGround\(AVATARS\[avatarId\]\.svg\);|innerHTML = "";/.test(m)),
        (src.match(/innerHTML\s*=\s*[^;]+;/g) || []).join(" | "));
}

section("C. picking one in the profile");

{
    const saves = [];
    const makeClient = (answer) => {
        const client = makeProfileClient();
        client.updateProfile = async (body) => {
            saves.push(body);
            return typeof answer === "function" ? answer(body) : answer;
        };
        return client;
    };

    const changed = [];
    const client = makeClient((body) => ({ ok: true, profile: { avatar: body.avatar } }));
    const view = new ProfileView({
        profileClient: client, document: makeDocument(),
        onAvatarChanged: (a) => changed.push(a)
    });
    await view.refresh();

    // 2 Jan 2027: the choices have a tab of their own, so there is
    // nothing left to open and close.
    findByClass(view.element, "nf-face")[0].click();
    check("C1 a tap on the own picture opens the tab with the choices",
        view.tab === "collection" && view.panes.collection.className.includes("is-on"));
    check("C2 it shows the seventeen and an initials choice, each named for a screen reader",
        Object.keys(view.avatarButtons).length === 18 && view.avatarButtons.initials &&
        view.avatarButtons.shark.getAttribute("aria-label") === "Shark");

    await view.chooseAvatar("shark");
    check("C3 a tap sends the id and nothing else", JSON.stringify(saves) === '[{"avatar":"shark"}]');
    check("C4 once the server has saved it, the profile shows it and the app is told",
        view.profile.avatar === "shark" && plain(view.avatarEl.innerHTML) === AVATARS.shark.svg &&
        changed.join() === "shark" && /Saved\./.test(allText(view.element)) &&
        view.avatarButtons.shark.getAttribute("aria-pressed") === "true");

    await view.chooseAvatar("shark");
    check("C5 choosing the same one again sends nothing", saves.length === 1);

    await view.chooseAvatar(null);
    // RE-BASELINED 2026-12-20: explicit initials now saves as
    // "initials", distinct from null (never picked = design
    // avatar default since the icon upgrade). Taking initials
    // back must show initials, not the design face.
    check("C6 initials can be taken back",
        saves.length === 2 && saves[1].avatar === "initials" && view.profile.avatar === "initials" &&
        view.avatarEl.innerHTML === "" && view.avatarEl.textContent.length === 1 &&
        view.avatarButtons.initials.getAttribute("aria-pressed") === "true");

    await view.chooseAvatar("definitely-not-one");
    await view.chooseAvatar("constructor");
    check("C7 an id outside the set is never sent", saves.length === 2);

    const refusing = new ProfileView({
        profileClient: makeClient({ ok: false, reason: "NETWORK" }), document: makeDocument(),
        onAvatarChanged: (a) => changed.push("x" + a)
    });
    await refusing.refresh();
    await refusing.chooseAvatar("bolt");
    check("C8 if the save fails the avatar stays as it was and the profile says so",
        !refusing.profile.avatar && /Couldn't save your avatar/.test(allText(refusing.element)) &&
        !changed.some((c) => String(c).startsWith("x")));

    const readOnly = makeProfileClient();
    const fixed = new ProfileView({ profileClient: readOnly, document: makeDocument() });
    await fixed.refresh();
    check("C9 a client that cannot save gets no picker", Object.keys(fixed.avatarButtons).length === 0);

    check("C10 the choices are thumb-sized", /\.nf-pick \{[^}]*width: 58px; height: 58px/.test(read("../ProfileView.js")) &&
        /\.nf-lock \{[^}]*min-height: 56px/.test(read("../ProfileView.js")));
}

section("D. where it is seen");

{
    const hud = read("../GameplayHUD.js");
    const board = read("../LeaderboardView.js");
    const main = read("../../main3d.js");
    const server = read("../../../../server/server.js");
    const matches = read("../../../../server/services/MatchService.js");

    check("D1 the leaderboard draws each player's avatar, initials otherwise",
        /paintAvatar\(\w+, [\w.]*avatar,\s/.test(board));
    // RE-BASELINED 2026-12-23 (Step336): Step334 applied the
    // Claude handoff spec - "the default is a lettered disc" -
    // so a seat with no chosen avatar shows its name's first
    // letter, and P1 / P2 only when there is no name yet. The
    // old pin demanded the literal P1 / P2 fallback and failed
    // run135 (28/1) on a deliberate, spec-backed change, not a
    // regression. Proven behaviourally below, not just pinned:
    // chosen avatar drawn, letter otherwise, P1 / P2 nameless.
    globalThis.document = makeDocument();
    const { default: GameplayHUD } =
        await import("../GameplayHUD.js");
    const cards = Object.create(GameplayHUD.prototype);
    cards.root = document.createElement("div");
    cards._buildPlayers();
    cards.panels[0].name.textContent = "You";
    cards.panels[1].name.textContent = "rafi_88";
    cards.setSeatAvatars([
        { seatNumber: 1, avatar: "crown" },
        { seatNumber: 2, avatar: null }
    ]);
    const drawnAndLettered =
        plain(cards.panels[0].avatar.innerHTML) === AVATARS.crown.svg &&
        cards.panels[1].avatar.textContent === "R" &&
        !cards.panels[1].avatar.innerHTML;
    cards.setSeatAvatars([]);
    const resetToLetters =
        cards.panels[0].avatar.textContent === "Y" &&
        cards.panels[1].avatar.textContent === "R";
    cards.panels[0].name.textContent = "";
    cards.panels[1].name.textContent = "  ";
    cards.setSeatAvatars([]);
    const namelessSeats =
        cards.panels[0].avatar.textContent === "P1" &&
        cards.panels[1].avatar.textContent === "P2";
    delete globalThis.document;
    check("D2 the match cards draw each seat's avatar, lettered disc otherwise, P1 / P2 nameless",
        /setSeatAvatars\(players = \[\]\)/.test(hud) &&
        drawnAndLettered && resetToLetters && namelessSeats);
    check("D3 an online match's cards come from the roster the server sent",
        /paintSeatAvatars\(network\.matchPlayers\)/.test(main));
    check("D4 the roster carries the avatar id, pattern-checked, or none",
        /SELECT mp\.\*, u\.username, u\.avatar/.test(matches) &&
        /avatar: typeof player\.avatar === "string" &&\s*\/\^\[a-z0-9-\]\{1,24\}\$\/\.test\(player\.avatar\)\s*\? player\.avatar\s*: null/.test(server));
    check("D5 the gameplay code is untouched by avatars",
        !/avatar/i.test(read("../../gameplay/GameplayScene.js").replace(/\/\/.*$/gm, "")));
}

section("E. locked picker + badge shelf (plan §3/§4)");

{
    const cosmetics = {
        badges: [
            { id: "level-10", name: "Level 10", rarity: "common",
                earnType: "level", seasonId: null,
                featuredPosition: 1 },
            { id: "season-gold-2026-12",
                name: "Season Gold 2026-12", rarity: "epic",
                earnType: "season", seasonId: "2026-12",
                featuredPosition: null }
        ],
        featuredBadges: ["level-10"],
        avatars: AVATAR_IDS.map((id) => ({
            id,
            name: AVATARS[id].name,
            tier: AVATARS[id].tier,
            howToEarn: AVATARS[id].howToEarn,
            owned: AVATARS[id].tier === "default" ||
                id === "season-laurel",
            seasonId: id === "season-laurel" ? "2026-12" : null
        }))
    };

    const saves = [];
    const client = makeProfileClient({
        profile: { ok: true, profile: PROFILE, cosmetics }
    });
    client.updateProfile = async (body) => {
        saves.push(body);
        return body.featuredBadges
            ? { ok: true, featuredBadges: body.featuredBadges }
            : { ok: true, profile: { avatar: body.avatar } };
    };

    const buyTaps = [];
    const view = new ProfileView({
        profileClient: client, document: makeDocument(),
        onBuyAvatar: (id) => buyTaps.push(id)
    });
    await view.refresh();

    // RE-BASELINED 2026-12-20: locked avatars are tappable
    // by design (fix round 2) — the tap opens the honest
    // BUY·SOON / how-to-earn page, so they are greyed and
    // explained but NOT disabled. E3 still proves choosing
    // one sends nothing.
    view.avatarButtons["box-phoenix"].click();
    check("E1 locked avatars are greyed, tappable, explained",
        view.avatarButtons["box-phoenix"].disabled === false &&
        /nf-lock/.test(view.avatarButtons["box-phoenix"].className) &&
        JSON.stringify(buyTaps) === '["box-phoenix"]' &&
        saves.length === 0 &&
        /locked/.test(view.avatarButtons["box-phoenix"]
            .getAttribute("aria-label")) &&
        /Mystery or weekly box/.test(allText(view.element)) &&
        view.avatarButtons.crown.disabled === false);

    check("E2 owned seasonal avatar keeps its season stamp",
        view.avatarButtons["season-laurel"].disabled === false &&
        /season 2026-12/.test(view.avatarButtons["season-laurel"]
            .getAttribute("aria-label")));

    await view.chooseAvatar("box-phoenix");
    check("E3 choosing a locked avatar sends nothing, explains",
        saves.length === 0 &&
        /Mystery or weekly box/.test(allText(view.element)));

    const shown = (place) => (view.shelfEl.children[place].children || [])
        .some((n) => String(n.innerHTML || "").startsWith("<svg"));
    check("E4 the shelf has three places, filled from the payload",
        view.shelfEl && view.shelfEl.children.length === 3 &&
        shown(0) && !shown(1) &&
        /Level 10/.test(allText(view.element)) &&
        /Season Gold/.test(allText(view.element)) &&
        /December 2026/.test(allText(view.element)));

    await view.toggleFeaturedBadge("season-gold-2026-12");
    check("E5 tapping an owned badge features it via the server",
        JSON.stringify(saves[saves.length - 1]) ===
            JSON.stringify({ featuredBadges:
                ["level-10", "season-gold-2026-12"] }) &&
        shown(1));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
