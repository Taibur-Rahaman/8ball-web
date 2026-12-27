// Step446A pin (Sir 21:21 items 1-5): Challenges select
// animates in place (no full-board rebuild), wallet + is a
// real centred deposit button, notification/deposit respond
// with honest SOON while money OFF. 1v1 small v, no 900.
import { readFileSync } from "node:fs";
import ChallengesBoard from "../ChallengesBoard.js";
import CurrencyHud from "../CurrencyHud.js";
import { makeDocument, walk }
    from "./ProgressionUiTestSupport.js";
let passed = 0, failed = 0;
const check = (n, c) => {
    if (c) { passed++; console.log(`  PASS  ${n}`); }
    else { failed++; console.log(`  FAIL  ${n}`); }
};
const read = (r) => readFileSync(new URL(r, import.meta.url), "utf8");
const chal = read("../ChallengesBoard.js");
const hudSrc = read("../CurrencyHud.js");
const exp = (m) => new Date(Date.now() + m * 60000).toISOString();
const row = (id, o = {}) => ({
    id, status: "OPEN", category: "DUEL", tier: "London",
    isPrivate: false, canJoin: true, creatorUsername: "Nadia_K",
    creatorRating: 1251, entryFeeUnits: 8000000, size: 2,
    slotsFilled: 1, expiresAt: exp(252), ...o
});
const fixedRows = [row("o1"),
    row("o2", { category: "BRACKET", size: 4 })];
const client = {
    async list() {
        return { ok: true, challenges: fixedRows };
    },
    async mine() { return { ok: true, challenges: [] }; }
};
const byClass = (root, token) => {
    const out = [];
    walk(root, (n) => {
        if (String(n.className || "").split(/\s+/).includes(token)) {
            out.push(n);
        }
    });
    return out;
};

{ // Board: deposit / bell / balance are separate real buttons
    const calls = [];
    const board = new ChallengesBoard({
        document: makeDocument(), challengeClient: client,
        onWallet: () => calls.push("wallet"),
        onDeposit: () => calls.push("deposit"),
        onNotifications: () => calls.push("notifications"),
        onNewChallenge: () => { calls.push("new"); return true; }
    });
    board.setBalances({ usdt: "12.40 USDT" });
    board.setMoneyRails(
        { depositsEnabled: false, payoutsEnabled: false });
    await board.refresh();
    check("deposit is its own button, SOON while money OFF",
        board.depositButton?.tagName === "BUTTON" &&
        board.depositButton.getAttribute("aria-label") ===
            "Deposit, coming soon");
    board.depositButton.click();
    board.notificationsButton.click();
    board.balanceButton.click();
    check("deposit/bell/balance route separately",
        calls.join() === "deposit,notifications,wallet",
        calls.join());
    check("balance text survives paint (amount span)",
        board.balanceAmount.textContent.includes("12.40"));

    // Filter select: flow/chip/surviving card nodes preserved
    const flowBefore = board.flowEl.children[0] || null;
    const cardBefore = board.openGrid.children[0];
    const duelChip = byClass(board.element, "sg")[0]
        .children.find((b) => b.textContent === "Duel");
    duelChip.click();
    check("filter select keeps chip node + paints .on in place",
        byClass(board.element, "sg")[0].children
            .includes(duelChip) &&
        duelChip.className.includes("on"));
    check("filter select keeps surviving card node (1v1 Duel)",
        board.openGrid.children[0] === cardBefore &&
        board.openGrid.children.length === 1);
    check("filter select does not rebuild flow",
        (board.flowEl.children[0] || null) === flowBefore);

    // Category select: summary sync only, grids untouched
    const gridChild = board.openGrid.children[0];
    board.categorySelect.value = "BRACKET";
    for (const fn of board.categorySelect.listeners.change || []) fn();
    check("category select syncs summary without rebuild",
        board.openGrid.children[0] === gridChild &&
        board.createSummary.textContent.length > 0 &&
        board.sizeSelect.style.display === "");

    // Tab select: pane class moves, nodes stay
    board.tab = "mine"; board._paintTabs();
    check("tab select moves .on in place",
        board.panes.mine.className === "pn on" &&
        board.panes.open.className === "pn");
    board.tab = "open"; board._paintTabs();

    // Quiet poll, unchanged payload: no rebuild (refresh flash)
    const cardPoll = board.openGrid.children[0];
    const poll = await board.refresh({ quiet: true });
    check("quiet poll unchanged keeps card nodes",
        poll.unchanged === true &&
        board.openGrid.children[0] === cardPoll);

    // NEW CHALLENGE routes after press animation window
    board.newChallengeButton.click();
    await new Promise((r) => setTimeout(r, 220));
    check("NEW CHALLENGE routes (animated press first)",
        calls.includes("new"), calls.join());
}

{ // Board without deposit route: falls back to wallet (SOON page)
    const calls = [];
    const board = new ChallengesBoard({
        document: makeDocument(), challengeClient: client,
        onWallet: () => calls.push("wallet")
    });
    board.depositButton.click();
    check("deposit fallback opens wallet, bell always present",
        calls.join() === "wallet" &&
        board.notificationsButton?.tagName === "BUTTON");
    board.notificationsButton.click();
    check("bell without route answers visibly, no crash",
        board.status.textContent.includes("Notifications"));
}

{ // CurrencyHud: deposit + separate, bell routes, SOON default
    const went = [];
    const hud = new CurrencyHud({
        document: makeDocument(), icons: {},
        onNavigate: (id) => went.push(id),
        onDeposit: () => went.push("deposit-sheet")
    });
    check("HUD deposit button SOON by default (fail-closed)",
        hud.depositButton?.tagName === "BUTTON" &&
        hud.depositButton.getAttribute("aria-label") ===
            "Deposit, coming soon");
    hud.depositButton.click();
    hud.mailButton.click();
    hud.usdtButton.click();
    check("HUD deposit/bell/balance route separately",
        went.join() === "deposit-sheet,notifications,wallet",
        went.join());
    hud.setMoneyRails(
        { depositsEnabled: false, payoutsEnabled: false });
    check("HUD rails OFF keeps Deposit SOON wording",
        hud.depositButton.getAttribute("aria-label") ===
            "Deposit, coming soon");

    const went2 = [];
    const hud2 = new CurrencyHud({
        document: makeDocument(), icons: {},
        onNavigate: (id) => went2.push(id)
    });
    hud2.depositButton.click();
    check("HUD deposit without sheet route opens wallet",
        went2.join() === "wallet", went2.join());
}

check("centred SVG plus, no ::after text glyph (board)",
    chal.includes(".p3d-chal__bal::after{content:none}") &&
    chal.includes("p3d-chal__deposit") &&
    chal.includes("place-items:center"));
check("HUD plus not the portrait-hidden px-ic span",
    hudSrc.includes("p3d-chud__deposit") &&
    hudSrc.includes('M12 5v14M5 12h14'));
check("in-place animation + reduced motion (both files)",
    chal.includes("p446-pane-in") &&
    chal.includes("prefers-reduced-motion:reduce") &&
    hudSrc.includes("prefers-reduced-motion:reduce"));
check("no full _render on category/filter select",
    !chal.includes('this._formTouched = true;\n' +
        '                this._render();') &&
    chal.includes("_renderOpenGrid({ animate: true,"));
check("money OFF never enabled in owned files",
    !/depositsEnabled:\s*true|payoutsEnabled:\s*true/
        .test(chal + hudSrc));
check("1v1 small v + no weight 900",
    chal.includes('"1v1 Duel"') &&
    !/font-weight:\s*900|font:\s*900/.test(chal + hudSrc));

console.log(`\nSTEP446A ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
