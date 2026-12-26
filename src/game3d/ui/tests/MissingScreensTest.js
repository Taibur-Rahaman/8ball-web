// STEP 214 MISSING BOARDS (21/22, 25/26, 29/30, 36/37, 86/87).
// Pure logic + rendered honest states + wiring pins. No DOM
// browser, no network: clients are local stubs.

import { readFileSync } from "node:fs";
import {
    BallInHandOverlay, LossCareView, applyHandedness,
    consecutiveLosses, countdownText,
    lossStreakForResult, lowerTier,
    shouldShowLossCare, tipSeen, markTipSeen
} from "../MissingScreens.js";
// Step 263 (A11 phase 6): the three door pages + models
// moved verbatim to the lazy module; imports follow.
import {
    StreakGoalsView, PrivateLoungeView, BuyAvatarView,
    avatarBuyModel, goalsModel, loungeModel
} from "../MissingScreensLazy.js";
import {
    normalizePreferences, resolvePreferences,
    validatePreferencePatch
} from "../../../../shared/preferences/preferences.js";
import SettingsView from "../SettingsView.js";
import { VIEW, isView } from "../ViewState.js";
import { makeDocument, allText, findByClass }
    from "./ProgressionUiTestSupport.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const main = read("../../main3d.js");
// Step 263: the sheet/base and lazy pages live in their
// own modules now; source pins read all three together.
const moduleSrc = read("../MissingScreens.js") +
    read("../MissingScreensLazy.js") +
    read("../missingScreensShared.js");

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else {
        failed += 1;
        console.log("  FAIL", label, detail ? `- ${detail}` : "");
    }
}

const L = (matchId) => ({ matchId, won: false });
const W = (matchId) => ({ matchId, won: true });

console.log("A. loss streak is real or it does not show");
check("A1 three leading losses count three",
    consecutiveLosses([L("a"), L("b"), L("c"), W("d")]) === 3);
check("A2 a win stops the count",
    consecutiveLosses([L("a"), W("b"), L("c")]) === 1);
check("A3 void rows are skipped, not counted",
    consecutiveLosses([L("a"),
        { matchId: "v", won: false, status: "VOID" },
        L("b"), L("c")]) === 3);
check("A4 unreadable rows never extend the claim",
    consecutiveLosses([L("a"), { matchId: "x" }, L("b")]) === 1 &&
    consecutiveLosses(null) === 0);
check("A5 current match already in history: no double count",
    lossStreakForResult({
        history: [L("now"), L("b"), L("c")], matchId: "now"
    }) === 3);
check("A6 current match not yet in history counts once on top",
    lossStreakForResult({
        history: [L("b"), L("c")], matchId: "now"
    }) === 3);
check("A7 care only on settled third-or-later loss",
    shouldShowLossCare({ won: false, settled: true, streak: 3 }) &&
    shouldShowLossCare({ won: false, settled: true, streak: 5 }) &&
    !shouldShowLossCare({ won: false, settled: true, streak: 2 }) &&
    !shouldShowLossCare({ won: true, settled: true, streak: 3 }) &&
    !shouldShowLossCare({ won: false, settled: false, streak: 3 }));
check("A8 lower venue is the real next tier down",
    lowerTier(2_000_000).name === "DOWNTOWN LONDON" &&
    lowerTier(1_000_000) === null && lowerTier(0) === null);

console.log("B. loss care renders real figures, dashes otherwise");
{
    const doc = makeDocument();
    const calls = [];
    const view = new LossCareView({
        document: doc,
        onPractice: () => calls.push("practice"),
        onLimits: () => calls.push("limits"),
        onHome: () => calls.push("home")
    });
    view.show({
        streak: 3, opponentName: "Rafi_88",
        entryFeeUnits: 2_000_000, ratingBefore: 1246,
        rating: 1234, ratingDelta: -12,
        balanceUnits: 10_400_000,
        today: { matches: 5, minutes: 52, netUnits: -4_400_000 }
    });
    const text = allText(view.element);
    check("B1 masked opponent, venue, entry, rating, balance",
        /Raf### won this one/.test(text) &&
        /SYDNEY HARBOUR LOUNGE/.test(text) &&
        /2\.00 USDT, not returned/.test(text) &&
        /1,246 → 1,234 \(-12\)/.test(text) &&
        /10\.40 USDT/.test(text), text.slice(0, 200));
    check("B2 care copy + MODEL practice + today line",
        /Three losses in a row/.test(text) &&
        /MODEL computer/.test(text) &&
        /DOWNTOWN LONDON/.test(text) &&
        /Today: 5 matches · 52 min · net -4\.4 USDT/.test(text));
    check("B3 no invented best shot, no coins",
        !/best shot/i.test(text) && !/coin/i.test(text));
    view.show({ streak: 4 });
    const bare = allText(view.element);
    check("B4 missing figures are dashes, streak named honestly",
        /4 losses in a row/.test(bare) && /—/.test(bare) &&
        /not available yet/.test(bare));
}

console.log("C. streak and goals from real history");
{
    // Wednesday 2026-12-16 local noon; week starts Mon 14th.
    const now = new Date(2026, 11, 16, 12).getTime();
    const at = (day) => new Date(2026, 11, day, 12).toISOString();
    const model = goalsModel({
        streak: {
            ok: true, streak: 3, best: 9,
            next: { name: "Seven Day", daysLeft: 4 }
        },
        yourGame: { longestRun: 5, potRate: 0.42 },
        history: [
            { matchId: "1", won: true, playedAt: at(16) },
            { matchId: "2", won: false, playedAt: at(15) },
            { matchId: "3", won: true, playedAt: at(14) },
            { matchId: "old", won: true, playedAt: at(7) }
        ],
        nowMs: now
    });
    check("C1 streak, next cue, week counts exclude last week",
        model.dayStreak === 3 && model.bestStreak === 9 &&
        model.nextCue.daysLeft === 4 && model.weekMatches === 3 &&
        model.weekWins === 2 && model.todayPlayed === true);
    check("C2 goals counted, capped at target",
        model.goals[0].done === 3 && model.goals[1].done === 2 &&
        model.goals[2].done === 3);
    check("C3 failed streak answer is null, never zero-faked",
        goalsModel({ streak: { ok: false }, history: [] })
            .dayStreak === null);

    const doc = makeDocument();
    const view = new StreakGoalsView({
        document: doc,
        leagueClient: {
            getStreak: async () => ({
                ok: true, streak: 3, best: 9,
                next: { name: "Seven Day", daysLeft: 4 }
            })
        },
        profileClient: {
            getYourGame: async () => ({
                ok: true,
                yourGame: { longestRun: 5, potRate: 0.42 }
            }),
            getHistory: async () => ({
                ok: true,
                history: [{ matchId: "1", won: true,
                    playedAt: new Date().toISOString() }]
            })
        }
    });
    await view.refresh();
    const text = allText(view.element);
    check("C4 shield is SOON, rewards not promised, MODEL named",
        /Streak shield · SOON/.test(text) &&
        /no promised reward/.test(text) &&
        /MODEL computer/.test(text) &&
        !/\+60|season XP and looks/i.test(text), text.slice(0, 200));
}

console.log("D. private lounge is the real waiting challenge");
{
    const now = Date.parse("2026-12-20T12:00:00Z");
    const challenge = {
        id: "ch1", isPrivate: true, entryFeeUnits: 0,
        slotsFilled: 1, size: 2, canCancel: true,
        category: "DUEL", tier: "FRIENDLY",
        expiresAt: new Date(now + 292_000).toISOString()
    };
    const model = loungeModel(challenge, now);
    check("D1 waiting, free, countdown from real expiry",
        model.state === "waiting" && model.free === true &&
        model.countdown === "04:52" && model.canCancel === true);
    check("D2 paid challenge never claims free/unranked",
        loungeModel({ ...challenge, entryFeeUnits: 2_000_000 },
            now).free === false);
    check("D3 expired and accepted states",
        loungeModel({ ...challenge,
            expiresAt: new Date(now - 1000).toISOString() },
            now).state === "expired" &&
        loungeModel({ ...challenge, slotsFilled: 2 }, now)
            .state === "accepted" &&
        countdownText("junk", now) === null);

    const doc = makeDocument();
    let cancelled = null;
    const view = new PrivateLoungeView({
        document: doc, now: () => now,
        challengeClient: {
            list: async () => ({ challenges: [] }),
            cancel: async (id) => {
                cancelled = id;
                return { ok: true };
            }
        }
    });
    view.showChallenge(challenge, "Rafi_88");
    const text = allText(view.element);
    check("D4 masked invitee, ready seat, no fake send-again",
        /Waiting for Raf###/.test(text) && /READY/.test(text) &&
        /INVITE SENT/.test(text) && !/send again/i.test(text));
    const ok = await view._cancel();
    check("D5 cancel goes through the real client",
        ok === true && cancelled === "ch1");
    view.stop();
}

console.log("E. buy avatar is honest SOON, never a fake purchase");
{
    const locked = avatarBuyModel({
        avatarId: "box-phoenix", owned: false, inUse: false,
        balanceUnits: 12_400_000
    });
    check("E1 locked: canBuy false, no price field, real balance",
        locked.canBuy === false && !("price" in locked) &&
        locked.balanceText === "12.40 USDT" &&
        /box/i.test(locked.howToEarn));
    check("E2 default avatars are owned, unknown id is null",
        avatarBuyModel({ avatarId: "flame" }).owned === true &&
        avatarBuyModel({ avatarId: "nope" }) === null);

    const doc = makeDocument();
    const view = new BuyAvatarView({
        document: doc,
        profileClient: {
            getMyProfile: async () => ({
                ok: true, profile: { avatar: "eight" },
                cosmetics: { avatars: [
                    { id: "box-phoenix", owned: false }] }
            }),
            updateProfile: async () => ({ ok: true })
        },
        walletClient: {
            getMyWallet: async () => ({
                ok: true,
                wallet: { availableBalance: 12_400_000 }
            })
        }
    });
    await view.showAvatar("box-phoenix");
    const text = allText(view.element);
    check("E3 SOON disabled buy, price not set, nothing charged",
        view.buyButton.disabled === true &&
        /BUY · SOON/.test(text) && /Not set yet/.test(text) &&
        /nothing can be charged/i.test(text) &&
        !/1 USDT/.test(text), text.slice(0, 200));
}

console.log("F. left-handed setting actually flips controls");
{
    check("F1 preference vocabulary carries leftHanded",
        normalizePreferences({ leftHanded: true }).leftHanded ===
            true &&
        resolvePreferences({}).leftHanded === false &&
        validatePreferencePatch({ leftHanded: true }).ok === true &&
        validatePreferencePatch({ leftHanded: "yes" }).ok === false);
    const classes = new Set();
    const root = {
        classList: {
            toggle: (name, on) =>
                on ? classes.add(name) : classes.delete(name)
        }
    };
    check("F2 applyHandedness toggles the mirror class",
        applyHandedness(root, true) === true &&
        classes.has("p3d-left-handed") &&
        applyHandedness(root, false) === false &&
        !classes.has("p3d-left-handed"));
    check("F3 CSS mirrors power, spin, fine-aim and shoot",
        /\.p3d-left-handed \.p3d-power\{/.test(moduleSrc) &&
        /\.p3d-left-handed \.p3d-english\{/.test(moduleSrc) &&
        /\.p3d-left-handed \.p3d-fineaim\{/.test(moduleSrc) &&
        /\.p3d-left-handed \.p3d-shoot\{/.test(moduleSrc));

    const doc = makeDocument();
    const patches = [];
    const settings = new SettingsView({
        document: doc,
        onChange: (patch) => patches.push(patch),
        onNavigateTrust: () => {}
    });
    settings.setPreferences({ leftHanded: false });
    const toggle = findByClass(settings.element,
        "p3d-settings__toggle-leftHanded")[0];
    check("F4 settings renders the left-handed switch + goals row",
        Boolean(toggle) &&
        /Streak and goals/.test(allText(settings.element)));
    if (toggle && toggle.click) {
        toggle.click();
    } else if (toggle && toggle._listeners?.click) {
        toggle._listeners.click.forEach((fn) => fn());
    }
    check("F5 flipping it reports the real patch",
        patches.some((p) => p.leftHanded === true),
        JSON.stringify(patches));
}

console.log("G. ball-in-hand overlay + tip once");
{
    const store = new Map();
    const storage = {
        getItem: (k) => store.get(k) || null,
        setItem: (k, v) => store.set(k, v)
    };
    let placed = 0;
    const doc = makeDocument();
    const overlay = new BallInHandOverlay({
        document: doc, storage, onPlace: () => { placed += 1; }
    });
    check("G1 hidden until ball-in-hand is active",
        overlay.setActive(false) === false &&
        overlay.setActive(true) === true &&
        /PLACE CUE BALL/.test(allText(overlay.element)) &&
        /First foul/.test(allText(overlay.element)));
    if (overlay.placeButton.click) {
        overlay.placeButton.click();
    } else {
        overlay.placeButton._listeners?.click
            ?.forEach((fn) => fn());
    }
    check("G2 PLACE asks the scene path", placed === 1);
    check("G3 tip seen once, then never again",
        tipSeen(storage) === false &&
        (markTipSeen(storage), tipSeen(storage) === true));
}

console.log("H. wiring pins (main3d, minimal)");
check("H1 four new views registered, ball-in-hand layered",
    isView(VIEW.LOSS_CARE) && isView(VIEW.STREAK_GOALS) &&
    isView(VIEW.PRIVATE_LOUNGE) && isView(VIEW.BUY_AVATAR) &&
    /VIEW\.LOSS_CARE, lossCareView\.element/.test(main) &&
    /ballInHandOverlay\.mount\(gameplay\.hud\.root\)/.test(main));
check("H2 loss care gated on server history + settled loss",
    /lossStreakForResult/.test(main) &&
    /shouldShowLossCare/.test(main) &&
    /ProfileClient\.getHistory\(10\)/.test(main));
check("H3 handedness applied from effective preferences",
    /applyHandedness\(document\.body/.test(main) &&
    /effectivePreferences\.leftHanded/.test(main));
check("H4 lounge + buy-avatar entry points wired",
    /onOpenLounge:/.test(main) && /onBuyAvatar:/.test(main) &&
    /"streak-goals"/.test(main));
check("H5 standing rules: no coins, no deposit sale in module",
    !/coin/i.test(moduleSrc.replace(/no coins[^\n]*/gi, "")) &&
    !/createDeposit|demoTopup/.test(moduleSrc));

check("H6 shop + admin reports actually mounted (live blank fix)",
    /shopView\.mount\(container\)/.test(main) &&
    /container\.appendChild\(adminReportsView\.element\)/
        .test(main));
// Step343 re-baseline: chrome.json FinalAvatarBuyP/L
// tabBar:false (Step340 PAGE_OF_VIEW null, pinned by
// Step340ShopTest); FinalGoalsP/L tabBar:true keeps "none".
check("H7 missing screens: tab bar per chrome.json, HUD top bar hidden",
    /\[VIEW\.STREAK_GOALS\]: "none"/.test(main) &&
    /\[VIEW\.BUY_AVATAR\]: null/.test(main) &&
    /name !== VIEW\.STREAK_GOALS/.test(main) &&
    /name !== VIEW\.BUY_AVATAR/.test(main));
check("H8 buy-avatar reachable from profile picker + shop strip",
    /onBuyAvatar: \(avatarId\) => \{\s*if \(openStep213Page\)/
        .test(main) &&
    /SHOP · PAID FROM YOUR BALANCE/
        .test(read("../ShopView.js")) &&
    /Earned, never sold/.test(moduleSrc));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
