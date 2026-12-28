// ============================================================
// WAVE 25 HOME: Claude design, real data, poolhome actions
// Run: node src/game3d/ui/tests/Wave25HomeTest.js
// ============================================================

import fs from "node:fs";
import LobbyView from "../LobbyView.js";
import {
    POOLHOME_ACTIONS, DOCK_TILES, resolvePoolHomeAction,
    dash, countdownLabel, leagueRowsAround, rewardCollectState
} from "../HomeView.js";
import { STAKE_TIERS } from "../../../match/StakeConfig.js";
import { makeDocument, allText, walk }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}
const read = (rel) =>
    fs.readFileSync(new URL(rel, import.meta.url), "utf8");

console.log("\nWAVE 25 HOME\n");

// A. Pure adapter helpers (Claude update contract).
{
    check("A1 null renders dash, values pass through",
        dash(null) === "—" && dash(undefined) === "—" &&
        dash(0) === "0" && dash("Gold") === "Gold");
    check("A2 countdown needs a real end time",
        countdownLabel(null) === "—" &&
        countdownLabel(1700000000000 + 26 * 3600e3,
            1700000000000).includes("1d 2h"));
    const entries = Array.from({ length: 20 }, (_, i) => ({
        id: `u${i}`, username: `p${i}`,
        position: i + 1, points: 100 - i
    }));
    const around = leagueRowsAround(entries, "u10", 7);
    check("A3 league slice keeps player + row below",
        around.length === 7 &&
        around.some((r) => r.id === "u10") &&
        around.some((r) => r.id === "u11"));
    check("A4 reward state never invents readiness",
        rewardCollectState(null).label === "—" &&
        rewardCollectState({ claimedToday: false })
            .label === "COLLECT" &&
        rewardCollectState({ claimedToday: true })
            .label === "CLAIMED");
    check("A5 every Claude action resolves to a real door",
        ["home", "profile", "shop", "wallet", "wallet.add",
            "settings", "play.1v1", "play.special",
            "tournaments", "challenges", "venue.select",
            "leaderboards", "pass", "rewards.collect", "mail",
            "friends", "invite", "cues", "clubs", "chat.open"]
            .every((a) => resolvePoolHomeAction(a)));
    check("A6 dock tiles are Mail/League/Cues/Clubs",
        DOCK_TILES.map((t) => t.label).join() ===
        "MAIL,LEAGUE,CUES,CLUBS");
}

// B. Home surfaces + wiring.
{
    const went = [];
    let collected = 0;
    const lobby = new LobbyView({
        authClient: { userId: "playerA", logout() {} },
        walletClient: { async getMyWallet() {
            return { ok: true,
                wallet: { availableBalance: 0 } };
        } },
        document: makeDocument(),
        onNavigate: (id) => went.push(id),
        onCollectDaily: async () => { collected += 1; }
    });
    const text = allText(lobby.element);
    const actions = [];
    walk(lobby.element, (n) => {
        const a = n.getAttribute &&
            n.getAttribute("data-action");
        if (a) actions.push(a);
    });

    check("B1 PLAY 1v1 present, largest hook (--big)",
        lobby.modeOneVsOneButton.className.includes("--big") &&
        allText(lobby.modeOneVsOneButton)
            .includes("PLAY 1v1") &&
        lobby.modeOneVsOneButton
            .getAttribute("data-action") === "play.1v1");
    check("B2 PLAY SPECIAL + venue strip of 16 real tiers",
        text.includes("PLAY SPECIAL") &&
        lobby.venueStripButtons.length === 16 &&
        STAKE_TIERS.length === 16 &&
        allText(lobby.venueStripEl)
            .includes(STAKE_TIERS[0].name) &&
        allText(lobby.venueStripEl)
            .includes(STAKE_TIERS[15].name));
    check("B3 SHOP centre + DEPOSIT SOON honest disabled",
        lobby.shopButton.textContent === "SHOP" &&
        lobby.depositButton.textContent === "DEPOSIT SOON" &&
        lobby.depositButton.disabled === true &&
        lobby.depositButton.listenerCount("click") === 0);
    // Wave 26 stale pin updated: chat slot now lives nested
    // in the prototype dock (.dkl), not as a direct child of
    // the Wave 25 dock; mount contract unchanged.
    // Step 214 Final Home: chat slot lives in the World
    // Chat row; dockEl is the tab bar.
    let chatInDock = false;
    walk(lobby._protoHome.element, (n) => {
        if (n === lobby.chatBarSlot) chatInDock = true;
    });
    check("B4 chat bar slot in World Chat row, mount kept",
        Boolean(lobby.chatBarSlot) &&
        lobby.chatBarSlot.getAttribute("data-chatbar-mount") ===
            "lobby" && chatInDock);
    // Wave 26 stale pin updated: prototype dock labels are
    // title-case and COLLECT reads Collect/Daily spin.
    check("B5 tab bar Ranks/Shop/PLAY/Clubs/Profile + spin",
        ["Ranks", "Shop", "PLAY", "Clubs", "Profile"]
            .every((l) => allText(lobby.dockEl).includes(l)) &&
        allText(lobby._protoHome.element)
            .includes("DAILY SPIN"));
    check("B6 left league + right season/event/promo/timed",
        text.includes("WEEKLY LEAGUE") &&
        text.includes("SEASON PASS") &&
        text.includes("EVENT · KNOCKOUTS") &&
        text.includes("CLUB CLASH") &&
        text.includes("CHALLENGES") &&
        text.includes("COACH & DRILLS"));
    check("B7 no fake balance/profile/league numbers at boot",
        lobby.balanceEl.textContent.includes("Loading") &&
        lobby.coinsButton.textContent.includes("—") &&
        lobby.xpTextEl.textContent === "— XP" &&
        lobby.uidEl.textContent === "UID —" &&
        lobby.leaguePointsEl.textContent === "—" &&
        !text.includes("2,500") && !text.includes("10482913") &&
        !text.includes("Gold II"));
    check("B8 poolhome data-actions across home",
        ["home", "profile", "uid.copy", "shop", "wallet.add",
            "play.1v1", "play.special", "venue.select",
            "leaderboards", "pass", "rewards.collect", "mail",
            "friends", "invite", "cues", "clubs"]
            .every((a) => actions.includes(a)),
        actions.join());

    // Real data in, real figures out (updateHome contract).
    lobby.updateHome({
        profile: { username: "rakib", level: 12,
            xp: 40, xpNext: 100, uid: "a3f90c1b" },
        wallet: { coins: 1250 },
        league: {
            weekEnd: "2099-01-04",
            reward: { name: "League cue" },
            me: { id: "u-9", position: 3, points: 77 },
            entries: [
                { id: "a", username: "ana", position: 1,
                    points: 90 },
                { id: "u-9", username: "rakib", position: 3,
                    points: 77 }
            ]
        },
        rewards: { claimedToday: false, coins: 1250 },
        season: { tier: "SILVER", rating: 1300 }
    });
    check("B9 updateHome feeds profile/coins/league/collect",
        lobby.identityLevelEl.textContent === "LEVEL 12" &&
        lobby.xpTextEl.textContent === "40/100 XP" &&
        lobby.uidEl.textContent === "UID A3F90C1B" &&
        lobby.coinsButton.textContent.includes("1,250") &&
        lobby.leaguePointsEl.textContent === "77" &&
        allText(lobby.leagueRowsEl).includes("rakib (you)") &&
        lobby.collectLabelEl.textContent === "COLLECT" &&
        lobby.seasonLabelEl.textContent.includes("SILVER"));

    // DEMO label only with the server demo-topup rail.
    check("B10 DEMO badge hidden before rails known",
        !lobby.demoBadgeEl.className.includes("--show"));
    lobby.setMoneyRails({ depositsEnabled: false,
        payoutsEnabled: false, demoTopupEnabled: true });
    check("B11 DEMO badge shows, deposit still SOON",
        lobby.demoBadgeEl.className.includes("--show") &&
        lobby.depositButton.textContent === "DEPOSIT SOON" &&
        lobby.depositButton.disabled === true);

    // Button -> real action map. Wave 26 stale pin updated:
    // proto dock Mail opens the mail drawer, proto Shop opens
    // the shop popup; Clubs/Cues/Invite legacy doors still
    // navigate by real id.
    lobby._protoHome.refs.mailButton.click();
    const mailOpened = lobby.protoPopups.isOpen("mail-drawer");
    lobby.protoPopups.closeAll();
    lobby.navEls.clubs.click();
    lobby.navEls.cues.click();
    lobby.navEls.affiliate.click();
    lobby._protoHome.refs.shopButton.click();
    lobby.protoPopups.closeAll();
    check("B12 dock/shop buttons navigate by real id",
        mailOpened &&
        went.join() === "clubs,cues,affiliate,shop",
        went.join());

    lobby.collectButton.click();
    check("B13 ready COLLECT claims via callback",
        collected === 1);
    lobby.setRewardsState({ claimedToday: true });
    lobby.collectButton.click();
    check("B14 claimed COLLECT opens rewards, no re-claim",
        collected === 1 &&
        went[went.length - 1] === "rewards" &&
        lobby.collectLabelEl.textContent === "CLAIMED");

    // Venue strip chooses into the guarded venue step.
    lobby.venueStripButtons[2].click();
    check("B15 venue strip opens venue step on that tier",
        lobby.isVenueStep() &&
        lobby.activeVenueIndex() === 2 &&
        lobby.card.className.includes("p3d-lobby--venue-step"));
    lobby.showModes();
    check("B16 back to modes restores home columns",
        !lobby.isVenueStep() &&
        !lobby.card.className.includes("venue-step"));

    // Mail badge mirrors into dock.
    lobby.setNotificationUnread(4);
    check("B17 dock mail badge mirrors unread",
        lobby.dockMailBadgeEl.textContent === "4");
    lobby.setNotificationUnread(0);
    check("B18 dock mail badge hides at zero",
        lobby.dockMailBadgeEl.className.includes("--hidden"));

    // Honest empty league.
    lobby.setLeague(null);
    check("B19 league unavailable is honest, not invented",
        allText(lobby.leagueRowsEl)
            .includes("League unavailable") &&
        lobby.leaguePointsEl.textContent === "—");
}

// C. Source pins: skin, responsive, no demo data copied.
{
    const home = read("../HomeView.js");
    const lobbySrc = read("../LobbyView.js");
    check("C1 staging skin tokens + Barlow Condensed",
        home.includes("#050605") && home.includes("#0B0E0A") &&
        home.includes("#EDEFE8") &&
        home.includes("Barlow Condensed") &&
        home.includes("--arena-"));
    check("C2 landscape 3-col + portrait stack",
        home.includes('"league centre right"') &&
        home.includes("orientation: portrait"));
    check("C3 Claude demo figures not copied into source",
        !home.includes("10482913") &&
        !lobbySrc.includes("10482913") &&
        !home.includes("Gold II"));
    check("C4 poolhome:action event emitted",
        lobbySrc.includes('"poolhome:action"'));
    check("C5 action map covers chat/settings/wallet",
        POOLHOME_ACTIONS["chat.open"].id === "chat" &&
        POOLHOME_ACTIONS.settings.id === "settings" &&
        POOLHOME_ACTIONS.wallet.id === "wallet");
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
