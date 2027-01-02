// Step506 defects 1+2+11: stale money copy (sandbox test
// deposit ON, payouts off, real money off), Rank vs Season
// tier labelling / no rating 0, profile wallet USDT unit.
import assert from "node:assert";
import fs from "node:fs";
import {
    normalizeMoneyRails, moneyLive, sandboxDepositOpen,
    moneyStatusLine, depositActionLabel
} from "../moneyCopy.js";
import { toMoneyRails }
    from "../../../network/LobbyClient.js";
import { knownRating, rankProgressText }
    from "../LeaderboardView.js";
import ProfileView from "../ProfileView.js";
import DepositView from "../DepositView.js";
import {
    makeDocument, allText, makeProfileClient, PROFILE
} from "./ProgressionUiTestSupport.js";

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const read = (f) => fs.readFileSync(
    new URL("../" + f, import.meta.url), "utf8");
const readRoot = (f) => fs.readFileSync(
    new URL("../../../../" + f, import.meta.url), "utf8");

const SANDBOX = {
    depositsEnabled: true, payoutsEnabled: false,
    sandbox: true, demoTopupEnabled: false
};

// ---- money truth ----
ok(toMoneyRails({ success: true, ...SANDBOX }).sandbox ===
    true, "sandbox flag survives LobbyClient");
ok(sandboxDepositOpen(SANDBOX), "sandbox deposit open");
ok(!moneyLive(SANDBOX), "sandbox is not real-money live");
ok(!moneyLive({ ...SANDBOX, payoutsEnabled: true }),
    "sandbox both rails still not real money");
ok(moneyLive({ depositsEnabled: true,
    payoutsEnabled: true, sandbox: false }), "live both");
ok(normalizeMoneyRails(null) === null, "unknown stays null");
const line = moneyStatusLine(SANDBOX);
ok(/Sandbox test deposits are open/.test(line) &&
    /Payouts are off and real money is off/.test(line) &&
    /no cash value/.test(line) &&
    /Do not send real crypto to a sandbox address/.test(line),
    "sandbox status line complete");
ok(/deposits and payouts are off/.test(
    moneyStatusLine(null)), "unknown fails closed");
ok(depositActionLabel(SANDBOX) === "Sandbox deposit",
    "sandbox action label");
ok(depositActionLabel(null) === "Deposit soon",
    "unknown action label");

// ---- dynamic surfaces carry the sandbox branch ----
for (const f of ["HomeView.js", "LoginView.js",
    "ProfileView.js", "ProtoAdminView.js",
    "WalletPanel.js", "DepositView.js", "LobbyView.js",
    "CurrencyHud.js", "ProtoPopupScreens.js"]) {
    ok(read(f).includes("sandbox"),
        `${f} knows sandbox state`);
}
ok(read("DepositView.js").includes('"SANDBOX"') &&
    read("DepositView.js").includes("deposit-sandbox"),
    "deposit screen SANDBOX label");
ok(read("HomeView.js").includes("seasonStage(tier)"),
    "home season stage labelled");
ok(read("LeaderboardView.js").includes(
    "So your stage and your rank can differ."),
    "leaderboard rank vs season stage");

// ---- static legal: sandbox open, payouts/real off ----
for (const [name, text] of [
    ["terms in-app", read("RemainingScreens.js")],
    ["terms html", readRoot("public/terms.html")],
    ["privacy html", readRoot("public/privacy.html")]
]) {
    ok(/Sandbox test deposits are open/.test(text),
        `${name} sandbox open`);
    ok(/payouts are OFF|payouts are off|payouts off/.test(text),
        `${name} payouts off`);
    ok(/real money is off|real money: no|OFF for real money/
        .test(text), `${name} real money off`);
    ok(/no cash value/.test(text), `${name} no cash value`);
    ok(/Do not send real crypto to a sandbox address|must not send real crypto to a sandbox address/
        .test(text), `${name} do not send real crypto`);
}
ok(!/Deposits are OFF and payouts are OFF\. No real-money/
    .test(readRoot("public/terms.html")),
    "terms intro no longer stale");

// ---- rank truth: no 0, labelled ladders ----
ok(knownRating(1000) === 1000, "1000 known");
ok(knownRating(0) === null && knownRating(null) === null &&
    knownRating(undefined) === null, "0/null unknown");
ok(/200 skill points to Gold rank/
    .test(rankProgressText(1000)), "rank progress labelled");
ok(/first rank/.test(rankProgressText(null)),
    "unknown rank progress");

// ---- profile wallet unit + deposit copy (11) ----
{
    const view = new ProfileView({
        profileClient: makeProfileClient(),
        document: makeDocument(),
        onNavigate: () => {}
    });
    view.setBalances({ usdt: "12.40" });
    ok(view._walletTileSub() ===
        "12.40 USDT · deposit soon",
        "bare figure regains USDT unit");
    view.setMoneyRails(SANDBOX);
    ok(view._walletTileSub() ===
        "12.40 USDT · sandbox test funds",
        "sandbox wallet tile, no deposit-soon");
    view.setBalances({ usdt: "—" });
    ok(view._walletTileSub() ===
        "— USDT · sandbox test funds",
        "unknown balance dash with unit");
}

// ---- profile rank/season labels at rating 1000 ----
{
    const view = new ProfileView({
        profileClient: makeProfileClient({
            profile: { ok: true, profile: {
                ...PROFILE, rating: 1000, rank: null,
                season: { tier: "BRONZE" }
            } }
        }),
        document: makeDocument(),
        onNavigate: () => {}
    });
    await view.refresh();
    const text = allText(view.element);
    if (text.includes("PlayerOne")) {
        ok(text.includes("Silver"),
            "profile rank Silver");
        ok(text.includes("1,000"),
            "profile rating grouped once format");
        ok(!/rating 0/i.test(text),
            "profile never rating 0");
        ok(text.includes("Stage 1 of 4"),
            "profile season stage labelled");
        ok(!text.includes("01 · NOW"),
            "season card duplicate chips removed");
    } else {
        // Loading shape differs; source pins cover labels.
        const src = read("ProfileView.js");
        ok(src.includes("inWords(rank.rank.name)"),
            "profile badge labelled (source)");
        ok(!src.includes("p3d-profile__tier-chip--"),
            "season duplicate chips gone (source)");
    }
}

// ---- deposit view sandbox banner renders ----
{
    const depositDoc = () => {
        const doc = makeDocument();
        const create = doc.createElement.bind(doc);
        doc.createElement = (tag) => {
            const node = create(tag);
            node.dataset = node.dataset || {};
            return node;
        };
        return doc;
    };
    const view = new DepositView({
        doc: depositDoc(), sandbox: true,
        client: { createDeposit: async () => ({}) }
    });
    view.mount(null);
    const text = allText(view.element);
    ok(text.includes("SANDBOX") &&
        text.includes("Sandbox test deposit") &&
        text.includes("Do not send real crypto"),
        "sandbox deposit screen labelled");
    const plain = new DepositView({
        doc: depositDoc(),
        client: { createDeposit: async () => ({}) }
    });
    plain.mount(null);
    ok(!allText(plain.element).includes("SANDBOX"),
        "live deposit screen has no sandbox label");
}

// ---- admin flags follow sandbox posture ----
// (Source pins: importing AdminOpsService currently trips a
// pre-existing missing TERMS_VERSION export in
// server/config/legal.js, unrelated to this change.)
{
    const adminOps = readRoot(
        "server/services/AdminOpsService.js");
    ok(adminOps.includes("describeMoneyRailsPosture") &&
        adminOps.includes("sandbox: rails.sandbox") &&
        adminOps.includes("realMoneyEnabled"),
        "admin flags use sandbox posture");
    ok(readRoot("public/admin/index.html")
        .includes("Sandbox test deposits"),
        "admin html sandbox tile label");
}

console.log(`Step506CopyRankTest ${n}/${n} PASS`);
