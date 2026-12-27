// ============================================================
// WAVE 26 PAGES A (Group 2: B1-B3, B6-B10)
// ============================================================
//
// The prototype full pages: login, venues, matchmaking,
// wallet, shop, profile, leaderboard, seasons. Pins the
// layer('pg') chrome (back, title, Demo, tabs, wallet pill),
// the B-screen structure, and that figures are the real
// server/config ones - no demo numbers where data exists.
//
// Run: node src/game3d/ui/tests/Wave26PagesATest.js

import {
    makeDocument, allText, findByClass, walk
} from "./ProgressionUiTestSupport.js";
import LoginView from "../LoginView.js";
import WalletPanel from "../WalletPanel.js";
import ShopView from "../ShopView.js";
import ProfileView from "../ProfileView.js";
import LeaderboardView from "../LeaderboardView.js";
import SeasonsView from "../SeasonsView.js";
// Step 265 (backlog A11 phase 7): the venues page moved
// verbatim to ProtoVenuesLazy.js; matchmaking + fkUnits
// stayed eager in ProtoVenues.js.
import { ProtoMatchmaking, fkUnits }
    from "../ProtoVenues.js";
import { ProtoVenues, fkPrizeUnits }
    from "../ProtoVenuesLazy.js";
import {
    toBalanceModel, toHistoryModel
} from "../../../wallet/WalletModel.js";

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}
function section(t) {
    console.log(`\n  -- ${t} --`);
}
const has = (root, cls) => findByClass(root, cls).length > 0;

// ---- B1 login ----
section("B1 login");
{
    const view = new LoginView({
        authClient: { async login() { return { ok: true }; } },
        document: makeDocument()
    });
    const text = allText(view.element);
    // RE-BASELINED Step337: design hero is the lounge lamp art
    // (background-lounge-hall.webp), subtitle design-exact; the old
    // skyline hero + "Call your pocket" line are gone.
    check("lamp hero + sign-in column",
        has(view.element, "two") && has(view.element, "p3d-login__hero") &&
        text.includes("Sign in to play 8-ball against real players"));
    // RE-BASELINED 2026-12-20 (Step214 batch B):
    // FinalSignIn divider reads "or use email" and the
    // footer "18 and over only".
    check("Google, Facebook, email divider, terms",
        text.includes("Continue with Google") &&
        text.includes("Continue with Facebook") &&
        text.includes("or use email") &&
        text.includes("18 and over only"));
    view.setProviderEnabled("facebook", false);
    check("Facebook settled off wears Soon",
        allText(view.socialButtons.facebook).includes("Soon") &&
        view.socialButtons.facebook.disabled === false);
    check("no OTP boxes are faked (no OTP endpoint exists)",
        !has(view.element, "otp"));
}

// ---- B2 venues ----
section("B2 venues");
{
    const played = [];
    const short = [];
    const venues = new ProtoVenues({
        document: makeDocument(),
        balanceUnits: 3_000_000,
        onPlay: (fee, tier, size) => played.push([fee, tier.id, size]),
        onShortfall: (info) => short.push(info)
    });
    const text = allText(venues.element);
    // Step438 (2026-12-27): title is "All venues" now and
    // money-OFF honesty is explicit - pill "USDT \u00b7 SOON"
    // plus the demo-balance line; old pin expected a bare
    // "Venues" title with no Demo wording anywhere.
    check("page chrome: back, All venues, demo honesty, pill",
        has(venues.element, "pt") &&
        text.includes("All venues") &&
        text.includes("USDT \u00b7 SOON") &&
        text.includes("Your demo balance is 3 USDT - " +
            "no cash value, deposits are off.") &&
        has(venues.element, "wm"));
    check("16 venue cards with real names and fees",
        Object.keys(venues.cards).length === 16 &&
        text.includes("LONDON") &&
        text.includes("MANHATTAN") &&
        text.includes("1/16") && text.includes("16/16"));
    // Step 240 (A8): winner prints two decimals (design
    // "1.80"), entry stays "1 USDT"; PLAY sits inline on
    // the money row, no separate card foot row.
    // RE-BASELINED Step357b: amount and unit are separate
    // nodes on the money row; exact card arithmetic.
    check("winner gets is pot minus the fee (1 USDT 2X -> 1.80)",
        allText(venues.cards.london).includes("Winner gets") &&
        allText(venues.cards.london).includes("1.80") &&
        allText(venues.cards.london).includes("USDT") &&
        !allText(venues.cards.london).includes("1.8 |"));
    const londonMoney = findByClass(
        venues.cards.london, "p3d-vcard__money");
    const tokyoMoney = findByClass(
        venues.cards.tokyo, "p3d-vcard__money");
    check("PLAY/DEPOSIT SOON inline on the money row (A8)",
        londonMoney.length === 1 &&
        allText(londonMoney[0]).includes("PLAY") &&
        allText(londonMoney[0]).includes("1.80") &&
        tokyoMoney.length === 1 &&
        allText(tokyoMoney[0]).includes("DEPOSIT SOON"));
    check("unaffordable venue says DEPOSIT SOON, affordable says PLAY",
        text.includes("DEPOSIT SOON") && text.includes("PLAY"));
    venues.cards.london.click();
    check("affordable tap plays with fee, tier, mode",
        played.length === 1 && played[0][0] === 1_000_000 &&
        played[0][1] === "london" && played[0][2] === 2);
    venues.cards.tokyo.click();
    check("shortfall tap reports the missing amount, no play",
        short.length === 1 &&
        short[0].shortfallUnits === 5_000_000 &&
        played.length === 1);
    venues.setMode(4);
    check("4X prize is the 4-player pot minus fee (3.60)",
        allText(venues.cards.london).includes("3.60") &&
        allText(venues.cards.london).includes("Winner gets"));
    check("fkUnits compacts big fees like the prototype",
        fkUnits(32_768_000_000) === "32.8K" &&
        fkUnits(1_000_000) === "1");
    check("fkPrizeUnits pads winner to two decimals (A8)",
        fkPrizeUnits(1_800_000) === "1.80" &&
        fkPrizeUnits(3_600_000) === "3.60" &&
        fkPrizeUnits(7_372_800_000) === "7,372.80" &&
        fkPrizeUnits(29_491_200_000) === "29.5K" &&
        fkPrizeUnits(2_000_000) === "2.00");
    venues.setActivity([
        { size: 4, entryFeeUnits: 1_000_000, playing: 7, waiting: 1 }
    ]);
    // Step420A: feed omits empty tables, so a missing row
    // is honest 0/0 with waiting shown, never dash.
    check("server activity count renders, honest 0 elsewhere",
        allText(venues.element).includes("7 playing · 1 waiting") &&
        allText(venues.element).includes("0 playing · 0 waiting"));
}

// ---- B3 matchmaking ----
section("B3 matchmaking");
{
    let cancels = 0;
    const mm = new ProtoMatchmaking({
        document: makeDocument(),
        onCancel: () => { cancels += 1; },
        setInterval: () => 1,
        clearInterval: () => {}
    });
    mm.setMe({ username: "Me", level: 9, rating: 1400 });
    mm.setStake({
        id: "london", name: "DOWNTOWN LONDON",
        entryFeeUnits: 1_000_000, environment: "london"
    }, 2);
    let text = allText(mm.element);
    // RE-BASELINED Step357b: held-entry copy + money strip
    // (ENTRY/POT/WINNER GETS after fee) on the search card.
    check("searching: radar, me, ghost opponent, venue card",
        has(mm.element, "radar") && text.includes("Me") &&
        text.includes("Rating 1,400") &&
        text.includes("LONDON") &&
        text.includes("Rating plays no part") &&
        text.includes("Your 1 USDT is held while you wait") &&
        text.includes("comes back in full") &&
        text.includes("WINNER GETS") &&
        text.includes("1.80 USDT") &&
        text.includes("after the 10% fee") &&
        !text.includes("Nothing is charged"));
    mm.setOpponent("Opp***1", 1420, 1400);
    mm.setFound(true);
    text = allText(mm.element);
    check("found: VS, opponent, entry held, cancel disabled",
        text.includes("VS") && text.includes("Opp***1") &&
        text.includes("Opponent found") &&
        mm.cancelButton.disabled === true);
    mm.setStake({
        id: "london", name: "DOWNTOWN LONDON",
        entryFeeUnits: 1_000_000, environment: "london"
    }, 4);
    check("knockout seats render",
        allText(mm.element).includes("1 of 4 seats"));
    const cancelBtn = findByClass(mm.element, "b d")[0];
    cancelBtn.click();
    check("cancel search hands to onCancel once", cancels === 1);
}

// ---- B6 wallet ----
section("B6 wallet");
{
    const panel = new WalletPanel({
        doc: makeDocument(),
        rewardsClient: { async me() { return { ok: true, coins: 42 }; } }
    });
    panel.setMoneyRails({ demoTopupEnabled: true });
    panel.render({
        balance: toBalanceModel({
            available_balance: 2_000_000, locked_balance: 500_000,
            currency: "USDT"
        }),
        history: toHistoryModel([{
            id: "t1", type: "MATCH_WIN", amount: 1_800_000,
            created_at: "2026-12-17T10:00:00Z"
        }, {
            id: "t2", type: "PURCHASE", amount: -1_000_000,
            created_at: "2026-12-17T09:00:00Z"
        }])
    });
    const text = allText(panel.element);
    check("two cards: USDT + Coins, Demo tags",
        text.includes("USDT") && text.includes("Coins") &&
        text.includes("2.50 USDT") /* Step328 Batch E two-decimal format */ && has(panel.element, "two"));
    check("demo top-up labelled, deposit/withdraw soon (Wave 27 design)",
        text.includes("Demo top-up") &&
        text.includes("Deposit soon") &&
        text.includes("Withdraw soon"));
    const dep = findByClass(panel.element, "off")
        .find((n) => n.attributes["data-surface"] === "deposit");
    // Wave 27 Group C supersedes the listener-free pin: the
    // SOON button opens only the locked design screen.
    check("deposit soon opens design only, never a payment flow",
        dep && dep.disabled !== true &&
        dep.attributes["data-design-only"] === "true" &&
        (dep.listeners.click || []).length === 1);
    // RE-BASELINED Step357b: limits row sub-line copy.
    // RE-BASELINED Step421D1 (Batch D Wallet): design
    // Activity has no filter tabs; every row shows with
    // design labels.
    check("limits row + activity rows, no filter tabs",
        text.includes("Limits and time check") &&
        text.includes("Deposit limit, reminders, take a break") &&
        text.includes("Match won") &&
        !text.includes("Matches"));
}

// ---- B7 shop ----
section("B7 shop");
{
    const shop = new ShopView({
        document: makeDocument(),
        onNavigate: () => {},
        cuesClient: {
            async list() {
                return { ok: true, equipped: "classic", skins: [
                    { id: "classic", name: "Arena Classic",
                      priceUnits: 0, owned: true, equipped: true },
                    { id: "midnight", name: "Midnight",
                      priceUnits: 1_000_000, owned: false,
                      equipped: false }
                ] };
            }
        },
        rewardsClient: {
            async me() {
                return { ok: true, coins: 10, boards: [
                    { id: "b1", name: "Neon Board", owned: false,
                      priceUnits: 2_000_000 }
                ], temporarySkins: [] };
            }
        },
        profileClient: {
            async getMyProfile() {
                return { ok: true,
                    profile: { username: "Me", avatar: null },
                    cosmetics: {
                        badges: [{ id: "level-10", name: "Level 10",
                                   rarity: "common" }],
                        featuredBadges: [],
                        avatars: []
                    } };
            },
            async updateProfile() { return { ok: true }; }
        }
    });
    await shop.refresh();
    const text = allText(shop.element);
    check("tabs Cues/Skins/Badges/Avatars + deposit soon banner",
        ["Cues", "Skins", "Badges", "Avatars", "DEPOSIT SOON"]
            .every((t) => text.includes(t)));
    // RE-BASELINED Step387 (run152, Step385D money OFF):
    // equipped cue reads IN USE under YOURS; buyable cue
    // is BUY \u00b7 SOON disabled, no price pill while OFF.
    const soonBtns = [];
    walk(shop.element, (n) => {
        if (n.tagName === "BUTTON" &&
            allText(n).includes("BUY \u00b7 SOON")) soonBtns.push(n);
    });
    check("cues pane: equipped hero + real cue cards",
        text.includes("YOURS") &&
        text.includes("IN USE") &&
        text.includes("Arena Classic") &&
        text.includes("Midnight") &&
        text.includes("BUY \u00b7 SOON") &&
        // Step420D issue 13: catalogue price pill now
        // visible while money OFF, disabled + SOON.
        text.includes("1 USDT \u00b7 SOON") &&
        soonBtns.length > 0 &&
        // Step421D1 (Batch D CueBuy P1): BUY SOON pills are
        // preview doors to the BUY THIS CUE? sheet; only the
        // confirm inside the sheet is disabled SOON.
        soonBtns.every((b) => b.disabled !== true));
    check("skins pane: real board design with price",
        text.includes("Neon Board") && text.includes("2 USDT"));
    check("badges pane: earned copy, owned + locked badges",
        text.includes("Badges are earned, not bought") &&
        text.includes("Locked"));
    check("avatars pane: real catalogue with Owned/Locked",
        text.includes("Owned") && has(shop.element, "gd2"));
    shop.setTab(2);
    check("tab switch marks the pane on",
        shop.panes[2].className.includes("on") &&
        !shop.panes[0].className.includes(" on"));
}

// ---- B8 profile ----
section("B8 profile");
{
    const view = new ProfileView({
        document: makeDocument(),
        profileClient: {
            async getMyProfile() {
                return { ok: true,
                    profile: {
                        id: "me-1", username: "PlayerOne",
                        rating: 1372, level: 3, xp: 350,
                        matchesPlayed: 25, wins: 18, losses: 7,
                        winRate: 72, currentStreak: 3,
                        bestStreak: 6, highestStakeUnits: 10_000_000,
                        avatar: null
                    },
                    cosmetics: { badges: [], featuredBadges: [],
                                 avatars: [] },
                    play: { netUnits: 800_000 } };
            },
            async getHistory() {
                return { ok: true, history: [{
                    won: true, opponent: "PlayerTwo",
                    entryFeeUnits: 10_000_000, ratingDelta: 16,
                    xpAwarded: 132,
                    playedAt: "2026-12-17T10:00:00Z"
                }] };
            },
            async updateProfile() { return { ok: true }; }
        }
    });
    await view.refresh();
    const text = allText(view.element);
    check("two columns, identity card, UID copy, featured badges",
        has(view.element, "two") && text.includes("PlayerOne") &&
        text.includes("UID: me-1") && text.includes("Copy") &&
        text.includes("Featured badges"));
    check("stats grid + match history rows",
        has(view.element, "st") && text.includes("Win rate") &&
        text.includes("72%") && text.includes("vs PlayerTwo"));
    check("wallet pill in chrome", has(view.element, "wm"));
}

// ---- B9 leaderboard ----
section("B9 leaderboard");
{
    const entries = [1, 2, 3, 4].map((n) => ({
        id: `u${n}`, position: n, username: `Player${n}`,
        level: 10, rating: 2200 - n * 10, wins: 40, losses: 10,
        winRate: 80, totalWinningsUnits: 12_345_000_000,
        avatar: null
    }));
    const view = new LeaderboardView({
        document: makeDocument(),
        profileClient: {
            async getLeaderboard() {
                return { ok: true, entries, page: 1,
                         hasMore: false,
                         me: { ...entries[3], position: 4 } };
            }
        },
        leagueClient: {
            async getLeague() {
                return { ok: true, entries: entries.map((e) => ({
                    ...e, points: 50 - e.position, played: 5
                })), me: { ...entries[3], points: 12, played: 5 },
                weekEnd: "2026-12-21", reward: null,
                lastWeek: [] };
            }
        },
        authClient: { userId: "u4" }
    });
    await view.refresh();
    let text = allText(view.element);
    check("weekly league first: This week tab, league card, list",
        text.includes("This week") &&
        text.includes("Points are the rating you gained this week.") &&
        has(view.element, "p3d-board__list"));
    // RE-BASELINED Step357b (Step357 dedupe): pinned bar
    // labelled You at position 4, list does not repeat me.
    check("my-rank pinned bar, not duplicated in list",
        Boolean(view.youEl) &&
        allText(view.youEl).includes("You") &&
        allText(view.youEl).includes("4") &&
        !findByClass(view.element, "p3d-board__list")
            .some((l) => allText(l).includes("Player4")));
    await view.setMode("winnings");
    text = allText(view.element);
    check("total won tab: explainer + whole-USDT totals",
        text.includes("Lifetime prize money") &&
        text.includes("12,345 USDT"));
}

// ---- B10 seasons ----
section("B10 seasons");
{
    const view = new SeasonsView({
        document: makeDocument(),
        ws5Client: {
            async getSeason() {
                return { ok: true, seasonId: "2026-12",
                    endsAt: "2027-01-01T00:00:00Z",
                    rewards: {
                        BRONZE: { coins: 500 },
                        SILVER: { coins: 1000 },
                        GOLD: { coins: 2500, cueSkin: "royal-gold",
                                frame: "frame-gold" },
                        DIAMOND: { coins: 5000 }
                    } };
            },
            async getMySeason() {
                return { ok: true, seasonId: "2026-12",
                    tier: "GOLD", rating: 1372,
                    reward: { coins: 2500, cueSkin: "royal-gold",
                              frame: "frame-gold" },
                    ownedFrames: [] };
            }
        }
    });
    await view.refresh();
    const text = allText(view.element);
    check("season head, tier track, earn XP, your season",
        text.includes("Season 2026-12") &&
        has(view.element, "trk2") &&
        text.includes("Earn XP") && text.includes("+40 XP") &&
        text.includes("Your tier reward at season end"));
    check("no invented pass price",
        !text.includes("Unlock pass"));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
