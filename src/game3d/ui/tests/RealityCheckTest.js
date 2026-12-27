// ============================================================
// REALITY CHECK - the 30-minute time check
// ============================================================
//
// The card appears every 30 minutes of a signed-in session, only
// when the lobby is on screen, and shows the SERVER's figures for
// that time - or says they could not be loaded. These checks drive
// it with a hand-moved clock.
//
// Run: node src/game3d/ui/tests/RealityCheckTest.js

import RealityCheck, { REALITY_CHECK_MS, durationText } from "../RealityCheck.js";
import { makeNode as baseNode, walk, allText } from "./ProgressionUiTestSupport.js";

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

const U = 1_000_000;
const MIN = 60_000;

function makeNode(tag) {
    const el = baseNode(tag);
    el.parentNode = null;
    const append = el.appendChild.bind(el);
    el.appendChild = (c) => { c.parentNode = el; return append(c); };
    el.removeChild = (c) => { el.children = el.children.filter((x) => x !== c); c.parentNode = null; };
    return el;
}

function makeDocument() {
    const byId = new Map();
    const doc = {
        hidden: false,
        head: makeNode("head"),
        body: makeNode("body"),
        createElement(tag) {
            const node = makeNode(tag);
            Object.defineProperty(node, "id", {
                get: () => node._id || "",
                set: (v) => { node._id = v; byId.set(v, node); }
            });
            return node;
        },
        getElementById: (id) => byId.get(id) || null
    };
    return doc;
}

class MemoryStorage {
    constructor() { this.map = new Map(); }
    getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
    setItem(k, v) { this.map.set(k, String(v)); }
    removeItem(k) { this.map.delete(k); }
}

const byToken = (root, token) => {
    const found = [];
    walk(root, (n) => {
        if (String(n.className || "").split(/\s+/).includes(token)) found.push(n);
    });
    return found;
};

function rig({ answer = { ok: true, minutes: 30, stakedUnits: 15 * U, paidOutUnits: 9 * U, netUnits: -6 * U } } = {}) {
    const state = { now: 1_800_000_000_000, lobby: true, asked: [], logout: 0, limits: 0 };
    const auth = { userId: "pat" };
    const doc = makeDocument();
    const storage = new MemoryStorage();
    const client = {
        answer,
        async getSession(minutes) {
            state.asked.push(minutes);
            if (this.answer instanceof Error) throw this.answer;
            return this.answer;
        }
    };
    const make = () => new RealityCheck({
        doc, client, auth, storage,
        isLobbyOnScreen: () => state.lobby,
        onLogout: () => { state.logout += 1; },
        onLimits: () => { state.limits += 1; },
        now: () => state.now
    });
    return { state, auth, doc, storage, client, rc: make(), make };
}

const card = (doc) => byToken(doc.body, "p3d-reality")[0] || null;
const settle = () => new Promise((r) => setTimeout(r, 0));

console.log("\nREALITY CHECK\n");

{
    const { state, auth, doc, rc, client, make, storage } = rig();

    auth.userId = null;
    check("R1 nobody signed in: no clock, no card", rc.tick() === false && !card(doc));

    auth.userId = "pat";
    rc.tick();
    state.now += 29 * MIN + 59_000;
    check("R2 before 30 minutes, nothing", rc.tick() === false && !card(doc));

    state.now += 1_000;
    state.lobby = false;
    check("R3 at 30 minutes mid-match, it waits for the lobby", rc.tick() === false && !card(doc));

    doc.hidden = true;
    state.lobby = true;
    check("R4 and for the page to be in front", rc.tick() === false && !card(doc));

    doc.hidden = false;
    check("R5 back in the lobby, the card appears", rc.tick() === true && !!card(doc));
    await settle();

    const text = allText(card(doc));
    check("R6 it says how long, as time",
        /You've been playing for 30 min/.test(text), text.slice(0, 120));
    check("R7 it asked the server for exactly that span",
        JSON.stringify(state.asked) === JSON.stringify([30]));
    check("R8 and shows the server's figures, the net with its sign",
        /Entries paid \| 15\.00 USDT/.test(text) && /Paid out to you \| 9\.00 USDT/.test(text) &&
        /Net result \| -6\.00 USDT/.test(text), text);
    check("R9 it is a labelled dialog", card(doc).getAttribute("role") === "dialog" &&
        card(doc).getAttribute("aria-modal") === "true");

    check("R10 only one card at a time", rc.tick() === false &&
        byToken(doc.body, "p3d-reality").length === 1);

    rc.keepButton.click();
    check("R11 KEEP PLAYING closes it", !card(doc));
    state.now += 29 * MIN;
    check("R12 and the next comes a full 30 minutes later", rc.tick() === false);
    state.now += MIN;
    check("R13 ...then it comes", rc.tick() === true);
    await settle();
    check("R14 asking for the whole session so far (60 minutes)",
        state.asked.at(-1) === 60, JSON.stringify(state.asked));

    rc.leaveButton.click();
    check("R15 LOG OUT closes it and hands over to log out",
        !card(doc) && state.logout === 1);

    // ---- a reload keeps the session; a sign-out ends it ----
    const again = make();
    again.tick();
    check("R16 a reload in the same tab keeps the session's start",
        again.startedAt === rc.startedAt);

    auth.userId = null;
    again.tick();
    check("R17 signing out forgets it", storage.getItem("p3d.session.started") === null);
    auth.userId = "pat";
    state.now += 5 * MIN;
    again.tick();
    check("R18 so the next sign-in is a new session",
        again.startedAt === state.now, `${again.startedAt} vs ${state.now}`);

    auth.userId = "sam";
    again.tick();
    check("R19 another player gets their own clock", again.user === "sam" &&
        again.startedAt === state.now);

    // ---- failure: no figures at all ----
    client.answer = { ok: false, reason: "NETWORK" };
    state.now += 30 * MIN;
    again.tick();
    await settle();
    const failText = allText(card(doc));
    check("R20 if the server cannot answer, the card says so and shows no figures",
        /couldn't be loaded/.test(failText) && !/USDT/.test(failText), failText);
    again.dismiss();

    client.answer = new Error("boom");
    state.now += 30 * MIN;
    again.tick();
    await settle();
    check("R21 a client that throws is the same: no figures",
        /couldn't be loaded/.test(allText(card(doc))) && !/USDT/.test(allText(card(doc))));
    again.close();
}

{
    const { state, doc, rc } = rig({ answer: { ok: true, minutes: 31, stakedUnits: 5 * U, paidOutUnits: 9 * U, netUnits: 4 * U } });
    rc.tick();
    state.now += REALITY_CHECK_MS;
    rc.tick();
    await settle();
    const text = allText(card(doc));
    check("R22 a gain carries a plus sign", /Net result \| \+4\.00 USDT/.test(text), text);
    check("R23 and nothing calls it profit or winnings",
        !/profit|winnings|you won/i.test(text));

    byToken(doc.body, "p3d-reality__limits")[0].click();
    check("R24 'Set a deposit limit' closes the card and opens the limits",
        !card(doc) && state.limits === 1);
}

check("R25 durations read as minutes, then hours",
    durationText(30 * MIN) === "30 min" && durationText(65 * MIN) === "1 h 05 min" &&
    durationText(10_000) === "1 min");

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
