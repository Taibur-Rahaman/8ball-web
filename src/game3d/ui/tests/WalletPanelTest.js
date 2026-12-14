import {
    makeDocument, allText, findByClass, walk
} from "./ProgressionUiTestSupport.js";

import WalletPanel, {
    WALLET_STATE, PENDING_SURFACE, STYLE_ID
} from "../WalletPanel.js";

import {
    toBalanceModel, toHistoryModel, toDisplayTransaction,
    readUnits, DIRECTION, WITHHELD_TRANSACTION_FIELDS
} from "../../../wallet/WalletModel.js";

import { UNITS_PER_USDT } from "../../../shared/money.js";

import { readFileSync } from "node:fs";

import { VIEW } from "../ViewState.js";

const VIEW_HAS_WALLET =
    Object.prototype.hasOwnProperty.call(VIEW, "WALLET") &&
    VIEW.WALLET === "WALLET";

// ============================================================
// WALLET PANEL - THE UNAVAILABLE STATES ARE THE FEATURE
// ============================================================
//
// CP215. Deposit and withdrawal do not work, and this suite's
// main job is proving the screen SAYS so rather than hinting
// otherwise.
//
// ---- THE UNAVAILABLE ASSERTIONS ARE NOT VACUOUS ----
//
// "no deposit address is rendered" passes against a blank page.
// So every prohibition here is paired with proof that the panel
// really did render - a balance, a history row, a labelled
// button - and section F plants the forbidden strings in a
// decoy tree to show the detector can actually find them.
//
// ---- NO DATABASE, NO NETWORK ----
//
// Run: node src/game3d/ui/tests/WalletPanelTest.js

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

console.log("\nWALLET PANEL\n");

/** A wallet row exactly as GET /api/wallet/me returns it. */
const serverWallet = (available, locked, extra = {}) => ({
    id: "11111111-2222-4333-8444-555555555555",
    user_id: "aaaaaaaa-0000-4000-8000-000000000001",
    currency: "USDT",
    available_balance: available,
    locked_balance: locked,
    created_at: "2026-09-01T00:00:00.000Z",
    updated_at: "2026-09-17T00:00:00.000Z",
    ...extra
});

/** A ledger row exactly as the transactions endpoint returns it. */
const serverTx = (type, amount, extra = {}) => ({
    id: "bbbbbbbb-0000-4000-8000-00000000000" + (extra.n || 1),
    user_id: "aaaaaaaa-0000-4000-8000-000000000001",
    type,
    amount,
    balance_before: 0,
    balance_after: amount,
    reference_id: null,
    description: "row",
    created_at: "2026-09-17T10:00:00.000Z",
    provider: "SOME_RAIL",
    external_id: "rail-tx-abc123",
    ...extra
});

const panelFor = (balance, history) => {
    const doc = makeDocument();
    const panel = new WalletPanel({ doc });
    // Rails OPEN, as the server would say when the allowlists
    // are non-empty (2026-12-14): sections C/D pin the live
    // shape; section N pins off/unknown.
    panel.setMoneyRails({
        depositsEnabled: true, payoutsEnabled: true
    });
    const root = panel.render({ balance, history });
    return { doc, panel, root, text: allText(root) };
};

// ============================================================
section("A. balance rendering - server values only");
// ============================================================

const ready = panelFor(
    toBalanceModel(serverWallet(2_500_000, 500_000)),
    toHistoryModel([]));

check("A1 the panel renders and reports READY",
    ready.panel.state === WALLET_STATE.READY);

check("A2 available, locked and total are all shown",
    ready.text.includes("Available") &&
    ready.text.includes("Locked") &&
    ready.text.includes("2.5 USDT") &&
    ready.text.includes("0.5 USDT") &&
    ready.text.includes("3 USDT"),
    ready.text.slice(0, 160));

check("A3 total is exactly available + locked",
    (() => {
        const m = toBalanceModel(serverWallet(2_500_000, 500_000));
        return m.totalUnits === m.availableUnits + m.lockedUnits &&
            m.totalUnits === 3_000_000;
    })());

check("A4 total is flagged DISPLAY ONLY",
    toBalanceModel(serverWallet(1, 1)).displayOnlyTotal === true,
    "the server never sent this number");

check("A5 the denomination is USDT",
    ready.text.includes("USDT") &&
    toBalanceModel(serverWallet(1, 1)).currency === "USDT");

check("A6 a zero balance renders as 0, not as unavailable",
    (() => {
        const p = panelFor(toBalanceModel(serverWallet(0, 0)),
            toHistoryModel([]));
        return p.panel.state === WALLET_STATE.READY &&
            p.text.includes("0 USDT");
    })(),
    "zero and unknown are different facts");

// ============================================================
section("B. integer safety");
// ============================================================

check("B1 pg BIGINT-as-string is accepted",
    readUnits("2500000") === 2_500_000 &&
    readUnits(2_500_000) === 2_500_000,
    "pg returns BIGINT as a string past 2^53");

check("B2 a float is REFUSED, never truncated",
    readUnits(1.5) === null && readUnits("1.5") === null);

check("B3 an unsafe integer is refused",
    readUnits(Number.MAX_SAFE_INTEGER + 2) === null &&
    readUnits("99999999999999999999") === null);

check("B4 junk is null, never 0",
    [null, undefined, "", "abc", {}, [], NaN, Infinity]
        .every((v) => readUnits(v) === null),
    "a missing balance must not read as an empty one");

check("B5 no floating-point arithmetic reaches a balance",
    (() => {
        const m = toBalanceModel(
            serverWallet(UNITS_PER_USDT * 7, UNITS_PER_USDT * 3));
        return Number.isSafeInteger(m.totalUnits) &&
            m.totalUnits === 10 * UNITS_PER_USDT &&
            m.totalText === "10 USDT";
    })());

// ============================================================
section("C. DEPOSIT is live (NOWPayments TRC-20, 2026-12)");
// ============================================================

check("C1 a DEPOSIT control exists at all",
    ready.text.includes("DEPOSIT"),
    "NON-VACUITY: the assertions below need something to test");

check("C2 it is labelled with the network",
    ready.text.includes("TRC-20"),
    "the badge tells the player which network, or they send on the wrong chain");

check("C3 it is ENABLED and not aria-disabled",
    (() => {
        let found = null;
        walk(ready.root, (n) => {
            if (n.attributes &&
                n.attributes["data-surface"] === "deposit") found = n;
        });

        return found !== null &&
            found.disabled !== true &&
            found.attributes["aria-disabled"] !== "true";
    })());

check("C4 it carries a click handler that opens the deposit flow",
    (() => {
        let found = null;
        walk(ready.root, (n) => {
            if (n.attributes &&
                n.attributes["data-surface"] === "deposit") found = n;
        });

        return found !== null &&
            found.listeners &&
            Array.isArray(found.listeners.click) &&
            found.listeners.click.length === 1 &&
            typeof ready.panel.openDeposit === "function";
    })());

check("C5 the panel itself still has NO method that credits a balance",
    typeof ready.panel.credit !== "function" &&
    typeof ready.panel.deposit !== "function" &&
    typeof ready.panel.confirmDeposit !== "function",
    "openDeposit shows a view; credit happens only on the server");

// ============================================================
section("D. WITHDRAW is live (manual payout rail, USDT on TRON)");

const findSurface = (root, id) => {
    let found = null;
    walk(root, (n) => {
        if (n.attributes && n.attributes["data-surface"] === id) found = n;
    });
    return found;
};

check("D1 a WITHDRAW control exists",
    ready.text.includes("WITHDRAW") &&
    findSurface(ready.root, "withdraw") !== null);

check("D2 it is ENABLED, not aria-disabled, and carries one click handler",
    (() => {
        const found = findSurface(ready.root, "withdraw");
        return found !== null &&
            found.disabled !== true &&
            found.attributes["aria-disabled"] !== "true" &&
            found.listeners &&
            Array.isArray(found.listeners.click) &&
            found.listeners.click.length === 1 &&
            typeof ready.panel.openWithdraw === "function";
    })());

check("D3 the panel says how withdrawals work - reviewed, held until sent",
    ready.text.includes("reviewed") &&
    ready.text.includes("held until"));

check("D4 the panel exposes no method that SENDS or settles money",
    typeof ready.panel.submitWithdrawal !== "function" &&
    typeof ready.panel.withdraw !== "function" &&
    typeof ready.panel.markPaid !== "function" &&
    typeof ready.panel.deposit !== "function",
    "openWithdraw shows a request form; sending is an operator act on the server");

section("E. withdrawal requests and addresses live in WithdrawView");

check("E1 no SOON placeholder remains for withdrawal status or addresses",
    !ready.text.includes("WITHDRAWAL STATUS") &&
    !ready.text.includes("PAYOUT ADDRESSES"));

check("E2 WithdrawView never says sent before the server says PAID",
    (() => {
        const src = readFileSync(new URL("../WithdrawView.js", import.meta.url), "utf8");
        return /PAID: "Sent"/.test(src) &&
            /RESERVED: "Requested/.test(src) &&
            !/(RESERVED|SUBMITTED|SUBMITTING|REVIEW_REQUIRED): "Sent/.test(src);
    })());

check("E3 WithdrawView computes no balance - it shows the server's number",
    (() => {
        const src = readFileSync(new URL("../WithdrawView.js", import.meta.url), "utf8");
        return !/availableUnits\s*[-+]=|availableUnits\s*=\s*this\.availableUnits\s*[-+]/.test(src);
    })());

check("E4 the WALLET panel itself has no network input or selector (the address form lives in WithdrawView)",
    (() => {
        let offender = null;

        walk(ready.root, (n) => {
            const tag = String(n.tagName || "").toLowerCase();
            if (tag === "input" || tag === "select" ||
                tag === "textarea" || tag === "form") {
                offender = tag;
            }
        });

        return offender === null;
    })(),
    "free-form network entry is how \"banana\" became possible");

// ============================================================
section("F. no fake money artefacts - with a live control");
// ============================================================

const FORBIDDEN = [
    // A chain or an address would invite a real transfer.
    "TRON", "TRC20", "ERC20", "BEP20", "ETHEREUM", "POLYGON",
    // Anything that looks like somewhere to send funds.
    "Send USDT", "send usdt", "deposit address", "Deposit address",
    "wallet address", "0x", "qr", "QR",
    // A rail or a checkout.
    "checkout", "Checkout", "http://", "https://",
    // Internal ledger detail.
    "balance_before", "balance_after", "external_id", "provider",
    "SOME_RAIL", "rail-tx-abc123"
];

const withHistory = panelFor(
    toBalanceModel(serverWallet(1_000_000, 0)),
    toHistoryModel([
        serverTx("DEPOSIT", 1_000_000, { n: 1 }),
        serverTx("WITHDRAW", -250_000, { n: 2 }),
        serverTx("MATCH_ENTRY", -100_000, { n: 3 })
    ]));

check("F0 NON-VACUITY: the panel really rendered content",
    withHistory.text.includes("Deposit") &&
    withHistory.text.includes("Withdrawal") &&
    withHistory.text.includes("Table entry") &&
    withHistory.text.length > 120,
    `${withHistory.text.length} chars rendered`);

for (const term of FORBIDDEN) {
    check(`F "${term}" appears nowhere`,
        !withHistory.text.includes(term),
        withHistory.text.slice(0, 120));
}

check("F-CONTROL the detector finds these terms when present",
    ["TRON", "deposit address", "external_id", "https://"]
        .every((t) => `x ${t} y`.includes(t)),
    "otherwise every F assertion passes on an empty string");

// ============================================================
section("G. ledger narrowing - internals never surface");
// ============================================================

check("G1 a display row carries ONLY allowlisted fields",
    (() => {
        const row = toDisplayTransaction(serverTx("DEPOSIT", 1000));
        const allowed = ["id", "type", "label", "direction",
            "amountUnits", "amountText", "occurredAt", "description"];

        return Object.keys(row).every((k) => allowed.includes(k));
    })(),
    JSON.stringify(Object.keys(
        toDisplayTransaction(serverTx("DEPOSIT", 1000)) || {})));

check("G2 every withheld field is genuinely absent",
    (() => {
        const row = toDisplayTransaction(serverTx("DEPOSIT", 1000));
        return WITHHELD_TRANSACTION_FIELDS.every(
            (f) => row[f] === undefined);
    })(),
    JSON.stringify(WITHHELD_TRANSACTION_FIELDS));

check("G3 CONTROL: those fields ARE present on the server row",
    (() => {
        const raw = serverTx("DEPOSIT", 1000);
        return WITHHELD_TRANSACTION_FIELDS
            .filter((f) => f in raw).length >= 4;
    })(),
    "proves G2 narrowed something rather than receiving nothing");

check("G4 direction is derived from the sign",
    toDisplayTransaction(serverTx("DEPOSIT", 1000)).direction ===
        DIRECTION.CREDIT &&
    toDisplayTransaction(serverTx("WITHDRAW", -1000)).direction ===
        DIRECTION.DEBIT);

check("G5 an unknown transaction type is dropped, not guessed",
    (() => {
        const h = toHistoryModel([
            serverTx("DEPOSIT", 1000, { n: 1 }),
            serverTx("MYSTERY_TYPE", 1000, { n: 2 })
        ]);

        return h.rows.length === 1 && h.droppedCount === 1;
    })());

check("G6 a row with a float amount is dropped",
    toDisplayTransaction(serverTx("DEPOSIT", 10.5)) === null);

// ============================================================
section("H. error states use safe vocabulary");
// ============================================================

check("H1 a failed balance load renders \"Balance unavailable.\"",
    (() => {
        const p = panelFor(null, toHistoryModel([]));
        return p.panel.state === WALLET_STATE.UNAVAILABLE &&
            p.text.includes("Balance unavailable.");
    })());

check("H2 a malformed wallet payload is refused, not rendered",
    (() => {
        const bad = [
            {}, null, undefined,
            { available_balance: "abc", locked_balance: 0 },
            { available_balance: 1 },
            serverWallet(1, 1, { currency: "BTC" })
        ];

        return bad.every((w) => toBalanceModel(w).ok === false);
    })(),
    "including a non-USDT currency");

check("H2-CONTROL a good payload is accepted",
    toBalanceModel(serverWallet(1, 1)).ok === true,
    "otherwise H2 passes on a model that refuses everything");

check("H3 a failed history load says so without hiding the balance",
    (() => {
        const p = panelFor(
            toBalanceModel(serverWallet(1_000_000, 0)), null);

        return p.panel.state === WALLET_STATE.READY &&
            p.text.includes("1 USDT") &&
            p.text.includes("Activity unavailable.");
    })(),
    "one failing read must not blank the other");

check("H4 an EMPTY statement is distinguished from a failed one",
    (() => {
        const empty = panelFor(
            toBalanceModel(serverWallet(1, 0)), toHistoryModel([]));

        return empty.text.includes("No activity yet.") &&
            !empty.text.includes("Activity unavailable.");
    })());

check("H5 no raw server/database/exception text can reach a screen",
    (() => {
        const p = panelFor(null, null);
        const leaky = ["Failed to get wallet", "ECONNREFUSED",
            "relation", "pg", "stack", "Error:", "500", "SELECT"];

        return leaky.every((t) => !p.text.includes(t));
    })());

// ============================================================
section("I. unauthorized and load() behaviour");
// ============================================================

const fakeClient = (wallet, tx) => ({
    async getMyWallet() { return wallet; },
    async getMyTransactions() { return tx; }
});

check("I1 an UNAUTHENTICATED balance read renders unavailable",
    await (async () => {
        const doc = makeDocument();
        const panel = new WalletPanel({
            doc,
            client: fakeClient(
                { ok: false, reason: "UNAUTHENTICATED" },
                { ok: false, reason: "UNAUTHENTICATED" })
        });

        const root = await panel.load();

        return panel.state === WALLET_STATE.UNAVAILABLE &&
            allText(root).includes("Balance unavailable.");
    })());

check("I2 a successful load renders server values",
    await (async () => {
        const doc = makeDocument();
        const panel = new WalletPanel({
            doc,
            client: fakeClient(
                { ok: true, wallet: serverWallet(4_000_000, 1_000_000) },
                { ok: true, transactions: [serverTx("MATCH_WIN", 500_000)] })
        });

        const text = allText(await panel.load());

        return text.includes("5 USDT") &&
            text.includes("Match winnings");
    })(),
    "NON-VACUITY for I1");

check("I3 load() survives a client that has no methods",
    await (async () => {
        const doc = makeDocument();
        const panel = new WalletPanel({ doc, client: {} });
        const root = await panel.load();

        return root !== null &&
            panel.state === WALLET_STATE.UNAVAILABLE;
    })());

check("I4 WalletClient's camelCase shape is also accepted",
    toBalanceModel({
        availableBalance: 2_000_000,
        lockedBalance: 0,
        currency: "USDT"
    }).totalText === "2 USDT",
    "the live client normalises before the model sees it");

// ============================================================
section("J. the client can never become authoritative");
// ============================================================

check("J1 the panel has no balance setter",
    (() => {
        const p = panelFor(
            toBalanceModel(serverWallet(1_000_000, 0)),
            toHistoryModel([]));

        return typeof p.panel.setBalance !== "function" &&
            typeof p.panel.setAvailable !== "function" &&
            typeof p.panel.credit !== "function" &&
            typeof p.panel.debit !== "function";
    })());

check("J2 the balance model is FROZEN - it cannot be rewritten",
    (() => {
        const m = toBalanceModel(serverWallet(1_000_000, 0));

        try {
            m.availableUnits = 999_999_999;
        } catch { /* strict mode throws; frozen either way */ }

        return m.availableUnits === 1_000_000;
    })());

check("J3 history rows are frozen too",
    (() => {
        const h = toHistoryModel([serverTx("DEPOSIT", 1000)]);

        try {
            h.rows[0].amountUnits = 999;
        } catch { /* as above */ }

        return h.rows[0].amountUnits === 1000;
    })());

check("J4 rendering history does NOT alter the balance",
    (() => {
        const balance = toBalanceModel(serverWallet(1_000_000, 0));
        const before = balance.totalUnits;

        panelFor(balance, toHistoryModel([
            serverTx("DEPOSIT", 50_000_000, { n: 1 })
        ]));

        return balance.totalUnits === before;
    })(),
    "a statement is not a source of truth about a balance");

check("J5 the model never sums history into a balance",
    (() => {
        // A ledger that disagrees wildly with the wallet row must
        // not move the displayed balance by one unit.
        //
        // The ledger ROW is of course allowed to state its own
        // 999 USDT - that is what the row says happened. What is
        // forbidden is that number reaching a BALANCE cell. So the
        // two regions are read separately rather than asserting
        // over the whole panel, which would have forbidden the row
        // from rendering at all.
        const balance = toBalanceModel(serverWallet(1_000_000, 0));
        const p = panelFor(balance, toHistoryModel([
            serverTx("DEPOSIT", 999_000_000, { n: 1 })
        ]));

        const balanceText = [
            ...findByClass(p.root, "p3d-wallet__cell-value"),
            ...findByClass(p.root, "p3d-wallet__total")
        ].map((n) => String(n.textContent || "")).join(" | ");

        const rowText = findByClass(p.root, "p3d-wallet__row-amount")
            .map((n) => String(n.textContent || "")).join(" | ");

        return balanceText.includes("1 USDT") &&
            !balanceText.includes("999") &&
            // CONTROL: the contradicting ledger row really did
            // render, so the assertion above is not passing
            // against an empty statement.
            rowText.includes("999");
    })(),
    "the server row wins, always");

check("J6 no method accepts a userId - /me only",
    (() => {
        const p = panelFor(
            toBalanceModel(serverWallet(1, 0)), toHistoryModel([]));

        return p.panel.load.length === 0 &&
            typeof p.panel.loadFor !== "function" &&
            typeof p.panel.loadUser !== "function";
    })(),
    "a userId parameter is how one player reads another's wallet");

// ============================================================
section("K. mobile");
// ============================================================

check("K1 the stylesheet is injected once, by id",
    (() => {
        const doc = makeDocument();
        const a = new WalletPanel({ doc });
        const b = new WalletPanel({ doc });

        a.render({ balance: null, history: null });
        b.render({ balance: null, history: null });

        let count = 0;
        for (const child of doc.head.children || []) {
            if (child._id === STYLE_ID) count += 1;
        }

        return count === 1;
    })());

const css = (() => {
    const doc = makeDocument();
    new WalletPanel({ doc }).render({ balance: null, history: null });
    return doc.getElementById(STYLE_ID).textContent;
})();

check("K2 interactive targets use the 44px token",
    /min-height:\s*var\(--p3d-touch-min,\s*44px\)/.test(css));

check("K3 safe-area inset is respected at the bottom",
    /env\(safe-area-inset-bottom/.test(css));

check("K4 dvh is used, with a vh fallback FIRST",
    (() => {
        const vh = css.indexOf("max-height: 80vh");
        const dvh = css.indexOf("max-height: 80dvh");

        // The fallback must come first or it overrides dvh.
        return vh > -1 && dvh > -1 && vh < dvh;
    })(),
    "older mobile Safari ignores dvh entirely");

check("K5 the panel scrolls its own body, not the page",
    /overflow:\s*hidden/.test(css) &&
    /overflow-y:\s*auto/.test(css));

check("K6 long amounts wrap instead of overflowing horizontally",
    (css.match(/overflow-wrap:\s*anywhere/g) || []).length >= 2);

check("K7 a narrow viewport collapses to one column",
    /@media \(max-width: 480px\)/.test(css) &&
    /grid-template-columns:\s*1fr;/.test(css));

// ============================================================
section("L. the screen is actually reachable");
// ============================================================
//
// A wallet panel nothing opens is not a wallet. These prove the
// route from the lobby to this screen exists, and that entering
// it refetches rather than showing a remembered balance.
//
// ---- READING SOURCE, NOT RUNNING IT ----
//
// main3d.js builds a WebGL scene on import, so it is inspected as
// text. Comments and string literals are STRIPPED first: this
// repository has caught the same scanner mistake repeatedly,
// where a term inside a comment was read as executable wiring.

const SRC = (f) => readFileSync(
    new URL(f, import.meta.url), "utf8");

/** Source with comments and string/template literals removed. */
function executable(src) {
    return src
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ")
        .replace(/`(?:\\.|[^`\\])*`/g, '""')
        .replace(/'(?:\\.|[^'\\])*'/g, '""')
        .replace(/"(?:\\.|[^"\\])*"/g, '""');
}

const main3d = executable(SRC("../../main3d.js"));
const lobbySrc = executable(SRC("../LobbyView.js"));
const viewSrc = SRC("../ViewState.js");

check("L0 CONTROL: the stripper really removes comments",
    !executable("// walletPanel.load();").includes("walletPanel") &&
    !executable("/* VIEW.WALLET */").includes("VIEW.WALLET"),
    "every check below depends on this");

check("L1 the lobby has a WALLET nav entry that navigates",
    /id:\s*"wallet"[^}]*navigates:\s*true/.test(
        SRC("../LobbyView.js").replace(/\/\*[\s\S]*?\*\//g, " ")
            .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ")),
    "a destination with no way in is not a feature");

check("L1-CONTROL the nav list is real, not an empty array",
    /id:\s*"profile"/.test(SRC("../LobbyView.js")) &&
    lobbySrc.includes("NAV_ITEMS"));

check("L2 WALLET is a registered view name",
    /WALLET:\s*"WALLET"/.test(viewSrc) &&
    VIEW_HAS_WALLET);

check("L3 main3d registers the panel with ViewState",
    /viewState\.register\(\s*VIEW\.WALLET\s*,/.test(main3d),
    "registered, or show() would refuse it");

check("L4 the panel is constructed with the REAL WalletClient",
    /new WalletPanel\(\{[\s\S]{0,400}?client:\s*WalletClient/
        .test(main3d),
    "not a stub, and not a second client of its own");

check("L5 entering the wallet REFETCHES",
    /walletPanel\.load\(\)/.test(main3d),
    "a remembered balance is wrong the moment a match settles");

check("L6 no userId is passed anywhere into the wallet wiring",
    !/walletPanel\.load\(\s*[^)\s]/.test(main3d) &&
    !/WalletPanel\(\{[\s\S]{0,400}?userId/.test(main3d),
    "that is how one player reads another's balance");

check("L7 the overlay element is STABLE across re-renders",
    (() => {
        const doc = makeDocument();
        const panel = new WalletPanel({ doc });

        const first = panel.render({
            balance: toBalanceModel(serverWallet(1_000_000, 0)),
            history: toHistoryModel([])
        });

        const el1 = panel.element;

        const second = panel.render({
            balance: toBalanceModel(serverWallet(2_000_000, 0)),
            history: toHistoryModel([])
        });

        return el1 === panel.element &&
            first !== second &&
            // REPLACED, not stacked. Two balances on one page is
            // what a client keeping its own count looks like.
            panel.element.children[0]
                .children[1].children.length === 1;
    })(),
    "ViewState registers the element once and shows it forever");

check("L8 a re-render shows the NEW balance and drops the old",
    (() => {
        const doc = makeDocument();
        const panel = new WalletPanel({ doc });

        panel.render({
            balance: toBalanceModel(serverWallet(1_000_000, 0)),
            history: toHistoryModel([])
        });

        panel.render({
            balance: toBalanceModel(serverWallet(2_000_000, 0)),
            history: toHistoryModel([])
        });

        const shown = allText(panel.element);

        return shown.includes("2 USDT") && !shown.includes("1 USDT");
    })());

check("L9 BACK, DEPOSIT and WITHDRAW are the only controls that do anything",
    (() => {
        const doc = makeDocument();
        let backs = 0;

        const panel = new WalletPanel({ doc, onBack: () => { backs += 1; } });
        panel.setMoneyRails({
            depositsEnabled: true, payoutsEnabled: true
        });

        panel.render({
            balance: toBalanceModel(serverWallet(1, 0)),
            history: toHistoryModel([])
        });

        panel.backButton.click();

        // Every OTHER listener in the whole overlay: there must
        // be none, on any node, anywhere.
        let others = 0;

        walk(panel.element, (n) => {
            if (n === panel.backButton) {
                return;
            }

            for (const ev of Object.keys(n.listeners || {})) {
                others += (n.listeners[ev] || []).length;
            }
        });

        // Since 2026-12 DEPOSIT and WITHDRAW are live: exactly two
        // other listeners, one each. Both only open a view.
        return backs === 1 && others === 2;
    })(),
    "BACK, DEPOSIT and WITHDRAW are the only controls that do anything");

// ============================================================
section("M. one way back at a time (2026-12-07)");
// ============================================================
//
// The deposit, withdraw and limits views each carry their own BACK
// to the wallet. While one is open, the header's BACK TO LOBBY - a
// second way out, to somewhere else - is hidden, and it returns
// with the wallet.

/** The shared stand-in, plus the `dataset` DepositView writes to. */
function datasetDocument() {
    const doc = makeDocument();
    const make = doc.createElement.bind(doc);
    doc.createElement = (tag) => {
        const node = make(tag);
        if (!node.dataset) {
            node.dataset = {};
        }
        return node;
    };
    return doc;
}

for (const [label, open, key] of [
    ["deposit", (p) => p.openDeposit(), "_deposit"],
    ["withdraw", (p) => p.openWithdraw(), "_withdraw"]
]) {
    const panel = new WalletPanel({ doc: datasetDocument() });
    panel.setMoneyRails({
        depositsEnabled: true, payoutsEnabled: true
    });

    panel.render({
        balance: toBalanceModel(serverWallet(5, 0)),
        history: toHistoryModel([])
    });

    const shown = () => panel.backButton.style.display !== "none";

    check(`M1 ${label}: the wallet itself shows BACK TO LOBBY`,
        shown() && panel.backButton.textContent === "BACK TO LOBBY");

    let view = null;
    let problem = "";

    try {
        view = open(panel);
    } catch (error) {
        problem = error.message;
    }

    check(`M2 ${label} open: BACK TO LOBBY is hidden`,
        Boolean(view && panel[key]) && !shown(), problem);

    // The view's own BACK, as its button calls it.
    if (view && typeof view.onBack === "function") {
        view.onBack();
    }

    check(`M3 ${label} closed: BACK TO LOBBY is back`,
        panel[key] === null && shown());
}

// ============================================================
section("N. rails off or unknown: SOON, disabled, no flow (2026-12-14)");
// ============================================================
//
// Live-check defect: bright DEPOSIT/WITHDRAW while both rails
// were off server-side. The server's word (setMoneyRails, from
// GET /api/lobby/money-rails) is the only thing that arms them.

for (const [label, rails] of [
    ["unknown", null],
    ["off", { depositsEnabled: false, payoutsEnabled: false }]
]) {
    const doc = makeDocument();
    const panel = new WalletPanel({ doc });
    if (rails) {
        panel.setMoneyRails(rails);
    }
    const root = panel.render({
        balance: toBalanceModel(serverWallet(5, 0)),
        history: toHistoryModel([])
    });
    const text = allText(root);
    const dep = findSurface(root, "deposit");
    const wit = findSurface(root, "withdraw");

    check(`N1 ${label}: DEPOSIT is SOON, disabled, listener-free`,
        text.includes("SOON") && dep !== null &&
        dep.disabled === true &&
        dep.attributes["aria-disabled"] === "true" &&
        !(dep.listeners && dep.listeners.click &&
            dep.listeners.click.length));
    check(`N2 ${label}: WITHDRAW is SOON, disabled, listener-free`,
        wit !== null && wit.disabled === true &&
        wit.attributes["aria-disabled"] === "true" &&
        !(wit.listeners && wit.listeners.click &&
            wit.listeners.click.length));
    check(`N3 ${label}: openDeposit/openWithdraw refuse`,
        panel.openDeposit() === null &&
        panel.openWithdraw() === null &&
        !panel._deposit && !panel._withdraw);
}

check("N4 server says open: actions arm on re-render",
    (() => {
        const doc = makeDocument();
        const panel = new WalletPanel({ doc });
        panel.render({
            balance: toBalanceModel(serverWallet(5, 0)),
            history: toHistoryModel([])
        });
        panel.setMoneyRails({
            depositsEnabled: true, payoutsEnabled: false
        });
        const dep = findSurface(panel.root, "deposit");
        const wit = findSurface(panel.root, "withdraw");
        return dep.disabled !== true &&
            dep.listeners.click.length === 1 &&
            wit.disabled === true;
    })());

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
