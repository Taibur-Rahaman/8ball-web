// ============================================================
// NEW CHALLENGE (FinalNewChallengeP/L; its own file 2 Jan 2027)
// ============================================================
//
// For what, at which table, what kind, and against whom. The owner
// asked for venue selection here, the way 1v1 has it, so the table
// cards replace the 1 / 5 / 25 / 100 buttons:
//
//   free      every table is open. Nothing is held. It's the
//             server's PRACTICE category and always a duel.
//   for USDT  the table sets the entry: London 1, Sydney 2, Lisbon 4
//             ... Manhattan 32,768 (docs/ENTRY_TIERS_DECISION.md)
//
// FREE leads while the money rails are closed: the server refuses a
// paid challenge then (COMPLIANCE_NOT_AVAILABLE).
//
// Every amount here is for reading. What is held and paid is the
// server's own arithmetic, from the challenge it stored.
//
// A choice repaints what it changes, in place. Only a search and the
// list of friends arriving build the page again; the table cards are
// kept across that, with their place.

import { protoAvatar, protoSeg } from "./HomeView.js";
import { formatUsdt } from "../../shared/money.js";
import { uppercaseUidTyping } from "../../../shared/identity/publicUid.js";
import {
    DEFAULT_STAKE_ID, findStake, modePrizeUnits, platformFeePercentText
} from "../../match/StakeConfig.js";
import { tierLockAllows } from "../../challenges/ChallengeRules.js";
import { challengeFailureText } from "./challengeTexts.js";
import { ensurePageKit } from "./pageKit.js";
import { pageIcon } from "./pageIcons.js";
import { venueCards } from "./venueCards.js";

const TYPES = Object.freeze([
    { name: "Duel", category: "DUEL", players: 2 },
    { name: "Bracket 4", category: "BRACKET", players: 4 },
    { name: "Bracket 8", category: "BRACKET", players: 8 },
    { name: "King of the Table", category: "KING", players: 2 }
]);

/** The ratings at which higher entries open (ChallengeRules.js). */
const RATING_STEPS = Object.freeze([1200, 1500]);

const STYLE_ID = "pool3d-new-challenge-style";
const CSS = `
#app .px-layer[data-go="challenge-create"] .dlg {
    --nc-wide: 560px; --nc-side: max(16px, calc((100% - var(--nc-wide)) / 2));
    position: relative; display: flex; flex-direction: column; width: 100%; height: 100dvh; max-height: 100dvh; border: 0; border-radius: 0;
    box-sizing: border-box; padding: env(safe-area-inset-top, 0px) env(safe-area-inset-right, 0px) 0 env(safe-area-inset-left, 0px);
    background: radial-gradient(90% 34% at 50% -4%, rgba(255, 214, 140, .1), rgba(255, 214, 140, 0) 70%),
        radial-gradient(140% 60% at 50% 112%, rgba(18, 70, 46, .38), rgba(18, 70, 46, 0) 70%), #070A07;
}
#app .px-layer[data-go="challenge-create"] .dh { display: none; }
#app .px-layer[data-go="challenge-create"] .db { flex: 1 1 auto; min-height: 0; overflow: hidden auto; padding: 0 var(--nc-side) 12px; }
#app .px-layer[data-go="challenge-create"] .df { flex: none; display: flex; flex-flow: column nowrap; align-items: stretch; gap: 7px; padding: 8px var(--nc-side) calc(12px + max(0px, env(safe-area-inset-bottom, 0px) - 8px)); border: 0; background: none; }
#app .p3d-nc { --np-d: var(--type-display); --np-t: var(--type-body); color: #EEF1E8; font-family: var(--np-t); }
#app .p3d-nc-top { display: flex; align-items: center; gap: 10px; height: 60px; }
#app .p3d-nc-brand { margin-right: auto; font: italic 800 25px/1.1 var(--np-d); letter-spacing: .02em; }
#app .p3d-nc-brand-x { color: #C6FF5A; }
#app .p3d-nc-bal { display: flex; align-items: center; height: 44px; padding: 0 5px 0 12px; border: 1px solid #5A4C16; border-radius: 44px; background: #1A1608; color: #F7D250; cursor: pointer; font: 700 16.5px/1.1 var(--np-d); white-space: nowrap; }
#app .p3d-nc-bal::after { content: "+"; display: grid; place-items: center; width: 30px; height: 30px; margin-left: 8px; border: 1.5px solid #8A7430; border-radius: 50%; font: 500 21px/1 var(--np-t); }
#app .p3d-nc-bell, #app .p3d-nc-back { display: grid; place-items: center; flex: none; width: 44px; height: 44px; padding: 0; border: 1px solid #283528; border-radius: 12px; background: none; color: #EEF1E8; cursor: pointer; }
#app .p3d-nc-titlerow { display: flex; align-items: center; gap: 12px; height: 46px; }
#app .p3d-nc-title { margin: 0; font: italic 800 28px/1.1 var(--np-d); letter-spacing: 0; text-transform: uppercase; white-space: nowrap; }
#app .p3d-nc .sg { display: flex; gap: 2px; padding: 2px; border: 1px solid #283528; border-radius: 13px; background: #0F150F; }
#app .px .p3d-nc .sg button { flex: 1 1 0; min-width: 0; height: 42px; min-height: 42px; margin: 0; padding: 0 4px; border: 0; border-radius: 10px; background: none; box-shadow: none; color: #C9D1C1; cursor: pointer; font: 700 15px/1.1 var(--np-d); letter-spacing: 0; text-transform: none; }
#app .px .p3d-nc .sg button.on { background: #C6FF5A; color: #0B1405; }
#app .p3d-nc-for { margin-top: 8px; }
#app .p3d-nc-head { display: flex; align-items: center; margin-top: 8px; }
#app .p3d-nc-head h3 { margin: 0; font: italic 800 19.4px/36px var(--np-d); letter-spacing: 0; text-transform: uppercase; }
#app .p3d-nc .tcards { --tcard: clamp(132px, calc(100dvh - 560px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px)), 236px); margin: 2px -16px 0; }
@media (min-width: 601px) { #app .p3d-nc .tcards { margin: 2px 0 0;
    -webkit-mask: linear-gradient(90deg, transparent, #000 28px calc(100% - 28px), transparent); mask: linear-gradient(90deg, transparent, #000 28px calc(100% - 28px), transparent); } }
#app .p3d-nc-line { min-height: 20px; margin: 7px 0 0; text-align: center; font: 500 14px/1.4 var(--np-t); color: #C9D1C1; text-wrap: balance; }
#app .p3d-nc-line.is-gold { color: #F7D250; }
#app .p3d-nc-rest { display: flex; flex-direction: column; gap: 10px; margin-top: 10px; }
#app .p3d-nc-money { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 10px 14px; padding: 11px 14px; border: 1px solid #283528; border-radius: 14px; background: linear-gradient(180deg, #151D15, #0E140E); }
#app .p3d-nc-sum > span { display: block; font: 500 13px/1.35 var(--np-t); color: #B4BDAD; }
#app .p3d-nc-sum > b { display: block; font: 700 17px/1.2 var(--np-d); font-variant-numeric: tabular-nums; white-space: nowrap; }
#app .p3d-nc-sum:nth-child(2) > b { color: #F7D250; }
#app .p3d-nc-list { display: flex; flex-direction: column; gap: 7px; margin-top: 8px; }
#app .p3d-nc-friend { display: flex; align-items: center; gap: 11px; width: 100%; min-height: 50px; box-sizing: border-box; padding: 5px 12px; border: 1px solid #283528; border-radius: 12px; background: #131A13; color: #EEF1E8; text-align: left; cursor: pointer; }
#app .p3d-nc-friend.on { border-color: #C6FF5A; background: linear-gradient(180deg, #26351A, #141C10); }
#app .p3d-nc-words { flex: 1 1 auto; min-width: 0; }
#app .p3d-nc-words > span { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#app .p3d-nc-words > .nm { font: 600 15px/1.25 var(--np-t); }
#app .p3d-nc-small { font: 500 13px/1.35 var(--np-t); color: #B4BDAD; }
#app .p3d-nc-radio { flex: none; width: 20px; height: 20px; box-sizing: border-box; border: 2px solid #5B6957; border-radius: 50%; }
#app .p3d-nc-radio.on { border: 6px solid #C6FF5A; }
#app .p3d-nc-find { display: flex; gap: 8px; }
#app .p3d-nc-search { flex: 1 1 auto; min-width: 0; height: 44px; box-sizing: border-box; padding: 0 12px; border: 1px solid #283528; border-radius: 12px; background: #0B100B; color: #EEF1E8; font: 500 16px/1.2 var(--np-t); }
#app .p3d-nc-quiet { flex: none; min-height: 44px; padding: 0 16px; border: 1px solid #283528; border-radius: 12px; background: #131A13; color: #C6FF5A; cursor: pointer; font: 600 14px/1.2 var(--np-t); }
#app .p3d-nc :focus-visible, #app .px-layer[data-go="challenge-create"] .df :focus-visible { outline: 2px solid #C6FF5A; outline-offset: 2px; }
#app .px-layer[data-go="challenge-create"] .p3d-nc-note { margin: 0; text-align: center; font: 500 13px/1.35 var(--type-body); color: #C9D1C1; text-wrap: balance; }
#app .px-layer[data-go="challenge-create"] .df .b { flex: none; width: 100%; min-height: 52px; margin: 0; border: 0; border-radius: 12px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, .55); background: linear-gradient(180deg, #D8FF8A, #C6FF5A 45%, #A5EA35); color: #0B1405; font: italic 800 21px/1.1 var(--type-display); letter-spacing: 0; text-transform: uppercase; }
#app .px-layer[data-go="challenge-create"] .df .b.y { background: linear-gradient(180deg, #FFE58A, #F7D250 45%, #E2B52B); }
#app .px-layer[data-go="challenge-create"] .df .b[disabled] { background: #141B14; box-shadow: inset 0 0 0 1px #283528; color: #8D9887; }

/* a phone on its side, a tablet on its side, a computer: the table on the left, the rest and SEND on the right, like 1v1 */
@media (orientation: landscape), (min-width: 900px) {
    #app .px-layer[data-go="challenge-create"] .dlg { --nc-wide: 1008px; }
    #app .px-layer[data-go="challenge-create"] .db { overflow: hidden; padding-bottom: 0; }
    #app .px-layer[data-go="challenge-create"] .df { position: absolute; z-index: 2; right: var(--nc-side); bottom: 0; width: calc((100% - 2 * var(--nc-side) - 24px) / 2); box-sizing: border-box; padding: 0 0 calc(10px + env(safe-area-inset-bottom, 0px)); }
    #app .p3d-nc { display: grid; grid-template: 54px minmax(0, 1fr) / minmax(0, 1fr) minmax(0, 1fr); column-gap: 24px; height: 100%; }
    #app .p3d-nc-top { grid-area: 1 / 2; height: 54px; }
    #app .p3d-nc-brand { visibility: hidden; }
    #app .p3d-nc-titlerow { grid-area: 1 / 1; height: 54px; }
    #app .p3d-nc-table { grid-area: 2 / 1; min-width: 0; }
    #app .p3d-nc-for { margin-top: 0; }
    #app .p3d-nc .tcards { --tcard: clamp(112px, calc(100dvh - 184px - env(safe-area-inset-bottom, 0px)), 320px); }
    /* ends above SEND */
    #app .p3d-nc-rest { grid-area: 2 / 2; min-height: 0; margin: 0 0 calc(86px + env(safe-area-inset-bottom, 0px)); overflow: hidden auto; }
}
@media (orientation: landscape) and (max-height: 560px) {
    #app .px .p3d-nc .sg button { height: 38px; min-height: 38px; }
    #app .p3d-nc-head { margin-top: 4px; }
    #app .p3d-nc-head h3 { line-height: 34px; }
    #app .p3d-nc-line { margin-top: 3px; }
    #app .p3d-nc-rest { gap: 8px; }
    #app .p3d-nc-money { gap: 4px 14px; padding: 6px 14px; }
    #app .p3d-nc-sum > span { line-height: 1.25; }
    #app .p3d-nc-sum > b { font-size: 15px; }
    #app .p3d-nc-friend { min-height: 44px; padding: 3px 12px; }
    #app .px-layer[data-go="challenge-create"] .df { gap: 4px; }
    #app .px-layer[data-go="challenge-create"] .df .b { min-height: 46px; font-size: 19px; }
}
@media (orientation: landscape) and (max-height: 560px) and (min-width: 800px) {
    #app .p3d-nc-sum { display: flex; align-items: baseline; justify-content: space-between; gap: 6px; }
}
/* short or narrow upright phones: the friends come into sight */
@media (orientation: portrait) and (max-height: 700px) {
    #app .p3d-nc-top { height: 54px; }
    #app .p3d-nc-titlerow { height: 44px; }
    #app .p3d-nc-for, #app .p3d-nc-head { margin-top: 5px; }
    #app .p3d-nc-line:not(.is-gold) { display: none; }
    #app .p3d-nc-rest { gap: 7px; }
}
@media (max-width: 359px) {
    #app .p3d-nc-top { gap: 7px; }
    #app .p3d-nc-brand { font-size: 21.5px; }
    #app .p3d-nc-bal { padding-left: 9px; font-size: 15.3px; }
    #app .px .p3d-nc .sg button { padding: 0 2px; font-size: 14px; }
}
@media (min-width: 900px) and (min-height: 561px) {
    #app .p3d-nc { grid-template-rows: 68px minmax(0, 1fr); }
    #app .p3d-nc-top, #app .p3d-nc-titlerow { height: 68px; }
    #app .p3d-nc-table { padding-top: 6px; }
    #app .p3d-nc .tcards { --tcard: clamp(112px, calc(100dvh - 220px), 340px); }
    #app .p3d-nc-rest { margin-bottom: 112px; padding-top: 6px; }
    #app .px-layer[data-go="challenge-create"] .df { padding-bottom: 24px; }
}
`;

function ensureStyle(doc) {

    ensurePageKit(doc);

    if (doc.head && typeof doc.getElementById === "function" && !doc.getElementById(STYLE_ID)) {
        const style = doc.createElement("style");
        style.id = STYLE_ID;
        style.textContent = CSS;
        doc.head.appendChild(style);
    }

}

/** "14.40 USDT": what is held, paid and won always shows its cents. */
const cents = (units) => formatUsdt(units, { group: true, fixed2: true });
/** "8 USDT", "32,768 USDT": an entry. */
const entryText = (units) => formatUsdt(units, { group: true });

/**
 * The body and the foot of the page.
 *
 * @param {ProtoPopups} popups - the frame it's shown in: el(), state(), clients ...
 * @param {object} entry - its place in the frame; entry.param is the friend it was opened for, if any
 */
export function newChallengePage(popups, entry) {

    const { doc } = popups;
    const el = (...args) => popups.el(...args);
    const rails = popups.state().moneyRails || {};
    const asked = entry.param && typeof entry.param === "object" ? entry.param : null;

    ensureStyle(doc);

    const local = entry.local = entry.local || {
        free: !(rails.depositsEnabled === true && rails.payoutsEnabled === true),
        venue: DEFAULT_STAKE_ID,
        type: "Duel",
        who: "friend",
        friendId: asked ? asked.id || asked.userId || null : null,
        friendName: asked ? asked.username || null : null,
        query: "", searchResults: null, searching: false, searchError: false,
        sending: false
    };

    /** The rating a table opens at, when this player isn't there yet. 0: it's open. */
    const opensAt = (units) => {
        const rating = popups.state().season?.rating;
        return !Number.isFinite(rating) || tierLockAllows(rating, units)
            ? 0
            : RATING_STEPS.find((step) => tierLockAllows(step, units));
    };

    /** What the choices come to. */
    const deal = () => {
        const units = local.free ? 0 : findStake(local.venue).entryFeeUnits;
        const type = TYPES.find(({ name }) => name === local.type);
        return {
            units, type,
            pot: units * type.players,
            prize: modePrizeUnits(units, type.players),
            opensAt: local.free ? 0 : opensAt(units),
            short: local.free ? 0 : popups._shortfall(units) || 0,
            needsFriend: local.who === "friend" && !local.friendId
        };
    };

    let paint = () => {};

    // ---- the choices ----

    const playForUsdt = () => {
        local.free = false;
        const { short, opensAt: locked } = deal();
        // The table stays when the player can sit down at it.
        if (short || locked) {
            local.venue = DEFAULT_STAKE_ID;
            local.tables.show(local.venue);
        }
    };

    const forSeg = protoSeg(doc, [["free", "Free"], ["usdt", "For USDT"]], local.free ? "free" : "usdt", (pick) => {
        if (pick === "free") {
            local.free = true;
            local.type = "Duel";
        } else {
            playForUsdt();
        }
        paint();
    });
    const typeSeg = protoSeg(doc, TYPES.map(({ name }) => name), local.type, (pick) => {
        local.type = pick;
        // Brackets and King are for USDT, and anyone may join them:
        // the server holds a seat for one friend only in a duel.
        if (pick !== "Duel") {
            local.who = "anyone";
            if (local.free) {
                playForUsdt();
            }
        }
        paint();
    });
    const whoSeg = protoSeg(doc, [["friend", "A friend"], ["anyone", "Anyone"]], local.who, (pick) => {
        local.who = pick;
        if (pick === "friend") {
            local.type = "Duel";
        }
        paint();
    });

    local.tables = local.tables || venueCards(doc, {
        chosen: local.venue,
        under: (venue) => local.free
            ? { text: "Free" }
            : { text: entryText(venue.entryFeeUnits), gold: true, shut: Boolean(opensAt(venue.entryFeeUnits)) },
        onPick: (venue) => {
            local.venue = venue.id;
            local.paint();
        }
    });

    // ---- the friends ----

    const rows = [];
    const friendRow = (friend) => {
        const id = friend.id || friend.userId || null;
        const online = friend.online === true;
        // Step421B1: presence from the real payload - playing beats online.
        const presence = friend.playing === true
            ? "Playing a match · can answer after"
            : online ? "In the app now" : "Not in the app · gets a notification";
        const radio = el("span", "p3d-nc-radio");
        const row = el("button", "p3d-nc-friend", [
            protoAvatar(doc, {
                name: friend.username, sizeEm: 3.2, online,
                avatar: friend.avatar || null, emblem: "crown"
            }),
            el("span", "p3d-nc-words", [
                el("span", "nm", friend.username || "—"),
                el("span", "p3d-nc-small", presence)
            ]),
            radio
        ], {
            type: "button",
            on: {
                click: () => {
                    local.friendId = id;
                    local.friendName = friend.username || null;
                    paint();
                }
            }
        });
        rows.push({ id, row, radio });
        return row;
    };

    const runSearch = async () => {
        const words = String(local.query || "").trim();
        if (!words || local.searching) {
            return;
        }
        local.searching = true;
        popups.refresh();
        const result = await popups._call(() => popups.clients.friends.search(words));
        local.searching = false;
        local.searchError = !(result && result.ok);
        local.searchResults = result && result.ok ? result.players || result.results || [] : [];
        popups.refresh();
    };

    const say = (text) => el("span", "p3d-nc-small", text);
    const quiet = (text, run) => el("button", "p3d-nc-quiet", text, { type: "button", on: { click: run } });
    const friends = entry.data?.friends || null;
    const found = !local.searchResults ? []
        : local.searchResults.length ? local.searchResults.map(friendRow)
            : [say(local.searchError
                ? "Search could not reach the server. Your friends are still listed below."
                : "No players found for that search.")];
    const known = friends === null ? [say("Loading friends…")]
        : friends.length ? friends.map(friendRow)
            : [say(entry.data?.error
                ? "Friends could not load. Search for a player below, or pick Anyone."
                : "No friends yet. Search for a player below.")];

    const list = el("div", "p3d-nc-list", [
        ...found,
        ...known,
        entry.data?.error ? quiet("Retry loading friends", () => popups.refresh()) : null,
        say("Or search any player by name or UID:"),
        el("div", "p3d-nc-find", [
            el("input", "p3d-nc-search", null, {
                attrs: {
                    type: "search", placeholder: "Name or UID", "aria-label": "Search players by name or UID",
                    autocomplete: "off", autocapitalize: "characters", autocorrect: "off", spellcheck: "false",
                    maxlength: "48", value: local.query || ""
                },
                on: {
                    // Step454C: a hex UID turns to capitals as it's typed, with the caret kept.
                    input: ({ target }) => {
                        const next = uppercaseUidTyping(target?.value || "");
                        if (target && next !== target.value) {
                            const caret = target.selectionStart;
                            target.value = next;
                            try {
                                target.setSelectionRange(caret, caret);
                            } catch {
                                // some browsers refuse it on a search field
                            }
                        }
                        local.query = next;
                    },
                    keydown: (event) => {
                        if (event?.key === "Enter") {
                            event.preventDefault?.();
                            runSearch();
                        }
                    }
                }
            }),
            quiet(local.searching ? "Searching…" : "Search", runSearch)
        ])
    ]);

    // ---- what it costs ----

    const sums = {};
    const sum = (key, label) => el("div", "p3d-nc-sum", [
        sums[`${key}Label`] = el("span", null, label),
        sums[key] = el("b", null, "")
    ]);
    const money = el("div", "p3d-nc-money", [
        sum("held", "Held from you now"), sum("prize", "Winner gets"),
        sum("pot", "Pot, two entries"), sum("fee", `Fee, ${platformFeePercentText()}`)
    ]);

    // ---- sending ----

    const note = el("p", "p3d-nc-note", "");
    const send = popups.btn("", async () => {

        const { units, type, short, opensAt: locked, needsFriend } = deal();

        if (short && !locked) {
            popups.open("wallet-pop");
            return;
        }
        if (needsFriend || locked || local.sending) {
            return;
        }

        local.sending = true;
        paint();

        const result = await popups._call(() => popups.clients.challenge.create({
            category: local.free ? "PRACTICE" : type.category,
            entryFeeUnits: units,
            size: type.category === "BRACKET" ? type.players : null,
            invitedUserId: local.who === "friend" ? local.friendId : null,
            venueId: local.venue
        }));

        local.sending = false;
        paint();
        popups.toast(result?.ok
            ? "Challenge sent — waiting for an answer"
            : result?.reason === "COMPLIANCE_NOT_AVAILABLE"
                ? "Paid challenges are not open yet - pick FREE to send"
                : challengeFailureText("throw", result?.reason));

        if (result?.ok) {
            // Step421P0: sent -> the Waiting page with the server's
            // challenge; the board when there's nothing to wait for.
            if (result.challenge && !result.started) {
                popups.navigate("challenge-sent", {
                    challenge: result.challenge,
                    inviteeName: local.who === "friend" ? local.friendName : null
                });
            } else {
                popups.navigate("challenges");
            }
        }

    }, "l w");

    // ---- the page ----

    const line = el("p", "p3d-nc-line", "", { attrs: { "aria-live": "polite" } });
    const back = el("button", "p3d-nc-back", [pageIcon(doc, "chevron-left", 24)], {
        type: "button", ariaLabel: "Back", on: { click: () => popups.back() }
    });
    const bell = el("button", "p3d-nc-bell", [pageIcon(doc, "bell", 20)], {
        type: "button", ariaLabel: "Notifications", on: { click: () => popups.navigate("notifications") }
    });
    const balance = popups.state().balanceText;

    const body = el("div", "p3d-nc", [
        el("div", "p3d-nc-top", [
            el("span", "p3d-nc-brand", [el("span", null, "8BALL"), el("span", "p3d-nc-brand-x", "X")]),
            el("button", "p3d-nc-bal", balance ? `${balance} USDT` : "— USDT", {
                type: "button", on: { click: () => popups.navigate("wallet") }
            }),
            bell
        ]),
        el("div", "p3d-nc-titlerow", [back, el("h2", "p3d-nc-title", "New challenge")]),
        el("div", "p3d-nc-table", [
            el("div", "p3d-nc-for", [forSeg]),
            el("div", "p3d-nc-head", [el("h3", null, "Choose a table"), local.tables.steps]),
            local.tables.element,
            line
        ]),
        el("div", "p3d-nc-rest", [money, typeSeg, el("div", "p3d-nc-who", [whoSeg, list])])
    ]);

    // Step455B: the same nodes; only texts, classes and what's shown follow the choices.
    paint = () => {

        const { units, type, pot, prize, short, opensAt: locked, needsFriend } = deal();

        forSeg._set(local.free ? "free" : "usdt");
        typeSeg._set(local.type);
        whoSeg._set(local.who);

        for (const { id, row, radio } of rows) {
            const on = Boolean(id) && local.friendId === id;
            row.className = `p3d-nc-friend${on ? " on" : ""}`;
            row.setAttribute?.("aria-pressed", String(on));
            radio.className = `p3d-nc-radio${on ? " on" : ""}`;
        }

        line.className = `p3d-nc-line${locked ? " is-gold" : ""}`;
        line.textContent = local.free ? "Free at every table. Nothing is held."
            : locked ? `This table opens at a rating of ${locked.toLocaleString("en-US")}.`
                : `Entry ${entryText(units)} each. All 16 tables play the same.`;

        sums.held.textContent = cents(units);
        sums.prize.textContent = cents(prize);
        sums.pot.textContent = cents(pot);
        sums.fee.textContent = cents(pot - prize);
        sums.potLabel.textContent = type.players === 2 ? "Pot, two entries" : `Pot, ${type.players} entries`;
        money.style.display = local.free ? "none" : "";
        list.style.display = local.who === "friend" ? "" : "none";

        note.textContent = needsFriend ? "Pick a friend to send it to."
            : local.free ? "Not accepted in 10 minutes? It simply expires."
                : "Not accepted in 10 minutes? Your entry comes back.";

        send.className = short && !locked ? "b y w" : "b l w";
        send.textContent = locked ? `OPENS AT ${locked.toLocaleString("en-US")} RATING`
            : short ? `Add ${entryText(short)}`
                : local.free ? "SEND · FREE" : `SEND · HOLD ${entryText(units)}`;
        send.disabled = Boolean(locked) || local.sending || (!short && needsFriend);

        local.tables.repaint();

    };
    // The cards outlive a rebuild of the page: they call whichever paint is on screen.
    local.paint = paint;
    paint();

    return { body, foot: [note, send] };

}
