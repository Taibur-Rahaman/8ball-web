// Step454D cycle22 batch D shop/money pin.
// Carried Step452D checks 1-90 unchanged; 91+ are
// cycle21: WalletClient dropped bonus_balance (live
// wallet Bonus always 0.00) + knockout join judged
// entry on cash alone though server locks bonus-first
// from cash+bonus. Cash/bonus stay separate labelled.
// Carried Step450D checks 1-79 unchanged; 80+ are
// cycle19: wallet open deposit/withdraw/limits form
// rebuilt when the rails word flips (no live form
// surviving a closed rail).
// Carried Step449D checks 1-73 unchanged; 74+ are
// cycle18: shop skins stale-Confirm disarm + _buyBoard
// spend guard, seasons duplicate-frame grouping.
// Carried Step447D checks 1-68 unchanged; 69+ are
// cycle17: knockout join/detail fail-closed on
// unknown rails + free JOIN label.
// Carried Step442D checks 1-48 unchanged; 49+ are
// cycle14: re-render focus retention (cue/skin/avatar/
// badge/rewards/knockout/affiliate), duplicate cue-card
// tab stop, locked-badge how-to, copy feedback visible.
// Wallet cash/bonus Deposit Withdraw Limits Cues (tap
// top preview) Skins (tap preview) Badges Avatars
// Affiliate Spin Rewards Knockouts 4/8/16 + detail/join.
// Money OFF hard: allowlists empty, bonus
// non-withdrawable, no fake prices/counters/odds.
// Carried Step435D: bracket detail paid JOIN SOON.
// Step436D fix: the four modal money sheets (CueBuy,
// WithdrawConfirm, Limits break, KnockoutJoin) claimed
// aria-modal (join: no dialog semantics at all) but
// focus never entered, Tab escaped to the page behind,
// Escape did nothing, focus never returned. Now: safe
// button focused, Tab trapped, Escape = cancel, focus
// returns to opener; join card role/aria-modal/label.
// Run: node src/game3d/ui/tests/Step452DTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const shop = read("../ShopView.js");
const cue = read("../CueShop.js");
const wallet = read("../WalletPanel.js");
const affiliate = read("../AffiliateView.js");
const rewards = read("../RewardsView.js");
const spin = read("../MissingPages223Lazy.js");
const typo = read("../arenaTypography.js");
const deposit = read("../DepositView.js");
const withdraw = read("../WithdrawView.js");
const limits = read("../LimitsView.js");
const lobby = read("../TournamentLobbyView.js");
const detail = read("../TournamentDetailView.js");
const join = read("../TournamentJoinDialog.js");
const main = read("../../main3d.js");
const badges = read("../badges.js");
const seasons = read("../SeasonsView.js");
const spinShared = read("../missingPages223Shared.js");
const depositsCfg = read("../../../../server/config/deposits.js");
const payoutCfg = read("../../../../server/payments/PayoutProviderContract.js");
const walletClient = read("../../../network/WalletClient.js");
const tourneySvc = read("../../../../server/services/TournamentService.js");

console.log("\nSTEP454D (carried 452D 1-90)\n");
check("1 deposit allowlist empty",
    depositsCfg.includes("SUPPORTED_DEPOSIT_NETWORKS = Object.freeze([])"));
check("2 payout allowlist empty",
    payoutCfg.includes("SUPPORTED_PAYOUT_NETWORKS = Object.freeze([])"));
check("3 spin SOON, no odds printed",
    spin.includes("live: false") &&
    spin.includes('spinLabel: "SPIN · SOON"') &&
    spin.includes("oddsPrinted: false"));
check("4 spin/hourly/winbox disabled",
    (spin.match(/Btn\.disabled = true/g) || []).length >= 3);
check("5 rewards spin+hourly SOON disabled",
    rewards.includes('"Daily spin"') && rewards.includes("btn.disabled = true"));
check("6 affiliate rewards-not-live",
    /not live yet/i.test(affiliate));
check("7 bonus cannot withdraw",
    /cannot withdraw/i.test(wallet) && /can never be/i.test(wallet));
check("8 buy-soon + price-not-set",
    /BUY · SOON|BUY.SOON/.test(cue + shop) &&
    /Not set yet|not set yet/.test(cue + shop + wallet));
check("9 tabular straight numbers",
    typo.includes("tabular-nums") &&
    typo.includes('font-style:normal!important'));
const scope = shop + cue + wallet + affiliate + rewards +
    spin + lobby + detail + join;
check("10 no font-weight 900 in scope",
    !/font-weight:\s*900|fontWeight:\s*900/.test(scope));
check("11 cue + skin tap preview wiring",
    /PREVIEW/.test(cue + shop) && /preview/i.test(shop));
check("12 deposit design-only",
    deposit.includes("Design only. Real deposits are off"));
check("13 withdraw design-only + cannot confirm",
    withdraw.includes("Design only. Real payouts are off") &&
    withdraw.includes("cannot be confirmed"));
check("14 limits present, no 900 money views",
    limits.length > 500 &&
    !/font-weight:\s*900/.test(deposit + withdraw + limits));
check("15 knockout sizes 4/8/16 + lobby JOIN SOON",
    lobby.includes("const sizes = [4, 8, 16]") &&
    lobby.includes("joinSoon") &&
    /JOIN · \$\{formatUsdt\(/.test(lobby) &&
    lobby.includes('" · SOON"'));
check("16 join winner = winnerGetsUnits first",
    join.includes("t.winnerGetsUnits") &&
    join.indexOf("t.winnerGetsUnits") <
        join.indexOf("t.prizePoolUnits"));
check("17 join confirm SOON disabled money-off",
    join.includes("get entrySoon()") &&
    join.includes('"JOIN · SOON"') &&
    join.includes("this.submitting || this.entrySoon"));
// Step436D fix: detail JOIN gated like lobby/dialog
// Step449D re-baseline: gate is fail-closed === true
// (unknown rails OFF), superseding !== true form.
check("18 detail entrySoon gate (paid + deposits off)",
    detail.includes("get entrySoon()") &&
    detail.includes("this.tournament.entryFeeUnits") &&
    detail.includes("this.moneyRails.depositsEnabled === true"));
check("19 detail JOIN SOON label + disabled + click guard",
    detail.includes('"JOIN KNOCKOUT \\u00b7 SOON"') &&
    detail.includes("join.disabled = this.entrySoon") &&
    detail.includes("if (this.entrySoon) return;"));
check("20 detail no-entry copy + muted soon class",
    detail.includes("no entry can be taken") &&
    detail.includes("p3d-tdet__join--soon"));
check("21 detail setMoneyRails repaints join",
    /setMoneyRails\(rails\)[\s\S]{0,1000}this\._render(?:Preserving)?\(\)/.test(detail));
check("22 main3d feeds rails to detail + join dialog",
    main.includes("tournamentDetailView") &&
    main.includes(".setMoneyRails?.(result)") &&
    main.includes("tournamentJoinDialog.setMoneyRails"));
check("23 shop/rewards buys disabled while rails off",
    shop.includes("buy.disabled = this.busy || !railsOpen") &&
    rewards.includes("!design.owned && !this.purchasesEnabled"));


// Step436D modal focus/Escape
check("24 cuebuy aria-modal + Escape=cancel + trap",
    cue.includes('sheet.setAttribute("aria-modal", "true")') &&
    cue.includes("Step436D: Escape = CANCEL") &&
    cue.includes("_cueSheetReturnLabel"));
check("25 cuebuy safe CANCEL focused + focus return",
    cue.includes("Safe button first: CANCEL, never BUY") &&
    cue.includes("cancel.focus()") &&
    cue.includes("sheet just closed - return focus"));
check("26 withdraw sheet Escape=Go back + trap + return",
    withdraw.includes("Escape = Go back") &&
    withdraw.includes("closeSheet") &&
    withdraw.includes("back.focus()"));
check("27 limits break Escape=Not now + trap + return",
    limits.includes("Escape = Not now") &&
    limits.includes("closeSheet") &&
    limits.includes("back.focus()"));
check("28 join dialog semantics",
    join.includes('this.card.setAttribute("role", "dialog")') &&
    join.includes('this.card.setAttribute("aria-modal", "true")') &&
    join.includes('"Join this knockout?"'));
check("29 join Escape=NOT NOW + Tab trap",
    join.includes("Escape = NOT NOW (never JOIN)") &&
    join.includes("this.handleKeydown(event)"));
check("30 join safe focus + preserve across re-render",
    join.includes('_pendingFocusAction = "cancel"') &&
    join.includes("_focusDialogAction()") &&
    join.includes('"data-action"'));
check("31 join focus returns / no hidden focus",
    join.includes("focus returns to the opener") &&
    join.includes("do not leave focus"));

// Step440D: badge milestone numbers were SVG
// font-weight 900 system-ui (pin 10 missed badges.js
// and the attribute form); limits remove was one tap
// to server; Every-30 button had no handler.
check("32 badge milestone straight 800, no 900/system-ui",
    badges.includes("font-weight=\"800\"") &&
    badges.includes("Barlow Condensed") &&
    !/font-weight="900"/.test(badges));
check("33 no SVG 900 in D scope incl badges/seasons",
    !/font-weight="900"|font-weight:\s*900/.test(
        scope + badges + seasons + deposit +
        withdraw + limits));
check("34 seasons pass SOON, no buy button",
    /Season Pass · SOON/.test(seasons) &&
    !/BUY/.test(seasons));
check("35 limits remove opens confirm, not submit",
    limits.includes("_openRemoveSheet(limit)") &&
    !limits.includes(
        'remove.addEventListener("click", () => this.submit(null))'));
check("36 remove sheet safe focus/trap/Escape=keep",
    limits.includes('"Keep my limit"') &&
    limits.includes('"Remove my limit"') &&
    limits.includes("limit-remove-confirm") &&
    /_openRemoveSheet[\s\S]{0,4000}back\.focus\(\)/.test(limits));
check("37 every-30 time check tap answers",
    limits.includes("Time check is on: a "));

// Step442D cycle13: tap targets + seasons italic numbers.
check("38 limits remove link 44px tap target",
    /\.p3d-limits__link \{[^}]*min-height:44px/.test(limits));
check("39 skins USE 40px tap target",
    shop.includes(".pn > .gd2 .b.s { min-height:40px"));
check("40 spin Fair play 40px tap target",
    /\.mp-odds-link\{[^}]*min-height:40px/.test(spinShared));
check("41 seasons numbers straight (id/ends/XP/reward)",
    (seasons.match(/p3d-seasons__straight/g) || []).length >= 5 &&
    seasons.includes(
        ".p3d-seasons .p3d-seasons__straight{font:800 var(--z,1.8em)/1"));
check("42 seasons tier pill 11px floor",
    seasons.includes(".p3d-seasons .tg{font-size:max(11px,1.05em)"));


// Step442D cycle13: knockout L tabs occluded by featured
// card box; frame gradient dup ids; ball-8 system-ui;
// landscape tiny text (limits/deposit/seasons pass).
const frames = read("../frames.js");
const avatars = read("../avatars.js");
const protoPage = read("../protoPage.js");
check("43 knockout tabs above featured card (L hit-test)",
    lobby.includes(".px.b328-ko .b328-ko__tabs,.px.b328-ko .b328-ko__intro{position:relative;z-index:3}"));
check("44 frame gradient ids unique per instance",
    frames.includes("frameSeq += 1") &&
    frames.includes("fr-${tier.name.toLowerCase()}-${frameSeq}"));
check("45 ball-8 Barlow Condensed straight, no system-ui",
    !/system-ui/.test(badges.replace(/never 900\/system-ui/,"")) &&
    !/system-ui/.test(avatars) &&
    protoPage.includes('font-style="normal" font-size="7.5"'));
check("46 limits unit/link/primary text floors",
    limits.includes(".px .p3d-limits__link") &&
    limits.includes("font-size:15px; text-decoration:underline") &&
    limits.includes(".p3d-limits__unit { font-weight:700; font-size:15px;"));
check("47 seasons pass floor + done-tier contrast",
    seasons.includes(".p3d-seasons .p3d-seasons__pass{font-size:max(11px,1.15em)}") &&
    seasons.includes(".px.p3d-seasons .tier.done .no{background:#3d6310}"));
check("48 deposit net-name floor",
    deposit.includes(".p3d-deposit__net-name { font-weight:800; font-size:15px;"));

// Step443D cycle14: focus fell to <body> after every
// re-render tap (cue preview/USE, skin preview/USE,
// avatar choose, rewards CLAIM, knockout tab click,
// affiliate Copy); affiliate copy message rendered
// below the fold with no live region; cue card was a
// duplicate nested role=button tab stop; locked badges
// were disabled so how-to-earn was unreachable.
check("49 cue render focus retention + preview fallback",
    cue.includes("Step443D: generic focus retention") &&
    cue.includes("focusLabel") &&
    cue.includes("hadFocus"));
check("50 cue card not nested role=button tab stop",
    !cue.includes('card.setAttribute("role", "button")') &&
    !cue.includes('card.setAttribute("tabindex", "0")') &&
    cue.includes("Preview ${skin.name}"));
check("51 shop pane focus capture/restore wired x3",
    (shop.match(/_capturePaneFocus\(pane\)/g) || []).length >= 3 &&
    (shop.match(/_restorePaneFocus\(pane, focusLabel\)/g) || []).length >= 3);
check("52 skin tile role=group (nested USE valid)",
    shop.includes('card.setAttribute("role", "group")'));
check("53 locked badge tappable how-to-earn",
    shop.includes("card.disabled = this.busy;") &&
    shop.includes("Earn this badge by playing."));
check("54 affiliate copy focus return + visible status",
    affiliate.includes("_copyLink(sourceClass") &&
    affiliate.includes('msg.setAttribute?.("role", "status")') &&
    affiliate.includes("p3d-affiliate__copy-link"));
check("55 knockout tab/arrow/peek click refocus",
    lobby.includes("select(size, true)") &&
    lobby.includes("Step443D: refocus the rebuilt arrow") &&
    lobby.includes("b328-ko__peek"));
check("56 rewards render focus retention + status",
    rewards.includes("_renderInner()") &&
    rewards.includes('message.setAttribute?.("role", "status")'));

// Step444D cycle15: knockout close clipped off-frame at
// narrow/short sizes; Limits re-render dropped focus and
// Number() accepted 1e5/0x10 caps; affiliate clipboard
// refusal was silent; badge featured had no toggle state;
// design deposit/withdraw inputs lacked inputmode/label.
check("57 knockout header narrow/short close in frame",
    lobby.includes("@media (max-width:380px)") &&
    lobby.includes("Step444D cycle15: narrow portrait") &&
    lobby.includes("max-width:840px"));
check("58 limits strict decimal amount (no 1e5/0x10)",
    limits.includes(String.raw`/^\d+(\.\d{1,6})?$/`) &&
    limits.includes("Step444D: plain decimal only"));
check("59 limits render focus capture/restore",
    limits.includes("_captureFocus()") &&
    limits.includes("_restoreFocus(focusKey)") &&
    limits.includes("this.messageEl = messageEl"));
check("60 affiliate clipboard refusal shows link",
    affiliate.includes("copyAttempted") &&
    affiliate.includes("Couldn't copy automatically"));
check("61 owned badge aria-pressed toggle",
    shop.includes('card.setAttribute("aria-pressed"') &&
    shop.includes("String(isFeatured)"));
check("62 design money inputs inputmode + address label",
    deposit.includes('amountInput.inputMode = "decimal"') &&
    withdraw.includes('amtInput.inputMode = "decimal"') &&
    withdraw.includes('"Your wallet address"'));
check("63 money OFF still hard (join/buy/spin SOON)",
    lobby.includes("joinSoon") &&
    join.includes("entrySoon") &&
    spin.includes("live: false"));


check("64 seasons frame focus capture/restore wired",
    seasons.includes("_captureFrameFocus()") &&
    seasons.includes("_restoreFrameFocus(focusLabel)") &&
    seasons.includes("Step447D cycle16"));
check("65 seasons equip/remove label swap restore",
    seasons.includes('label.startsWith("Equip ")') &&
    seasons.includes("from your avatar") &&
    seasons.includes("_pendingFocusLabel"));
check("66 seasons busy-disabled keeps pending focus",
    seasons.includes("Busy render: button exists but disabled") &&
    seasons.includes("target && !target.disabled"));
check("67 seasons frame-gone lands on status, not body",
    seasons.includes('this.statusEl.setAttribute?.("tabindex", "-1")') &&
    seasons.includes("never silently on <body>"));
check("68 money OFF still hard (allowlists/spin/buy SOON)",
    depositsCfg.includes("SUPPORTED_DEPOSIT_NETWORKS = Object.freeze([])") &&
    payoutCfg.includes("SUPPORTED_PAYOUT_NETWORKS = Object.freeze([])") &&
    spin.includes("live: false") &&
    shop.includes("buy.disabled = this.busy || !railsOpen"));
check("69 join dialog fail-closed unknown rails",
    join.includes("Step449D cycle17: fail closed") &&
    /get entrySoon\(\) \{[^}]*!\(this\.moneyRails &&/.test(join) &&
    !join.includes("this.feeUnits > 0 && this.moneyRails &&"));
check("70 detail fail-closed unknown rails",
    detail.includes("Step449D cycle17: fail closed") &&
    /get entrySoon\(\) \{[^}]*!\(this\.moneyRails &&/.test(detail) &&
    !detail.includes("Boolean(this.moneyRails) &&"));
check("71 free join label, no HOLD 0",
    join.includes('"JOIN \u00b7 FREE"') &&
    join.includes("this.feeUnits > 0"));
check("72 lobby JOIN SOON disabled both rails states",
    lobby.includes("joinSoon && !canOpenMine") &&
    lobby.includes("Step444A: no JOIN enabled while deposits off"));
check("73 money OFF still hard (allowlists/spin/buy SOON)",
    depositsCfg.includes("SUPPORTED_DEPOSIT_NETWORKS = Object.freeze([])") &&
    payoutCfg.includes("SUPPORTED_PAYOUT_NETWORKS = Object.freeze([])") &&
    spin.includes("live: false") &&
    shop.includes("buy.disabled = this.busy || !railsOpen"));

// Step450D cycle18 batch D.
check("74 shop _buyBoard spend guard (rails/owned/price)",
    shop.includes("Step450D cycle18: the disabled SOON button") &&
    /async _buyBoard\(design\) \{[\s\S]{0,900}depositsEnabled === true/.test(shop) &&
    shop.includes("design.owned") &&
    shop.includes("Number.isSafeInteger(design.priceUnits)"));
check("75 rails closing disarms board Confirm",
    shop.includes("if (!open) this._confirmBoard = null;") &&
    shop.includes("must never resurrect when rails reopen"));
check("76 skin preview SOON only while rails closed",
    shop.includes('true ? "" : " \\u00b7 SOON"'));
check("77 seasons frames grouped by frameId",
    seasons.includes("Step450D cycle18: the same tier frame") &&
    seasons.includes("ownedById.get(frame.frameId)") &&
    seasons.includes("Seasons ${seasons.join"));
check("78 frame equip server-judged + focus restore kept",
    seasons.includes("this.ws5Client.equipFrame(frameId)") &&
    seasons.includes("FRAME_NOT_OWNED") &&
    seasons.includes("_restoreFrameFocus(focusLabel)"));
check("79 money OFF still hard (allowlists/spin/buy SOON)",
    depositsCfg.includes("SUPPORTED_DEPOSIT_NETWORKS = Object.freeze([])") &&
    payoutCfg.includes("SUPPORTED_PAYOUT_NETWORKS = Object.freeze([])") &&
    spin.includes("live: false") &&
    shop.includes("buy.disabled = this.busy || !railsOpen"));
// Step451D cycle19 batch D.
check("80 wallet rails flip rebuilds open deposit form",
    wallet.includes("Step451D cycle19: an OPEN deposit/withdraw form") &&
    wallet.includes("Boolean(this._deposit.designOnly) ===") &&
    wallet.includes('this._railOpen("depositsEnabled")') &&
    wallet.includes("this.openDeposit();"));
check("81 wallet rails flip rebuilds open withdraw form",
    wallet.includes("Boolean(this._withdraw.designOnly) ===") &&
    wallet.includes('this._railOpen("payoutsEnabled")') &&
    wallet.includes("this.openWithdraw();"));
check("82 wallet rails flip refreshes limits copy word",
    wallet.includes("this._limits.depositsEnabled !==") &&
    wallet.includes("this.openLimits();"));
check("83 designOnly sub-view still gets no client",
    wallet.includes("client: designOnly ? null : this.client") &&
    deposit.includes("if (this.designOnly) return null;") &&
    withdraw.includes("if (this.designOnly) return null;"));
check("84 money OFF still hard (allowlists/spin/buy SOON)",
    depositsCfg.includes("SUPPORTED_DEPOSIT_NETWORKS = Object.freeze([])") &&
    payoutCfg.includes("SUPPORTED_PAYOUT_NETWORKS = Object.freeze([])") &&
    spin.includes("live: false") &&
    shop.includes("buy.disabled = this.busy || !railsOpen"));
// Step452D cycle20 batch D.
check("85 demo flip rebuilds open design deposit screen",
    wallet.includes("Step452D cycle20: the design deposit screen") &&
    wallet.includes("Boolean(this._deposit.onDemoTopup) !==") &&
    wallet.includes('this._railOpen("demoTopupEnabled")'));
check("86 demo door only wired designOnly + demo rail open",
    wallet.includes("onDemoTopup: designOnly &&") &&
    wallet.includes('this._railOpen("demoTopupEnabled")') &&
    deposit.includes('typeof this.onDemoTopup === "function"'));
check("87 demo topup spend itself still rail-guarded",
    wallet.includes('if (!this._railOpen("demoTopupEnabled") || !this.client ||') &&
    wallet.includes("this.client.demoTopup(10_000_000)"));
check("88 cue/skin confirm disarm on rails closing kept",
    cue.includes("setPurchasesEnabled(enabled)") &&
    cue.includes("this.confirming = null;") &&
    shop.includes("if (!open) this._confirmBoard = null;"));
check("89 knockout join/detail/lobby entrySoon fail-closed kept",
    join.includes("get entrySoon()") &&
    detail.includes("get entrySoon()") &&
    lobby.includes("entrySoon") &&
    join.includes("this.entrySoon) {"));
check("90 money OFF still hard (allowlists/spin/buy SOON)",
    depositsCfg.includes("SUPPORTED_DEPOSIT_NETWORKS = Object.freeze([])") &&
    payoutCfg.includes("SUPPORTED_PAYOUT_NETWORKS = Object.freeze([])") &&
    spin.includes("live: false") &&
    shop.includes("buy.disabled = this.busy || !railsOpen"));
// Step454D cycle22 batch D.
check("91 WalletClient passes bonus through, malformed rejected",
    walletClient.includes("bonusBalance: Number(wallet.bonus_balance ?? 0)") &&
    walletClient.includes("bonusLockedBalance:") &&
    walletClient.includes("bonusOk(wallet.bonus_balance)"));
check("92 server entry split is bonus-first cash+bonus (premise)",
    tourneySvc.includes("bonus-first split at lock") &&
    tourneySvc.includes("{ cash: available, bonus }, entryFee)"));
check("93 join affordability is cash+bonus, locked bonus excluded",
    join.includes("return this.entryUnits < this.feeUnits;") &&
    join.includes("get entryUnits()") &&
    join.includes("Number(result.wallet.bonusBalance)") &&
    !join.includes("bonusLockedBalance"));
check("94 join copy keeps cash/bonus separate + bonus-first hold",
    join.includes("Bonus (playing only):") &&
    join.includes("Available for entry:") &&
    join.includes("Entry held bonus first: Bonus") &&
    join.includes("Bonus is playing-only."));
check("95 money OFF still hard (allowlists/spin/buy SOON)",
    depositsCfg.includes("SUPPORTED_DEPOSIT_NETWORKS = Object.freeze([])") &&
    payoutCfg.includes("SUPPORTED_PAYOUT_NETWORKS = Object.freeze([])") &&
    spin.includes("live: false") &&
    shop.includes("buy.disabled = this.busy || !railsOpen"));
// Functional: real WalletClient mapping + real join dialog
// affordability, stubbed fetch/token only (no network).
globalThis.localStorage = { getItem: () => "pin-token",
    setItem: () => {}, removeItem: () => {} };
let payload = { success: true, wallet: {
    available_balance: 400000, locked_balance: 0,
    bonus_balance: 5000000, bonus_locked_balance: 700000,
    currency: "USDT" } };
globalThis.fetch = async () => ({ status: 200, ok: true,
    json: async () => payload });
const { default: WalletClient } =
    await import("../../../network/WalletClient.js");
const got = await WalletClient.getMyWallet();
check("96 live-shape wallet keeps cash 0.40 / bonus 5.00 separate",
    got.ok && got.wallet.availableBalance === 400000 &&
    got.wallet.bonusBalance === 5000000 &&
    got.wallet.bonusLockedBalance === 700000,
    JSON.stringify(got));
payload = { success: true, wallet: {
    available_balance: 400000, locked_balance: 0,
    bonus_balance: "lots", currency: "USDT" } };
const bad = await WalletClient.getMyWallet();
check("97 malformed bonus is MALFORMED, never guessed 0",
    !bad.ok && bad.reason === "MALFORMED", JSON.stringify(bad));
payload = { success: true, wallet: {
    available_balance: 400000, locked_balance: 0,
    currency: "USDT" } };
const old = await WalletClient.getMyWallet();
check("98 pre-bonus payload still reads bonus 0",
    old.ok && old.wallet.bonusBalance === 0);
const { default: JoinDialog } =
    await import("../TournamentJoinDialog.js");
const dlg = new JoinDialog({ document: null,
    tournamentClient: { register: async () => ({ ok: true }) },
    walletClient: { getMyWallet: async () => ({ ok: true,
        wallet: { availableBalance: 400000,
            bonusBalance: 5000000, bonusLockedBalance: 9000000 } }) } });
dlg.tournament = { id: "k4", entryFeeUnits: 1000000 };
await dlg._loadBalance();
check("99 cash 0.40 + bonus 5.00 covers 1 USDT entry (locked ignored)",
    dlg.insufficient === false && dlg.entryUnits === 5400000);
dlg.bonusUnits = 300000;
check("100 cash 0.40 + bonus 0.30 still insufficient for 1 USDT",
    dlg.insufficient === true && dlg.entryUnits === 700000);
// ---- Step454D cycle22: flat wallet-shape reads ----
// WalletClient returns { ok, wallet: {...} }; refreshHud
// + spin refresh + challenge sent/incoming read the flat
// shape, so every balance pill showed a dash live while
// fixtures (setBalances / flat stubs) looked right.
check("101 refreshHud reads nested wallet cash",
    main.includes("const cashUnits = r.wallet &&") &&
    main.includes("currencyHud.setUsdtUnits(cashUnits)") &&
    main.includes("venuesView.setBalance(cashUnits)"));
check("102 no flat r.availableBalance read in main",
    !/(?<![\w.])r\.availableBalance/.test(main));
check("103 no flat wallet.availableBalance read in main",
    !/(?<![\w.])wallet\.availableBalance/.test(main));
check("104 spin refresh reads nested wallet cash",
    spin.includes("r.wallet.availableBalance") &&
    !/(?<![\w.])r\.availableBalance/.test(spin));
check("105 pill is cash only, bonus never folded in",
    !/cashUnits[^;]*bonus/i.test(main) &&
    spin.includes("Cash only - bonus"));
check("106 money OFF still hard (allowlists/spin/buy SOON)",
    depositsCfg.includes("SUPPORTED_DEPOSIT_NETWORKS = Object.freeze([])") &&
    payoutCfg.includes("SUPPORTED_PAYOUT_NETWORKS = Object.freeze([])") &&
    spin.includes("live: false") &&
    shop.includes("buy.disabled = this.busy || !railsOpen"));
// Functional: real DailySpinView refresh with the real
// WalletClient shape (cash 12.40 + bonus 5.00 -> pill
// cash 12400000, bonus excluded), flat shape rejected.
const { DailySpinView } =
    await import("../MissingPages223Lazy.js");
const spinView = new DailySpinView({
    walletClient: { getMyWallet: async () => ({ ok: true,
        wallet: { availableBalance: 12400000,
            bonusBalance: 5000000 } }) } });
await spinView.refresh();
check("107 spin pill cash 12.40 from nested shape, bonus excluded",
    spinView.balanceUnits === 12400000,
    String(spinView.balanceUnits));
const spinFlat = new DailySpinView({
    walletClient: { getMyWallet: async () => ({ ok: true,
        availableBalance: 12400000 }) } });
await spinFlat.refresh();
check("108 flat shape never guessed as a balance",
    spinFlat.balanceUnits === null);
const spinBad = new DailySpinView({
    walletClient: { getMyWallet: async () => ({ ok: true,
        wallet: { availableBalance: "lots" } }) } });
await spinBad.refresh();
check("109 malformed cash is null, never guessed",
    spinBad.balanceUnits === null);
check("110 spin still SOON disabled, no odds",
    spin.includes('spinLabel: "SPIN · SOON"') &&
    spin.includes("oddsPrinted: false"));
console.log(`\nSTEP454D ${passed}/${passed + failed}\n`);
process.exit(failed ? 1 : 0);
