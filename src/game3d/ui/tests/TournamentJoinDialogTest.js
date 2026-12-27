import { readFile } from "node:fs/promises";

import TournamentJoinDialog, { JOIN_ERROR_TEXT }
    from "../TournamentJoinDialog.js";

import { makeDocument, allText }
    from "./ProgressionUiTestSupport.js";

// ============================================================
// TOURNAMENT JOIN CONFIRMATION
// ============================================================
//
// Joining a paid tournament used to be one unguarded click on a
// list. The entry fee is escrowed on registration, so a mis-tap
// on a phone spent real money with no warning.
//
// Most of what follows is about authority rather than pixels. The
// dialog may show a fee, a pool and a balance; it may not decide
// whether a join is allowed, may not deduct anything, and may not
// invent a player count. Every one of those decisions stays with
// the server, which re-checks all of them inside the registration
// transaction regardless of what this file did.
//
// Run: node src/game3d/ui/tests/TournamentJoinDialogTest.js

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

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const read = (relative) => readFile(
    new URL(relative, import.meta.url), "utf8");

const executable = (source) => source
    .replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n");

const TID = "11111111-2222-4333-8444-555555555555";

const USDT = 1_000_000;

const tournament = (o = {}) => ({
    id: TID,
    name: "Gold Cup",
    status: "REGISTRATION",
    entryFeeUnits: 10 * USDT,
    prizePoolUnits: 160 * USDT,
    registeredPlayers: 12,
    maxPlayers: 16,
    ...o
});

/** A tournament client that records calls and invents nothing. */
function makeClient(result = { ok: true }) {

    const calls = [];

    return {
        calls,
        result,
        setResult(next) { this.result = next; },
        async register(id) {
            calls.push(["register", id]);
            return this.result;
        }
    };

}

/** A wallet stub in the real WalletClient's shape. */
function makeWallet(availableUnits, ok = true) {

    const calls = [];

    return {
        calls,
        async getMyWallet() {

            calls.push(["getMyWallet"]);

            if (!ok) {
                return { ok: false, reason: "NETWORK" };
            }

            return {
                ok: true,
                wallet: {
                    availableBalance: availableUnits,
                    lockedBalance: 0
                }
            };

        }
    };

}

// Step449D: paid-join fixtures arm deposits explicitly -
// unknown rails now fail closed (JOIN SOON), so a dialog
// with no rails word can no longer confirm a paid entry.
const makeDialog = (extra = {}) => {
    const dialog = new TournamentJoinDialog({
        tournamentClient: makeClient(),
        walletClient: makeWallet(25 * USDT),
        document: makeDocument(),
        ...extra
    });
    dialog.setMoneyRails({ depositsEnabled: true });
    return dialog;
};

console.log("\nTOURNAMENT JOIN CONFIRMATION\n");

// ============================================================
section("A. the confirmation shows the SERVER's figures");
// ============================================================

{
    const dialog = makeDialog();

    check("A1 it starts closed", dialog.isOpen() === false);

    await dialog.show(tournament());

    const text = allText(dialog.element);

    check("A2 it opens on a tournament",
        dialog.isOpen() === true);

    check("A3 it names the tournament",
        text.includes("Gold Cup") && text.includes("JOIN THIS KNOCKOUT?"));

    check("A4 it shows the entry fee",
        text.includes("Entry, held now") && text.includes("10.00 USDT"));

    check("A5 it shows the prize pool the server stated",
        text.includes("Winner of the knockout gets") && text.includes("160.00 USDT"));

    check("A6 it shows the player count",
        text.includes("12 of 16 taken"));

    check("A7 design rows only, no balance row (Step421F1)",
        !text.includes("Your balance") &&
        text.includes("Entry, held now"));

    check("A8 no after-entry row (Step421F1)",
        !text.includes("After entry"),
        text.slice(0, 400));

    check("A9 both actions are offered",
        text.includes("NOT NOW") && text.includes("JOIN · HOLD 10 USDT"));
}

{
    // A tournament with no pool stated must not grow one.
    const dialog = makeDialog();

    await dialog.show(tournament({ prizePoolUnits: undefined }));

    check("A10 no prize pool is invented",
        !allText(dialog.element).includes("PRIZE POOL"),
        "the server did not state one");
}

{
    // A free tournament.
    const dialog = makeDialog();

    await dialog.show(tournament({ entryFeeUnits: 0 }));

    check("A11 a zero fee shows no after-entry line",
        !allText(dialog.element).includes("AFTER ENTRY") &&
        dialog.feeUnits === 0);

    check("A12 and is never insufficient",
        dialog.insufficient === false);
}

// ============================================================
section("B. the balance is DISPLAYED, never spent");
// ============================================================

{
    const src = executable(await read("../TournamentJoinDialog.js"));

    check("B1 the dialog writes no balance anywhere",
        !/availableBalance\s*=(?!=)|balance\s*-=|\.deduct\(/
            .test(src),
        "the only balance change happens server-side");

    check("B2 it never posts a balance or a fee to the server",
        !/body:|JSON\.stringify\(\{[\s\S]{0,80}(amount|fee|balance)/
            .test(src),
        "register() takes an id and nothing else");

    check("B3 it calls no wallet mutation",
        !/withdraw|transfer|lockFunds|releaseAmount|escrow/i
            .test(src));

    check("B4 balance never mutated by the dialog",
        !/this\.availableUnits\s*=\s*this\.availableUnits/.test(src));

    // Executed proof: the recorded balance never moves.
    const wallet = makeWallet(25 * USDT);

    const client = makeClient({ ok: true });

    const dialog = makeDialog({
        tournamentClient: client, walletClient: wallet
    });

    await dialog.show(tournament());

    const before = dialog.availableUnits;

    await dialog.confirm();

    check("B5 confirming does not change the local balance",
        dialog.availableUnits === before &&
        before === 25 * USDT,
        String(dialog.availableUnits));

    check("B6 the join went through the existing register call",
        client.calls.length === 1 &&
        client.calls[0][0] === "register" &&
        client.calls[0][1] === TID,
        JSON.stringify(client.calls));
}

// ============================================================
section("C. insufficient balance");
// ============================================================

{
    const dialog = makeDialog({
        walletClient: makeWallet(6 * USDT)
    });

    await dialog.show(tournament());

    const text = allText(dialog.element);

    check("C1 it says the balance is insufficient",
        dialog.insufficient === true &&
        text.includes("INSUFFICIENT BALANCE"));

    check("C2 it states what is required and available",
        text.includes("Required") && text.includes("10") &&
        text.includes("Available") && text.includes("6"),
        text.slice(0, 400));

    check("C3 there is NO confirm button",
        dialog.confirmButton === null &&
        !text.includes("CONFIRM JOIN"),
        "a join that must be refused is not offered");

    check("C4 the existing deposit path is offered instead",
        dialog.depositButton && text.includes("DEPOSIT"));

    // The client must not be able to force it through.
    const client = makeClient({ ok: true });

    const forced = new TournamentJoinDialog({
        tournamentClient: client,
        walletClient: makeWallet(6 * USDT),
        document: makeDocument()
    });

    forced.setMoneyRails({ depositsEnabled: true });
    await forced.show(tournament());

    check("C5 there is no client-side balance bypass",
        forced.confirmButton === null);

    check("C6 no fake top-up exists",
        !/topUp|addFunds|credit\(/i.test(
            executable(await read("../TournamentJoinDialog.js"))));
}

{
    // A wallet that failed to load must NOT read as empty.
    const dialog = makeDialog({
        walletClient: makeWallet(0, false)
    });

    await dialog.show(tournament());

    check("C7 unreadable balance: no invented figure shown",
        dialog.availableUnits === null &&
        !allText(dialog.element).includes("Your balance"),
        allText(dialog.element).slice(0, 300));

    check("C8 and is NOT treated as insufficient",
        dialog.insufficient === false &&
        dialog.confirmButton !== null,
        "a network blip must not lock a funded player out");
}

// ============================================================
section("D. the join itself");
// ============================================================

{
    const joined = [];

    const client = makeClient({
        ok: true,
        tournament: { registeredPlayers: 13, maxPlayers: 16 }
    });

    const dialog = makeDialog({
        tournamentClient: client,
        onJoined: (id, r) => joined.push([id, r])
    });

    await dialog.show(tournament());

    check("D1 nothing was sent merely by opening",
        client.calls.length === 0,
        "opening a confirmation is not confirming");

    dialog.cancelButton.click();

    check("D2 CANCEL sends nothing and closes",
        client.calls.length === 0 &&
        dialog.isOpen() === false);

    await dialog.show(tournament());

    await dialog.confirm();

    check("D3 CONFIRM JOIN calls the server once",
        client.calls.length === 1);

    check("D4 success is taken from the server's ok",
        dialog.joined !== null && joined.length === 1 &&
        joined[0][0] === TID);

    const text = allText(dialog.element);

    check("D5 the success state says YOU'RE IN",
        text.includes("YOU'RE IN"));

    check("D6 with the SERVER's post-join player count",
        text.includes("13 / 16"),
        text.slice(0, 400));

    check("D7 and the registered status",
        text.includes("REGISTERED"));

    check("D8 VIEW BRACKET is offered",
        text.includes("VIEW BRACKET"));

    check("D9 a second confirm is refused",
        (await dialog.confirm()).ok === false &&
        client.calls.length === 1,
        "no duplicate registration from the UI");
}

{
    // The count must never be incremented locally.
    const src = executable(await read("../TournamentJoinDialog.js"));

    check("D10 the player count is never incremented on the client",
        !/registeredPlayers\s*\+\s*1|registeredPlayers\s*\+\+/
            .test(src),
        "the count after a join is the server's to state");

    // A server that sent no tournament row must not be guessed at.
    const dialog = makeDialog({
        tournamentClient: makeClient({ ok: true })
    });

    await dialog.show(tournament());
    await dialog.confirm();

    check("D11 no count is shown when the server sent none",
        !allText(dialog.element).includes("13 / 16") &&
        !allText(dialog.element).includes("12 / 16"),
        allText(dialog.element).slice(0, 300));

    check("D12 but the join still succeeded",
        dialog.joined !== null &&
        allText(dialog.element).includes("YOU'RE IN"));
}

// ============================================================
section("E. the server's refusals");
// ============================================================

{
    for (const [reason, fragment] of [
        ["INSUFFICIENT_BALANCE", "enough balance"],
        ["ALREADY_REGISTERED", "already entered"],
        ["TOURNAMENT_FULL", "filled up"],
        ["REGISTRATION_CLOSED", "closed"]
    ]) {

        const client = makeClient({ ok: false, reason });

        const dialog = makeDialog({ tournamentClient: client });

        await dialog.show(tournament());

        const result = await dialog.confirm();

        check(`E1 ${reason} is reported, not swallowed`,
            result.ok === false && dialog.joined === null);

        check(`E2 ${reason} reads as plain English`,
            allText(dialog.element).includes(fragment),
            allText(dialog.element).slice(0, 300));

        check(`E3 ${reason} does not leak the raw code`,
            !allText(dialog.element).includes(reason));

    }
}

{
    // ok:false with no reason, and a 200 that is not a success.
    const dialog = makeDialog({
        tournamentClient: makeClient({ ok: false })
    });

    await dialog.show(tournament());
    await dialog.confirm();

    check("E4 an unknown refusal still says something safe",
        dialog.joined === null &&
        allText(dialog.element).includes(
            JOIN_ERROR_TEXT.REGISTRATION_FAILED));

    const quiet = makeDialog({
        tournamentClient: makeClient({ registered: true })
    });

    await quiet.show(tournament());

    const r = await quiet.confirm();

    check("E5 success requires ok === true, not merely no error",
        r.ok !== true && quiet.joined === null,
        "a response without ok is not a registration");
}

// ============================================================
section("F. the client decides nothing");
// ============================================================

{
    const src = executable(await read("../TournamentJoinDialog.js"));

    check("F1 there is no second join endpoint",
        !/fetch\(|XMLHttpRequest|axios/.test(src),
        "it goes through the existing TournamentClient");

    check("F2 it calls exactly one client method",
        (src.match(/this\.tournamentClient\.\w+\(/g) || [])
            .every((c) => c.includes("register(")),
        "no bracket, no match, no wallet mutation");

    check("F3 no eligibility rule is duplicated here",
        !/status === "REGISTRATION"|registeredPlayers <ateMax|canRegister/
            .test(src),
        "the server owns who may enter");

    check("F4 no capacity decision is made",
        !/registeredPlayers\s*[<>]=?\s*maxPlayers/.test(src));

    check("F5 no auth or CSRF handling was reimplemented",
        !/Authorization|Bearer|csrf|X-CSRF/i.test(src),
        "TournamentClient already owns that");

    check("F6 the fee comes from the server row",
        /Number\(this\.tournament\.entryFeeUnits\)/.test(src) &&
        !/entryFeeUnits\s*=(?!=)/.test(src));
}

// ============================================================
section("G. mobile");
// ============================================================

{
    const src = await read("../TournamentJoinDialog.js");

    check("G1 it has the shared mobile breakpoint",
        /@media \(max-width: 720px\)/.test(src));

    check("G2 buttons stack full-width on a phone",
        /max-width: 720px\)[\s\S]{0,500}\.p3d-tjoin__buttons \{ flex-direction: column; \}/
            .test(src),
        "one of these spends money - it must be hard to mis-hit");

    check("G3 with a 44px floor",
        /\.p3d-tjoin__btn \{[\s\S]{0,300}min-height: 44px/.test(src));

    check("G4 it respects the safe area",
        /env\(safe-area-inset-bottom\)/.test(src));

    // ---- G5 / G7 FOLLOW THE RULES INTO THE PRIMITIVE ----
    //
    // CP173 moved overflow-x and the pointer-events pair into
    // overlayPrimitive.js. The claims are unchanged, so the
    // assertions follow the rules rather than the file - and are
    // now made in TWO places, which the originals could not do:
    // the rule exists, AND the element actually carries the class
    // that delivers it. A source-only check would still have
    // passed if the class were never applied.
    const primitive = await read("../overlayPrimitive.js");

    check("G5 it cannot overflow horizontally",
        /\.p3d-panel \{[\s\S]{0,200}overflow-x: hidden/
            .test(primitive));

    check("G5b and the card actually carries .p3d-panel",
        /(^| )p3d-panel( |$)/.test(makeDialog().card.className),
        "the rule is useless if the class is never applied");

    check("G6 long tournament names wrap",
        /overflow-wrap: anywhere/.test(src));

    check("G7 a hidden dialog swallows no pointer",
        /\.p3d-scrim \{[\s\S]{0,300}pointer-events: none/
            .test(primitive) &&
        /\.p3d-scrim--show \{[\s\S]{0,120}pointer-events: auto/
            .test(primitive),
        "this is what stops a hidden money dialog taking a click");

    check("G7b and a closed dialog carries .p3d-scrim WITHOUT "
        + "the --show modifier",
        (() => {
            const d = makeDialog();
            return /(^| )p3d-scrim( |$)/.test(d.element.className) &&
                !/p3d-scrim--show/.test(d.element.className);
        })(),
        "a closed money dialog must not be clickable");

    // Injection order is what lets this dialog keep its own
    // box-shadow and border-radius over the primitive's, with no
    // !important anywhere.
    check("G8 the primitive is injected BEFORE this sheet",
        (() => {
            const doc = makeDocument();
            makeDialog({ document: doc });
            const ids = doc.head.children.map((n) => n.id);
            const shared = ids.indexOf("p3d-overlay-primitive");
            const own = ids.indexOf("pool3d-tournament-join-style");
            return shared > -1 && own > -1 && shared < own;
        })(),
        "this dialog could not override the shared rules");

    // The declarations that must NOT have been absorbed: this
    // card's shadow is 0.65 where the primitive's is 0.6, and the
    // z-index ladder puts this dialog above the other overlays.
    check("G9 the dialog keeps its own shadow, darker backdrop "
        + "and z-index",
        /box-shadow: 0 18px 50px rgba\(0, 0, 0, 0\.65\)/.test(src) &&
        /background: rgba\(6, 8, 10, 0\.78\)/.test(src) &&
        /z-index: 60/.test(src),
        "a shared value would have quietly replaced these");
}

// ============================================================
section("H. dismissing");
// ============================================================

{
    const dialog = makeDialog();

    await dialog.show(tournament());

    check("H1 Escape cancels",
        dialog.handleKeydown({ key: "Escape" }) === true &&
        dialog.isOpen() === false);

    await dialog.show(tournament());

    // Click-outside, backdrop only.
    for (const fn of dialog.element.listeners.click || []) {
        fn({ target: dialog.card });
    }

    check("H2 a click on the card does NOT dismiss",
        dialog.isOpen() === true,
        "a money dialog must not close by accident");

    for (const fn of dialog.element.listeners.click || []) {
        fn({ target: dialog.element });
    }

    check("H3 a click on the backdrop cancels",
        dialog.isOpen() === false);

    // Repeated opens must not stack.
    for (let i = 0; i < 5; i += 1) {
        await dialog.show(tournament());
    }

    // ---- H4 COUNTS PER FAMILY SINCE CP173 ----
    //
    // This counted every "--show" and required exactly one. The
    // element now carries the shared .p3d-scrim classes as well
    // as its own, so an open dialog legitimately has two.
    //
    // The claim is unchanged - repeated opens must not STACK a
    // modifier - so it is counted per family. A total of two
    // would let the families drift (one stacked, one missing)
    // while the sum stayed right.
    const tjoinShows = (dialog.element.className
        .match(/p3d-tjoin--show/g) || []).length;

    const scrimShows = (dialog.element.className
        .match(/p3d-scrim--show/g) || []).length;

    check("H4 repeated opens leave one dialog",
        tjoinShows === 1, `found ${tjoinShows}`);

    check("H4b and do not stack the shared modifier either",
        scrimShows === 1, `found ${scrimShows}`);

    check("H4c both base classes survive the className rewrite",
        /(^| )p3d-scrim( |$)/.test(dialog.element.className) &&
        /(^| )p3d-tjoin( |$)/.test(dialog.element.className),
        dialog.element.className);

    check("H5 and one confirm button",
        (allText(dialog.element).split("JOIN · HOLD").length - 1)
        === 1);

    check("H6 reopening clears a previous error",
        dialog.error === null && dialog.joined === null);
}

// ============================================================
section("I. the lobby routes through the confirmation");
// ============================================================

{
    const lobby = executable(await read("../TournamentLobbyView.js"));

    // This used to read "when wired", because an unwired button
    // fell back to registering directly. That fallback was the
    // bypass: a click could spend the entry fee with no
    // confirmation. The guard now fails CLOSED, so the assertion
    // is stricter than the one it replaces.
    check("I1 the JOIN button ALWAYS asks for confirmation",
        /onConfirmJoin !== "function"[\s\S]{0,320}return;/
            .test(lobby) &&
        /this\.onConfirmJoin\(tournament\)/.test(lobby));

    check("I1a and never registers directly from the button",
        !/this\.register\(tournament\.id\)/.test(lobby) &&
        !/this\._submitRegistration\(tournament\.id\)/.test(lobby),
        "no unconfirmed spend path remains");

    check("I2 the submit helper is internal, not public",
        /this\.tournamentClient\.register\(tournamentId\)/
            .test(lobby) &&
        /_submitRegistration\(/.test(lobby) &&
        !/^\s{4}async register\(/m.test(lobby),
        "the confirmation adds a step, not a second route");

    check("I3 the join stays gated on the server's status",
        /display\.joinable && !mine && !submitting/.test(lobby));

    const main = executable(await read("../../main3d.js"));

    check("I4 main3d wires the dialog to the lobby",
        /onConfirmJoin: \(tournament\) => \{[\s\S]{0,140}tournamentJoinDialog\.show\(tournament\)/
            .test(main));

    check("I5 it is given the EXISTING clients",
        /new TournamentJoinDialog\(\{[\s\S]{0,200}tournamentClient: TournamentClient[\s\S]{0,120}walletClient: WalletClient/
            .test(main));

    check("I6 a successful join refetches from the server",
        /onJoined:[\s\S]{0,400}tournamentLobbyView\.refresh\(\)/
            .test(main),
        "the new count is read, not incremented");

    check("I7 and follows the tournament exactly as before",
        /onJoined:[\s\S]{0,400}markSubscribePending\(id\)[\s\S]{0,80}subscribeTournament\(id\)/
            .test(main));

    check("I8 the dialog is built once",
        (main.match(/new TournamentJoinDialog\(/g) || []).length
        === 1);

    check("I9 it is not a ViewState entry",
        !/viewState\.register\([\s\S]{0,60}tournamentJoinDialog/
            .test(main));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
