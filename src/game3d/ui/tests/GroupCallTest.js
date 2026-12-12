// ============================================================
// WHO HAS SOLIDS, WHO HAS STRIPES (2026-12-08)
// ============================================================
//
// When a shot decides the groups, the match screen says who has
// which for a few seconds. The card reads the HUD model and decides
// nothing.
//
// Run: node src/game3d/ui/tests/GroupCallTest.js

import fs from "node:fs";

import { makeDocument, allText } from "./ProgressionUiTestSupport.js";

// GameplayHUD builds with the page's document.
globalThis.document = makeDocument();

const { default: GameplayHUD, GROUP_CALL_MS } = await import("../GameplayHUD.js");
const { GROUP } = await import("../HudModel.js");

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

/** Just the card, on a bare root: the rest of the HUD is not its business. */
function makeCard() {
    const hud = Object.create(GameplayHUD.prototype);
    hud.root = document.createElement("div");
    hud._buildGroupCall();
    // the test document's nodes have className but no classList
    const node = hud.groupCallEl;
    if (!node.classList) {
        node.classList = {
            add(c) { if (!node.className.split(" ").includes(c)) { node.className += " " + c; } },
            remove(c) { node.className = node.className.split(" ").filter((x) => x !== c).join(" "); }
        };
    }
    if (typeof node.replaceChildren !== "function") {
        node.replaceChildren = (...kids) => { node.children = []; kids.forEach((k) => node.appendChild(k)); };
    }
    return hud;
}

const shown = (hud) => /p3d-groupcall--show/.test(hud.groupCallEl.className);

const open = { player1Group: GROUP.NONE, player2Group: GROUP.NONE,
    player1Name: "Javed_Arif", player2Name: "Rafi_88", localSeat: 1, gameOver: false };

const decided = { ...open,
    player1Group: GROUP.STRIPES, player2Group: GROUP.SOLIDS,
    player1GroupLabel: "STRIPES", player2GroupLabel: "SOLIDS",
    player1BallNumbers: [9, 10, 11, 12, 13, 14, 15],
    player2BallNumbers: [1, 2, 3, 4, 5, 6, 7] };

console.log("\nWHO HAS SOLIDS, WHO HAS STRIPES\n");

{
    const hud = makeCard();
    hud._renderGroupCall(open);
    check("1 on an open table nothing is shown", !shown(hud));

    hud._renderGroupCall(decided);
    const text = allText(hud.groupCallEl);
    check("2 the moment the groups are decided, the card appears", shown(hud));
    check("3 it names both players with their groups, and marks which is you",
        /GROUPS DECIDED/.test(text) && /YOU · Javed_Arif/.test(text) && /STRIPES/.test(text) &&
        /Rafi_88/.test(text) && /SOLIDS/.test(text) && !/YOU · Rafi_88/.test(text), text);
    check("4 each row shows that group's seven balls",
        ["9", "15", "1", "7"].every((n) => text.includes(n)) &&
        (hud.groupCallEl.children[1].className.includes("--mine")) &&
        !hud.groupCallEl.children[2].className.includes("--mine"));

    hud._renderGroupCall(decided);
    hud._renderGroupCall(decided);
    check("5 it stays up while the frames go by", shown(hud));

    hud._groupCallUntil = Date.now() - 1;
    hud._renderGroupCall(decided);
    check("6 and goes when its time is up, not to return for the same decision",
        !shown(hud) && (hud._renderGroupCall(decided), !shown(hud)));
    check("7 it lasts long enough to read, not long enough to be in the way",
        GROUP_CALL_MS >= 3000 && GROUP_CALL_MS <= 6000);
}

{
    const rejoined = makeCard();
    rejoined._renderGroupCall(decided);
    check("8 joining a match whose groups are already set shows nothing", !shown(rejoined));

    const next = makeCard();
    next._renderGroupCall(open);
    next._renderGroupCall(decided);
    next._renderGroupCall(open);
    check("9 a new rack clears it", !shown(next));
    next._renderGroupCall(decided);
    check("10 and the next match announces its own groups", shown(next));

    const over = makeCard();
    over._renderGroupCall(open);
    over._renderGroupCall({ ...decided, gameOver: true });
    check("11 nothing is announced over a finished game", !shown(over));

    const hotSeat = makeCard();
    hotSeat._renderGroupCall({ ...open, localSeat: null });
    hotSeat._renderGroupCall({ ...decided, localSeat: null });
    check("12 with no seat of its own (two players, one screen) nobody is called YOU",
        shown(hotSeat) && !/YOU/.test(allText(hotSeat.groupCallEl)));
}

{
    // a node with nothing but children: the HUD still builds and renders
    const thin = Object.create(GameplayHUD.prototype);
    const saved = globalThis.document;
    globalThis.document = { createElement: () => ({ className: "", textContent: "", appendChild() {} }) };
    let threw = false;
    try {
        thin.root = { appendChild() {} };
        thin._buildGroupCall();
        thin._renderGroupCall(open);
        thin._renderGroupCall(decided);
    } catch { threw = true; }
    globalThis.document = saved;
    check("12b on a stand-in document without attributes or classes it does nothing, quietly", !threw);
}

{
    const src = fs.readFileSync(new URL("../GameplayHUD.js", import.meta.url), "utf8");
    check("13 the card lets every touch through, so it never holds up a shot",
        /\.p3d-groupcall \{[\s\S]{0,700}pointer-events: none;/.test(src));
    check("14 it is drawn on every render from the same model as the cards",
        /this\._renderBanner\(model\);\s*this\._renderGroupCall\(model\);/.test(src));
    const body = src.slice(src.indexOf("_renderGroupCall(model) {"), src.indexOf("_buildBanner() {"));
    check("15 it reads the model and writes only its own element",
        !/rules\.|[Gg]roup\s*=[^=]|\.players\b/.test(body.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n")));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
