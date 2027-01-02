// THE LEAGUE (2026-12-08): the THIS WEEK tab on the leaderboard.
// The table, the points and the reward are the server's; the view
// draws them and works out only the time left in the week.

import { readFileSync } from "node:fs";
import LeaderboardView, { TABS, signedPoints, timeLeft, leagueEntry } from "../LeaderboardView.js";
import { makeDocument, allText, findByClass } from "./ProgressionUiTestSupport.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const view = read("../LeaderboardView.js");
const client = read("../../../network/LeagueClient.js");
const main = read("../../main3d.js");

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else { failed += 1; console.log("  FAIL", label, detail ? `- ${detail}` : ""); }
}

const ME = "me-1";
const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);            // Wed 9 Dec, noon UTC
const row = (position, id, username, points, played, wins) => ({ position, id, username, avatar: null, level: 3, rating: 1200 + points, points, played, wins });
const league = (over = {}) => ({ ok: true, weekStart: "2026-12-07", weekEnd: "2026-12-14",
    entries: [row(1, "a", "Ann", 48, 3, 3), row(2, "b", "Bob", 32, 3, 2), row(3, "c", "Cat", 30, 2, 2), row(4, ME, "Me", -16, 1, 0), row(5, "e", "Eve", -22, 2, 0)],
    me: row(4, ME, "Me", -16, 1, 0), reward: { skinId: "league-medal", name: "League Medal", top: 3, minMatches: 3 },
    lastWeek: { weekStart: "2026-11-30", top: [{ position: 1, username: "Zed", points: 60 }, { position: 2, username: "Yan", points: 44 }] }, ...over });
const ladder = () => ({ ok: true, page: 1, hasMore: false, me: null, entries: [{ position: 1, id: "x", username: "Top", rating: 1900, level: 9, wins: 50, losses: 10, winRate: 83 }] });

function make({ leagueResult = league(), noLeague = false } = {}) {
    const calls = { league: 0, ladder: 0 };
    const v = new LeaderboardView({ document: makeDocument(), authClient: { userId: ME }, now: () => NOW,
        profileClient: { getLeaderboard: async () => { calls.ladder += 1; return ladder(); } },
        leagueClient: noLeague ? null : { getLeague: async () => { calls.league += 1; return typeof leagueResult === "function" ? leagueResult() : leagueResult; } } });
    return { v, calls };
}

console.log("A. small pure pieces");
check("A1 points carry their sign", signedPoints(48) === "+48" && signedPoints(-16) === "-16" && signedPoints(0) === "0" && signedPoints("x") === "0");
check("A2 time left reads in days and hours", timeLeft(Date.UTC(2026, 11, 14), NOW) === "4d 12h" && timeLeft(NOW + 5 * 3_600_000, NOW) === "5h" &&
    timeLeft(NOW + 60_000, NOW) === "under an hour" && timeLeft(NOW - 1, NOW) === "ended");
check("A3 a league row keeps the week's own wins and losses", (() => { const e = leagueEntry(row(2, "b", "Bob", 32, 3, 2)); return e.wins === 2 && e.losses === 1 && e.winRate === 67 && e.points === 32; })());
check("A4 a malformed row is dropped, not guessed", leagueEntry(null) === null && leagueEntry({ username: 5 }).username === null);

console.log("B. WEEKLY LEAGUE first, switching both ways");
// Wave24-B: the weekly league tab is first AND the default
// when a league client is wired; the rating ladder is one tap
// away. (This suite predates that and expected rating-first.)
{
    const { v, calls } = make();
    await v.refresh();
    const text = allText(v.element);
    check("B1 the league shows first, and the ladder has not been asked for", v.mode === "week" && calls.league === 1 && calls.ladder === 0 && text.includes("+48") && !text.includes("1,900"));
    check("B2 the tab and the eyebrow say which table this is", v.tabEls.week.className.includes("--current") && !v.tabEls.rating.className.includes("--current") && text.includes("Ends in 4d 12h"));
    check("B3 a row shows the score and the week's gain (FinalRanks)", text.includes("+48") && text.includes("1,178") && text.includes("Silver"));
    check("B4 signed points + week W-L under plain labels (Step460M)", text.includes("\u221222") && text.includes("Points this week") && text.includes("Won–Lost") && text.includes("0–2"));
    // RE-BASELINED Step357b (Step353 batch3 compaction):
    // the reset moment is printed once, as the countdown
    // from the server weekEnd - no Monday/RESETS repeats.
    check("B5 when it ends, in the server's week, said once", text.includes("Ends in 4d 12h") && text.split("Ends in").length === 2 && !text.includes("RESETS"));
    // The explanation stands behind "How ranks work".
    const how = v.openHow();
    const said = allText(how.element);
    check("B6 what the top places earn, as a look only", text.includes("Top 3 win this cue") && said.includes("The top 3 with 3 or more matches win the League Medal cue."));
    check("B7 last week's leaders, by name and points", said.includes("Last week") && said.includes("1. Zed +60 · 2. Yan +44"));
    how.close();
    // RE-BASELINED Step357b (Step357 pinned-You dedupe):
    // pinned bar labelled "You" with my position/points,
    // and my row is not duplicated in the list.
    check("B8 my own line is pinned, not duplicated in list", v.youEl !== null && allText(v.youEl).includes("You") && allText(v.youEl).includes("\u221216") && allText(v.youEl).includes("4") && !findByClass(v.element, "p3d-board__list").some((l) => allText(l).includes("Me")));
    check("B9 no pager: the league is one page", findByClass(v.element, "p3d-board__pager").length === 0);
    // RE-BASELINED Step357b: the page top bar carries the
    // balance pill (USDT); the league body itself - rows,
    // note, pinned bar - still carries no money figure.
    check("B10 no USDT in the league body (top-bar pill only)", !/USDT|\$/.test(allText(v.bodyEl) + allText(v.youEl)) && (text.match(/USDT/g) || []).length === 1);
    await v.tabEls.rating.listeners.click[0]();
    await v._pending; await Promise.resolve();
    check("B11 one tap asks the server for the ladder", calls.ladder === 1 && v.mode === "rating" && allText(v.element).includes("1,900") && !allText(v.element).includes("Ends in") && findByClass(v.element, "p3d-board__pager").length === 0);
    await v.tabEls.week.listeners.click[0]();
    await v._pending; await Promise.resolve();
    check("B12 and back to the league, asked for again", calls.league === 2 && v.mode === "week" && allText(v.element).includes("Ends in") && !allText(v.element).includes("1,900") && findByClass(v.element, "p3d-board__pager").length === 0);
}

console.log("C. edges");
{
    // The league is the default mode, so refresh() loads it
    // directly; setMode("week") would be a no-op tap on the tab
    // already showing and would ask the server for nothing.
    let m = make({ leagueResult: league({ entries: [], me: null, lastWeek: null }) });
    await m.v.refresh();
    check("C1 an empty week says so, and still says when it ends", m.calls.league === 1 && allText(m.v.element).includes("NO MATCHES FINISHED THIS WEEK YET") && allText(m.v.element).includes("Ends in"));

    m = make({ leagueResult: { ok: false, reason: "NETWORK" } });
    await m.v.refresh();
    check("C2 a failed request shows the retry, never an old table", m.calls.league === 1 && m.v.state === "error" && m.v.retryButton && !allText(m.v.element).includes("THIS WEEK ·  +"));

    m = make({ noLeague: true });
    await m.v.refresh(); // Step420D: week is default
    check("C3 with no league client the tab cannot load, and says so", m.v.state === "error");

    m = make({ leagueResult: league({ me: { ...row(null, ME, "Me", 5, 1, 1), position: null }, entries: [row(1, "a", "Ann", 48, 3, 3)] }) });
    await m.v.refresh();
    check("C4 a player outside the page has no invented position", m.calls.league === 1 && m.v.state === "ready" && allText(m.v.youEl).startsWith("\u2013 | ") && !/\b1\b/.test(allText(m.v.youEl)));

    // a slow ladder answer arriving after the player moved back
    // to the WEEKLY LEAGUE tab
    let release;
    const calls = { league: 0 };
    const v = new LeaderboardView({ document: makeDocument(), authClient: { userId: ME }, now: () => NOW,
        profileClient: { getLeaderboard: () => new Promise((r) => { release = r; }) },
        leagueClient: { getLeague: async () => { calls.league += 1; return league(); } } });
    // Start from the ladder: the tap on RATING puts a slow
    // getLeaderboard in flight (setMode chains refresh()).
    const toRating = v.setMode("rating");
    await new Promise((r) => setImmediate(r));
    check("C4b the ladder request really is in flight", typeof release === "function" && v.mode === "rating");
    const switched = v.setMode("week");
    release(ladder());
    await toRating;
    await switched; await v._pending;
    check("C5 a late answer for the other tab is dropped", v.mode === "week" && calls.league === 1 && allText(v.element).includes("+48") && !allText(v.element).includes("1,900"));
    check("C6 a tap on the tab already showing asks for nothing", (v.setMode("week"), calls.league === 1));
    check("C7 an unknown mode is refused", v.setMode("wins") === null && v.mode === "week");
}

console.log("D. nothing is decided here");
check("D1 the view never orders or scores a row itself", !/\.sort\(/.test(view) && !/rating_after|ratingAfter - /.test(view));
check("D2 the client sends no body: nothing to forge", !/body:/.test(client) && /request\("\/league\/streak", \{ method: "POST" \}\)/.test(client));
check("D3 main3d hands the league client to the leaderboard", /leagueClient: LeagueClient,/.test(main));
// 2026-12-15 (plan §1): the WINS/WIN RATE SOON placeholders
// retired when TOP WINNERS landed - every tab is server-ordered.
// Wave24-B put the WEEKLY LEAGUE tab first.
check("D4 every tab is a real server ordering, no SOON placeholder, league first", TABS.filter((t) => !t.enabled).length === 0 && TABS.map((t) => t.id).join() === "week,rating,friends");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
