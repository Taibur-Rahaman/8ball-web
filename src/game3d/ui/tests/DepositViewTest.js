// ============================================================
// DEPOSIT VIEW - what the player is shown, and what is asked for
// ============================================================
//
// The deposit form is presentation over two server calls
// (createDeposit, getDeposit). These checks pin the parts a
// player acts on: the primary button names the amount it will
// open an address for, and the request carries exactly that
// amount - never a different one left over from an earlier entry.
//
// Node has no DOM; the double below is the shared progression
// stub plus the two things DepositView also touches (dataset and
// classList). Nothing about the view's logic is mocked.
//
// Run: node src/game3d/ui/tests/DepositViewTest.js

import DepositView, { depositSteps, STAGE_TEXT, STAGE_UNKNOWN_TEXT, limitText }
    from "../DepositView.js";
import { makeNode as baseNode, walk, findByClass, allText }
    from "./ProgressionUiTestSupport.js";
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

const usdt = (n) => Math.round(n * UNITS_PER_USDT);

function makeNode(tag) {
    const el = baseNode(tag);
    el.dataset = {};
    el.value = "";
    Object.defineProperty(el, "lastChild", {
        get: () => el.children[el.children.length - 1] || null
    });
    const classes = () => String(el.className || "").split(/\s+/).filter(Boolean);
    el.classList = {
        contains: (c) => classes().includes(c),
        add: (c) => { if (!classes().includes(c)) el.className = [...classes(), c].join(" "); },
        remove: (c) => { el.className = classes().filter((x) => x !== c).join(" "); },
        toggle: (c, on) => {
            const want = on === undefined ? !classes().includes(c) : Boolean(on);
            if (want) el.classList.add(c); else el.classList.remove(c);
            return want;
        }
    };
    return el;
}

function makeDocument() {
    const byId = new Map();
    return {
        head: makeNode("head"),
        documentElement: makeNode("html"),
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

function fire(node, type) {
    for (const fn of (node.listeners[type] || [])) fn({ target: node });
}

const first = (root, cls) => findByClass(root, cls)[0] || null;

/** Nodes carrying exactly this class token (findByClass matches substrings). */
function byToken(root, token) {
    const found = [];
    walk(root, (n) => {
        if (String(n.className || "").split(/\s+/).includes(token)) found.push(n);
    });
    return found;
}

function byTag(root, tag) {
    let found = null;
    walk(root, (n) => { if (!found && n.tagName === tag.toUpperCase()) found = n; });
    return found;
}

/** A client that records every createDeposit and never succeeds. */
function makeClient() {
    return {
        created: [],
        async createDeposit(units) {
            this.created.push(units);
            return { ok: false, reason: "DEPOSITS_UNAVAILABLE" };
        }
    };
}

function mountView(options = {}) {
    const client = options.client || makeClient();
    const view = new DepositView({
        doc: makeDocument(),
        client,
        setTimer: () => 1,
        clearTimer: () => {},
        ...options
    });
    view.mount(null);
    return { view, client };
}

const cta = (view) => first(view.element, "p3d-deposit__primary");
const input = (view) => byTag(view.element, "input");

console.log("\nDEPOSIT VIEW\n");

// ============================================================
section("A. the button names the amount");
// ============================================================
{
    const { view } = mountView();

    check("A1 the default form offers an address for 20 USDT (FinalDepositP)",
        cta(view).textContent === "GET ADDRESS FOR 20 USDT",
        cta(view).textContent);

    const short = mountView({ suggestedUnits: usdt(47) }).view;

    check("A2 coming from a venue 47 USDT short, it offers 47",
        cta(short).textContent === "GET ADDRESS FOR 47 USDT" &&
        input(short).value === "47",
        cta(short).textContent);

    const tiny = mountView({ suggestedUnits: usdt(2) }).view;

    check("A3 a shortfall under the minimum is raised to the minimum",
        cta(tiny).textContent === "GET ADDRESS FOR 10 USDT",
        cta(tiny).textContent);

    const chips = findByClass(view.element, "p3d-deposit__chip");
    chips.find((c) => c.dataset.v === "50").click();

    check("A4 a chip changes the button with it",
        cta(view).textContent === "GET ADDRESS FOR 50 USDT",
        cta(view).textContent);

    input(view).value = "12.5";
    fire(input(view), "input");

    check("A5 a typed amount is named exactly, decimals included",
        cta(view).textContent === "GET ADDRESS FOR 12.5 USDT",
        cta(view).textContent);

    input(view).value = "5";
    fire(input(view), "input");

    check("A6 under the minimum it names no amount",
        cta(view).textContent === "GET DEPOSIT ADDRESS",
        cta(view).textContent);

    input(view).value = "abc";
    fire(input(view), "input");

    check("A7 nor for something that is not a number",
        cta(view).textContent === "GET DEPOSIT ADDRESS",
        cta(view).textContent);
}

// ============================================================
section("B. the request is the amount on the button");
// ============================================================
{
    const { view, client } = mountView();

    input(view).value = "33.25";
    fire(input(view), "input");

    const label = cta(view).textContent;
    await view.open(cta(view));

    check("B1 the button said 33.25 and the server was asked for 33.25",
        label === "GET ADDRESS FOR 33.25 USDT" &&
        client.created.length === 1 &&
        client.created[0] === usdt(33.25),
        `${label} / ${client.created}`);

    // The old form ignored a non-number and kept the LAST good
    // amount, so this asked for 33.25 while the box said "abc".
    input(view).value = "abc";
    fire(input(view), "input");
    await view.open(cta(view));

    check("B2 a box that holds no number asks for nothing",
        client.created.length === 1,
        String(client.created));

    check("B3 it says what is needed instead",
        first(view.element, "p3d-deposit__error").textContent ===
            "Enter at least 10 USDT.");

    check("B4 and the re-drawn box is empty, not 'NaN'",
        input(view).value === "" &&
        cta(view).textContent === "GET DEPOSIT ADDRESS",
        JSON.stringify(input(view).value));

    input(view).value = "9.99";
    fire(input(view), "input");
    await view.open(cta(view));

    check("B5 under the minimum asks for nothing either",
        client.created.length === 1 &&
        input(view).value === "9.99",
        String(client.created));
}

// ============================================================
section("C. the tracker shows the server's stage, and only that");
// ============================================================
{
    const states = (stage) => depositSteps(stage)
        .map((s) => `${s.id}:${s.state}`).join(" ");

    check("C1 each stage draws its steps",
        states("OPENING") === "ADDRESS:current SEEN:todo CREDITED:todo" &&
        states("AWAITING_PAYMENT") === "ADDRESS:done SEEN:current CREDITED:todo" &&
        states("SEEN") === "ADDRESS:done SEEN:done CREDITED:current" &&
        states("CONFIRMED") === "ADDRESS:done SEEN:done CREDITED:done" &&
        states("EXPIRED") === "ADDRESS:done END:stopped" &&
        states("CANCELLED") === "ADDRESS:done END:stopped",
        ["OPENING", "AWAITING_PAYMENT", "SEEN", "CONFIRMED", "EXPIRED", "CANCELLED"]
            .map(states).join(" / "));

    check("C2 'Credited' is done at CONFIRMED and at no other stage",
        ["OPENING", "AWAITING_PAYMENT", "SEEN", "EXPIRED", "CANCELLED", "PAID", "", null]
            .every((stage) => !depositSteps(stage)
                .some((s) => s.id === "CREDITED" && s.state === "done")) &&
        depositSteps("CONFIRMED").some((s) => s.id === "CREDITED" && s.state === "done"));

    check("C3 a stage it does not know draws no steps at all",
        depositSteps("FINISHED").length === 0 && depositSteps(undefined).length === 0);

    // ---- the real view, through a deposit and its polls ----
    const scheduled = [];
    const credited = [];
    const answers = [];
    const client = {
        async createDeposit(units) {
            return { ok: true, deposit: {
                intentId: "i-1", reference: "DEP-7F3K", amount: units,
                expiresAt: "2026-12-06T13:00:00.000Z",
                payAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
                payAmount: "25.0", payCurrency: "usdttrc20", network: "USDT_TRON"
            } };
        },
        async getDeposit() { return answers.shift(); }
    };
    const { view } = mountView({
        client,
        onCredited: () => credited.push(1),
        setTimer: (fn) => { scheduled.push(fn); return scheduled.length; },
        clearTimer: () => {}
    });

    await view.open(cta(view));

    const steps = () => byToken(view.element, "p3d-deposit__step")
        .map((n) => `${n.getAttribute("data-step")}:${n.className.split("--")[1]}`).join(" ");
    const sentence = () => first(view.element, "p3d-deposit__stage").lastChild.textContent;
    const text = () => {
        const parts = [];
        walk(view.element, (n) => { if (n.textContent) parts.push(n.textContent); });
        return parts.join(" | ");
    };

    check("C4 an opened address shows: ready, waiting for the transfer, not credited",
        steps() === "ADDRESS:done SEEN:current CREDITED:todo" &&
        sentence() === STAGE_TEXT.AWAITING_PAYMENT, `${steps()} / ${sentence()}`);

    check("C5 the step in progress is marked for assistive tech",
        byToken(view.element, "p3d-deposit__step")
            .filter((n) => n.getAttribute("aria-current") === "step").length === 1);

    check("C6 'Send exactly' shows the provider's figure once, with one USDT",
        first(view.element, "p3d-wallet__total").textContent === "25.0 USDT");

    check("C7 no explorer link, no transaction hash and no confirmation count it was never given",
        !/tronscan|https?:|tx hash|\d+\s*\/\s*\d+/i.test(text()), text().slice(0, 200));

    answers.push({ ok: false, reason: "NETWORK" });
    await view.poll();

    check("C8 a failed poll moves nothing and keeps asking",
        steps() === "ADDRESS:done SEEN:current CREDITED:todo" &&
        scheduled.length === 2, `${steps()} / scheduled ${scheduled.length}`);

    answers.push({ ok: true, deposit: { stage: "SOMETHING_NEW" } });
    await view.poll();

    check("C9 a stage it does not know is never printed: it says it is checking",
        sentence() === STAGE_UNKNOWN_TEXT && steps() === "" &&
        !/SOMETHING_NEW/.test(text()), sentence());

    answers.push({ ok: true, deposit: { stage: "SEEN" } });
    await view.poll();

    check("C10 SEEN: the transfer is seen, credit is still in progress",
        steps() === "ADDRESS:done SEEN:done CREDITED:current" &&
        sentence() === STAGE_TEXT.SEEN && credited.length === 0, steps());

    const before = scheduled.length;
    answers.push({ ok: true, deposit: { stage: "CONFIRMED" } });
    await view.poll();

    check("C11 CONFIRMED: every step done, the wallet told once, polling stops",
        steps() === "ADDRESS:done SEEN:done CREDITED:done" &&
        sentence() === STAGE_TEXT.CONFIRMED && credited.length === 1 &&
        scheduled.length === before, `${steps()} / ${credited.length}`);

    const lapsed = mountView({
        client: { ...client, async getDeposit() { return { ok: true, deposit: { stage: "EXPIRED" } }; } },
        setTimer: (fn) => { scheduled.push(fn); return scheduled.length; },
        clearTimer: () => {}
    }).view;
    await lapsed.open(cta(lapsed));
    const lapsedBefore = scheduled.length;
    await lapsed.poll();
    const lapsedSteps = byToken(lapsed.element, "p3d-deposit__step")
        .map((n) => n.className.split("--")[1]).join(" ");

    check("C12 EXPIRED stops the list and the polling, and claims nothing was credited",
        lapsedSteps === "done stopped" && scheduled.length === lapsedBefore &&
        !byToken(lapsed.element, "p3d-deposit__step")
            .some((n) => /Credited/.test(allText(n))), lapsedSteps);

    const plain = mountView({
        client: { ...client, async createDeposit(units) {
            const r = await client.createDeposit(units);
            return { ok: true, deposit: { ...r.deposit, payAmount: null } };
        } }
    }).view;
    await plain.open(cta(plain));

    check("C13 without the provider's figure it shows the deposit's own amount, once",
        first(plain.element, "p3d-wallet__total").textContent === "20 USDT",
        first(plain.element, "p3d-wallet__total").textContent);
}

// ============================================================
section("D. the player's own deposit limit");
// ============================================================
{
    const fig = (over) => ({ period: "DAY", limitUnits: usdt(50), usedUnits: usdt(48),
        remainingUnits: usdt(2), resetsAt: "2026-12-07T00:00:00.000Z", ...over });

    check("D1 over the limit: what is left today, and when it resets - the server's figures",
        limitText(fig()) === "That would go over your deposit limit: you can deposit " +
            "up to 2 USDT more today. It resets at 00:00 UTC.", limitText(fig()));
    check("D2 nothing left: the limit itself",
        limitText(fig({ usedUnits: usdt(50), remainingUnits: 0, period: "WEEK" })) ===
            "You've reached your deposit limit this week (50 USDT). It resets on Monday at 00:00 UTC.");
    check("D3 figures not in the documented shape: no figure at all",
        limitText({ period: "DAY", limitUnits: "50", usedUnits: 1, remainingUnits: 1 }) ===
            "That would go over your deposit limit." &&
        limitText(null) === "That would go over your deposit limit.");

    const refusing = {
        async createDeposit() {
            return { ok: false, reason: "DEPOSIT_LIMIT_REACHED", status: 409,
                body: { success: false, error: "DEPOSIT_LIMIT_REACHED", limit: fig({ period: "MONTH" }) } };
        }
    };
    const { view } = mountView({ client: refusing });
    input(view).value = "30";
    fire(input(view), "input");
    await view.open(cta(view));

    check("D4 a refused deposit stays on the form with the reason in figures",
        first(view.element, "p3d-deposit__error").textContent ===
            "That would go over your deposit limit: you can deposit up to 2 USDT " +
            "more this month. It resets on the 1st at 00:00 UTC.",
        first(view.element, "p3d-deposit__error").textContent);
    check("D5 and keeps what the player typed, so they can lower it",
        input(view).value === "30" && cta(view).textContent === "GET ADDRESS FOR 30 USDT");
}

// ============================================================
section("E. the QR loads lazily and never gates the address (Step 273)");
// ============================================================
{
    const ADDRESS = "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE";
    const client = {
        async createDeposit(units) {
            return { ok: true, deposit: {
                intentId: "i-qr", reference: "DEP-QR", amount: units,
                expiresAt: "2026-12-06T13:00:00.000Z",
                payAddress: ADDRESS, payAmount: "25.0",
                payCurrency: "usdttrc20", network: "USDT_TRON"
            } };
        },
        async getDeposit() { return { ok: false, reason: "NETWORK" }; }
    };
    const addrText = (view) =>
        first(view.element, "p3d-deposit__addr")?.textContent;
    const hasCopy = (view) => {
        let found = false;
        walk(view.element, (n) => {
            if (n.textContent === "Copy address") found = true;
        });
        return found;
    };

    // A QR chunk that never arrives must not hold the address:
    // open() resolves and the address + copy are already live.
    const hanging = mountView({
        client, qrLoader: () => new Promise(() => {})
    }).view;
    await hanging.open(cta(hanging));
    check("E1 address and copy show while the QR chunk is still loading",
        addrText(hanging) === ADDRESS && hasCopy(hanging),
        String(addrText(hanging)));

    // A failed chunk load says so honestly, keeps the address,
    // and is not cached: the next render retries and paints.
    let loads = 0;
    const painted = [];
    const flaky = mountView({
        client,
        qrLoader: async () => {
            loads += 1;
            if (loads === 1) throw new Error("chunk failed");
            return { toCanvas: async (canvas, address, opts) => {
                painted.push([address, opts]);
            } };
        }
    }).view;
    await flaky.open(cta(flaky));
    await flaky._qrPaint;
    check("E2 a failed QR load shows 'QR unavailable', address intact",
        allText(first(flaky.element, "p3d-deposit__qr")) ===
            "QR unavailable" &&
        addrText(flaky) === ADDRESS && hasCopy(flaky),
        allText(first(flaky.element, "p3d-deposit__qr")));

    await flaky.renderAddress();
    await flaky._qrPaint;
    check("E3 the failure was not cached: next render retries and paints",
        loads === 2 && painted.length === 1 &&
        painted[0][0] === ADDRESS &&
        painted[0][1].width === 200 && painted[0][1].margin === 1,
        `${loads} loads / ${JSON.stringify(painted)}`);

    await flaky.renderAddress();
    await flaky._qrPaint;
    check("E4 a loaded QR renderer is cached, not re-fetched",
        loads === 2 && painted.length === 2,
        `${loads} loads / ${painted.length} paints`);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
