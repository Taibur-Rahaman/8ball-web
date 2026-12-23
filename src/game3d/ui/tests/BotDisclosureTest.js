// ============================================================
// NO BOT DISCLOSURE — AI IS TOTALLY HIDDEN
// ============================================================
//
// Co-founder decision 9 (13 Dec 2026, firm): NO AI disclosure
// at all. No disclosure text, no AI level, no "PLAY VS AI"
// wording anywhere player-facing; only "Practice mode" may
// show on the pot. This suite guards that rule — every check
// below asserts a disclosure surface does NOT exist.
//
//   A  the lobby: NO disclosure printed, button says PLAY
//      PRACTICE ONLINE, queue asks entryFee 0
//   B  the searching screen: NO disclosure line, NO AI level
//   C  the leak guard: no hidden point reaches the client
//   D  no player-visible string is labelled BOT or AI; the
//      table tag is exactly "Practice mode"
//   E  the theme: queue styled, disclosure styles gone
//
// Run: node src/game3d/ui/tests/BotDisclosureTest.js

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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

console.log("\nNO BOT DISCLOSURE (decision 9)\n");

// ============================================================
console.log("  -- A. the lobby: nothing disclosed --");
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

    check("A1 the practice section prints NO disclosure element",
        disclosureEl === undefined);

    check("A2 LobbyView imports no disclosure literal and names no AI",
        !/BOT_MATCH_DISCLOSURE|BotDisclosure/.test(read("../LobbyView.js")) &&
        !/PLAY VS AI|AI player|AI LEVEL/.test(read("../LobbyView.js")));

    check("A3 no practice-section text mentions AI or bots",
        !descendants(view.practiceEl).some((el) =>
            /\bAI\b|\bbot\b/i.test(String(el.textContent || ""))));

    const button = view.practiceQueueButton;

    check("A4 the queue button reads PLAY PRACTICE ONLINE (no AI wording)",
        button && button.textContent === "PLAY PRACTICE ONLINE");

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
        button.disabled === false && button.textContent === "PLAY PRACTICE ONLINE");

    check("A12 the practice tier is not a paid room: no venue carries entryFee 0",
        [...view.rooms.values()].every((room) =>
            room.tier && room.tier.entryFeeUnits !== 0));

    view.stopActivity?.();
}

// ============================================================
console.log("\n  -- B. the searching screen: no disclosure, no level --");
// ============================================================

{
    const main = read("../../main3d.js");
    const venues = read("../ProtoVenues.js");
    const shell = read("../AppShell.js");

    check("B1 the searching screen has NO disclosure line or setter",
        !/setDisclosure|searchingDisclosure|p3d-search__disclosure/.test(main));

    check("B2 the searching screen has NO AI-level line or setter",
        !/setAiLevel|searchingAiLevel|AI LEVEL/.test(main));

    check("B3 main3d never displays a level enum to the player",
        !/AI LEVEL: /.test(main));

    check("B4 no disclosure constant exists in shared/constants",
        !fs.existsSync(path.join(HERE, "../../../../shared/constants/BotDisclosure.js")));

    // RE-BASELINED Step357b: copy is "no entry, no prize"
    // and the money strip is gated on paid (entry > 0), so
    // a free search renders no ENTRY/POT/WINNER strip.
    check("B5 a practice search shows no entry and no prize, not an entry/winner line",
        /Free practice — no entry, no prize/.test(venues) &&
        /const paid = tier && tier\.entryFeeUnits > 0/.test(venues) &&
        /if \(tier && paid\)/.test(venues));

    check("B6 AppShell shows NO server disclosure on matchmaking:joined",
        !/payload\.disclosure|setDisclosure/.test(shell));

    check("B7 AppShell shows NO AI level on BOT_FILLED",
        !/setAiLevel/.test(shell));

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

    check("C3 main3d never names the hidden point",
        !/hiddenPoint|hidden_point/.test(read("../../main3d.js")));
}

// ============================================================
console.log("\n  -- D. no player-visible string is ever labelled BOT --");
// ============================================================

{
    const identity = generateBotIdentity(BOT_PERSONAS[1], "SILVER", 11);

    const visible = [
        ["the queue button", "PLAY PRACTICE ONLINE"],
        ["the searching fee line", "Free practice — no entry, no prize"],
        ["the table tag", botMatchTag("MEDIUM")],
        ["the bot's username", identity.username],
        ["the bot's bio", identity.profile.bio],
        ["the bot's tier", identity.profile.tier],
        ["the bot's rank", identity.profile.rank]
    ];

    let allClean = true;
    for (const [label, text] of visible) {
        const clean = typeof text === "string" && !/bot/i.test(text) && !/\bAI\b/.test(text);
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

    check("E1 queue row styled; NO disclosure/level styles remain",
        rule(".p3d-lobby__practice-queue-row").length > 0 &&
        rule(".p3d-lobby__practice-disclosure").length === 0 &&
        rule(".p3d-search__disclosure").length === 0 &&
        rule(".p3d-search__ai-level").length === 0);

    check("E2 the queue button is thumb-sized (44px)",
        /min-height:\s*44px/.test(rule(".p3d-lobby .p3d-lobby__practice-queue")));
}


// ============================================================
console.log("\n  -- F. HUD never says COMPUTER in a bot match --");
// ============================================================
// Decision #9: BotMatch reuses the practice HUD, whose turn and
// winner lines said COMPUTER'S SHOT / COMPUTER WINS. BotMatch
// now passes discloseComputer:false and GameplayHUD honours it;
// solo practice against the chosen computer may still name it.
{
    const botMatch = read("../../bots/BotMatch.js");
    const hud = read("../GameplayHUD.js");
    check("F1 BotMatch passes discloseComputer:false",
        /discloseComputer:\s*false/.test(botMatch));
    check("F2 HUD turn line gates COMPUTER on disclosure",
        /discloseComputer !== false/.test(hud));
    check("F3 HUD winner line gates COMPUTER WINS",
        /discloseComputer === false/.test(hud) &&
        /OPPONENT WINS/.test(hud));
}

console.log(`\nNO BOT DISCLOSURE: ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
