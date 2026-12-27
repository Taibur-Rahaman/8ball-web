// ============================================================
// LIMITS VIEW - the player's own deposit limit, on screen
// ============================================================
//
// The view sends the player's choice and draws the SERVER's answer.
// These checks pin both halves: what is sent (period and whole
// units, nothing else), and that what the screen says happened is
// what the server said - NOW, LATER with its date, or a refusal
// that leaves the last figures in place.
//
// Node has no DOM; the double is the shared progression stub plus
// what this view touches. Nothing about the view's logic is mocked.
//
// Run: node src/game3d/ui/tests/LimitsViewTest.js

import LimitsView, { appliesNow, PERIOD_WORDS } from "../LimitsView.js";
import { makeNode as baseNode, walk, allText } from "./ProgressionUiTestSupport.js";
import { UNITS_PER_USDT } from "../../../shared/money.js";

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

const section = (t) => console.log(`\n  -- ${t} --\n`);
const U = UNITS_PER_USDT;

function makeNode(tag) {
    const el = baseNode(tag);
    el.value = "";
    el.parentNode = null;
    const append = el.appendChild.bind(el);
    el.appendChild = (c) => { c.parentNode = el; return append(c); };
    el.removeChild = (c) => { el.children = el.children.filter((x) => x !== c); };
    return el;
}

function makeDocument() {
    const byId = new Map();
    return {
        head: makeNode("head"),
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
}

const byToken = (root, token) => {
    const found = [];
    walk(root, (n) => {
        if (String(n.className || "").split(/\s+/).includes(token)) found.push(n);
    });
    return found;
};
const one = (root, token) => byToken(root, token)[0] || null;
const fire = (node, type) => { for (const fn of (node.listeners[type] || [])) fn({ target: node }); };

/** A server double that applies the documented rule. */
function makeClient() {
    const client = {
        sent: [],
        fail: false,
        failLoad: false,
        state: { limit: null, pending: null },
        used: 0,
        answer(applied) {
            const { limit, pending } = this.state;
            return { ok: true, applied, limit, pending,
                usage: limit ? { period: limit.period, limitUnits: limit.amountUnits,
                    usedUnits: this.used, remainingUnits: Math.max(0, limit.amountUnits - this.used),
                    startsAt: "x", resetsAt: "2026-12-07T00:00:00.000Z" } : null };
        },
        async getLimits() {
            this.sent.push(["get"]);
            return this.failLoad ? { ok: false, reason: "NETWORK" } : this.answer(null);
        },
        async setLimit(period, amountUnits) {
            this.sent.push(["set", period, amountUnits]);
            if (this.fail) return { ok: false, reason: "LIMIT_CHANGE_FAILED" };
            const next = { period, amountUnits };
            const cur = this.state.limit;
            if (cur && cur.period === period && cur.amountUnits === amountUnits) {
                const had = this.state.pending;
                this.state.pending = null;
                return this.answer(had ? "NOW" : "UNCHANGED");
            }
            if (appliesNow(cur, next)) {
                this.state = { limit: next, pending: null };
                return this.answer("NOW");
            }
            this.state.pending = { remove: false, period, amountUnits,
                effectiveAt: "2026-12-07T12:00:00.000Z" };
            return this.answer("LATER");
        },
        async removeLimit() {
            this.sent.push(["remove"]);
            this.state.pending = { remove: true, period: null, amountUnits: null,
                effectiveAt: "2026-12-07T12:00:00.000Z" };
            return this.answer("LATER");
        }
    };
    return client;
}

async function mountView(client, extra = {}) {
    const view = new LimitsView({ doc: makeDocument(), client, ...extra });
    view.mount(null);
    await view.load();
    return view;
}

const type = (view, text) => { view.inputEl.value = text; fire(view.inputEl, "input"); };
const pick = (view, period) => {
    const b = byToken(view.element, "p3d-limits__period")
        .find((n) => n.getAttribute("data-period") === period);
    b.click();
};
const message = (view) => (one(view.element, "p3d-limits__message") || {}).textContent || "";

console.log("\nLIMITS VIEW\n");

// ============================================================
section("A. no limit yet");
// ============================================================
{
    const client = makeClient();
    const view = new LimitsView({ doc: makeDocument(), client });
    view.mount(null);

    check("A1 it says it is loading before the server answers",
        /Loading your limits/.test(allText(view.element)));

    await view.load();

    check("A2 no limit: Daily is picked, the box is empty, there is no usage line",
        byToken(view.element, "p3d-limits__period")
            .find((n) => n.getAttribute("aria-pressed") === "true")
            .getAttribute("data-period") === "DAY" &&
        view.inputEl.value === "" &&
        !one(view.element, "p3d-limits__used") && !view.removeButton,
        allText(view.element).slice(0, 200));

    check("A3 SAVE waits for an amount",
        view.saveButton.disabled === true && view.saveButton.textContent === "SAVE" && view.saveNoteEl.textContent === "ENTER AN AMOUNT");

    for (const bad of ["abc", "0", "0.5", "1000001", "-5"]) {
        type(view, bad);
        check(`A4 "${bad}" is not an amount`, view.saveButton.disabled === true,
            view.saveButton.textContent);
    }

    type(view, "50");
    check("A5 50 USDT: SAVE + SET LIMIT note", view.saveButton.disabled === false &&
        view.saveButton.textContent === "SAVE" && view.saveNoteEl.textContent === "SET LIMIT");

    view.saveButton.click();
    await Promise.resolve(); await new Promise((r) => setTimeout(r, 0));

    check("A6 it sends the period and whole units, nothing else",
        JSON.stringify(client.sent.at(-1)) === JSON.stringify(["set", "DAY", 50 * U]));
    check("A7 and says what the server did",
        message(view) === "Saved. Your limit is 50 USDT a day, from now.", message(view));
    check("A8 the day's usage is drawn from the server's figures",
        one(view.element, "p3d-limits__used").textContent ===
            "0 of 50 USDT deposited today. A deposit that would pass the limit is refused.",
        one(view.element, "p3d-limits__used").textContent);
}

// ============================================================
section("B. lowering, raising, keeping, removing");
// ============================================================
{
    const client = makeClient();
    client.state.limit = { period: "DAY", amountUnits: 50 * U };
    client.used = 30 * U;
    const view = await mountView(client);

    check("B1 an existing limit fills the form and shows what is left",
        view.inputEl.value === "50" &&
        one(view.element, "p3d-limits__used").textContent ===
            "30 of 50 USDT deposited today. A deposit that would pass the limit is refused." &&
        one(view.element, "p3d-limits__fill").style.width === "60%");

    check("B2 restating it is not a change", view.saveButton.disabled === true &&
        view.saveButton.textContent === "SAVE" && view.saveNoteEl.textContent === "THIS IS YOUR LIMIT");

    type(view, "40");
    check("B3 lower: applies now", view.saveNoteEl.textContent === "APPLIES NOW");
    type(view, "80");
    check("B4 higher: applies in 24 hours",
        view.saveNoteEl.textContent === "APPLIES IN 24 HOURS");

    view.saveButton.click();
    await new Promise((r) => setTimeout(r, 0));

    const pending = one(view.element, "p3d-limits__pending");
    check("B5 the raise is shown as waiting, with the old limit still in force",
        pending && /Your limit changes to 80 USDT a day on /.test(allText(pending)) &&
        /until then 50 USDT a day still applies/.test(message(view)),
        `${pending && allText(pending)} / ${message(view)}`);

    check("B6 and the form still reflects the limit in force",
        view.inputEl.value === "50");

    view.keepButton.click();
    await new Promise((r) => setTimeout(r, 0));

    check("B7 KEEP sends the limit in force again and the raise is gone",
        JSON.stringify(client.sent.at(-1)) === JSON.stringify(["set", "DAY", 50 * U]) &&
        !one(view.element, "p3d-limits__pending"));

    pick(view, "WEEK");
    type(view, "50");
    check("B8 the same amount over a longer period applies now",
        view.saveNoteEl.textContent === "APPLIES NOW");
    view.saveButton.click();
    await new Promise((r) => setTimeout(r, 0));

    pick(view, "DAY");
    type(view, "10");
    check("B9 a shorter period waits, even for less",
        view.saveNoteEl.textContent === "APPLIES IN 24 HOURS");

    // Step440D: remove opens a confirm sheet first;
    // nothing is sent until Remove my limit is tapped.
    view.removeButton.click();
    await new Promise((r) => setTimeout(r, 0));
    check("B10a remove tap alone sends nothing",
        JSON.stringify(client.sent.at(-1)) !==
            JSON.stringify(["remove"]) &&
        one(view.element, "p3d-limits__sheet") !== null);
    byToken(view.element, "p3d-sheet__confirm")
        .find((n) => n.getAttribute("data-surface") ===
            "limit-remove-confirm").click();
    await new Promise((r) => setTimeout(r, 0));

    check("B10 removing waits too, and the link goes once it is pending",
        JSON.stringify(client.sent.at(-1)) === JSON.stringify(["remove"]) &&
        /Your limit will be removed on /.test(allText(one(view.element, "p3d-limits__pending"))) &&
        !byToken(view.element, "p3d-limits__link").length);
}

// ============================================================
section("C. failures say so and change nothing on screen");
// ============================================================
{
    const client = makeClient();
    client.state.limit = { period: "WEEK", amountUnits: 100 * U };
    const view = await mountView(client);
    client.fail = true;
    type(view, "20");
    view.saveButton.click();
    await new Promise((r) => setTimeout(r, 0));

    check("C1 a refused save says nothing changed",
        /couldn't be saved\. Nothing has changed/.test(message(view)) &&
        one(view.element, "p3d-limits__message--bad") !== null, message(view));
    check("C2 and the screen still shows the server's last limit",
        one(view.element, "p3d-limits__resets").textContent === PERIOD_WORDS.WEEK.resets &&
        /of 100 USDT/.test(one(view.element, "p3d-limits__used").textContent));

    const broken = makeClient();
    broken.failLoad = true;
    const v2 = await mountView(broken);
    check("C3 a failed load shows no figures and offers to try again",
        /couldn't be loaded/.test(allText(v2.element)) &&
        !one(v2.element, "p3d-limits__used") &&
        /TRY AGAIN/.test(allText(v2.element)));

    broken.failLoad = false;
    walk(v2.element, (n) => { if (n.textContent === "TRY AGAIN") n.click(); });
    await new Promise((r) => setTimeout(r, 0));
    check("C4 and trying again loads", broken.sent.length === 2 &&
        !!v2.saveButton);

    let back = 0;
    const v3 = await mountView(makeClient(), { onBack: () => { back += 1; } });
    walk(v3.element, (n) => { if (n.textContent === "BACK TO WALLET") n.click(); });
    check("C5 BACK hands control back", back === 1);
}

// ============================================================
section("D. honest wording");
// ============================================================
{
    const view = await mountView(makeClient());
    const text = allText(view.element);
    check("D1 it explains the 24-hour rule before anything is set",
        /Lowering a limit works straight away/.test(text) &&
        /takes 24 hours/.test(text));
    // RE-BASELINED 2026-12-20 (FinalLimits copy): design
    // lead line first, real fixed 30-minute truth kept.
    check("D2 and says what the time check is",
        /A reminder of how long you've been playing, between matches/.test(text) &&
        /Every 30 min/.test(text));
    check("D3 no promise it cannot keep",
        !/guarantee|protects you|safe from|cannot lose/i.test(text));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
