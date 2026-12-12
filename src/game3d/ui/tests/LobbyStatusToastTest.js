// ============================================================
// LOBBY STATUS TOAST (2026-12-07)
// ============================================================
//
// The lobby's status line sat under the rooms, which on a phone is
// behind the bottom bar: "your entry is back in your balance" and
// "not enough USDT" were written where nobody could see them. It is
// now a toast near the top (arenaTheme.js), and LobbyView:
//
//   T1  shows each message, and starts the fade timer for it
//   T2  fades it (--gone) when the timer runs out, or on a tap
//   T3  brings it back for the next message
//   T4  keeps a BUSY message until it is replaced
//   T5  keeps the text on the element when it fades
//   S   the theme really makes it a fixed toast, only in the lobby,
//       and still for reduced motion
//
// Run: node src/game3d/ui/tests/LobbyStatusToastTest.js

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import LobbyView, { STATUS_TOAST_MS } from "../LobbyView.js";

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

function makeNode(tag) {
    return {
        tagName: String(tag).toUpperCase(),
        className: "", textContent: "", children: [], listeners: {},
        style: {}, value: "", disabled: false, type: "", attributes: {},
        setAttribute(k, v) { this.attributes[k] = v; },
        appendChild(c) { this.children.push(c); return c; },
        append(...c) { this.children.push(...c); },
        addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
        click() { for (const fn of this.listeners.click || []) { fn(); } }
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

// setTimeout is replaced for the length of the test, so the fade can
// be driven by hand rather than waited for.
const timers = [];
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
globalThis.setTimeout = (fn, ms) => {
    const t = { fn, ms, cleared: false };
    timers.push(t);
    return t;
};
globalThis.clearTimeout = (t) => { if (t && typeof t === "object") t.cleared = true; };
const live = () => timers.filter((t) => !t.cleared && t.ms === STATUS_TOAST_MS);
const runToast = () => { for (const t of live()) { t.cleared = true; t.fn(); } };

const view = new LobbyView({
    authClient: { userId: "u1", accessToken: "t", logout() {} },
    walletClient: { async getMyWallet() { return { ok: false }; } },
    document: makeDocument()
});

const el = view.statusEl;
const gone = () => String(el.className).includes("p3d-lobby__status--gone");

console.log("\nLOBBY STATUS TOAST\n");

check("T0 the line is announced politely to screen readers",
    el.attributes.role === "status" &&
    el.attributes["aria-live"] === "polite");

view.setStatus("Your opponent left before the match started. " +
    "Your entry is back in your balance.");

check("T1 a message is shown, and its fade is booked",
    /back in your balance/.test(el.textContent) && !gone() &&
    live().length === 1 && STATUS_TOAST_MS >= 4000,
    `${live().length} timer(s), ${STATUS_TOAST_MS} ms`);

runToast();

check("T2 when the time is up it fades",
    gone());

check("T5 and the words stay on the element",
    /back in your balance/.test(el.textContent));

view.setStatus("No opponent joined in time. Your entry is back in your balance.");

check("T3 the next message comes back into view, with its own fade",
    !gone() && /No opponent/.test(el.textContent) && live().length === 1);

el.click();

check("T2b a tap puts it away at once, and cancels the fade",
    gone() && live().length === 0);

view.showFeedback("INSUFFICIENT_BALANCE");

check("T3b a catalogue message shows too, toned, with a fade",
    !gone() && el.textContent.length > 0 && live().length === 1);

runToast();
view.setStatus("");

check("T6 clearing the line books nothing",
    el.textContent === "" && live().length === 0);

const busyKey = Object.entries(
    (await import("../Feedback.js")).FEEDBACK)
    .find(([, entry]) => entry.tone === "busy");

if (busyKey) {
    view.showFeedback(busyKey[0]);

    check("T4 a BUSY message stays until it is replaced (no fade)",
        !gone() && live().length === 0, busyKey[0]);
} else {
    check("T4 (no busy entry in the catalogue to try)", true);
}

globalThis.setTimeout = realSetTimeout;
globalThis.clearTimeout = realClearTimeout;

// ---- the theme ----

// ${...} blanked first: a token's closing brace is not a rule's.
const theme = fs.readFileSync(path.join(
    path.dirname(fileURLToPath(import.meta.url)), "..", "arenaTheme.js"), "utf8")
    .replace(/\$\{[^}]*\}/g, "TOKEN");

const rule = (selector) => {
    const at = theme.indexOf(selector + " {");
    return at < 0 ? "" : theme.slice(at, theme.indexOf("}", at));
};

const toast = rule(".p3d-lobby .p3d-lobby__status:not(:empty)");

check("S1 a non-empty lobby status line is a fixed toast near the top",
    /position:\s*fixed/.test(toast) && /top:\s*calc\(/.test(toast) &&
    /animation:\s*p3d-toast-in/.test(toast), toast.slice(0, 80));

check("S2 only inside the lobby (the search card has its own line)",
    !/^\.p3d-lobby__status:not\(:empty\)/m.test(theme));

check("S3 --gone fades it and lets taps through",
    /opacity:\s*0/.test(rule(".p3d-lobby .p3d-lobby__status--gone:not(:empty)")) &&
    /pointer-events:\s*none/.test(rule(".p3d-lobby .p3d-lobby__status--gone:not(:empty)")));

check("S4 still for anyone who asks for reduced motion",
    /prefers-reduced-motion: reduce\)\s*\{\s*\.p3d-lobby \.p3d-lobby__status:not\(:empty\)\s*\{\s*animation:\s*none/
        .test(theme));

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
