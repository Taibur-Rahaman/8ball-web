// REPORT THIS MATCH (2026-12-08): the link on the result card, the
// four reasons, and what the card says afterwards. Also the fee
// cell, which shows the server's own figure.

import { readFileSync } from "node:fs";
import MatchResultView from "../MatchResultView.js";
import { makeDocument, allText, findByClass } from "./ProgressionUiTestSupport.js";
import { REPORT_REASONS, MATCH_ID_PATTERN } from "../../../network/FairPlayClient.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const view = read("../MatchResultView.js");
const client = read("../../../network/FairPlayClient.js");
const main = read("../../main3d.js");

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else { failed += 1; console.log("  FAIL", label, detail ? `- ${detail}` : ""); }
}

const ME = "me-1";
const PAID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const side = (id, username, before, rating) => ({ id, username, rating, ratingBefore: before, ratingDelta: rating - before,
    xp: 1, xpAwarded: 1, level: 1, progression: { xp: 1, level: 1, intoLevel: 1, levelSpan: 10, progress: 0.1, xpToNext: 9 }, wins: 1, losses: 1, currentStreak: 0 });
const settled = (matchId, over = {}) => ({ matchId, winnerId: "op-2", settled: true, status: "SETTLED", totalPot: 2_000_000,
    winnerStake: 1_000_000, loserStake: 1_000_000, winnerPayout: 1_800_000, platformFee: 200_000,
    progression: { matchId, winner: side("op-2", "Other", 1200, 1216), loser: side(ME, "Me", 1200, 1184) }, ...over });

function make(reportMatch, extra = {}) {
    const calls = [];
    const reportClient = { reasons: REPORT_REASONS, canReport: (id) => MATCH_ID_PATTERN.test(id),
        reportMatch: async (matchId, reason) => { calls.push([matchId, reason]); return reportMatch(matchId, reason); } };
    const v = new MatchResultView({ authClient: { userId: ME }, document: makeDocument(), reportClient, ...extra });
    return { v, calls };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

console.log("A. the link");
{
    const { v } = make(async () => ({ ok: true }));
    v.show(settled(PAID));
    check("A1 a paid match's card has the link", allText(v.element).includes("Report this match"));
    v.show(settled("practice-1"));
    check("A2 a game the server cannot find again has none", !allText(v.element).includes("Report this match"));
    const plain = new MatchResultView({ authClient: { userId: ME }, document: makeDocument() });
    plain.show(settled(PAID));
    check("A3 no client, no link", !allText(plain.element).includes("Report this match"));
}

console.log("B. choosing a reason");
{
    const { v, calls } = make(async () => ({ ok: true }));
    v.show(settled(PAID));
    v.reportLinkEl.click();
    const text = allText(v.element);
    check("B1 four reasons, in plain words", v.reportReasonButtons.length === 4 && REPORT_REASONS.every((r) => text.includes(r.label)));
    check("B2 nothing was sent by opening the list", calls.length === 0);
    check("B3 there is no text box: nothing abusive can be typed", !/createElement\("(input|textarea)"\)|_el\(\s*"(input|textarea)"/.test(view.slice(view.indexOf("REPORT THIS MATCH"), view.indexOf("_buildButtons() {"))));
    v.reportReasonButtons[1].click();
    await tick();
    check("B4 one request, with this match and that reason", calls.length === 1 && calls[0][0] === PAID && calls[0][1] === "STALLING");
    check("B5 the card says it arrived, and promises no outcome", allText(v.element).includes("Report sent. A person will review it") && !/banned|refund|penal/i.test(allText(v.element)));
    check("B6 the link is gone once sent", !allText(v.element).includes("Report this match"));
}

console.log("C. when it does not go to plan");
{
    let m = make(async () => ({ ok: false, reason: "NETWORK" }));
    m.v.show(settled(PAID)); m.v.reportLinkEl.click(); m.v.reportReasonButtons[0].click(); await tick();
    check("C1 a failure says so and offers the link again", allText(m.v.element).includes("The report didn't send. Try again.") && allText(m.v.element).includes("Report this match"));

    m = make(async () => ({ ok: false, reason: "TOO_MANY" }));
    m.v.show(settled(PAID)); m.v.reportLinkEl.click(); m.v.reportReasonButtons[0].click(); await tick();
    check("C2 the rate limit has its own words", allText(m.v.element).includes("You've sent a lot of reports"));

    m = make(async () => ({ ok: true, already: true }));
    m.v.show(settled(PAID)); m.v.reportLinkEl.click(); m.v.reportReasonButtons[0].click(); await tick();
    check("C3 a repeat is told it is already reported", allText(m.v.element).includes("already reported this match"));

    m = make(async () => { throw new Error("boom"); });
    m.v.show(settled(PAID)); m.v.reportLinkEl.click(); m.v.reportReasonButtons[0].click(); await tick();
    check("C4 a throwing client cannot break the card", allText(m.v.element).includes("The report didn't send"));

    let release;
    m = make(() => new Promise((r) => { release = r; }));
    m.v.show(settled(PAID)); m.v.reportLinkEl.click();
    const buttons = m.v.reportReasonButtons;
    buttons[0].click(); buttons[1].click(); buttons[2].click();
    check("C5 three quick taps send one report", m.calls.length === 1);
    const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    m.v.show(settled(OTHER));
    release({ ok: true }); await tick();
    check("C6 an answer for a card that has gone is dropped", allText(m.v.element).includes("Report this match") && !allText(m.v.element).includes("Report sent"));
}

console.log("D. the client and the wiring");
check("D1 the client sends a match id and a reason, nothing about who", /body: JSON\.stringify\(\{ reason \}\)/.test(client)&& (client.match(/JSON\.stringify/g) || []).length === 1);
check("D2 a practice id never leaves the device", (await (await import("../../../network/FairPlayClient.js")).default.reportMatch("practice-1", "OTHER")).reason !== undefined);
check("D3 main3d wires the client into the result card", /reportClient: \{\s*reasons: REPORT_REASONS,/.test(main));
check("D4 labels are written as text", !/innerHTML/.test(view.slice(view.indexOf("REPORT THIS MATCH"), view.indexOf("_buildButtons() {"))));

console.log("E. the fee on the card");
{
    const { v } = make(async () => ({ ok: true }));
    v.show(settled(PAID, { winnerId: ME, progression: { matchId: PAID, winner: side(ME, "Me", 1200, 1216), loser: side("op-2", "Other", 1200, 1184) } }));
    check("E1 the winner's prize says the server's fee figure", allText(v.element).includes("after 0.2 USDT fee"));
    v.show(settled(PAID, { winnerId: ME, platformFee: undefined, progression: { matchId: PAID, winner: side(ME, "Me", 1200, 1216), loser: side("op-2", "Other", 1200, 1184) } }));
    check("E2 no figure from the server, no line", !/after .* fee/.test(allText(v.element)));
    v.show(settled(PAID));
    check("E3 the loser's card, with a dash for a prize, has no fee line", !/after .* fee/.test(allText(v.element)));
    check("E4 the view never works the fee out", !/PLATFORM_FEE_BPS|\* 0\.1|\/ 10\b/.test(view));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
