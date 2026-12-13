// ============================================================
// BOT DISCLOSURE — THE PLAYER IS TOLD, BEFORE THEY JOIN
// ============================================================
//
// Plan §6/§7: before a player joins a queue that may fill with
// a bot, the lobby shows the BOT_MATCH_DISCLOSURE text; before
// a bot match starts, the searching screen shows the AI level
// (EASY / MEDIUM / HARD / PRO only — never the hidden point,
// never the band).
//
//   A  the lobby: the disclosure is printed in the practice
//      section before the join, word for word the shared
//      literal; the queue button asks for the free queue
//      (entryFee 0) and disables synchronously on the tap
//   B  the searching screen: the server's disclosure is shown
//      from matchmaking:joined, the AI level from BOT_FILLED,
//      and a paid search shows neither; a practice search shows
//      "Free practice · no stake, no prize" instead of an
//      entry/winner line
//   C  the leak guard: no client file that carries a payload
//      names the hidden point, and the bot payload the client
//      receives carries the level enum only
//   D  no player-visible string is ever labelled BOT: the
//      disclosure, the button, the fee line, the level line,
//      the table tag and a generated bot's name and bio
//   E  the theme: the queue button and the disclosure are
//      styled, and the button is thumb-sized (44px)
//
// Run: node src/game3d/ui/tests/BotDisclosureTest.js

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { BOT_MATCH_DISCLOSURE } from "../../../../shared/constants/BotDisclosure.js";
import { botMatchTag } from "../../bots/BotMatch.js";
import { PRACTICE_TIER } from "../LobbyView.js";
import { PRACTICE_LEVELS } from "../../practice/practiceLevels.js";
import {
    generateBotIdentity,
    BOT_PERSONAS
} from "../../bots/botPersonas.js";
import { publicBotOpponent } from "../../../../server/bots/botMatchmaking.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (rel) => fs.readFileSync(path.join(HERE, rel), "utf8");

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

// ---- a document shim, as PracticeMatchTest builds one ----
function makeElement() {
    const classes = new Set();
    const el = {
        style: {}, children: [], listeners: {}, attributes: {},
        textContent: "", type: "", disabled: false,
        classList: {
            add: (c) => classes.add(c),
            remove: (c) => classes.delete(c),
            contains: (c) => classes.has(c),
            toggle: (c, on) => {
                const want = on === undefined ? !classes.has(c) : Boolean(on);
                if (want) classes.add(c); else classes.delete(c);
                return want;
            }
        },
        appendChild(child) { el.children.push(child); return child; },
        append(...c) { el.children.push(...c); },
        replaceChildren(...c) { el.children = [...c]; },
        addEventListener(type, fn) { (el.listeners[type] ||= []).push(fn); },
        removeEventListener() {},
        setAttribute(k, v) { el.attributes[k] = v; },
        remove() {},
        click() { for (const fn of el.listeners.click || []) fn(); }
    };
    Object.defineProperty(el, "className", {
        get: () => [...classes].join(" "),
        set: (v) => {
            classes.clear();
            String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c));
        }
    });
    return el;
}

function makeNode(tag) {
    const node = makeElement();
    node.tagName = String(tag).toUpperCase();
    return node;
}

/** Every descendant of `root`, depth-first. */
function descendants(root) {
    const out = [];
    const walk = (node) => {
        for (const child of node.children || []) {
            out.push(child);
            walk(child);
        }
    };
    walk(root);
    return out;
}

console.log("\nBOT DISCLOSURE\n");

// ============================================================
console.log("  -- A. the lobby: told before the join --");
// ============================================================

{
    const { default: LobbyView } = await import("../LobbyView.js");

    const view = new LobbyView({
        authClient: { userId: "u1", accessToken: "t", logout() {} },
        walletClient: { async getMyWallet() { return { ok: false }; } },
        document: {
            head: makeNode("head"),
            createElement: (tag) => makeNode(tag),
            getElementById: () => null
        }
    });

    const disclosureEl = descendants(view.practiceEl)
        .find((el) => String(el.className || "")
            .split(/\s+/).includes("p3d-lobby__practice-disclosure"));

    check("A1 the practice section prints the disclosure before the join",
        disclosureEl !== undefined &&
        disclosureEl.textContent === BOT_MATCH_DISCLOSURE,
        disclosureEl ? JSON.stringify(disclosureEl.textContent.slice(0, 60)) : "no disclosure element");

    check("A2 the disclosure is the shared literal, not a second copy",
        /BOT_MATCH_DISCLOSURE/.test(read("../LobbyView.js")) &&
        /from "..\/..\/..\/shared\/constants\/BotDisclosure\.js"/.test(read("../LobbyView.js")));

    check("A3 the disclosure sits in the practice section, visible with the modes",
        view.practiceEl.style.display !== "none");

    const button = view.practiceQueueButton;

    check("A4 the queue button reads PLAY VS AI ONLINE",
        button && button.textContent === "PLAY VS AI ONLINE");

    check("A5 the queue button starts disabled, armed by setPlayEnabled",
        button && button.disabled === true);

    view.setPlayEnabled(true);

    check("A6 setPlayEnabled arms the queue button with the rooms",
        button.disabled === false);

    const plays = [];
    view.onPlay = (entryFee, tier) => plays.push({ entryFee, tier });

    button.click();

    check("A7 one tap asks for the free queue: entryFee 0, the practice tier",
        plays.length === 1 && plays[0].entryFee === 0 &&
        plays[0].tier === PRACTICE_TIER &&
        PRACTICE_TIER.entryFeeUnits === 0 &&
        PRACTICE_TIER.id === "practice");

    check("A8 the button disables synchronously on the tap, before any server round trip",
        button.disabled === true);

    check("A9 the tap disables the venue buttons too — one search at a time",
        [...view.rooms.values()].every((room) => room.button.disabled === true));

    button.click();

    check("A10 a second tap while searching asks for nothing",
        plays.length === 1);

    view.setPlayEnabled(true);

    check("A11 the button is handed back reading PLAY again",
        button.disabled === false && button.textContent === "PLAY VS AI ONLINE");

    check("A12 the practice tier is not a paid room: no venue carries entryFee 0",
        [...view.rooms.values()].every((room) =>
            room.tier && room.tier.entryFeeUnits !== 0));

    view.stopActivity?.();
}

// ============================================================
console.log("\n  -- B. the searching screen: disclosure, then the level --");
// ============================================================

{
    const main = read("../../main3d.js");
    const shell = read("../AppShell.js");

    check("B1 the searching screen has a disclosure line, set as text only",
        /setDisclosure\(text\)/.test(main) &&
        /searchingDisclosure\.textContent/.test(main));

    check("B2 the searching screen has an AI-level line, set as text only",
        /setAiLevel\(level\)/.test(main) &&
        /searchingAiLevel\.textContent/.test(main) &&
        /AI LEVEL: \$\{level\}/.test(main));

    check("B3 the level line only ever shows the level enum",
        /\[\"EASY\", \"MEDIUM\", \"HARD\", \"PRO\"\]\s*\.includes\(level\)/.test(main));

    check("B4 a new search forgets the last disclosure and level, so a paid search " +
        "never inherits a practice line",
        /searchingAiLevel\.textContent = \"\"/.test(main) &&
        /searchingDisclosure\.textContent = \"\"/.test(main));

    check("B5 a practice search shows no stake and no prize, not an entry/winner line",
        /Free practice · no stake, no prize/.test(main) &&
        /tier\.entryFeeUnits === 0/.test(main));

    check("B6 AppShell shows the server's disclosure on matchmaking:joined",
        /payload\.disclosure/.test(shell) &&
        /setDisclosure\(payload\.disclosure\)/.test(shell));

    check("B7 AppShell shows the AI level on BOT_FILLED, before the game starts",
        /setAiLevel\(payload\.bot\.aiLevel\)/.test(shell));

    check("B8 a bot match sends no ready: the BOT_FILLED branch never calls _sendReadyOnce",
        (() => {
            const at = shell.indexOf("BOT_FILLED");
            const branch = shell.slice(at, shell.indexOf("return false;", at));
            return branch.length > 0 && !/_sendReadyOnce/.test(branch);
        })());

    check("B9 the shell hands the bot game the match, the bot and the bot seat id",
        /onBotMatchFound\(\{\s*matchId: payload\.matchId,\s*bot: payload\.bot,\s*botUserId: payload\.botUserId/.test(shell));
}

// ============================================================
console.log("\n  -- C. the leak guard: no hidden point reaches the client --");
// ============================================================

{
    const payloadFiles = {
        "AppShell.js": read("../AppShell.js"),
        "NetworkManager.js": read("../../../network/NetworkManager.js"),
        "main3d.js": read("../../main3d.js"),
        "LobbyView.js": read("../LobbyView.js"),
        "BotMatch.js": read("../../bots/BotMatch.js")
    };

    for (const [file, source] of Object.entries(payloadFiles)) {
        check(`C1 ${file} never names the hidden point`,
            !/hiddenPoint|hidden_point/.test(source));
    }

    // The payload the client actually receives on BOT_FILLED.
    const identity = generateBotIdentity(BOT_PERSONAS[0], "BRONZE", 7);
    const bot = publicBotOpponent({ level: "HARD" }, identity, { aiLevel: "MEDIUM" });
    const filled = {
        matchId: "11111111-2222-3333-4444-555555555555",
        action: "BOT_FILLED",
        bot,
        botUserId: "22222222-3333-4444-5555-666666666666",
        players: [
            { userId: "human-1", username: "javed_pool", rating: 1200 },
            { userId: "22222222-3333-4444-5555-666666666666", username: bot.username, rating: null }
        ]
    };

    check("C2 the BOT_FILLED payload carries the level enum and no hidden point",
        ["EASY", "MEDIUM", "HARD", "PRO"].includes(filled.bot.aiLevel) &&
        !/hiddenPoint|hidden_point|pointUsed/i.test(JSON.stringify(filled)));

    check("C3 the searching screen's level comes from the payload's aiLevel, nothing else",
        !/hiddenPoint|hidden_point/.test(read("../../main3d.js")));
}

// ============================================================
console.log("\n  -- D. no player-visible string is ever labelled BOT --");
// ============================================================

{
    const identity = generateBotIdentity(BOT_PERSONAS[1], "SILVER", 11);

    const visible = [
        ["the disclosure", BOT_MATCH_DISCLOSURE],
        ["the queue button", "PLAY VS AI ONLINE"],
        ["the searching fee line", "Free practice · no stake, no prize"],
        ["the AI level line", "AI LEVEL: MEDIUM"],
        ["the table tag", botMatchTag("MEDIUM")],
        ["the bot's username", identity.username],
        ["the bot's bio", identity.profile.bio],
        ["the bot's tier", identity.profile.tier],
        ["the bot's rank", identity.profile.rank]
    ];

    let allClean = true;
    for (const [label, text] of visible) {
        const clean = typeof text === "string" && !/bot/i.test(text);
        if (!clean) {
            console.log(`  FAIL  D1 ${label} is labelled BOT: ${JSON.stringify(text)}`);
            failed += 1;
        }
        allClean = allClean && clean;
    }
    if (allClean) {
        passed += 1;
        console.log("  PASS  D1 no player-visible string is labelled BOT");
    }
}

// ============================================================
console.log("\n  -- E. the theme --");
// ============================================================

{
    const theme = read("../arenaTheme.js").replace(/\$\{[^}]*\}/g, "TOKEN");
    const rule = (selector) => {
        const at = theme.indexOf(selector + " {");
        return at < 0 ? "" : theme.slice(at, theme.indexOf("}", at));
    };

    check("E1 the queue button and the disclosure are styled",
        rule(".p3d-lobby__practice-queue-row").length > 0 &&
        rule(".p3d-lobby__practice-disclosure").length > 0 &&
        rule(".p3d-search__disclosure").length > 0 &&
        rule(".p3d-search__ai-level").length > 0);

    check("E2 the queue button is thumb-sized (44px)",
        /min-height:\s*44px/.test(rule(".p3d-lobby .p3d-lobby__practice-queue")));
}

console.log(`\nBOT DISCLOSURE: ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
