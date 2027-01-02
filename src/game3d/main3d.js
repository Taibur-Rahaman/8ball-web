import "../style.css";
// Phone and tablet layout for every screen, and the boxes on the
// table picker. The rules carry their own weight (#app#app), because
// the views add their style blocks later than this file loads.
import "./ui/phone-fixes.css";
import "./ui/table-counts.css";

// ---- Pool3D and GameplayScene are NOT imported here ----
//
// They are loaded by startEngine() through a dynamic import().
// Between them they pull in three (568 kB) and Rapier (Wave 10:
// ~201 kB JS glue + a 2,021 kB binary .wasm asset; before that
// rapier3d-compat inlined the WASM as base64 in a 2,852 kB
// chunk), which together were 93% of a 3,675 kB entry chunk.
//
// Worse than the size: every one of those bytes had to arrive,
// parse and finish RAPIER's WASM init before the LOGIN FORM
// appeared, because the whole UI shell used to be built inside
// the `await GameplayScene.create(...)` try block below. A
// player looking at a sign-in box was waiting on a physics
// engine they could not yet reach.
//
// See startEngine() for why deferring it is safe rather than
// merely faster.
import { CameraModes } from "./camera/CameraModes.js";
import { staticPageRedirect } from "./staticPageRoute.js";

import NetworkManager from "../network/NetworkManager.js";
import AuthClient from "../network/AuthClient.js";
import { API_BASE } from "../network/apiConfig.js";
import WalletClient from "../network/WalletClient.js";

import ViewState, { VIEW } from "./ui/ViewState.js";
// Arena design: self-hosted fonts, then the theme sheet over the
// shipping views. ensureArenaTheme keeps itself last in <head>.
import "./ui/arenaFonts.js";
import { ensureArenaTheme } from "./ui/arenaTheme.js";
// Step 214B: admin branding overrides (images + colours).
import { loadBranding } from "./ui/branding.js";
import LoginView from "./ui/LoginView.js";
import { trackLaunch } from "./analytics/launchAnalytics.js"; // Step410: OFF unless endpoint set + privacy named
import { armFirstTapFullscreen } from "./ui/fullscreenApp.js"; // Step439: native-app fullscreen on first tap (Sir 27 Dec)
import LobbyView, { NAV_ICONS } from "./ui/LobbyView.js";
import LiveMatchCard from "./ui/LiveMatchCard.js";
import AppShell from "./ui/AppShell.js";
// ProfileView is LAZY since Step 259 (backlog A11 phase 4):
// a primary nav page that refetches on entry, loaded through
// ui/lazyView.js and idle-prefetched from the lobby. Its
// synchronous shell calls (setBalances from refreshHud,
// openSection from the cues/rewards home icons) queue and
// replay in lazyView, never dropped. CueShop/RewardsView
// ride with it (and with ShopView below).
// WalletPanel is LAZY since Step 309 (backlog A11,
// dedicated money-surface audit): the page refetches on
// every entry and its constructor is pure field init, so
// it loads through ui/lazyView.js with Deposit/Withdraw/
// Limits riding in the same chunk, idle-prefetched from
// the lobby. Its synchronous shell calls (setMoneyRails
// from the boot rails read, setEmailVerified from every
// session answer, the assigned onVerifyEmail /
// onPreviewTimeCheck callbacks) queue and replay in
// lazyView, never dropped; unknown rails still render
// SOON - only the server's word arms a rail.
// Leaderboard + Friends are LAZY since Step 255 (backlog A11
// phase 2): display pages that refetch on entry, loaded
// through ui/lazyView.js (idle-prefetched from the lobby
// like the WS5 pages - both are primary nav destinations).
// Their synchronous shell calls (setBalances from
// refreshHud, _status/showChallengeHint from watch/result
// paths) queue and replay in lazyView, never dropped.
import SpectatorResultView from "./ui/SpectatorResultView.js";
import ChatDrawer from "./ui/ChatDrawer.js";
import TableStay from "./ui/TableStay.js";
import ChatClient from "../network/ChatClient.js";
import DirectMessageClient from "../network/DirectMessageClient.js";
// ChallengesBoard is LAZY since Step 259 (backlog A11
// phase 4): a primary nav page that refetches on entry,
// loaded through ui/lazyView.js and idle-prefetched from
// the lobby. openForFriend (friend/club CHALLENGE) and
// setStatus (match-ready) queue and replay in lazyView.
import ChallengeClient from "../network/ChallengeClient.js";
// WS5 views (2026-12-13): seasons, clubs, replays + shot
// coach, all on Ws5Client. LAZY since Wave 8 perf
// (2026-12-15): display-only pages that refetch on entry, so
// they load through ui/lazyView.js on first entry (idle
// prefetch from the lobby) instead of blocking first paint
// on the sign-in form. Ws5Client rides with them.
import { createLazyView } from "./ui/lazyView.js";
// Wave 9 (2026-12-15): WHEN the engine starts is the gate's
// decision, not boot()'s - see engineGate.js. DOM-free, no
// three/Rapier, so it rides in the entry chunk safely.
import { createEngineGate } from "./engineGate.js";
// Notifications (2026-12-13, plan P5): the in-app list, on
// NotificationClient - the same thin fetch surface the
// notifications routes were built with. LAZY since Step 257
// (backlog A11 phase 3): refetched on entry, socket bound in
// open() (the existing delegate), onUnreadCount assigned in
// the load closure before any badge call can happen.
// Step 203: admin reported-messages review (read-only),
// over ChatClient.listAdminReports (Step 201 API).
// LAZY since Step 253 (backlog A11 phase 1): admin-only and
// opened rarely, so it loads through ui/lazyView.js on first
// entry like the WS5 views - and is deliberately NOT idle-
// prefetched, or every player would download it anyway.
import NotificationClient from "../network/NotificationClient.js";
// Affiliate / invite (2026-12-15, client changes §7): own code,
// link and invited-friends activity from /api/affiliate.
// Tracking only - no reward is promised anywhere on it.
// AffiliateView/AffiliateClient are lazy too (Wave 8 perf):
// see the WS5 note above. MatchResultView already imported
// AffiliateClient dynamically; dropping the static import
// here makes that split real instead of ineffective.
import { clearStoredRef } from "../network/affiliateRef.js";
// Settings (2026-12-15, client changes section 2 + 9):
// orientation, sound, vibration, allow-friends-to-watch.
// The view reports one-field patches; persistence and the
// forced presentation are wired below. LAZY since Step 257
// (backlog A11 phase 3): the synchronous setPreferences /
// setStatus calls from preference persistence queue and
// replay in ui/lazyView.js, never dropped, and never trigger
// the download by themselves.
import PreferencesClient from "../network/PreferencesClient.js";
import {
    applyPresentationClasses,
    attemptOrientationLock,
    rotateWholeScreen,
    releaseOrientationLock,
    presentationSwitchDeferred,
    editableFocused,
    readDeviceFacts
} from "./camera/presentationOrientation.js";
import {
    normalizePreferences,
    resolvePreferences,
    resolvedOrientation,
    PREFERENCES_STORAGE_KEY
} from "../../shared/preferences/preferences.js";
import SoundEngine, { TABLE_SPRITE_URL, COINS_URL } from "./audio/SoundEngine.js";
// Render quality (Wave 9): Auto/High/Low, device-local -
// see core/qualityLadder.js for why it is not an account
// preference. The ladder itself rides the lazy engine chunk
// with Pool3D; only these two pure helpers are needed here.
import {
    normalizeQualityMode,
    QUALITY_STORAGE_KEY
} from "./core/qualityLadder.js";
import { hudSafeArea as tableSafeArea, readDeviceInsets } from "./camera/hudSafeArea.js";
// ImpactListener, BallReturn, CueSkin and the CUE sizes are loaded
// with the engine in startEngine() (2026-12-08). Each of them imports
// three.js, and importing them up here put all of three (140 kB on
// the wire) into the very first download, alongside the sign-in
// form's own code and ahead of its fonts.
import CuesClient from "../network/CuesClient.js";
import RewardsClient from "../network/RewardsClient.js";
import ScreenAwake from "./ui/screenAwake.js";
import PageNav, {
    applyPageNavInset, playNavDecision,
    installCentralNavigation, enhanceLogoTargets,
    createHomeChip
} from "./ui/PageNav.js";
import { setDockFace } from "./ui/dock.js";
import CurrencyHud from "./ui/CurrencyHud.js";
import NavDrawer from "./ui/NavDrawer.js";
// ShopView is LAZY since Step 259 (backlog A11 phase 4):
// a nav page that refetches on entry, loaded through
// ui/lazyView.js and idle-prefetched from the lobby. Its
// synchronous shell calls (setMoneyRails from the boot
// rails read, setBalances from refreshHud, setTab from
// shop-badges) queue and replay in lazyView.
// ProtoVenues page is LAZY since Step 265 (backlog A11
// phase 7): a door page loaded through ui/lazyView.js and
// idle-prefetched from the lobby; its entry calls
// (setMode/selectTier) trigger the load and its shell state
// (setBalances/setBalance/setActivity) queues and replays
// in lazyView. ProtoMatchmaking stays statically imported:
// the searching screen appears the moment a queue joins
// with the entry held, and its Cancel button must never
// wait on a chunk.
import { ProtoMatchmaking } from "./ui/ProtoVenues.js";
import { watchTableCounts } from "./ui/TableCounts.js";
import FineAim from "./ui/FineAim.js";
import Haptics from "./audio/Haptics.js";
import { installTapFeedback } from "./audio/tapFeedback.js";
import SoundToggle from "./ui/SoundToggle.js";
// TournamentLobbyView + TournamentJoinDialog are LAZY
// since Step 267 (backlog A11 phase 8): the list is a door
// page (refresh on entry) and the dialog opens only on a
// join tap (show entry delegate; no escrow before its own
// Confirm), so they load through ui/lazyView.js and
// idle-prefetch from the lobby as a primary play
// destination (home EVENT / KNOCKOUTS door). Detail /
// Overlay / Result stay statically imported: PLAY YOUR
// MATCH, the waiting-room countdown/leave, the in-match
// bracket and the advance result card are instant
// server-event surfaces and must never wait on a chunk.
import TournamentDetailView from "./ui/TournamentDetailView.js";
import TournamentOverlay from "./ui/TournamentOverlay.js";
import TournamentResultView from "./ui/TournamentResultView.js";
import TournamentClient from "../network/TournamentClient.js";
import LobbyClient from "../network/LobbyClient.js";
import ResponsibleClient from "../network/ResponsibleClient.js";
import RealityCheck from "./ui/RealityCheck.js";
// FairPlayView / MutedBlockedView are LAZY since Step 253
// (backlog A11 phase 1): rarely opened, self-mounting on
// open(), so they load through ui/lazyView.js on first open
// instead of riding in the entry chunk. Not idle-prefetched.
import StreakChip from "./ui/StreakChip.js";
import EmoteBar from "./ui/EmoteBar.js";
import { presetHelloId } from "../../shared/constants/Emotes.js";
import {
    winnerPrizeUnits, platformFeePercentText, setDisplayFeeBps,
    modePrizeUnits, STAKE_TIERS
} from "../match/StakeConfig.js";
import InstallPrompt from "./ui/InstallPrompt.js";
// Step 213 (design artboards 90-103): Your game, Match
// history, Report a problem, Help, Add to Home Screen and
// the reconnect overlay. Display + intent only; the server
// owns every figure and the report store. Step 261
// (backlog A11 phase 5): the five pages are LAZY through
// ui/lazyView.js (first open loads TrustViews.js; refresh
// on entry refetches/rerenders) - only the reconnect
// overlay stays eager, because it must paint the instant a
// connection drops. Its shared style/formatter module
// (ui/trustShared.js) rides with it in the entry.
import { ReconnectOverlay, RECONNECT_WINDOW_SECONDS }
    from "./ui/ReconnectOverlay.js";
// SupportClient is LAZY since Step 269 (backlog A11
// phase 9): its sole shell use is the Report-a-problem
// page, itself lazy since Step 261, so it loads in that
// page's load closure instead of riding in the entry.
import { registerServiceWorker } from "./pwa/registerServiceWorker.js";
import AccountClient from "../network/AccountClient.js";
import ForgotPasswordView from "./ui/ForgotPasswordView.js";
import ResetPasswordView, { readResetToken } from "./ui/ResetPasswordView.js";
import { readShareTokenFromHash } from "./ui/shareLink.js";
import VerifyEmailView from "./ui/VerifyEmailView.js";
import TournamentSession, {
    TOURNAMENT_STATE, TERMINAL_STATES
} from "../tournament/TournamentSession.js";
import MatchResultView, { accepts as acceptsResult }
    from "./ui/MatchResultView.js";
// Step 214 missing boards (21/22, 25/26, 29/30, 36/37, 86/87).
import {
    BallInHandOverlay, LossCareView, applyHandedness,
    lossStreakForResult, shouldShowLossCare
} from "./ui/MissingScreens.js";
// StreakGoals/PrivateLounge/BuyAvatar are LAZY since Step
// 263 (backlog A11 phase 6): door pages that refetch or
// re-render on entry, loaded through ui/lazyView.js on
// first open (not idle-prefetched, like the Trust pages).
// showAvatar/showChallenge are entry delegates; stop()
// never triggers the download. BallInHand/LossCare above
// stay eager (instant on the live table / settled result).
// Step 223D missing pages (5/6 spin, 13/14 first game,
// 34/35 splash, 66/67 incoming challenge).
import {
    FirstGameView, IncomingChallengeView, ChallengeSentView,
    SplashOverlay, firstGameSeen, markFirstGameSeen,
    shouldShowFirstGame
} from "./ui/MissingPages223.js";
// DailySpin/Practice are LAZY since Step 263 (backlog A11
// phase 6): door pages that refresh/re-render on entry,
// loaded through ui/lazyView.js on first open (not idle-
// prefetched). PracticeView.show is an entry delegate.
// FirstGame/Incoming/Splash above stay eager (teach page /
// instant incoming challenge / boot splash).

import ProfileClient from "../network/ProfileClient.js";
import FriendsClient from "../network/FriendsClient.js";
import FairPlayClient, { REPORT_REASONS, MATCH_ID_PATTERN } from "../network/FairPlayClient.js";
import LeagueClient from "../network/LeagueClient.js";

import { formatUsdt } from "../shared/money.js";
import { maskUsername } from "../../shared/identity/maskUsername.js";
import { matchInfoFor } from "./ui/matchInfo.js";
import { practiceVenue } from "./ui/practiceVenue.js";
import { challengeFailureText } from "./ui/challengeTexts.js";
import { announceMoneyRails } from "./ui/moneyCopy.js";

// ============================================================
// 3D MATCH ENTRY POINT
// ============================================================
//
// Separate from src/main.js on purpose: that file boots the
// existing PixiJS 2D game, and mounting a second WebGL canvas
// into the same container would fight it. This entry is served
// at /pool3d.html and leaves the existing game untouched.
//
// ---- why the NetworkManager lives HERE ----
// paidGame:started is received by NetworkManager, and the only
// other instance of it is inside BallDemoScene on the 2D page -
// a different document, so its events can never reach this
// scene. Rather than open a second socket for a player who
// already has one, this page owns the match outright: one
// NetworkManager, one socket, one canvas. The 2D page keeps the
// legacy game and is not touched.
//
// ---- opening this page does NOT go online ----
// The manager is constructed but deliberately never connected
// here. No token is read, no socket is opened, and
// initializeNetwork() is only ever called from a real
// paidGame:started. Loading /pool3d.html is still purely local
// gameplay, exactly as before.
//
// To play a real match from the console:
//   await poolAuth.login("playerA", "testpass123")
//   poolNetwork.connect(poolAuth.accessToken)
//   poolNetwork.joinMatchmaking(1000000)
//   poolNetwork.readyPaidMatch(poolNetwork.matchId)

// The single client-side connection for this page.
const network = new NetworkManager();
// Step422 SAY HELLO queue. Step460E: it holds a preset ID,
// never the chip's words - the words went out as typed
// pool:chatText and the server refused every hello.
let pendingPresetHello = null;

// Set once the scene exists. Until then a match start is held in
// pendingMatchId rather than dropped - the server can start the
// match while Rapier's WASM is still loading.
let gameplay = null;

// Module scope so the match path can repaint the venue. Owned by
// boot(); nothing else assigns it.
let pool = null;

/**
 * Starts a practice game against the computer (2026-12-07): free,
 * on this device, nothing sent to the server. Waits for the table if
 * it is still loading, and is refused while a real match holds it.
 *
 * @returns {Promise<boolean>} whether the game started
 */
/**
 * The player's own avatar id, for their card in a practice game
 * (2026-12-08). Display only; the server's copy is the real one and
 * an online match's cards are drawn from the match roster instead.
 */
let myAvatar = null;
let myName = "";

/** The same picture on the Profile button of the bottom bar. */
function showMyAvatar(avatar, username = myName) {

    myAvatar = avatar || null;
    myName = username || "";
    setDockFace({ avatar: myAvatar, username: myName });

}

function refreshMyAvatar() {

    return ProfileClient.getMyProfile()
        .then((result) => {
            if (result && result.ok && result.profile) {
                showMyAvatar(result.profile.avatar,
                    result.profile.username);
            }
        })
        .catch(() => {});

}

/** Draws the avatars on the two player cards. Never throws. */
function paintSeatAvatars(players) {

    try {
        if (gameplay && gameplay.hud &&
            typeof gameplay.hud.setSeatAvatars === "function") {
            gameplay.hud.setSeatAvatars(players);
        }
        // Partner chips (§8, Wave 4) ride the same roster.
        if (gameplay && gameplay.hud &&
            typeof gameplay.hud.setSeatPartnerBadges === "function") {
            gameplay.hud.setSeatPartnerBadges(players);
        if (typeof gameplay.hud.setSeatLevels === "function") gameplay.hud.setSeatLevels(players);
        }
    } catch (error) {
        console.error("[avatar] cards failed:", error && error.message);
    }

}

/**
 * Turns the aim by `turn` radians, clockwise as the player sees the
 * table for a positive turn (2026-12-08, fine aim).
 *
 * The same conditions as a drag on the cloth: it must be this
 * player's go, the aim must be live, and the cue ball must not be
 * in hand. Which way "clockwise on the screen" is in the table's
 * own angle depends on how the camera is turned (upright and
 * sideways phones differ), so it is measured: the aim's far end is
 * projected before and after a small turn and the side it moved to
 * is read off the screen.
 *
 * @param {number} turn
 * @returns {boolean} whether the aim moved
 */
function turnAimOnScreen(turn) {

    const g = gameplay;

    if (!g || !g.aim || !g.turn || !g.cueBall || !pool || !pool.camera ||
        !Number.isFinite(turn) || turn === 0) {
        return false;
    }

    if (typeof g._humanMayAct === "function" && !g._humanMayAct()) {
        return false;
    }

    if ((g.ballInHand && g.ballInHand.active) ||
        typeof g.turn.canAim !== "function" || !g.turn.canAim()) {
        return false;
    }

    if (g.net && !g.net.isMyTurn) {
        return false;
    }

    const angle = g.aim.getAngle();
    const ball = g.cueBall.getPosition();
    const probe = 0.05;

    // The ball's position is a plain {x, y, z} from the physics
    // body; the camera's own position lends a vector to project
    // with, so this file still imports nothing from three.
    const project = (x, z) =>
        pool.camera.position.clone().set(x, ball.y || 0, z).project(pool.camera);

    const onScreen = (a) =>
        project(ball.x + Math.sin(a) * 2, ball.z + Math.cos(a) * 2);

    const origin = project(ball.x, ball.z);
    const before = onScreen(angle);
    const after = onScreen(angle + probe);

    // Screen y runs down and the projection's runs up, hence the
    // sign: a negative cross product here is a clockwise move.
    const cross =
        (before.x - origin.x) * (after.y - origin.y) -
        (before.y - origin.y) * (after.x - origin.x);

    const clockwise = cross < 0 ? 1 : -1;

    g.aim.setAngle(angle + turn * clockwise);

    return true;

}

/**
 * The cue skin the player chose (2026-12-08). A look only: it is
 * painted on this screen's cue and the game never reads it. The
 * choice is the server's (GET /api/cues); until it answers, or if
 * it does not, the cue is the free one.
 */
let cueSkin = null;
let equippedCue = "classic";

function applyCueSkin(skinId) {

    if (typeof skinId !== "string" || !skinId) {
        return;
    }

    equippedCue = skinId;

    syncCueToTurn();

}

/**
 * In an online match the cue on screen is the one whose turn it is:
 * mine on my turn, my opponent's on theirs (2026-12-08). Their
 * choice comes with the match (paidGame:started, players[].cueSkin),
 * checked by the server against what they own. Looks only.
 *
 * @returns {string} the skin the cue should wear right now
 */
function cueSkinForTurn() {

    const net = gameplay && gameplay.net;

    if (!net || !net.currentPlayerId ||
        net.currentPlayerId === net.localPlayerId) {
        return equippedCue;
    }

    const players = Array.isArray(network.matchPlayers)
        ? network.matchPlayers : [];

    const shooter = players.find((p) =>
        p && p.userId === net.currentPlayerId);

    return shooter && typeof shooter.cueSkin === "string"
        ? shooter.cueSkin
        : "classic";

}

/** Repaints the cue when the turn passes to a player with another skin. */
function syncCueToTurn() {

    try {
        if (cueSkin) {
            cueSkin.setSkin(cueSkinForTurn());
        }
    } catch (error) {
        console.error("[cue] skin failed:", error && error.message);
    }

}

/**
 * Equipped board design (Step427 deep-QA): the server's word
 * (rewards/me equippedBoard, ownership-checked there) tints
 * the table on this player's side. Until it answers the
 * venue table stands.
 */
let equippedBoard = null;

function applyBoardDesign(designId) {

    if (typeof designId !== "string" || !designId) {
        return;
    }

    equippedBoard = designId;

    try {
        if (pool && typeof pool.applyBoardDesign === "function") {
            pool.applyBoardDesign(designId);
        }
    } catch (error) {
        console.error("[board] skin failed:",
            error && error.message);
    }

}

/** Asks the server which cue this player uses. Never throws. */
function refreshEquippedCue() {

    return CuesClient.list()
        .then((result) => {
            if (result && result.ok && typeof result.equipped === "string") {
                applyCueSkin(result.equipped);
            }
        })
        .catch(() => {});

}

/**
 * Whether the console helpers (window.debugBalls and friends) are
 * put on the page: a development build, this computer, or staging.
 */
const DEBUG_HELPERS = Boolean(import.meta.env && import.meta.env.DEV) ||
    (typeof location !== "undefined" &&
        /^(localhost|127\.0\.0\.1|staging\.)/.test(location.hostname || ""));

async function startPractice(level, lobbyView) {

    if (fullscreenHandle) { fullscreenHandle.rearm(); } // Step439

    refreshEquippedCue();

    // Step452F: practice chat works locally (phrases, emoji
    // and keyboard shown as your own bubble; nothing sent).
    // It was setActive(false) while the HUD chat button stayed
    // visible, so Sir's tap did nothing.
    if (emoteBar) {
        emoteBar.setLocalMode(true);
        emoteBar.setActive(true);
    }


    if (!practice) {
        // Wave 9: the engine may not have started yet (the
        // lobby-idle warm-up had not fired, or this tap beat
        // it). Asking for the table IS the trigger; the status
        // line is the loading state while ~1.3 MB gzip of
        // three/Rapier downloads and initialises.
        lobbyView.setStatus("Setting up the table…");
        await ensureEngine();
        // The module loads just after the table; give it a moment.
        for (let i = 0; i < 20 && !practice; i += 1) {
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
    }

    if (!practice || !gameplay || gameplay.isNetworkMatch || !viewState) {
        lobbyView.setStatus(
            "Practice is not available right now. Try again in a moment.");
        return false;
    }

    // The venue picked on the Practice page, whatever was last played.
    showVenue(practiceVenue());

    // The player's own username on their seat (2026-12-07), from
    // their profile - the same name a real match shows. Read once
    // per signed-in player; the game does not wait for it, and the
    // seat says YOU until it arrives or if it never does.
    const userId = AuthClient.userId;
    const known = practiceName && practiceName.userId === userId
        ? practiceName.name
        : null;

    if (!practice.start(level, { playerName: known })) {
        return false;
    }

    // The player's avatar on their card (2026-12-08). Seat 1 is the
    // player, seat 2 the computer. Drawn at once with what is known,
    // and again when the server has answered - after the game has
    // started, whichever of the two is slower.
    paintSeatAvatars([{ seatNumber: 1, avatar: myAvatar }]);

    refreshMyAvatar().then(() => {
        if (practice && practice.active) {
            paintSeatAvatars([{ seatNumber: 1, avatar: myAvatar }]);
        }
    });

    if (!known && userId) {
        ProfileClient.getMyProfile().then((me) => {
            const name = me && me.ok && me.profile &&
                typeof me.profile.username === "string"
                ? me.profile.username.trim()
                : "";
            // Still the same player, signed in.
            if (name && AuthClient.userId === userId) {
                practiceName = { userId, name };
                practice.setPlayerName(name);
            }
        }).catch(() => {});
    }

    lobbyView.setStatus("");

    // Step460E: re-apply local chat NOW. The set at entry
    // ran before ensureEngine(), when emoteBar may not exist
    // yet (first practice tap beats the lobby warm-up) - the
    // HUD chat button then stayed dead for the whole game.
    if (emoteBar) {
        emoteBar.setLocalMode(true);
        emoteBar.setActive(true);
    }

    viewState.show(VIEW.MATCH);

    return true;

}

/**
 * A bot match: the practice queue filled (2026-12-13).
 *
 * The same table as practice — the game is local, the bot's turns
 * are driven by BotMatch (adaptiveBot + PracticeAI), and the
 * result is reported to the server once, at game over, so the
 * match row can close. No escrow, no wallet, no ready handshake:
 * the server already moved the row to PLAYING when it filled.
 *
 * `players` carries the bot seat's user id (the server's
 * BOT_FILLED payload); the driver needs it to report the winner.
 * If it is missing the game cannot be reported, so it refuses
 * rather than start a match that would strand the row.
 */
async function startBotMatch({ matchId, bot, botUserId, players }) {

    refreshEquippedCue();

    // Step452F: bot table chat is local like practice (see
    // startPractice); the opponent's pre-set lines still show
    // in the same speech bubble (Step 182, onBotChat below).
    if (emoteBar) {
        emoteBar.setLocalMode(true);
        emoteBar.setActive(true);
    }

    const humanUserId = AuthClient.userId;

    const seatId = botUserId ||
        (Array.isArray(players)
            ? (players.find((p) => p && p.userId !== humanUserId) || {})
                .userId
            : null);

    if (!matchId || !bot || !seatId || !humanUserId) {
        console.warn(
            "[bot-match] fill arrived without an id to play or " +
            "report — staying in the lobby.");
        return false;
    }

    // A practice game gives the table back first, the way a real
    // match does: the computer's name, the turn gate and the
    // practice HUD must not carry into a bot match.
    if (practice && practice.active) {
        practice.stop();
    }

    if (botMatch && botMatch.active) {
        botMatch.stop();
    }

    if (!gameplay) {
        // Wave 9: a bot fill can land before the lobby-idle
        // engine start has finished (or fired). The SEARCHING
        // screen - already showing "Opponent found -
        // starting…" - is the loading state; wait for the
        // table instead of refusing a match the server has
        // already moved to PLAYING.
        await ensureEngine();
    }

    if (!gameplay || gameplay.isNetworkMatch || !viewState) {
        return false;
    }

    // The venue picked on the Practice page, whatever was last played.
    showVenue(practiceVenue());

    const { createBotMatch } = await import("./bots/BotMatch.js");

    // Re-checked after the import: a real match may have started
    // while the module loaded, and a bot game must never take a
    // table a network match owns.
    if (!gameplay || gameplay.isNetworkMatch || !viewState) {
        return false;
    }

    const driver = createBotMatch(gameplay, {
        matchId,
        bot,
        botUserId: seatId,
        humanUserId,
        onGameOver: ({ winnerUserId }) => {
            // Once, at the end, fire-and-forget: the server closes
            // the row and the audit gets its result. A failed
            // report leaves the row PLAYING — residue, no money.
            network.reportBotMatchResult(matchId, winnerUserId);
        },
        onBotChat: ({ text, name }) => {
            // A pre-set line in the table's speech bubble, masked
            // and muted exactly like a networked opponent's.
            if (emoteBar) {
                emoteBar.showLocalLine(text, { name });
            }
        },
        onActivity: () => {
            // Once a minute while the game is live (Step 175):
            // the server's stale cleanup ages idleness, not
            // match age, so a long game is never cancelled
            // under its player. Fire-and-forget.
            network.reportBotMatchActivity(matchId);
        },
        onLeave: () => {
            botMatch = null;
            viewState.show(VIEW.LOBBY);
        }
    });

    botMatch = driver;

    if (!driver.start()) {
        botMatch = null;
        return false;
    }

    // Step460E: same first-entry race as practice - the
    // entry setLocalMode ran before ensureEngine(), when
    // emoteBar may not exist yet.
    if (emoteBar) {
        emoteBar.setLocalMode(true);
        emoteBar.setActive(true);
    }

    // The searching screen is done: clear the search state the
    // way a network match does, and open the table.
    if (shell) {
        shell.onMatchStarted();
    }

    viewState.show(VIEW.MATCH);

    return true;

}

/**
 * Paints the venue a stake will play in while the player waits for
 * an opponent (2026-12-07), so the match opens on its own rail
 * without a pause. A moment after the tap, so the searching screen
 * is drawn first. Cosmetic: the venue actually used is still the
 * one the server's entry fee names at the start of the match.
 */
// Venue strictness config (section 5): null = disabled,
// the shipped state. Set by the boot fetch; read at match
// start so the scene plays the rules the card advertised.
let venueStrictnessConfig = null;

/**
 * Hand the current match's fee + strictness config to the
 * scene. Practice (fee 0) is always full guide. A no-op
 * while the config is disabled beyond recording today's
 * profile, and safe before the scene exists.
 */
function applyVenueStrictness() {

    try {
        if (gameplay &&
            typeof gameplay.setVenueStrictness === "function") {
            gameplay.setVenueStrictness(
                network.matchEntryFee,
                venueStrictnessConfig,
                { practice: !network.matchEntryFee });
        }
    } catch (error) {
        console.warn(
            "[venue] could not apply strictness", error);
    }

}

/**
 * Shows a venue on the table: the one that was picked, when there is
 * one, else the one the entry fee names. An unknown or missing one is
 * London, never an error: a match is not held up by its look.
 */
function showVenue(venueId, entryFeeUnits = null) {

    if (!pool || typeof pool.applyEnvironmentForEntryFee !== "function") {
        return;
    }

    if (venueId) {
        pool.applyEnvironment(venueId);
    } else {
        pool.applyEnvironmentForEntryFee(entryFeeUnits);
    }

}

function prepareVenue(entryFeeUnits) {

    setTimeout(() => {
        try {
            if (pool && typeof pool.prepareEnvironmentForEntryFee === "function") {
                pool.prepareEnvironmentForEntryFee(entryFeeUnits);
            }
        } catch (error) {
            console.warn("[venue] could not prepare the venue", error);
        }
    }, 120);

}

// Module scope so the terminal handler can reach them. Owned by
// boot(); nothing else assigns them.
let matchResultView = null;

// The game's sound (2026-12-07). Null until the table exists; every
// use checks.
let gameSound = null;
let viewState = null;

// ============================================================
// SETTINGS + FORCED PRESENTATION (2026-12-15, section 2 + 9)
// ============================================================
//
// Read order per field: account (users.preferences, migration
// 063) then this device (localStorage) then the default -
// portrait on touch/phone, landscape on desktop, sound and
// vibration on, friends may watch. The vocabulary and the
// resolution live in shared/preferences; this block is the
// wiring: storage, the account sync, applying the forced
// presentation to the camera and the page classes, and the
// sound/haptics engines.
//
// A presentation switch applies at once in the lobby and
// between shots or turns in a match. Mid-shot it is held and
// re-checked on a short timer, so the table never rotates
// under moving balls.

let gameHaptics = null;
let soundToggle = null;
let settingsView = null;
let accountPreferences = null;
// The account the copy above belongs to. It is only ever
// applied, merged into or replaced while that same account
// is signed in: after a logout or an account switch the
// previous player's account choices (orientation, sound,
// allowWatch, board design, alerts) must not govern the
// next player until their own copy arrives. The device
// copy below is device-local by design and stays.
let accountPreferencesUserId = null;
let localPreferences = null;
let effectivePreferences = null;
let appliedOrientation = null;
let pendingOrientation = null;
let presentationTimer = null;

function readLocalPreferences() {

    let stored = null;

    try {
        const raw = localStorage.getItem(PREFERENCES_STORAGE_KEY);
        stored = raw ? JSON.parse(raw) : null;
    } catch {
        stored = null;
    }

    const local = normalizePreferences(stored);

    // Choices made before Settings existed live in the old
    // per-engine keys. They seed the device copy once, so a
    // player who muted the table last week opens Settings
    // and sees sound off, not a reset.
    try {
        if (local.sound === null) {
            const sound = localStorage.getItem("arena.sound");
            if (sound === "off" || sound === "on") {
                local.sound = sound === "on";
            }
        }
        if (local.haptics === null) {
            const haptics = localStorage.getItem("arena.haptics");
            if (haptics === "off" || haptics === "on") {
                local.haptics = haptics === "on";
            }
        }
    } catch {
        // Private window: defaults carry the visit.
    }

    return local;

}

function writeLocalPreferences() {

    try {
        localStorage.setItem(
            PREFERENCES_STORAGE_KEY,
            JSON.stringify(normalizePreferences(localPreferences)));
    } catch {
        // Remembered for this visit only.
    }

}

function readQualityMode() {

    try {
        return normalizeQualityMode(
            localStorage.getItem(QUALITY_STORAGE_KEY));
    } catch {
        return "auto";
    }

}

function writeQualityMode(mode) {

    try {
        localStorage.setItem(
            QUALITY_STORAGE_KEY, normalizeQualityMode(mode));
    } catch {
        // Remembered for this visit only, via the pool.
    }

}

function shotStateNow() {

    try {
        if (gameplay && gameplay.turn &&
            typeof gameplay.turn.getState === "function") {
            return gameplay.turn.getState();
        }
    } catch {
        return null;
    }

    return null;

}

function applyOrientationNow(orientation) {

    appliedOrientation = orientation;
    pendingOrientation = null;

    const app = document.getElementById("app");
    // Step450B: classes/whole-app rotation key off the PHYSICAL
    // viewport; camera dims are re-read after, because the
    // rotated container's layout size is the swapped shape.
    applyPresentationClasses(app, orientation,
        window.innerWidth || 1, window.innerHeight || 1, document);
    const width = (app && app.clientWidth) || window.innerWidth || 1;
    const height = (app && app.clientHeight) || window.innerHeight || 1;

    // Step452F (Sir phone): rotating by button changes no
    // physical viewport, so no window resize fires. Without
    // this the renderer kept the portrait buffer/aspect inside
    // the rotated landscape container and CSS stretched it:
    // squashed narrow strip, ellipse pockets, overlapping
    // controls. _onResize re-measures the swapped container
    // dims and its hook re-seeds camera aspect + safe area.
    if (pool && typeof pool._onResize === "function") {
        pool._onResize();
        if (typeof pool._scheduleResize === "function") pool._scheduleResize();
    }
    if (gameplay && gameplay.gameplayCamera && typeof gameplay.gameplayCamera.setAspect === "function") gameplay.gameplayCamera.setAspect(width / height);

    if (gameplay && gameplay.gameplayCamera) {

        gameplay.gameplayCamera.setPresentationOrientation(orientation);

        // The safe area follows the forced case at once, not
        // at the next resize.
        gameplay.gameplayCamera.setSafeArea(
            tableSafeArea(width, height, readDeviceInsets(document),
                orientation),
            width, height);

    }

}

function requestOrientation(orientation, options = {}) {

    if (orientation === appliedOrientation && !pendingOrientation) {
        return;
    }

    const deferred = presentationSwitchDeferred({
        view: viewState ? viewState.getCurrentView() : null,
        shotState: shotStateNow()
    });

    if (deferred && options.force !== true) {

        pendingOrientation = orientation;

        if (!presentationTimer) {
            presentationTimer = setInterval(() => {
                if (!pendingOrientation) {
                    clearInterval(presentationTimer);
                    presentationTimer = null;
                    return;
                }
                const stillDeferred = presentationSwitchDeferred({
                    view: viewState
                        ? viewState.getCurrentView() : null,
                    shotState: shotStateNow()
                });
                if (!stillDeferred) {
                    const next = pendingOrientation;
                    clearInterval(presentationTimer);
                    presentationTimer = null;
                    applyOrientationNow(next);
                }
            }, 250);
        }

        return;

    }

    applyOrientationNow(orientation);

}

/**
 * The account copy, only while its owner is the signed-in
 * account. Signed out, or a different account now signed
 * in, the copy is forgotten (not merely ignored) so it can
 * never resurface for a later player on this device.
 */
function currentAccountPreferences() {

    if (!accountPreferences) {
        return null;
    }

    if (!AuthClient.userId ||
            accountPreferencesUserId !== AuthClient.userId) {
        accountPreferences = null;
        accountPreferencesUserId = null;
        return null;
    }

    return accountPreferences;

}

function applyEffectivePreferences(options = {}) {

    if (!localPreferences) {
        localPreferences = readLocalPreferences();
    }

    effectivePreferences = resolvePreferences({
        account: currentAccountPreferences(),
        local: localPreferences,
        device: readDeviceFacts(window)
    });

    // Quality is device-local (see qualityLadder.js): it
    // joins the effective preferences for the Settings
    // screen, and the pool applies it - at once in the
    // lobby, held to a safe frame mid-shot by the ladder.
    effectivePreferences.quality = readQualityMode();

    if (pool) {
        pool.setQualityMode(effectivePreferences.quality);
    }

    // Step420B: Auto follows the viewport; portrait /
    // landscape force their branch as before.
    requestOrientation(resolvedOrientation(
        effectivePreferences.orientation,
        window.innerWidth, window.innerHeight), options);

    if (gameplay && gameplay.hud &&
        typeof gameplay.hud.setCelebrationMode === "function") {
        gameplay.hud.setCelebrationMode(
            effectivePreferences.shotCelebrations);
    }
    // Step427A: the pocket burst obeys the same setting.
    if (gameplay && gameplay.pocketFlash &&
        typeof gameplay.pocketFlash.setCelebrationMode ===
            "function") {
        gameplay.pocketFlash.setCelebrationMode(
            effectivePreferences.shotCelebrations);
    }
    if (gameplay &&
        typeof gameplay.setBigBallNumbers === "function") {
        gameplay.setBigBallNumbers(
            effectivePreferences.bigBallNumbers);
    }

    if (gameSound &&
        gameSound.muted === effectivePreferences.sound) {
        gameSound.setMuted(!effectivePreferences.sound);
    }

    // Wave 26: resolved soundVolume (percent, default 90)
    // drives the engine master gain; mute still wins inside
    // setVolume, so this is safe to apply unconditionally.
    if (gameSound &&
        typeof gameSound.setVolume === "function") {
        gameSound.setVolume(
            effectivePreferences.soundVolume / 100);
    }

    if (soundToggle) {
        soundToggle.render();
    }

    if (gameHaptics &&
        gameHaptics.enabled !== effectivePreferences.haptics) {
        gameHaptics.setEnabled(effectivePreferences.haptics);
    }

    if (settingsView) {
        settingsView.setPreferences(effectivePreferences);
    }

    // Step 214 (21/22): left-handed mirrors the thumb
    // controls (power/spin/fine-aim/shoot) via one class on
    // the body, so it applies in the lobby and mid-match.
    if (typeof document !== "undefined" && document.body) {
        applyHandedness(document.body,
            effectivePreferences.leftHanded === true);
    }

    return effectivePreferences;

}

// Step420B: turning the phone in Auto re-resolves the
// presentation (forced choices ignore resize, as before).
if (typeof window !== "undefined" &&
    typeof window.addEventListener === "function") {
    window.addEventListener("resize", () => {
        // Step454B: chat keyboard up - the shrink is not a
        // rotation. Re-resolving Auto here flipped short
        // portrait phones to landscape mid-typing, and
        // re-applying classes shrank the rotated fallback
        // to keyboard height. Focusout re-applies below.
        if (editableFocused(document)) {
            return;
        }
        // Step460A FINAL ratio: resize/auto-rotate re-resolves
        // PC landscape vs phone held shape at once.
        requestOrientation(resolvedOrientation(
            effectivePreferences &&
                effectivePreferences.orientation,
            window.innerWidth, window.innerHeight));
        if (appliedOrientation) {
            applyPresentationClasses(
                document.getElementById("app"), appliedOrientation,
                window.innerWidth || 1, window.innerHeight || 1,
                document);
        }
    });
    // Step454B: keyboard dismissed - settle the presentation
    // on the restored viewport (the resize that shrank it
    // was held above; the restore resize may race focus).
    document.addEventListener("focusout", () => {
        setTimeout(() => {
            if (editableFocused(document)) return;
            requestOrientation(resolvedOrientation(
                effectivePreferences &&
                    effectivePreferences.orientation,
                window.innerWidth, window.innerHeight));
            if (appliedOrientation) {
                applyPresentationClasses(
                    document.getElementById("app"),
                    appliedOrientation,
                    window.innerWidth || 1,
                    window.innerHeight || 1, document);
                if (pool && typeof pool._onResize === "function") {
                    pool._onResize();
                }
            }
        }, 60);
    });
}

/**
 * Step420B phone alerts: a browser notification while the
 * tab is hidden, only with permission the player granted
 * (asked when an alert toggle is switched on). The in-app
 * list and badge are unchanged either way.
 */
function maybePhoneAlert(title, body) {
    try {
        if (typeof document !== "undefined" &&
            document.hidden &&
            typeof Notification !== "undefined" &&
            Notification.permission === "granted") {
            new Notification(title, { body });
        }
    } catch {
        // Alerts are best-effort; the in-app list carries it.
    }
}

// The settings-pop volume slider (ProtoPopups) saves through
// PreferencesClient itself and announces the change here so
// the engine + device copy apply live, without waiting for
// the next account-preferences refresh. No server patch is
// sent from here - the popup already sent it.
if (typeof window !== "undefined" &&
    typeof window.addEventListener === "function") {
    window.addEventListener("arena:sound-volume", (event) => {
        const value = event && event.detail
            ? event.detail.soundVolume : null;
        if (!Number.isInteger(value) ||
            value < 0 || value > 100) {
            return;
        }
        if (!localPreferences) {
            localPreferences = readLocalPreferences();
        }
        localPreferences = normalizePreferences({
            ...localPreferences, soundVolume: value
        });
        writeLocalPreferences();
        if (currentAccountPreferences()) {
            accountPreferences = normalizePreferences({
                ...accountPreferences, soundVolume: value
            });
        }
        // Drag ticks (commit false) only move the gain;
        // the release commit runs the full apply.
        if (event.detail.commit) {
            applyEffectivePreferences();
        } else if (gameSound &&
            typeof gameSound.setVolume === "function") {
            gameSound.setVolume(value / 100);
        }
    });
}

/**
 * One Settings change: device copy at once, account sync
 * behind it, presentation and engines applied live. A failed
 * account sync is named on the Settings screen and the
 * device copy stays in charge.
 */
function changePreference(patch) {

    // Quality never syncs to the account: a High chosen on a
    // desktop must not force a weak phone to render High.
    if (patch && Object.prototype.hasOwnProperty.call(
        patch, "quality")) {

        writeQualityMode(patch.quality);
        applyEffectivePreferences();

        if (settingsView) {
            settingsView.setStatus("Saved on this device.");
        }

        return;

    }

    if (!localPreferences) {
        localPreferences = readLocalPreferences();
    }

    localPreferences = normalizePreferences({
        ...localPreferences, ...patch
    });
    writeLocalPreferences();

    // The account copy would otherwise win the read order
    // with the old value until the sync answers. Only the
    // signed-in account's own copy is merged into.
    if (currentAccountPreferences()) {
        accountPreferences = normalizePreferences({
            ...accountPreferences, ...patch
        });
    }

    applyEffectivePreferences();

    if (patch && patch.orientation) {
        // Opportunistic device lock; a refusal is fine, the
        // forced render branch carries the choice. Auto
        // releases any lock so the phone can turn freely.
        if (patch.orientation === "auto") {
            releaseOrientationLock();
        } else {
            attemptOrientationLock(patch.orientation);
        }
    }

    if (patch && (patch.alertChallenges === true ||
            patch.alertKnockout === true) &&
        typeof Notification !== "undefined" &&
        Notification.permission === "default" &&
        typeof Notification.requestPermission === "function") {
        Notification.requestPermission().catch(() => {});
    }

    if (!AuthClient.accessToken) {
        if (settingsView) {
            settingsView.setStatus(
                "Saved on this device. Sign in to keep it " +
                "on your account.");
        }
        return;
    }

    // Bound to the account that made the change: if it
    // signed out (or another account signed in) while the
    // PATCH was in flight, its answer is that account's
    // copy and must not become the next player's.
    const patchUserId = AuthClient.userId;

    PreferencesClient.patch(patch).then((result) => {

        if (AuthClient.userId !== patchUserId) {
            return;
        }

        if (result && result.ok) {
            accountPreferences =
                normalizePreferences(result.preferences);
            accountPreferencesUserId = patchUserId;
            applyEffectivePreferences();
            if (settingsView) {
                settingsView.setStatus("Saved to your account.");
            }
        } else if (settingsView) {
            // The failed patch is persisted as a dirty
            // pending patch (PreferencesClient) and retried
            // on boot, sign-in and Settings entry.
            settingsView.setStatus(
                "Saved on this device. Account sync will " +
                "retry automatically.");
        }

    }).catch(() => {});

}

/**
 * Fetches the account copy after sign-in or refresh.
 * Runs on boot, on sign-in/token refresh and on Settings
 * entry - the three moments a dirty pending patch is
 * retried. The retry goes FIRST: a failed PATCH persisted
 * its patch (PreferencesClient), and reading the stale
 * account copy before retrying it is what used to revert
 * the player's local choice. If the retry still fails, the
 * pending patch is overlaid on the account read, so the
 * account-first order can never revert a choice that is
 * still waiting to sync.
 */
function refreshAccountPreferences() {

    if (!AuthClient.accessToken) {
        // Signed out: no account copy may stay in charge.
        accountPreferences = null;
        accountPreferencesUserId = null;
        return Promise.resolve(null);
    }

    // Bound to the account signed in when the read began:
    // an answer that lands after a logout / account switch
    // belongs to the previous player and is dropped, never
    // applied over the next player's settings.
    const refreshUserId = AuthClient.userId;

    return PreferencesClient.retryPending()
        .then((retry) => {

            if (AuthClient.userId !== refreshUserId) {
                return null;
            }

            if (retry && retry.ok && retry.preferences) {
                // The retry's answer IS the fresh account
                // copy; a GET would only re-read it.
                accountPreferences =
                    normalizePreferences(retry.preferences);
                accountPreferencesUserId = refreshUserId;
                applyEffectivePreferences();
                return retry;
            }

            return PreferencesClient.get().then((result) => {

                if (AuthClient.userId !== refreshUserId) {
                    return null;
                }

                if (result && result.ok) {
                    accountPreferences = normalizePreferences({
                        ...result.preferences,
                        ...(PreferencesClient.pendingPatch() ||
                            {})
                    });
                    accountPreferencesUserId = refreshUserId;
                    applyEffectivePreferences();
                }

                return result;

            });

        }).catch(() => null);

}

// Held at module scope because the socket handlers below are
// bound before the views are built, and a tournament event may
// arrive at any time after that.
let tournamentDetailView = null;

// The player's journey through a bracket. Held here for the same
// reason: a tournament socket event can arrive before boot()
// finishes building the views.
let tournamentSession = null;

// The in-match bracket. A LAYER over VIEW.MATCH, deliberately not
// a ViewState entry - see TournamentOverlay's header.
let tournamentOverlay = null;

// The bracket-match result card. Also a layer, over the
// tournament detail screen, so dismissing it reveals the bracket
// rather than navigating to it.
let tournamentResultView = null;

// The paid-entry confirmation. A layer over the tournament list,
// so cancelling leaves the player exactly where they were.
let tournamentJoinDialog = null;

let pendingMatchId = null;

// Reconnect routing (Sir, 23 Dec 2026, superseding decision
// #4's lobby hold): when the server says a live match is
// waiting (match:liveMatch), the following paidGame:started
// routes straight back into that same match - no lobby card
// hold, no REJOIN tap while the 120s grace clock runs. The
// card component stays built but is hidden on this path.
let liveMatchCard = null;
let heldLiveMatch = null;

// Step 213 reconnect overlay: a layer over VIEW.MATCH, never
// a ViewState entry (registering it would hide the table).
// Built by boot(); the socket listeners in
// bindTerminalReturn() reach it through here and no-op
// until it exists.
let reconnectOverlay = null;

// Step 214: loss-care page (25/26), reached from the terminal
// handler below when the server history says third loss in a
// row. Built by boot(); null-safe until then.
let lossCareView = null;

// The AppShell, once boot() has built it. startNetworkMatch runs
// from a socket event that can arrive before boot() finishes, so
// it is reached through this rather than closed over.
let shell = null;

// A practice game against the computer (2026-12-07), built with the
// table in startEngine(); null until then. See PracticeMatch.
let practice = null;

// A bot match from the practice queue (2026-12-13), built on the
// fill in startBotMatch(); null until then. See BotMatch.
let botMatch = null;

// The signed-in player's username for their practice seat, once
// read from their profile: { userId, name }. Kept with the userId so
// a different player signing in on the same page never sees it.
let practiceName = null;

// Settles once startEngine() has finished, either way, so a tap on
// PRACTICE while the table is still loading can wait for it.
// Wave 9: null until the gate first starts the engine - boot()
// no longer starts it (see engineGate.js). ensureEngine() is
// the only way in; it latches engineReady to the gate's one
// shared promise.
let engineReady = null;

// The element the engine will build into, recorded by boot().
// Nothing can need the table before boot() has run (the socket
// is not connected until sign-in), and boot() itself only
// schedules - so this is always set before a start can fire.
let engineContainer = null;

const engineGate = createEngineGate({
    start: () => startEngine(engineContainer),
    // A scheduled (lobby-idle) start must not land on the
    // sign-in screen: if the player signed back out before
    // idle fired, skip it. Any other view is a signed-in
    // player, and warming the table there is the point.
    canStart: () => !viewState ||
        viewState.getCurrentView() !== VIEW.LOGIN
});

/**
 * Starts the engine now if it has not started, and returns the
 * promise that settles when it has finished (either way).
 * Every path that needs the table calls this first and waits
 * on its own loading state; calling it when the table is
 * already up is a resolved promise and no work.
 */
function ensureEngine() {

    engineReady = engineGate.ensure();

    return engineReady;

}

// Lazy display-only pages (Wave 8 perf): boot() registers
// them here; the first time the lobby is shown they are
// prefetched at idle, so navigation stays instant while the
// sign-in form never pays for them.
const lazyViewsToPrefetch = [];
let lazyPrefetchScheduled = false;

function scheduleLazyViewPrefetch() {

    if (lazyPrefetchScheduled || lazyViewsToPrefetch.length === 0) {
        return;
    }

    lazyPrefetchScheduled = true;

    // Step 413 (launch perf lane): prefetch is a courtesy,
    // never a tax. Two bounds the old all-at-once loop lacked:
    //
    //   - Save-Data / 2G-class links get NO speculative
    //     downloads. The prefetched door pages total several
    //     hundred kB; on a metered slow link that data and
    //     bandwidth belong to the lobby the player is looking
    //     at. First entry still loads the chunk on demand,
    //     exactly as a never-prefetched page does.
    //   - Otherwise preloads run ONE at a time, each awaited
    //     before the next idle slot, instead of ~15 chunk
    //     fetches racing the venue art and lobby API calls
    //     for the same connection. Order is registration
    //     order (primary doors first). A failed preload does
    //     not stop the rest and is not cached by lazyView,
    //     so first entry retries it.
    const connection = typeof navigator === "object"
        ? navigator.connection : null;
    if (connection && (connection.saveData ||
            connection.effectiveType === "slow-2g" ||
            connection.effectiveType === "2g")) {
        return;
    }

    const queue = [...lazyViewsToPrefetch];
    const run = async () => {
        for (const lazy of queue) {
            try {
                await lazy.preload();
            } catch {
                // Entry retries; see lazyView.
            }
        }
    };

    if (typeof requestIdleCallback === "function") {
        requestIdleCallback(run, { timeout: 3000 });
    } else {
        setTimeout(run, 1500);
    }

}

// pool:gameOver and pool:matchVoided are already handled by
// PoolNetworkAdapter for the TABLE. These extra listeners exist
// only to return the player to the lobby, and are attached once.
let terminalBound = false;

// QUICK CHAT (2026-12-08): six fixed phrases, online matches only.
// Built once the HUD exists; null until then, and every use checks.
let emoteBar = null;
// B4 HUD phrases button toggles the quick-chat bar.
if (typeof document !== "undefined") document.addEventListener("p3d:phrases", () => { if (emoteBar) emoteBar.toggle(); });

// ROTATE (Step 334, FinalMatch board control; Step424C fix):
// the HUD's rotate button emits p3d:rotate as a bare toggle.
// ROOT CAUSE of the landscape no-op: this handler used to ONLY
// attempt screen.orientation.lock() and never switch the
// presentation - on iOS, desktop and non-fullscreen Android
// the lock refuses silently, so the tap did nothing at all
// (and the HUD's viewport-derived target could even name the
// presentation already forced on screen). Now the tap flips
// the APPLIED presentation (the pending one, if a switch is
// held mid-shot) through changePreference - the same path as
// Settings: device + account persistence, the forced camera
// branch via applyEffectivePreferences/requestOrientation
// (still deferred while a shot is in flight), and the
// opportunistic device lock, whose refusal is fine because
// the forced render branch carries the choice on its own.
// An explicit valid detail.orientation is still honoured for
// any other emitter.
if (typeof document !== "undefined") {
    document.addEventListener("p3d:rotate", () => {
        // Step460A FINAL ratio (Sir, 29 Dec): PC landscape,
        // phone follows auto-rotate, desktop-site landscape
        // - no manual toggle target. Rotate button hidden;
        // any stray emitter re-applies the device ratio.
        if (emoteBar) emoteBar.close();
        requestOrientation(resolvedOrientation(
            effectivePreferences &&
                effectivePreferences.orientation,
            window.innerWidth, window.innerHeight),
            { force: true });
        applyPresentationClasses(
            document.getElementById("app"),
            appliedOrientation, window.innerWidth || 1,
            window.innerHeight || 1, document);
    });
}

// Long-press / right-click must not raise the copy-text menu
// over the game (Sir, 21 Dec 2026; CSS half in style.css).
// Real text fields and the copyable own-UID line keep theirs.
if (typeof document !== "undefined") {
    document.addEventListener("contextmenu", (event) => {
        const t = event.target;
        if (t && typeof t.closest === "function" && t.closest(
            'input, textarea, select, ' +
            '[contenteditable]:not([contenteditable="false"]), ' +
            ".p3d-profile__uid")) return;
        event.preventDefault();
    });
}

/** The username the server sent for a seat in the current match. */
function matchUsername(userId) {

    const players = Array.isArray(network.matchPlayers)
        ? network.matchPlayers
        : [];

    const seat = players.find((p) => p && p.userId === userId);

    return seat && typeof seat.username === "string" ? seat.username : null;

}

/** The other seat's masked name, or null when unknown. */
function opponentSeatName() {

    const players = Array.isArray(network.matchPlayers)
        ? network.matchPlayers : [];
    const seat = players.find(
        (p) => p && p.userId && p.userId !== AuthClient.userId);
    return seat && typeof seat.username === "string" &&
            seat.username
        ? maskUsername(seat.username) : null;

}

/**
 * Winner's prize for the live 1v1, display arithmetic only:
 * the server-reported entry fee through the same
 * modePrizeUnits the lobby/HUD print (pot less the configured
 * display fee). Null when the server never stated a fee -
 * the reconnect card then omits the figure, never guesses.
 */
function currentPrizeUnits() {

    const fee = network.matchEntryFee;
    if (!Number.isInteger(fee) || fee <= 0) return null;
    const prize = modePrizeUnits(fee, 2);
    return prize > 0 ? prize : null;

}

/** Server deadline -> client epoch ms, clock-skew corrected. */
function deadlineClientMs(payload) {

    const ms = payload && payload.reconnectDeadline
        ? Date.parse(payload.reconnectDeadline) : NaN;
    if (!Number.isFinite(ms)) return null;
    const skew = Number.isFinite(payload.serverNow)
        ? payload.serverNow - Date.now() : 0;
    return ms - skew;

}

/**
 * The one place a network match begins.
 *
 * matchId comes from NetworkManager, which took it from the
 * server's paidGame:started - never generated here. Identity is
 * the authenticated user recorded at login; the server still
 * derives its own from the socket handshake and ignores this.
 *
 * Duplicate events are safe: initializeNetwork() returns the
 * existing adapter when the matchId is unchanged.
 */
// ============================================================
// WATCHING A MATCH (2026-12-08; §9 finish 2026-12-15)
// ============================================================
//
// Two entry points ask the server (spectate:join): the friends
// list's LIVE · WATCH on a friend at a live table (by userId,
// any stake), and the lobby Watch strip's WATCH on a public
// high-stake match (by matchId, list from spectate:list). The
// server checks friendship-or-floor and the match, and answers
// spectate:joined with the two masked seats, or
// spectate:refused with a reason.
//
// A watched match runs through the SAME scene and adapter a played
// one does, with this client's own user id - which is in neither
// seat. So the adapter's isMyTurn is never true, nothing can be
// aimed, placed or shot, and the board simply follows the server
// (shot clock included). The server answers only seated players
// at the table; a watcher's one send is a fixed-phrase emote.
//
// What is different is owned here: the words on the exit sheet,
// the controls put away, the watcher count on the HUD, the
// spectator result card at the end (no money on it), and the
// way back - to wherever the watcher came from, so rejoining a
// still-live match is one more tap.

/** { matchId, origin, players } while only watching; else null. */
let watching = null;

// ---- THE LAST SHOT IS SEEN FIRST (2027-01-01) ----
//
// The owner: "after win stay minimum 5 seconds at the table." The
// server says "match over" together with the shot that won it, so
// that message waits here until the shot has been played and the
// table has been looked at. See ui/TableStay.js. The scene hears it
// through the same door (network.afterLastShot), so the match is
// not taken down under the shot.

/** Who walked away from which match: pool:playerForfeited. */
let leftTheTable = null;

/** The match whose end was heard at the table already. */
let endHeardFor = null;

const tableStay = new TableStay({
    atTable: () => Boolean(gameplay && viewState &&
        viewState.getCurrentView() === VIEW.MATCH),
    playing: () => gameplay._isVisualShotActive(),
    stays: (payload, shot) => {

        const me = AuthClient.userId;

        // The end of some other match, or the player who gave this
        // one up: nothing here to look at.
        if (payload.matchId !== network.matchId ||
            (leftTheTable && leftTheTable.userId === me &&
                leftTheTable.matchId === payload.matchId)) {
            return false;
        }

        // Without a last shot - the other one left, or ran out of
        // time - the winner stays to read why.
        return shot || payload.winnerId === me;

    },
    onRest: (payload) => {

        sayWhoWonAtTable(payload);

        if (!watching && lostForMoney(payload) &&
            payload.status !== "TOURNAMENT_ADVANCE") {
            askAfterLoss(payload.matchId);
        }

    }
});

network.afterLastShot = (payload, go) => tableStay.after(payload, go);

/** A settled match that this player lost. */
function lostForMoney(payload) {
    return payload.settled === true && Boolean(payload.winnerId) &&
        Boolean(AuthClient.userId) &&
        payload.winnerId !== AuthClient.userId;
}

/** What the page after a loss asks the server: { matchId, read }. */
let afterLoss = null;

/**
 * Three answers decide what the loser sees next. They are asked for
 * while the table is still in sight: asked for after it, the lobby
 * stood there until they came.
 */
function askAfterLoss(matchId) {

    if (!afterLoss || afterLoss.matchId !== matchId) {
        afterLoss = {
            matchId,
            read: Promise.all([
                ProfileClient.getHistory(10).catch(() => null),
                ProfileClient.getYourGame().catch(() => null),
                WalletClient.getMyWallet().catch(() => null)
            ])
        };
    }

    return afterLoss.read;

}

/**
 * The balls have stopped and the match is decided: nothing may lie
 * over the table now, and the table says who won. After a last shot
 * it knows already, from that shot's own result. Where no shot ended
 * the match, the server's word goes in by the same door.
 */
function sayWhoWonAtTable(payload) {

    // Read before it is put away: is the other one missing?
    const away = Boolean(reconnectOverlay &&
        reconnectOverlay.variant === "opponent");

    if (reconnectOverlay) {
        reconnectOverlay.hide();
    }

    if (tournamentOverlay) {
        tournamentOverlay.close();
    }

    if (!gameplay || gameplay.rules.gameOver === true) {
        return;
    }

    if (gameplay.hud &&
        typeof gameplay.hud.setOverReason === "function") {

        // Only what this screen has seen happen. A match can also
        // be decided while the player's own line was down.
        const late = gameplay._timeoutNotice;
        const left = away || (leftTheTable &&
            leftTheTable.matchId === payload.matchId);

        gameplay.hud.setOverReason(
            late && late.forfeit === true && late.mine !== true
                ? "Opponent ran out of time"
                : (left ? "Opponent left the match" : null));

    }

    gameplay._reconcileRules({
        gameOver: true,
        winnerId: payload.winnerId,
        players: (Array.isArray(network.matchPlayers)
            ? network.matchPlayers : []).map((p) => ({
            userId: p && p.userId,
            seat: p && p.seatNumber
        }))
    });

}

/**
 * The table of a match, played or watched, with nothing of the game
 * before on it. Display only: the server's first snapshot brings
 * everything that counts.
 */
function freshTable() {

    // Each seat's avatar, from the roster the server sent with the
    // match (2026-12-08).
    paintSeatAvatars(network.matchPlayers);

    // Its result has a page of its own, which opens after the stay.
    if (gameplay.hud &&
        typeof gameplay.hud.setMatchTable === "function") {
        gameplay.hud.setMatchTable(true);
    }

    // A game that ended on a foul left its word standing, so the
    // next match opened with FOUL across the table.
    gameplay.rules.lastResult = null;
    gameplay._timeoutNotice = null;

}

/**
 * ---- THE NEXT MATCH WAITS FOR NOBODY ----
 *
 * A knockout's next match can start while the end of the last one
 * is still in sight. That end is handed on now. It clears the match
 * id and the roster NetworkManager has just written for the new
 * match, so those are put back.
 */
function handOnTheLastEnd() {

    if (!tableStay.active) {
        return;
    }

    const next = network.matchId;
    const nextRoster = network.matchPlayers;

    tableStay.finish();

    network.matchId = next;
    network.matchPlayers = nextRoster;

}

/** Where the pending spectate:join came from: "friends"|"lobby". */
let pendingWatchOrigin = "friends";

/** (text, kind) => void: a line on the friends page. Set by boot. */
let watchNotice = null;

/** (text) => void: a line on the lobby. Set by boot. */
let watchLobbyNotice = null;

/** (matches) => void: the lobby Watch strip's list. Set by boot. */
let watchListSink = null;

/** The watched-match result card. Built by boot. */
let spectatorResultView = null;

/** Why the server refused, in a player's words. */
const WATCH_REFUSAL_WORDS = Object.freeze({
    NOT_PLAYING: "That match has just ended.",
    NOT_FRIENDS: "You can only watch a friend's match.",
    WATCH_DISABLED: "That player has turned off friend watching.",
    IN_A_MATCH: "You have a match of your own in progress.",
    YOUR_OWN_MATCH: "That's your own match.",
    FULL: "That match has as many watchers as it can take.",
    NOT_HIGH_STAKE: "That match is below the high-stakes floor, so only friends can watch it.",
    INVALID_PLAYER: "That match can't be watched.",
    UNAVAILABLE: "Watching isn't available right now. Try again."
});

function setWatchingUi(on) {

    const app = document.getElementById("app");

    if (app && app.classList) {
        app.classList.toggle("p3d-watching", on === true);
    }

    if (gameplay && gameplay.hud &&
        typeof gameplay.hud.setWatchMode === "function") {
        gameplay.hud.setWatchMode(on === true);
    }

}

/** A tap on LIVE · WATCH: asks. Nothing changes until it answers. */
function requestWatch(friend, waitedForEngine = false) {

    if (!friend || typeof friend.id !== "string" || !network.socket ||
        watching || (gameplay && gameplay.isNetworkMatch)) {
        return false;
    }

    if (!gameplay) {
        // Wave 9: the tap beat the lobby-idle engine start.
        // Wait for the table, then ask - once. The friends
        // page line is the loading state.
        if (waitedForEngine) {
            return false;
        }
        if (typeof watchNotice === "function") {
            watchNotice("Setting up the table…");
        }
        ensureEngine().then(() => {
            if (!requestWatch(friend, true) &&
                typeof watchNotice === "function") {
                watchNotice(WATCH_REFUSAL_WORDS.UNAVAILABLE);
            }
        });
        return true;
    }

    // The answers (spectate:joined / spectate:refused) are heard by
    // listeners bound once per socket. Until now that happened when
    // this player's first own match started; a player who watches
    // before ever playing needs them bound here.
    bindTerminalReturn();

    pendingWatchOrigin = "friends";
    network.socket.emit("spectate:join", { userId: friend.id });

    return true;

}

/** A tap on the lobby strip's WATCH: asks by match id (§9). */
function requestWatchMatch(match, waitedForEngine = false) {

    if (!match || typeof match.matchId !== "string" ||
        !network.socket || watching ||
        (gameplay && gameplay.isNetworkMatch)) {
        return false;
    }

    if (!gameplay) {
        // Wave 9: as requestWatch - wait for the table once,
        // with the lobby line as the loading state.
        if (waitedForEngine) {
            return false;
        }
        if (typeof watchLobbyNotice === "function") {
            watchLobbyNotice("Setting up the table…");
        }
        ensureEngine().then(() => {
            if (!requestWatchMatch(match, true) &&
                typeof watchLobbyNotice === "function") {
                watchLobbyNotice(WATCH_REFUSAL_WORDS.UNAVAILABLE);
            }
        });
        return true;
    }

    bindTerminalReturn();

    pendingWatchOrigin = "lobby";
    network.socket.emit("spectate:join", { matchId: match.matchId });

    return true;

}

/** The lobby poll wants the public watch list (§9). */
function requestWatchList() {

    if (!network.socket || watching) {
        return false;
    }

    bindTerminalReturn();
    network.socket.emit("spectate:list");

    return true;

}

/** The server admitted this client to a friend's match. */
function beginWatching(payload) {

    if (!payload || typeof payload.matchId !== "string" ||
        !Array.isArray(payload.players) || !gameplay || !viewState ||
        watching || gameplay.isNetworkMatch) {

        // Admitted but unable to show it: give the place back.
        if (network.socket) {
            network.socket.emit("spectate:leave");
        }

        return false;

    }

    if (practice && practice.active) {
        practice.stop();
    }

    // A bot match gives the table back the same way (2026-12-13):
    // its names, gate and HUD must not carry into a watched match.
    if (botMatch && botMatch.active) {
        botMatch.stop();
    }

    network.matchId = payload.matchId;
    // Step460E: a queued SAY HELLO belongs to MY next match,
    // never to a table I am only watching - and it is a
    // preset id now, drained in startNetworkMatch. (It used
    // to drain only here, as typed text the server refused,
    // so the hello never reached my own opponent at all.)
    network.matchPlayers = payload.players;

    const adapter = gameplay.initializeNetwork(
        payload.matchId,
        AuthClient.userId
    );

    if (!adapter) {

        network.matchId = null;
        network.matchPlayers = [];
        network.socket.emit("spectate:leave");

        return false;

    }

    watching = {
        matchId: payload.matchId,
        origin: pendingWatchOrigin === "lobby" ? "lobby" : "friends",
        players: payload.players
    };

    freshTable();

    // The table the two are playing at.
    showVenue(payload.venue, payload.entryFeeUnits);

    // Emote-only watchers (§9): the fixed phrases, no free text.
    if (emoteBar) {
        emoteBar.setWatcherMode(true);
        emoteBar.setLocalMode(false);
        emoteBar.setActive(true);
    }

    setWatchingUi(true);

    // EXIT leaves the watching, and forfeits nothing.
    gameplay.onExitRequested = () => stopWatching("");

    if (gameplay.hud && typeof gameplay.hud.setMatchInfo === "function") {
        gameplay.hud.setMatchInfo({
            tag: "WATCHING", prizeLabel: null, prizeText: null,
            // The watching pill names the table: the one that
            // was picked, or the one the entry names. Without
            // either, the kind of match the server reported.
            watchLabel: (() => {
                const tier = STAKE_TIERS.find((t) => payload.venue
                    ? t.id === payload.venue
                    : t.entryFeeUnits === payload.entryFeeUnits);
                return tier ? tier.name : ({
                    "1V1": "1v1", FRIENDS: "Friendly",
                    CHALLENGE: "Challenge",
                    TOURNAMENT: "Knockout"
                })[payload.mode] || null;
            })()
        });
        // After setMatchInfo, which clears the last match's count.
        // Wave 5: state the delay honestly on the pill -
        // DELAYED Ns, never LIVE, while a delay is on.
        if (typeof gameplay.hud.setBroadcastDelay === "function") {
            gameplay.hud.setBroadcastDelay(
                payload.broadcastDelaySeconds);
        }
        gameplay.hud.setWatcherCount(payload.watcherCount);
    }

    if (typeof watchLobbyNotice === "function") {
        watchLobbyNotice("");
    }

    viewState.show(VIEW.MATCH);

    return true;

}

/**
 * Ends the watching: tells the server, puts the table away and goes
 * back to the friends list with one line about why.
 *
 * `toFriends` false is for the one case where the player's OWN match
 * is about to start (see startNetworkMatch): the table is handed
 * straight over, and no other screen is shown in between.
 */
function stopWatching(text, { toFriends = true } = {}) {

    if (!watching) {
        return false;
    }

    const origin = watching.origin === "lobby" ? "lobby" : "friends";

    watching = null;

    if (spectatorResultView) {
        spectatorResultView.hide();
    }

    if (network.socket) {
        network.socket.emit("spectate:leave");
    }

    if (emoteBar) {
        emoteBar.setWatcherMode(false);
        emoteBar.setActive(false);
    }

    if (gameplay) {

        gameplay.onExitRequested = null;
        gameplay.leaveWatchedMatch();

        if (gameplay.hud && typeof gameplay.hud.setMatchInfo === "function") {
            gameplay.hud.setMatchInfo(null);
            if (typeof gameplay.hud.setBroadcastDelay === "function") {
                gameplay.hud.setBroadcastDelay(0);
            }
        }

    }

    setWatchingUi(false);

    if (toFriends) {

        // Back where the watcher came from (§9 leave/rejoin):
        // the friends list's LIVE button or the lobby strip is
        // right there for one more tap into a still-live match.
        if (viewState) {
            viewState.show(origin === "lobby" ? VIEW.LOBBY : VIEW.FRIENDS);
        }

        if (origin === "lobby") {
            if (text && typeof watchLobbyNotice === "function") {
                watchLobbyNotice(text);
            }
            requestWatchList();
        } else if (typeof watchNotice === "function") {
            watchNotice(text || "");
        }

    }

    return true;

}

function startNetworkMatch() {

    // Step439: at the table is where fullscreen matters most;
    // if the player had exited, one tap re-enters.
    if (fullscreenHandle) { fullscreenHandle.rearm(); }

    handOnTheLastEnd();

    // ---- MY OWN MATCH BEATS ONE I AM WATCHING ----
    //
    // A bracket match can start while this player is watching a
    // friend. The scene refuses to switch matches, so without this
    // the player's own table would never open and they would time
    // out of a match they paid to enter. The watching is dropped
    // first, and the new match's id and roster - which
    // NetworkManager has just written, and which the watch teardown
    // clears - are put back before anything reads them.
    if (watching) {

        const mine = network.matchId;
        const roster = network.matchPlayers;

        if (mine && mine !== watching.matchId) {

            stopWatching("", { toFriends: false });

            network.matchId = mine;
            network.matchPlayers = roster;

        }

    }

    refreshEquippedCue();

    const matchId = network.matchId;

    if (!matchId) {

        console.warn(
            "[pool-net] paidGame:started arrived with no " +
            "matchId - staying offline."
        );

        return null;

    }

    if (!gameplay) {

        // Scene not ready. Hold the id; startEngine() drains
        // this when it finishes. Wave 9: the arrival itself is
        // also the trigger to start the engine - a reconnect
        // or bracket match can land before the lobby-idle
        // warm-up fired, and the held match must not wait on
        // an idle callback that may never come. The SEARCHING
        // screen / lobby card already on screen is the
        // loading state.
        pendingMatchId = matchId;

        ensureEngine();

        console.log(
            "[pool-net] match started before the scene was " +
            "ready - queued:", matchId
        );

        return null;

    }

    // A practice game gives the table back first (2026-12-07): the
    // computer's name, the turn gate and the practice HUD must not
    // carry into a real match.
    if (practice && practice.active) {
        practice.stop();
    }

    // A bot match gives the table back the same way (2026-12-13).
    if (botMatch && botMatch.active) {
        botMatch.stop();
    }

    const adapter = gameplay.initializeNetwork(
        matchId,
        AuthClient.userId
    );

    freshTable();

    // Quick chat is for a table with another person at it.
    if (emoteBar) {
        emoteBar.setWatcherMode(false);
        emoteBar.setLocalMode(false);
        emoteBar.setActive(true);
        // Wave24-A: server decides friend/clubmate typing.
        if (network.socket) {
            network.socket.emit("pool:chatEligibility", {
                matchId: network.matchId
            });
        }
        // Step460E: the queued SAY HELLO goes now, as its
        // preset id through the bar - same cooldown and
        // relay-ack as a tapped phrase, bubble included.
        if (pendingPresetHello) {
            const helloId = pendingPresetHello;
            pendingPresetHello = null;
            emoteBar.send(helloId);
        }
    } else if (pendingPresetHello && network.socket &&
            network.matchId) {
        // No bar (sound/HUD setup failed): still send the
        // preset id; the opponent's bubble is the delivery.
        network.socket.emit("pool:emote", {
            matchId: network.matchId,
            id: pendingPresetHello
        });
        pendingPresetHello = null;
    }

    // If this table is a bracket match, the session moves to
    // PLAYING. Comparing against the session's OWN match id -
    // which came from the server's my-match - rather than
    // guessing from anything in the payload.
    const isBracketMatch = Boolean(
        tournamentSession &&
        tournamentSession.myMatch &&
        tournamentSession.myMatch.matchId === matchId);

    if (isBracketMatch) {

        tournamentSession.markPlaying(true);

    }

    // ---- THE IN-MATCH BRACKET (G5) ----
    //
    // The button appears only on a table that IS a bracket match,
    // decided by the SAME comparison that moves the session to
    // PLAYING - the session's own server-fetched my-match, never
    // anything in the payload. A 1v1 table gets no button, no
    // listener and no behaviour change of any kind.
    if (gameplay.hud &&
        typeof gameplay.hud.setTournamentAvailable === "function") {

        gameplay.hud.setTournamentAvailable(isBracketMatch);

    }

    // Opening reads the session that already exists. No second
    // tournament state source is created, nothing is fetched, and
    // the player does not leave VIEW.MATCH.
    gameplay.onTournamentRequested = () => {

        if (!tournamentOverlay || !tournamentSession) {
            return;
        }

        tournamentOverlay.show(tournamentSession.snapshot());

    };

    // ---- THE VENUE ----
    //
    // Chosen from what the SERVER reported in paidGame:started: the
    // table that was picked for a challenge, else the entry fee.
    // Never from the room this client clicked.
    // That is what makes both players land in the same venue,
    // and what makes a reconnecting player - who never picked a
    // room in this tab - land there too.
    //
    // Visual only, and applied once per match. An unknown or
    // absent fee falls back to the default venue rather than
    // failing: a paid match must never be blocked by a cosmetic
    // lookup.
    showVenue(network.matchVenue, network.matchEntryFee);

    // Venue strictness (section 5): the rules follow the
    // fee the SERVER reported, like the venue above, so
    // both seats play the same profile and a reconnecting
    // player lands on it too.
    applyVenueStrictness();

    // ---- WHAT IS AT STAKE, ON THE TABLE (ARENA) ----
    //
    // The design board's line and pill above the table. Built only
    // from what the server stated - the 1v1 stake it reported, or
    // the bracket this player's own session fetched - by the same
    // display arithmetic as the lobby's WINNER GETS.
    if (gameplay.hud &&
        typeof gameplay.hud.setMatchInfo === "function") {

        gameplay.hud.setMatchInfo(matchInfoFor({
            entryFeeUnits: network.matchEntryFee,
            free: network.matchMode === "CHALLENGE" &&
                network.matchEntryFee === 0,
            session: isBracketMatch ? tournamentSession : null
        }));

    }

    bindTerminalReturn();

    // ---- A NEW TABLE CLEARS THE PREVIOUS MATCH'S LAYERS ----
    //
    // This is the one authoritative "a match has begun" moment, so
    // it is the right place to retire anything left over from the
    // last one. Neither layer closed itself here before, and both
    // are absolutely positioned over the scene: a result card left
    // open would sit on top of the live 3D table, showing the
    // previous match's verdict while this one was being played.
    //
    // PLAY NEXT MATCH already closes the card on its own way out.
    // This covers every other route into a table - the detail
    // screen's PLAY, a reconnect, a rematch - so the guarantee
    // does not depend on which button was pressed.
    //
    // Closing is hiding: neither call readies, enters or
    // unsubscribes from anything.
    if (tournamentResultView) {
        tournamentResultView.close();
    }

    if (tournamentOverlay) {
        tournamentOverlay.close();
    }

    // The table is live: leave SEARCHING and show it. Until now
    // the lobby overlay sat on top of the running scene.
    if (shell && typeof shell.onMatchStarted === "function") {
        shell.onMatchStarted();
    }

    // The REJOIN loading line has done its job.
    if (typeof watchLobbyNotice === "function") {
        watchLobbyNotice("");
    }

    return adapter;

}

/**
 * Returns the player to the lobby when the match ends.
 *
 * A SECOND listener on events PoolNetworkAdapter already handles.
 * Socket.IO allows that, and the split is deliberate: the adapter
 * owns the table's reaction to a terminal event, the shell owns
 * navigation. Neither has to know about the other.
 *
 * Attached once. The scene's own handlers are idempotent, and so
 * is AppShell.onMatchEnded, so a duplicate event is harmless -
 * but a duplicate LISTENER would double every future one.
 */
function bindTerminalReturn() {

    if (terminalBound || !network.socket) {
        return false;
    }

    terminalBound = true;

    const backToLobby = () => {

        if (emoteBar) {
            emoteBar.setWatcherMode(false);
            emoteBar.setActive(false);
        }

        // A table with nothing at stake must not show the last
        // match's prize.
        if (gameplay && gameplay.hud &&
            typeof gameplay.hud.setMatchInfo === "function") {
            gameplay.hud.setMatchInfo(null);
        }

        if (shell && typeof shell.onMatchEnded === "function") {
            shell.onMatchEnded();
        }

    };

    // ---- ONLY A TERMINAL GAME OVER ENDS THE MATCH ----
    //
    // Two payloads are terminal and both are handled here:
    //
    //   settled:true                 the settlement committed
    //   settled:false +              the server decided the
    //   settlementPending:true       winner and the settlement
    //                                transaction then FAILED
    //
    // The second shape used to be dropped by this handler. That
    // left the losing case of a real-money match with no screen
    // at all - the player sat on a dead table while the server
    // had already finished the game and locked the escrows. It
    // now reaches MatchResultView, which renders it as pending
    // and shows no money.
    //
    // acceptsResult() is the SAME predicate the card uses, so
    // this gate and that gate cannot drift apart. The bare
    // pre-settlement announce, {matchId, winnerId} with neither
    // flag, is still refused by it and still does nothing here -
    // that announce is not terminal from the server's side.
    network.socket.on("notification:new", (notification) => {
        const kind = notification && notification.kind;
        const challengeKinds = ["CHALLENGE_INVITED",
            "CHALLENGE_JOINED", "FRIEND_REQUEST",
            "FRIEND_ACCEPTED", "CLUB_CHALLENGE"];
        if (challengeKinds.includes(kind) &&
            (!effectivePreferences ||
                effectivePreferences.alertChallenges !== false)) {
            maybePhoneAlert("8BallX",
                "A challenge or friend request is waiting.");
        } else if (kind === "CHALLENGE_STARTING" &&
            (!effectivePreferences ||
                effectivePreferences.alertKnockout !== false)) {
            maybePhoneAlert("8BallX",
                "Your knockout match is ready.");
        }
    });

    network.socket.on("match:liveMatch", (payload) => {

        if (!payload || !payload.matchId) {
            return;
        }

        // Sir, 23 Dec 2026 (supersedes decision #4's lobby
        // hold): exit mid-match -> splash -> straight back
        // into the SAME match while the 120s window is open,
        // never dumped on Home behind a REJOIN tap while the
        // grace clock keeps running. The server emits
        // paidGame:started immediately after this event and
        // onPaidGameStarted routes it to the table; nothing
        // is held. The belt below covers a paidGame:started
        // that somehow landed first. A null deadline (second
        // tab, no clock) routes the same way.
        heldLiveMatch = null;

        if (liveMatchCard) {
            liveMatchCard.hide();
        }

        if (network.matchId === payload.matchId &&
            viewState &&
            viewState.getCurrentView() !== VIEW.MATCH) {
            startNetworkMatch();
        }

    });

    // ---- STEP 213 RECONNECT OVERLAY ----
    // Self: the socket itself dropped while a match is on
    // screen (socket.io keeps retrying; "connect" is the
    // return). The server's exact grace deadline cannot be
    // sent to the player who dropped, so the countdown
    // (FinalReconnectP/L) runs from the drop this client
    // observed plus the real 120s window. That is the
    // conservative direction: the server arms its clock
    // when IT detects the drop, never earlier, so this
    // countdown can only understate the time left.
    network.socket.on("disconnect", () => {
        // A decided match has nothing to reconnect to: its result
        // is here already, and comes up now.
        tableStay.finish();
        if (reconnectOverlay && network.matchId &&
            viewState &&
            viewState.getCurrentView() === VIEW.MATCH) {
            reconnectOverlay.showSelf({
                deadline: Date.now() +
                    RECONNECT_WINDOW_SECONDS * 1000,
                opponentName: opponentSeatName(),
                onRetry: () => {
                    if (network.socket &&
                        !network.socket.connected) {
                        network.socket.connect();
                    }
                }
            });
        }
    });

    network.socket.on("connect", () => {
        if (reconnectOverlay &&
            reconnectOverlay.variant === "self") {
            reconnectOverlay.hide();
        }
    });

    // Opponent: pool:playerDisconnected is the server's real
    // notice ({matchId, playerId} - no deadline, no name).
    // The name comes from the match roster, masked for
    // match context (decision #12). The card clears on
    // pool:playerReconnected, on match activity that proves
    // the opponent is back (a shot result or a turn change)
    // and on any terminal event below.
    network.socket.on("pool:playerDisconnected", (payload) => {
        if (!reconnectOverlay || !payload ||
            payload.matchId !== network.matchId ||
            !payload.playerId ||
            payload.playerId === AuthClient.userId ||
            watching) {
            return;
        }
        const name = matchUsername(payload.playerId);
        reconnectOverlay.showOpponent({
            name: name ? maskUsername(name) : null,
            prizeUnits: currentPrizeUnits(),
            deadline: deadlineClientMs(payload)
        });
    });

    // The exact grace deadline, sent by the server once the
    // timer is armed (pool:playerDisconnected itself carries
    // none - it fires before arming). Only updates a card for
    // the same opponent; never invents a countdown locally.
    network.socket.on("pool:playerReconnectDeadline",
        (payload) => {
            if (!reconnectOverlay || !payload ||
                payload.matchId !== network.matchId ||
                !payload.playerId ||
                payload.playerId === AuthClient.userId ||
                watching) {
                return;
            }
            const name = matchUsername(payload.playerId);
            reconnectOverlay.showOpponent({
                name: name ? maskUsername(name) : null,
                prizeUnits: currentPrizeUnits(),
                deadline: deadlineClientMs(payload)
            });
        });

    // The opponent is back at the table (server emits this
    // from pool:syncState when a seat that was marked away
    // returns): the OppAway card clears at once, not only
    // when the next shot or turn change happens to prove it.
    network.socket.on("pool:playerReconnected", (payload) => {
        if (!reconnectOverlay || !payload ||
            payload.matchId !== network.matchId ||
            !payload.playerId ||
            payload.playerId === AuthClient.userId) {
            return;
        }
        if (reconnectOverlay.variant === "opponent") {
            reconnectOverlay.hide();
        }
    });

    for (const event of ["pool:shotResult", "pool:turnChanged"]) {
        network.socket.on(event, () => {
            if (reconnectOverlay &&
                reconnectOverlay.variant === "opponent") {
                reconnectOverlay.hide();
            }
        });
    }

    network.socket.on("pool:playerForfeited", (payload) => {
        leftTheTable = payload && payload.matchId
            ? { matchId: payload.matchId, userId: payload.userId }
            : null;
    });

    network.socket.on("pool:gameOver", (payload) => tableStay.after(payload, () => {

        if (reconnectOverlay) reconnectOverlay.hide();

        // A match this client was only WATCHING ends on the
        // spectator result card (§9): who won and the two masked
        // seats, no money - the watcher won and lost nothing.
        // The card's back tap is what leaves the room and goes
        // back where the watcher came from. Without a card (boot
        // race), the old one-line return stands.
        if (watching) {

            if (payload && payload.matchId === watching.matchId &&
                (payload.settled === true || acceptsResult(payload))) {

                const winner = matchUsername(payload.winnerId);

                // This card comes up over the table itself, so the
                // table's own words make way.
                if (gameplay && gameplay.hud &&
                    typeof gameplay.hud.endIsToldElsewhere ===
                        "function") {
                    gameplay.hud.endIsToldElsewhere();
                }

                if (spectatorResultView && spectatorResultView.show({
                    winnerName: winner,
                    players: watching.players,
                    backLabel: watching.origin === "lobby"
                        ? "BACK TO LOBBY"
                        : "BACK TO FRIENDS"
                })) {
                    if (emoteBar) {
                        emoteBar.setActive(false);
                    }
                } else {
                    stopWatching(winner
                        ? `${winner} won the match you were watching.`
                        : "The match you were watching has ended.");
                }

            }

            return;

        }

        if (!payload ||
            (payload.settled !== true && !acceptsResult(payload))) {
            return;
        }

        // The match is over, so the in-match bracket goes with it.
        // Closed BEFORE any navigation below, or the board would
        // be left hanging over whichever screen comes next.
        // Closing is hiding: it readies nothing and unsubscribes
        // from nothing.
        if (tournamentOverlay) {
            tournamentOverlay.close();
        }

        // The shell's own teardown runs either way: it clears the
        // searching state and re-arms Play. Only the destination
        // differs.
        backToLobby();

        // ---- A BRACKET MATCH ENDS IN THE TOURNAMENT ----
        //
        // `status` is the SERVER's, set by settleMatch when it
        // recognised a zero-fee tournament match. A bracket match
        // moves no money, so the money result card would show a
        // 0 USDT pot and a stake of nothing - true, and useless.
        // The player wants the bracket.
        //
        // Advancement itself is NOT triggered here. The server
        // already did it in the same funnel that emitted this
        // event; this only decides which screen to show.
        if (payload && payload.status === "TOURNAMENT_ADVANCE") {

            // The session refetch goes FIRST and is not waited on.
            // It clears myMatch and re-reads the player's standing;
            // its onRefresh pushes the fresh snapshot into the card
            // through applySnapshot() below, so a card shown before
            // the refetch lands is upgraded in place rather than
            // being drawn twice.
            if (tournamentSession) {
                tournamentSession.handleMatchEnded();
            }

            // The bracket underneath, so dismissing the card
            // reveals it rather than navigating anywhere.
            if (viewState) {
                viewState.show(VIEW.TOURNAMENT_DETAIL);
            }

            // ---- THE RESULT (G6) ----
            //
            // A bracket match moves no money, so this card shows
            // no pot and no stake. What it does show is the rating
            // and XP the server just committed - which this client
            // received and discarded until now - and a prize only
            // once finalisation has actually paid one.
            //
            // Nothing here readies or enters the next match. That
            // stays behind the bracket's own PLAY button (G3), so
            // a card dismissed by reflex cannot start a real-money
            // game.
            if (tournamentResultView && tournamentSession) {

                tournamentResultView.show(
                    payload, tournamentSession.snapshot());

            }

            return;

        }

        // The result card replaces the lobby for a terminal
        // payload. acceptsResult() is the gate - a voided payload
        // and the bare pre-settlement announce never get here,
        // and if the card refuses one the player simply lands in
        // the lobby. A settlement-pending payload IS shown, as
        // the pending card; see MatchResultView.
        if (matchResultView && viewState &&
            acceptsResult(payload)) {

            const showResult = () => {
                if (matchResultView.show(payload)) {
                    viewState.show(VIEW.RESULT);
                    // Heard at the table already, if it was
                    // seen there.
                    if (gameSound &&
                        endHeardFor !== payload.matchId) {
                        gameSound.chime(
                            matchResultView.won === true);
                    }
                    // Step353 batch6: balance-now + today
                    // footer figures are server reads the
                    // gameOver payload does not carry; they
                    // join the card when they land (same
                    // match only, applyResultDetail guards).
                    if (payload.settled === true) {
                        Promise.all([
                            WalletClient.getMyWallet()
                                .catch(() => null),
                            ProfileClient.getYourGame()
                                .catch(() => null),
                            // Step421E1: own best shot from
                            // the server replay summary
                            // (real shot/score/potted only).
                            import("../network/Ws5Client.js")
                                .then((m) => m.default
                                    .getMyReplays())
                                .catch(() => null)
                        ]).then(([wallet, yourGame,
                                replays]) => {
                            const g = yourGame &&
                                yourGame.ok
                                ? yourGame.yourGame : null;
                            matchResultView
                                .applyResultDetail({
                                    matchId: payload.matchId,
                                    balanceUnits:
                                        wallet?.wallet &&
                                        Number.isFinite(
                                            wallet.wallet
                                                .availableBalance)
                                            ? wallet.wallet
                                                .availableBalance
                                            : null,
                                    today: g ? {
                                        matches:
                                            g.todayMatches,
                                        minutes:
                                            g.todayMinutes,
                                        netUnits:
                                            g.todayNetUnits
                                    } : null,
                                    bestShot: (() => {
                                        const list = replays &&
                                            Array.isArray(
                                                replays.replays)
                                            ? replays.replays
                                            : [];
                                        const hit = list.find(
                                            (r) => r &&
                                                String(r.matchId) ===
                                                String(payload
                                                    .matchId));
                                        return hit &&
                                            hit.bestShot
                                            ? hit.bestShot
                                            : null;
                                    })()
                                });
                        }).catch(() => {});
                    }
                }
            };

            // Step 214 (25/26): a settled loss checks the
            // server's own history first. Third loss in a
            // row (or more) gets the care screen instead of
            // the plain result; any failure, timeout or
            // shorter streak keeps the result card exactly
            // as before. Wins and pending settlements never
            // wait on this read.
            const iLost = lostForMoney(payload);

            if (!iLost || !lossCareView) {
                showResult();
                return;
            }

            const read = askAfterLoss(payload.matchId);
            const timeout = new Promise((resolve) =>
                setTimeout(() => resolve(null), 1500));

            Promise.race([read, timeout]).then((answers) => {

                if (!answers) {
                    showResult();
                    return;
                }

                const [history, yourGame, wallet] = answers;
                const rows = history && history.ok &&
                    Array.isArray(history.history)
                    ? history.history : null;
                const streak = rows
                    ? lossStreakForResult({
                        history: rows,
                        matchId: payload.matchId
                    }) : 0;

                if (!shouldShowLossCare({
                    won: false, settled: true, streak
                })) {
                    showResult();
                    return;
                }

                const mine = payload.progression?.loser || {};
                const theirs = payload.progression?.winner || {};
                const g = yourGame && yourGame.ok
                    ? yourGame.yourGame : null;

                lossCareView.show({
                    streak,
                    challenge: payload.challenge || null,
                    opponentName: theirs.username || null,
                    entryFeeUnits:
                        Number.isFinite(payload.winnerStake)
                            ? payload.winnerStake : null,
                    ratingBefore: mine.ratingBefore,
                    rating: mine.rating,
                    ratingDelta: mine.ratingDelta,
                    balanceUnits: wallet?.wallet &&
                        Number.isFinite(
                            wallet.wallet.availableBalance)
                        ? wallet.wallet.availableBalance : null,
                    today: g ? {
                        matches: g.todayMatches,
                        minutes: g.todayMinutes,
                        netUnits: g.todayNetUnits
                    } : null
                });
                viewState.show(VIEW.LOSS_CARE);
                if (gameSound && endHeardFor !== payload.matchId) {
                    gameSound.chime(false);
                }

            }).catch(showResult);

        }

    }));

    // A void has no winner, so there is no result to show. This
    // deliberately goes straight to the lobby.
    network.socket.on("pool:matchVoided", (payload) => {

        if (reconnectOverlay) reconnectOverlay.hide();

        if (watching) {

            if (!payload || !payload.matchId ||
                payload.matchId === watching.matchId) {
                if (!(spectatorResultView &&
                    spectatorResultView.show({
                        cancelled: true,
                        players: watching.players,
                        backLabel: watching.origin === "lobby"
                            ? "BACK TO LOBBY"
                            : "BACK TO FRIENDS"
                    }))) {
                    stopWatching(
                        "The match you were watching was cancelled.");
                } else if (emoteBar) {
                    emoteBar.setActive(false);
                }
            }

            return;

        }

        backToLobby();
        // Step345 FinalVoid: a seated player sees the
        // MATCH CANCELLED card (server values only) instead
        // of silently landing in the lobby.
        if (matchResultView &&
            matchResultView.showVoid(payload)) {
            viewState.show(VIEW.RESULT);
        }

    });

    // Step 349: the private void detail - this player's own
    // returned entry / balance, sent only to them (never
    // the match room, never watchers). It only fills the
    // card's figure rows, before or after the room event;
    // it never shows the card by itself.
    network.socket.on("pool:matchVoidedDetail", (payload) => {

        if (watching || !matchResultView) {
            return;
        }

        matchResultView.applyVoidDetail(payload);

    });

    // WATCHING: the server's two answers to spectate:join.
    network.socket.on("spectate:joined", (payload) => {
        beginWatching(payload);
    });

    network.socket.on("spectate:refused", (payload) => {

        const words =
            WATCH_REFUSAL_WORDS[payload && payload.reason] ||
            WATCH_REFUSAL_WORDS.UNAVAILABLE;

        if (pendingWatchOrigin === "lobby") {
            if (typeof watchLobbyNotice === "function") {
                watchLobbyNotice(words);
            }
            requestWatchList();
        } else if (typeof watchNotice === "function") {
            watchNotice(words, "bad");
        }

    });

    // The lobby strip's list (§9), answered to this socket only.
    network.socket.on("spectate:live", (payload) => {

        if (typeof watchListSink === "function") {
            watchListSink(payload && Array.isArray(payload.matches)
                ? payload.matches
                : []);
        }

    });

    // "N watching", for the seated players and watchers alike.
    // Only the match on screen: a count for a table this client
    // has left must not paint over the one it is at.
    network.socket.on("spectate:watchers", (payload) => {

        if (!payload || payload.matchId !== network.matchId ||
            !gameplay || !gameplay.hud ||
            typeof gameplay.hud.setWatcherCount !== "function") {
            return;
        }

        gameplay.hud.setWatcherCount(payload.count);

    });

    // QUICK CHAT: the server relays a phrase's id and its verified
    // sender to the table. Only the match on screen is listened to;
    // the words shown are this client's own copy for that id.
    network.socket.on("pool:emote", (payload) => {

        if (!emoteBar || !payload || payload.matchId !== network.matchId) {
            return;
        }

        emoteBar.receive(payload, {
            myId: AuthClient.userId,
            nameOf: matchUsername
        });

    });

    network.socket.on("pool:chatText", (payload) => {
        if (!emoteBar || !payload || payload.matchId !== network.matchId) {
            return;
        }
        emoteBar.receiveText(payload, {
            myId: AuthClient.userId,
            nameOf: matchUsername
        });
    });

    network.socket.on("pool:chatEligibility", (payload) => {
        if (!emoteBar || !payload || payload.matchId !== network.matchId) {
            return;
        }
        emoteBar.setFreeTextAllowed(payload.freeText === true);
    });

    // Step460E: the server's refusal, sender only. There was
    // no listener, so a refused message vanished silently
    // and the player was left thinking it had gone (or that
    // chat was dead). Show the server's words; a cooldown
    // refusal keeps the cooldown, the rest hand it back.
    network.socket.on("pool:chatRejected", (payload) => {
        if (!emoteBar || !payload || payload.matchId !== network.matchId) {
            return;
        }
        emoteBar.showRejected(payload.message, {
            keepCooldown: payload.reason === "COOLDOWN"
        });
    });

    return true;

}

network.onPaidGameStarted = () => {

    // A rejoinable live match routes straight back to its
    // table (Sir, 23 Dec 2026); nothing is held behind the
    // lobby card. Binding here too covers the manual-login
    // path, where the socket is created after boot: the
    // reconnect/terminal listeners must exist from the
    // first match arrival onward (idempotent).
    bindTerminalReturn();

    startNetworkMatch();

};

/**
 * Brings up the 3D scene and the physics engine.
 *
 * ---- WHY THIS IS SEPARATE, AND NOT AWAITED BY boot() ----
 * This is the heavy half of the application: three plus Rapier,
 * ~3.4 MB minified. Nothing on the login screen, in the lobby, in
 * the tournament screens or in matchmaking needs any of it.
 *
 * ---- WHY DEFERRING IT IS SAFE ----
 * Not a hopeful assumption - the entry point was already built
 * for a scene that is not ready yet. startNetworkMatch() has
 * always parked an early match in `pendingMatchId` and returned,
 * and the drain has always existed. That path used to cover
 * "Rapier is still initialising"; it now also covers "the
 * gameplay chunk is still downloading", which is the same
 * condition arriving a few hundred milliseconds earlier.
 *
 * Wave 9 (2026-12-15): loading no longer starts on boot at
 * all. boot() used to kick it off in parallel with the
 * sign-in form, so a signed-out visitor still downloaded and
 * parsed ~1.3 MB gzip of three/Rapier before signing in. The
 * engineGate now starts it at lobby-idle (signed in, first
 * paint done) or immediately when a path needs the table -
 * PRACTICE, PLAY, a bot fill, a match arrival, a watch tap -
 * and each of those waits on its existing loading state. By
 * the time a player has chosen a stake and been paired the
 * chunk is still warm; what changed is that sign-in never
 * pays for it.
 *
 * ---- WHAT IS NOT CHANGED ----
 * Every line inside is the code that used to sit at the top of
 * boot(), in the same order, with the same wiring. No gameplay,
 * camera, physics or network behaviour is altered here.
 *
 * @param {HTMLElement} container
 */
async function startEngine(container) {

    try {

        // The split point. Everything reachable only from these
        // two modules lands in a lazily-fetched chunk.
        const [
            { default: Pool3D }, { default: GameplayScene },
            { default: ImpactListener }, { default: BallReturn },
            { default: PocketFlash },
            { default: CueSkin }, { CUE },
            { default: PocketDrop }, { default: RailsAndCushions }
        ] =
            await Promise.all([
                import("./core/Pool3D.js"),
                import("./gameplay/GameplayScene.js"),
                import("./audio/ImpactListener.js"),
                // the wire rack, on top of balls/BallReturn.js
                import("./balls/RackUnderTable.js"),
                import("./ui/PocketFlash.js"),
                import("./ui/CueSkin.js"),
                import("./gameplay/CueController3D.js"),
                // Looks only: without them the match still runs,
                // with the plain table and the old pocketing.
                import("./table/PocketDrop.js").catch(() => ({})),
                import("./table/RailsAndCushions.js").catch(() => ({}))
            ]);

        pool = new Pool3D(container);

        // A quality change is never applied under a live
        // shot - the same deferral rule as a presentation
        // switch (powering / stroke / balls rolling).
        pool.shotCriticalProvider = () =>
            presentationSwitchDeferred({
                view: viewState
                    ? viewState.getCurrentView() : null,
                shotState: shotStateNow()
            });

        pool.setQualityMode(readQualityMode());

        pool.start();

        window.pool3d = pool;

        gameplay = await GameplayScene.create({
            scene: pool.scene,
            camera: pool.camera,
            domElement: pool.renderer.domElement,
            container,

            // Handed the existing manager so initializeNetwork()
            // borrows this socket instead of opening one.
            networkManager: network
        });

        // Pool3D's render loop calls this.physics.step(delta).
        pool.physics = gameplay;

        // Hand camera ownership over, so Pool3D stops repositioning
        // it on resize and only maintains the aspect ratio.
        pool.externalCameraControl = true;

        // Seed the gameplay camera from whatever the container
        // currently is. Falls back to the window when the element
        // has not been laid out yet - a 0/0 division here would
        // produce NaN and a blank table.
        const seedWidth =
            container.clientWidth || window.innerWidth || 1;

        const seedHeight =
            container.clientHeight || window.innerHeight || 1;

        // Settings presentation (2026-12-15): the forced branch
        // is seeded before the first frame, from the device
        // copy and defaults; the account copy re-applies when
        // it answers after sign-in.
        if (!effectivePreferences) {
            applyEffectivePreferences({ force: true });
        } else {
            // Step420B: hand the fresh HUD/balls the saved
            // celebrations + big-number choices.
            applyEffectivePreferences();
        }

        gameplay.gameplayCamera.setPresentationOrientation(
            appliedOrientation ||
            (effectivePreferences &&
                effectivePreferences.orientation) ||
            null);

        gameplay.gameplayCamera.setAspect(seedWidth / seedHeight);

        // ---- THE ARENA HUD'S RESERVED EDGES (2026-12) ----
        //
        // The camera frames the table in the space the HUD leaves,
        // so the HUD never sits on a rail or a pocket. On a phone
        // held upright the table now fills that space down to the
        // bottom and over to the left edge (2026-12-07): see
        // camera/hudSafeArea.js. The forced orientation rides
        // along so the letterbox and pillarbox cases reserve
        // the right edges (2026-12-15).
        const hudSafeArea = (width, height) =>
            tableSafeArea(width, height, readDeviceInsets(document),
                appliedOrientation);

        gameplay.gameplayCamera.setSafeArea(
            hudSafeArea(seedWidth, seedHeight), seedWidth, seedHeight);

        // ---- KEEP THE GAMEPLAY CAMERA IN STEP ----
        //
        // This used to reassign pool._onResize. It did not work:
        // Pool3D's constructor had already passed the ORIGINAL
        // bound method to addEventListener, so the resize event
        // kept calling the unpatched version and this camera -
        // the one actually rendering the table, since
        // externalCameraControl is true - never received the new
        // aspect.
        //
        // The visible symptom was rotation appearing to work and
        // then reverting: _scheduleResize() called the property
        // and got the patch, while the resize event that follows
        // a rotation called the listener and did not. The table
        // stayed framed for portrait inside a landscape canvas.
        //
        // Pool3D now invokes this.onResize at the end of its own
        // handler, so there is one path and it cannot go stale.
        pool.onResize = () => {

            gameplay.gameplayCamera.setAspect(pool.camera.aspect);

            const w = container.clientWidth || window.innerWidth || 1;
            const h = container.clientHeight || window.innerHeight || 1;

            gameplay.gameplayCamera.setSafeArea(hudSafeArea(w, h), w, h);

            // Rotating the device can move the forced case
            // between native, letterbox and pillarbox; the
            // page classes follow the same measurement.
            if (appliedOrientation &&
                !editableFocused(document)) {
                // Step450B: physical viewport, not the rotated
                // container's swapped client size. Step454B:
                // held while the chat keyboard is up.
                applyPresentationClasses(
                    container, appliedOrientation,
                    window.innerWidth || w,
                    window.innerHeight || h, document);
            }

        };

        window.poolGame = gameplay;

        // ---- PRACTICE AGAINST THE COMPUTER (2026-12-07) ----
        //
        // Free, on this device, and named on the table: see
        // PracticeMatch. Loaded beside the table it plays on, and
        // not waited for: nothing below needs it.
        import("./practice/PracticeMatch.js").then(({ default: PracticeMatch }) => {
            practice = new PracticeMatch({
                gameplay,
                onLeave: () => {
                    if (viewState) {
                        viewState.show(VIEW.LOBBY);
                    }
                }
            });
            window.poolPractice = practice;
        }).catch((error) => {
            console.error("[practice] could not load:", error && error.message);
        });

        // ---- SOUND (2026-12-07) ----
        //
        // The table sounds are real recordings (public domain, see
        // public/sounds/CREDITS.txt), fetched once after the first
        // tap; the synthesised sounds cover until they arrive. The
        // listener hears the table after each physics step and
        // changes nothing; the engine stays silent until the first
        // tap or key, which is when browsers allow audio to start.
        // Mute is a button on the table screen and is remembered on
        // this device.
        try {
            gameSound = new SoundEngine({
                spriteUrl: TABLE_SPRITE_URL, coinsUrl: COINS_URL
            });
            // A hit is heard from where it is seen: the camera knows
            // how the table lies on this screen (2027-01-01).
            const seen = pool.camera.position.clone();
            gameSound.panOf = (x, z) =>
                seen.set(x, 0, z).project(pool.camera).x;
            // Haptics: a buzz on every pot (double for a scratch) and a
            // faint tap on the strike, where the phone can vibrate.
            // Module scope since Settings (2026-12-15): the
            // vibration switch drives this same object.
            const haptics = new Haptics();
            gameHaptics = haptics;
            // Step420C (Sir issue 6): a pot gets a SMALL burst at
            // the pocket itself; the big centre banner is gone
            // for ordinary pots (HudModel level >= 2 kept).
            // Step427A: the burst hangs off PocketController's
            // drop-start onPocket (GameplayScene._wire), scratch
            // included - ImpactListener only heard the drop END
            // (mesh already hidden, cue ball never in the set),
            // so it no longer carries the visual.
            gameplay.pocketFlash =
                new PocketFlash({ scene: pool.scene });
            gameplay.impacts = new ImpactListener({
                sound: gameSound,
                haptics
            });

            // Every button in the lobby and the menus: a soft click
            // and the lightest tick (2026-12-07).
            installTapFeedback(document, { sound: gameSound, haptics });
            // Audio starts in a tap. On an iPhone only a finished tap
            // counts (2026-12-07): the engine listens for all of them.
            gameSound.listenForGestures(window);

            // The table sound button and the Settings switch
            // are two doors to the same choice (2026-12-15):
            // toggling here updates the device copy and the
            // Settings screen; toggling there re-renders this
            // button through applyEffectivePreferences.
            gameSound.onChange = (muted) => {
                if (!localPreferences) {
                    localPreferences = readLocalPreferences();
                }
                if (localPreferences.sound !== !muted) {
                    localPreferences = normalizePreferences({
                        ...localPreferences, sound: !muted
                    });
                    writeLocalPreferences();
                }
                if (settingsView && effectivePreferences) {
                    settingsView.setPreferences({
                        ...effectivePreferences, sound: !muted
                    });
                }
            };

            // Sound and vibration follow the resolved
            // preferences (account, device, default).
            applyEffectivePreferences();

            if (gameplay.hud && gameplay.hud.root) {
                // Wave 26 pause menu: sound is the one switch
                // with a real preference behind it; music and
                // long-press stay honestly disabled.
                gameplay.hud.setPauseOptions({
                    sound: !effectivePreferences ||
                        effectivePreferences.sound !== false,
                    onSound: (on) =>
                        changePreference({ sound: on })
                });
                soundToggle = new SoundToggle({ sound: gameSound });
                soundToggle.mount(gameplay.hud.root);

                // QUICK CHAT (2026-12-08). The button hands on a
                // phrase's id; the server checks the sender is
                // seated and relays it. Hidden until an online
                // match starts.
                emoteBar = new EmoteBar({
                    doc: document,
                    // Step460E: report whether it actually
                    // went on the wire. A missing/disconnected
                    // socket used to no-op while the bar
                    // consumed the cooldown and showed
                    // nothing - a silently unsent message.
                    onSend: (id) => {
                        if (!network.socket || !network.matchId ||
                                network.socket.connected === false) {
                            return false;
                        }
                        network.socket.emit("pool:emote", {
                            matchId: network.matchId,
                            id
                        });
                        return true;
                    },
                    // Typed text is never relayed in a match
                    // (Batch F/G); the bar never calls this.
                    onSendText: () => false
                });
                emoteBar.mount(gameplay.hud.root);

                // The end of a game sounds where it is seen: at
                // the table, with the words (2027-01-01). In
                // practice too, which had no such sound at all.
                gameplay.hud.onOver = ({ won }) => {
                    endHeardFor = network.matchId || null;
                    if (gameSound && won !== null) {
                        gameSound.chime(won);
                    }
                };

                // The shot clock's last five seconds tick
                // (2026-12-08), on the player's own turn.
                gameplay.hud.onClockTick = (seconds) => {
                    // Step420B: Clock tick preference (ON
                    // by design default) gates the last-5s
                    // ticks; the 10s warning below stays.
                    if (gameSound && (!effectivePreferences ||
                            effectivePreferences.clockTick !==
                                false)) {
                        gameSound.tick(seconds);
                    }
                };

                // WS6: the ten-second warning - one tone when the
                // clock crosses ten, then the ticks above take
                // over for the last five. Same engine, so mute
                // rules it.
                gameplay.hud.onClockWarning = (seconds) => {
                    if (gameSound) {
                        gameSound.tick(seconds);
                    }
                };
            }
        } catch (error) {
            console.error("[sound] setup failed:", error && error.message);
        }

        // ---- THE RACK (2026-12-07) ----
        //
        // Every object ball potted comes out into a wire rack at the
        // end of the table, rolls along it until it stops against the
        // balls already there, and is heard rolling the whole way.
        // Display only, on its own if the sound failed: see
        // balls/RackUnderTable.js for the wires and
        // balls/BallReturn.js for which balls, when, and the sound.
        // The cue's look (2026-12-08): a two-piece cue with points,
        // a linen wrap and rings, over the controller's plain stick.
        // Display only: a failure leaves the plain stick in place.
        // ---- FINE AIM (2026-12-08) ----
        //
        // Two buttons that trim the aim a hair at a time. Input only:
        // the same checks a drag on the cloth passes (GameplayScene's
        // input.onAim) are made here before the aim is touched, and
        // the shot is sent and judged as it always was.
        try {

            const fineAim = new FineAim({
                onTurn: (turn) => turnAimOnScreen(turn),
                onZoom: () => gameplay.togglePocketZoom()
            });

            if (fineAim.element && gameplay.hud && gameplay.hud.root) {
                gameplay.hud.root.appendChild(fineAim.element);
            }

            // Step 214 (21/22): ball-in-hand tip + PLACE
            // button over the table. PLACE asks the scene's
            // own placeCueBall(); visibility follows the
            // scene's real ball-in-hand state.
            if (gameplay.hud && gameplay.hud.root) {
                const ballInHandOverlay = new BallInHandOverlay({
                    onPlace: () => gameplay.placeCueBall()
                });
                ballInHandOverlay.mount(gameplay.hud.root);
                const bihTimer = setInterval(() => {
                    ballInHandOverlay.setActive(Boolean(
                        gameplay.ballInHand &&
                        gameplay.ballInHand.active));
                }, 250);
                if (typeof bihTimer.unref === "function") {
                    bihTimer.unref();
                }
            }

        } catch (error) {
            console.error("[aim] fine aim failed:", error && error.message);
        }

        try {
            cueSkin = new CueSkin(gameplay.cue, {
                length: CUE.LENGTH,
                radii: {
                    butt: CUE.BUTT_RADIUS, grip: CUE.GRIP_RADIUS,
                    shaft: CUE.SHAFT_RADIUS, ferrule: CUE.FERRULE_RADIUS
                },
                skinId: equippedCue,
                // asked as the cue is drawn: mine on my turn, my
                // opponent's on theirs (no timer, no second loop)
                skinFor: cueSkinForTurn
            });
            refreshEquippedCue();
        } catch (error) {
            console.error("[cue] skin failed:", error && error.message);
        }

        try {
            new BallReturn({
                scene: pool.scene,
                gameplay,
                materials: pool.table && pool.table.materials,
                sound: gameSound,
                // Step467 Sir: pocket return rail missing -
                // pocketed ball must roll back along the side.
                // Raised/in-frame ledge (BallReturn constants).
                visual: true
            });
        } catch (error) {
            console.error("[rack] setup failed:", error && error.message);
        }

        // How a ball goes into a pocket, and the light and shade on
        // the rails and cushions (31 December). Drawing only: which
        // ball counts is still PocketController's, and no collider
        // or measurement changes.
        try {
            new PocketDrop({ gameplay, table: pool.table });
            new RailsAndCushions(pool.table);
        } catch (error) {
            console.error("[table] looks failed:", error && error.message);
        }

        // ---- CONSOLE HELPERS: NOT ON THE LIVE SITE (2026-12-08) ----
        //
        // These print the game's state for whoever is debugging. They
        // are kept for local work and staging, where the test scripts
        // use them, and left off everywhere else. The server judges
        // every online shot whatever a console does, so this is
        // tidiness on the public site, not the thing keeping it safe.
        if (DEBUG_HELPERS) {
            // Temporary ball diagnostic - see section 15 of the
            // ball-set task. Remove with the other debug helpers.
            window.debugBalls = () => gameplay.debugBalls();
            window.debugCue = () => gameplay.debugCue();
            window.debugGame = () => gameplay.debugGame();
            window.debugCueBallPlacement =
                () => gameplay.debugCueBallPlacement();
            window.debugHUD = () => gameplay.debugHUD();
            window.debugReset = () => gameplay.debugReset();

            // Reports OFFLINE here by design: this entry point never
            // calls initializeNetwork(), so /pool3d.html stays local
            // no matter what. The helper exists so the state can be
            // inspected from the console in either mode.
            window.debugNetworkInit = () => gameplay.debugNetworkInit();
            window.debugNetworkGame = () => gameplay.debugNetworkGame();
            window.debugNetworkShot = () =>
                (gameplay.net ? gameplay.net.describeShot() : null);
        }

        window.poolNetwork = network;
        window.poolAuth = AuthClient;

        // Debug surface stays behind the same gate as the
        // console helpers above (Step 223E). It used to be
        // unconditional: on the live site pressing R reset
        // the game and B broke the rack mid-match, and the
        // banner advertised both. Staging/localhost keep
        // them (DEBUG_HELPERS), production does not.
        if (DEBUG_HELPERS) {
            // Both names route to the same implementation -
            // there is exactly one reset path.
            window.resetPoolGame = () => gameplay.resetGame();
            console.log(
                "8 Ball Pro - gameplay engine ready.\n" +
                "  move mouse   aim\n" +
                "  drag + release  power and shoot\n" +
                "  R reset  B break  C cue  P physics state\n" +
                "  window.poolGame / window.pool3d"
            );
            installDebugKeys(gameplay);
        }

        // A match that arrived while this chunk was loading.
        drainPendingMatch();

        // ---- RECONCILE, AFTER EVERYTHING IS ON SCREEN ----
        //
        // pool.start() above ran for the whole of this function,
        // so the table, the rack and the cue have all rendered by
        // now. Stopping here freezes a complete frame instead of
        // leaving a blank canvas behind the translucent overlays.
        //
        // It comes AFTER drainPendingMatch() deliberately: if a
        // match arrived while this chunk was still loading, the
        // drain has already moved the view to MATCH and this call
        // correctly leaves the loop running.
        syncEngineToView();

    } catch (error) {

        // The lobby is still usable without the engine, so fail
        // loudly rather than leaving a silently static scene.
        console.error(
            "Gameplay engine failed to initialise:",
            error
        );

    }

}

/**
 * Starts a match that arrived before it could be started.
 *
 * Both halves of the boot now finish independently - the UI
 * shell and the gameplay chunk - and a paidGame:started can land
 * before either. This runs from the end of BOTH and does nothing
 * until both are ready, so whichever finishes last performs the
 * start and it happens exactly once.
 *
 * @returns {boolean} whether a match was started
 */
function drainPendingMatch() {

    if (!pendingMatchId || !gameplay || !shell) {
        return false;
    }

    pendingMatchId = null;

    startNetworkMatch();

    return true;

}

/**
 * Runs the render loop only while a match is on the table.
 *
 * ---- WHY THIS EXISTS ----
 * Pool3D._tick() is the only requestAnimationFrame loop in the
 * application, and it does two things per frame: step the
 * gameplay simulation and render the scene. Until now it started
 * at boot and never stopped, so a player sitting on the login
 * form or in the lobby was paying for a full WebGL frame -
 * MSAA colour pass plus a 2048x2048 shadow pass over the table
 * and sixteen shadow-casting balls - sixty times a second, with
 * no match in existence.
 *
 * That is a real cost on a phone battery, and under Playwright
 * it starved the main thread badly enough to make ordinary DOM
 * work take seconds: 4.8s to fill a password field, 16.2s for a
 * single click.
 *
 * ---- WHY IT IS NOT THE PHYSICS ----
 * Measured, not assumed. GameplayScene.step() - the same call
 * _tick() makes - costs 0.095ms per frame at rest when timed
 * headless through ServerPoolSimulation. At 60fps that is 0.57%
 * of one core, which cannot produce a sixteen second click. The
 * remaining per-frame work is renderer.render(), so gating the
 * WHOLE loop is what recovers the cost; skipping only the
 * physics would have recovered almost nothing.
 *
 * ---- WHY IT IS SAFE TO CALL REPEATEDLY ----
 * Both halves of the existing API are idempotent. start()
 * returns immediately when already running, so it cannot stack a
 * second rAF loop; stop() clears `running` and cancels any
 * pending frame handle, and _tick() re-checks `running` on entry
 * so a frame already queued does no work. Nothing here is new
 * machinery - Pool3D has had start() and stop() all along, and
 * they were simply never wired to anything.
 *
 * ---- WHAT IS DELIBERATELY NOT DONE ----
 * The engine still BOOTS as it always did and renders normally
 * while startEngine() completes, so the table, balls and cue are
 * all on screen before the first stop. Stopping freezes that
 * frame rather than blanking the canvas, which is what keeps the
 * translucent lobby and login overlays looking the way they do
 * today. Nothing is disposed: the scene, the Rapier world, the
 * socket and the camera all survive, so resuming is just the
 * loop starting again.
 *
 * @returns {boolean} whether the loop state was changed.
 */
function syncEngineToView() {

    // ---- THE TABLE IS SEEN ONLY IN A MATCH (2026-12-07) ----
    //
    // The canvas keeps its last frame when the loop stops, and the
    // overlays are see-through, so the table showed blurred behind
    // the search, the result, the sign-in card and the wallet. The
    // owner asked for it gone. #app carries p3d-off-table on every
    // view but MATCH and arenaTheme.js hides the canvas, the spin
    // control and the power meter under it. Visibility only: the
    // scene stays mounted and nothing is disposed. Done before the
    // engine guard below, so it holds while the engine still loads.
    if (viewState) {
        markOffTable(viewState.getCurrentView() !== VIEW.MATCH);
        // Page name for phone layout fixes.
        document.body.dataset.view =
            String(viewState.getCurrentView() || "").toLowerCase();
        // "demo" until the server says both rails are open.
        document.body.dataset.money ||= "demo";
    }

    // The engine loads asynchronously and is deliberately not
    // awaited, so early view changes arrive before it exists.
    // startEngine() calls this again once it does, which is what
    // reconciles the state it missed.
    if (!pool || !viewState) {
        return false;
    }

    const shouldRun = viewState.getCurrentView() === VIEW.MATCH;

    // ---- THE HUD FOLLOWS THE SAME ANSWER (CP272) ----
    //
    // One source of truth for "a match is on the table". The
    // render loop has always been gated on it; the gameplay HUD
    // now is too, so a signed-out visitor no longer sees player
    // cards and a turn indicator over the login card.
    //
    // Set BEFORE the early return below: that return exists to
    // skip redundant engine start/stop work, and the HUD still
    // has to be reconciled on a view change that leaves the
    // engine's running state unchanged - LOGIN to LOBBY, say.
    if (gameplay && gameplay.hud &&
        typeof gameplay.hud.setActive === "function") {

        gameplay.hud.setActive(shouldRun);

    }

    // The power meter and the cue-ball control are siblings of the
    // HUD, not children of it, so hiding .p3d-hud does not hide
    // them - measured: the spin widget was still sitting over the
    // login card after the HUD went away. Same answer, same seam.
    //
    // The SHOOT button is a sibling too and was missing from this
    // list (live sweep, 15 Dec 2026): leaving practice stopped
    // the render loop, so the per-frame sync never hid it and a
    // live SHOOT button stayed in the DOM over the lobby. It is
    // hidden AND disabled off-table; returning to the table
    // re-shows it through the scene's own per-frame sync, which
    // owns its enabled state - so only the off direction is
    // forced here.
    for (const control of [
        gameplay && gameplay.powerUI,
        gameplay && gameplay.englishUI
    ]) {

        if (control && typeof control.setVisible === "function") {
            control.setVisible(shouldRun);
        }

    }

    if (!shouldRun && gameplay && gameplay.pocketCallUI &&
        typeof gameplay.pocketCallUI.setChipVisible === "function") {
        gameplay.pocketCallUI.setChipVisible(false);
    }

    if (!shouldRun && gameplay &&
        typeof gameplay.hideShotControls === "function") {
        gameplay.hideShotControls();
    }

    if (shouldRun === pool.running) {
        return false;
    }

    if (shouldRun) {

        // ---- CP72: WARM THE GAMEPLAY RESOURCES FIRST ----
        //
        // This is the exact seam CP71 identified. The loop is
        // gated to VIEW.MATCH, so the transition below is the
        // FIRST time the renderer is asked to draw the rack and
        // cue - PoolRack builds them in the GameplayScene
        // constructor, but nothing has ever drawn them.
        //
        // CP71 measured what that first draw costs: 27 meshes,
        // 24904 triangles, 16 ball maps and two shader programs,
        // for 492.9ms - inside the authoritative turn window,
        // because started_at is already running by then. Warm
        // frames either side are 2.8ms.
        //
        // Doing it here pays that cost ONCE, synchronously, at the
        // view transition, before the first rAF frame of the match
        // and before the player can shoot. Nothing is skipped and
        // nothing is reduced: the same frame is drawn, one tick
        // earlier.
        //
        // Guarded so it runs once per engine, and defensively so a
        // renderer that cannot warm up can never stop a match from
        // starting - the stall is a performance defect, not a
        // correctness one, and must not become one here.
        if (!pool._cp72Warmed &&
            typeof pool.warmUpRenderResources === "function") {

            pool._cp72Warmed = true;

            try {
                pool.warmUpRenderResources();
            } catch (error) {
                console.warn(
                    "[CP72] render warm-up failed; continuing " +
                    "without it:", error
                );
            }

        }

        pool.start();

    } else {
        pool.stop();
    }

    return true;

}

/** See syncEngineToView: hides the table on every view but MATCH. */
function markOffTable(off) {

    const app = document.getElementById("app");

    if (app && app.classList) {
        app.classList.toggle("p3d-off-table", off === true);
    }

}

async function boot() {
    // Step424B: /privacy and /terms are static pages. If an SPA
    // fallback still handed this shell a bare legal-page URL
    // (nginx/Vite rewrites are the first layers), go to the real
    // page before any view - Home must never render there.
    const staticPage = staticPageRedirect(window.location);
    if (staticPage) {
        window.location.replace(staticPage);
        return;
    }

    trackLaunch("page_view", { surface: "landing" });

    const container = document.getElementById("app");

    // Step 223D (34/35): splash art while the shell builds;
    // hidden by the first real view show below (and in the
    // boot catch), never on a fake timer. Cold start with a
    // stored session (persistent login, 2026-12-23): AppShell
    // shows no view while the session restores, so this splash
    // stays up and Home (LOBBY) is the first view shown - no
    // login flash. AppShell's boot timeout shows LOGIN if
    // restore/connect is slow, so the splash cannot stick.
    const splash = new SplashOverlay({ document });
    splash.mount(document.body);

    // Off the table from the first paint: the engine builds the
    // table, the spin control and the power meter while the sign-in
    // card is up, and none of them belongs on it.
    markOffTable(true);

    // ---- MIGRATION, FIRST THING ----
    //
    // A browser that used this app before Phase 6N still holds a
    // 30-day refresh token in localStorage. Shipping the cookie
    // migration does not remove it; only this does, and it runs
    // before any other code can read it.
    AuthClient.purgeLegacyStorage();

    // ---- THE ENGINE DOES NOT START HERE (Wave 9) ----
    //
    // boot() used to start three/Rapier immediately, in
    // parallel with the sign-in form. Now the gate starts it
    // at lobby-idle or on first need (see engineGate.js), so
    // sign-in first paint neither downloads nor parses it.
    // Only the container is recorded here.
    //
    // The one exception: a match that somehow arrived before
    // boot() ran is already parked in pendingMatchId, and
    // nothing else would ever start the engine for it.
    engineContainer = container;

    if (pendingMatchId) {
        ensureEngine();
    }

    try {

        // ---- UI SHELL ----
        //
        // Overlays only. Pool3D keeps rendering underneath every
        // view and is never disposed; GameplayScene above is
        // created once and never rebuilt. Exactly one
        // NetworkManager exists for this page - `network`, built
        // at module scope - and the shell borrows it rather than
        // constructing another.
        //
        // All boot decisions live in AppShell so they can be
        // tested without WebGL, Rapier or a browser. This block
        // is composition only.
        viewState = new ViewState();

        // The phone stays awake on the table and while searching, and
        // sleeps as usual everywhere else (2026-12-08).
        const screenAwake = new ScreenAwake();

        viewState.onChange = (name) => {
            screenAwake.set(name === VIEW.MATCH || name === VIEW.SEARCHING);
        };

        // ---- THE ONE LIFECYCLE SEAM ----
        //
        // Every view change in the application goes through this
        // instance: main3d's own calls, and AppShell's, because
        // the shell is handed this exact object below. Wrapping
        // show() here is therefore the single place that sees
        // login, lobby, searching, match, result, profile,
        // leaderboard and both tournament screens.
        //
        // It is done HERE, in composition, and not inside
        // ViewState, on purpose. That class states in its own
        // header that it "does not touch the WebGL canvas" and
        // holds no application logic; deciding when an engine
        // runs is exactly the application logic it refuses. So
        // the decision lives in main3d, which already owns both
        // the engine and the views.
        //
        // The in-match tournament bracket does NOT come through
        // here - it is tournamentOverlay.show(), a separate layer
        // that is never registered as a VIEW - so opening the
        // bracket mid-match cannot pause the table.
        const showView = viewState.show.bind(viewState);

        // Step 235 (F5): assigned where the view is built
        // below; declared here so the lifecycle seam can
        // stop its countdown on any exit path.
        let incomingChallengeView = null;

        viewState.show = (name) => {

            const shown = showView(name);

            // A practice game ends when its table leaves the screen
            // (2026-12-07), whatever took it away.
            if (practice && practice.active &&
                viewState.getCurrentView() !== VIEW.MATCH) {
                practice.stop();
            }

            // A bot match ends the same way (2026-12-13): leaving
            // the table leaves the match. The server row stays
            // PLAYING — residue, no money — until a report closes
            // it, which a left match never sends.
            if (botMatch && botMatch.active &&
                viewState.getCurrentView() !== VIEW.MATCH) {
                botMatch.stop();
            }

            // Step 235 (F5): the incoming-challenge
            // countdown stops whenever another view is
            // current, not only on Back/accept/decline/
            // expiry - leaving via nav used to leave the
            // 1 s tick running until the challenge expired.
            // Re-opening re-arms it via show().
            if (incomingChallengeView &&
                viewState.getCurrentView() !==
                    VIEW.INCOMING_CHALLENGE) {
                incomingChallengeView.stop();
            }

            // Reconciled from the view that is ACTUALLY current,
            // not from `name`: show() refuses an unknown or
            // unregistered view and leaves the previous one in
            // place, and in that case the engine must follow the
            // view that is really on screen.
            syncEngineToView();

            if (shown) splash.hide();

            if (name === VIEW.LOBBY) {
                scheduleLazyViewPrefetch();
                // Wave 9: signed in and in the lobby - warm
                // the table at idle, off the lobby's first
                // paint. The gate no-ops once started, and
                // re-checks at fire time that the player has
                // not signed back out onto the login screen.
                engineGate.schedule();
            }

            return shown;

        };

        const loginView = new LoginView({
            authClient: AuthClient
        });

        // Deposit from the lobby: the header "+" button, and any PLAY
        // the balance cannot cover (LobbyView passes the shortfall).
        // Opens the wallet straight on the deposit form, pre-filled
        // with what is missing.
        const openDepositFromLobby = async (info = {}) => {
            viewState.show(VIEW.WALLET);
            await walletPanel.load();
            const short = info && Number.isSafeInteger(info.shortfallUnits)
                ? info.shortfallUnits : null;
            walletPanel.openDeposit(short && short > 0
                ? {
                    suggestedUnits: short,
                    note: `You need ${formatUsdt(short)} more to play ` +
                        "that venue."
                }
                : {});
        };

        // FAIR PLAY (2026-12-08): the page that says how matches are
        // judged and paid. Built on first open; words only.
        const fairPlay = createLazyView({
            load: async () => {
                const { default: FairPlayView } =
                    await import("./ui/FairPlayView.js");
                return new FairPlayView({
                    doc: document,
                    onReport: () =>
                        lobbyView.onNavigate("replays"),
                    onLimits: async () => {
                        viewState.show(VIEW.WALLET);
                        await walletPanel.load();
                        walletPanel.openLimits();
                    },
                    onWallet: () => trustWallet(),
                    onNotifications: () =>
                        trustNotifications()
                });
            }
        });

        // MUTED AND BLOCKED (Wave 27 Group C): real block list
        // via ChatClient; muted tab is an honest empty state.
        const mutedBlocked = createLazyView({
            load: async () => {
                const { default: MutedBlockedView } =
                    await import("./ui/MutedBlockedView.js");
                return new MutedBlockedView({
                    doc: document,
                    client: ChatClient,
                    // Step355B design topbar: real wallet /
                    // notifications destinations.
                    onWallet: () => trustWallet(),
                    onNotifications: () =>
                        trustNotifications()
                });
            }
        });
        // Step 213 pages are built below with the profile;
        // this slot is filled there. Settings rows and Help
        // links reach them through openTrustPage either way.
        let openStep213Page = null;
        const openTrustPage = async (id) => {
            if (id === "fair-play") { fairPlay.open(); return; }
            if (id === "muted") { mutedBlocked.open(); return; }
            if (id === "limits") {
                viewState.show(VIEW.WALLET);
                await walletPanel.load();
                walletPanel.openLimits();
                return;
            }
            if (openStep213Page) openStep213Page(id);
        };

        // Step 223D (13/14): first practice shows the guide
        // only for a genuinely new player (unseen here AND
        // no server matches yet); veterans are marked seen
        // and go straight to the practice page (Step 247;
        // popup only as LobbyView's unwired fallback).
        const maybeShowFirstGame = async () => {
            const storage = typeof localStorage !== "undefined"
                ? localStorage : null;
            if (firstGameSeen(storage) || !openStep213Page) {
                return false;
            }
            let matchesPlayed = null;
            try {
                const answer = await Promise.race([
                    ProfileClient.getMyProfile(),
                    new Promise((resolve) =>
                        setTimeout(() => resolve(null), 700))
                ]);
                const prof = answer && answer.ok
                    ? (answer.profile || answer) : null;
                if (prof && Number.isInteger(prof.matchesPlayed)) {
                    matchesPlayed = prof.matchesPlayed;
                }
            } catch { /* unknown: guide once, Skip is one tap */ }
            if (!shouldShowFirstGame({
                seen: false, matchesPlayed })) {
                markFirstGameSeen(storage);
                return false;
            }
            openStep213Page("first-game", VIEW.LOBBY);
            return true;
        };

        const lobbyView = new LobbyView({
            authClient: AuthClient,
            walletClient: WalletClient,

            // How many people are playing and waiting at each
            // table: the server's counts, shown as they arrive.
            activityClient: LobbyClient,

            // The FRIENDS strip above CHOOSE A MATCH: names and who
            // is online, from GET /api/friends.
            friendsClient: FriendsClient,

            // Unread badge on the NOTIFICATIONS entry (Wave
            // 13): the server's unreadCount, refreshed on the
            // lobby activity tick.
            notificationsClient: NotificationClient,

            // WATCH strip (§9): public high-stake live matches.
            // A tap asks the server by match id; the poll asks
            // for the fresh list over the same socket.
            onWatchMatch: (match) => {
                if (!requestWatchMatch(match)) {
                    lobbyView.setStatus(
                        WATCH_REFUSAL_WORDS.UNAVAILABLE);
                }
            },
            onWatchFriend: (friend) => {
                if (!requestWatch(friend)) {
                    lobbyView.setStatus(
                        WATCH_REFUSAL_WORDS.UNAVAILABLE);
                }
            },
            onWatchRefresh: () => { requestWatchList(); },
            onDeposit: (info) => { openDepositFromLobby(info); },
            // Step 223D: Home Daily Spin tile -> full page;
            // first practice -> first-game guide gate.
            onOpenDailySpin: () => {
                if (openStep213Page) {
                    openStep213Page("daily-spin", VIEW.LOBBY);
                }
            },
            onOpenFirstGame: maybeShowFirstGame,
            // Step 247 (A7): practice picker -> full page;
            // the popup stays LobbyView's unwired fallback.
            onOpenPractice: () => {
                if (openStep213Page) {
                    openStep213Page("practice", VIEW.LOBBY);
                }
            },
            onFairPlay: () => { fairPlay.open(); },
            // Wave 25 COLLECT wheel: the real daily claim.
            // Server decides the reward; a failure opens the
            // rewards section instead of pretending success.
            onCollectDaily: async () => {
                const result = await RewardsClient.claimDaily();
                if (result && result.ok) {
                    lobbyView.setStatus(
                        "Daily reward collected.");
                    lobbyView.refreshBalance();
                    const me = await RewardsClient.me()
                        .catch(() => null);
                    if (me && me.ok) {
                        lobbyView.setRewardsState(me);
                    }
                    return result;
                }
                lobbyView.onNavigate("rewards");
                return result;
            }
        });

        // The configured platform fee, for display (2026-12-14):
        // fetched once, never awaited - the lobby paints at the
        // 1000 bps default and repaints when the answer lands;
        // a failure leaves the default. Settlement already
        // honours the configured fee, so the cards must too.
        LobbyClient.getPlatformFee()
            .then((result) => {
                if (result && result.ok &&
                    setDisplayFeeBps(result.feeBps)) {
                    lobbyView.refreshFeeDisplays();
                }
            })
            .catch(() => {});

        // Venue strictness (section 5, 2026-12-15): fetched
        // once like the fee, never awaited. Null = disabled
        // (the shipped state): no card label, today's rules
        // at every venue. When a config lands it paints the
        // cards and is handed to the scene at match start
        // (applyVenueStrictness below); a failure keeps
        // today's rules.
        LobbyClient.getVenueStrictness()
            .then((result) => {
                if (result && result.ok) {
                    venueStrictnessConfig =
                        result.venueStrictness;
                    lobbyView.setVenueStrictness(
                        venueStrictnessConfig);
                    applyVenueStrictness();
                }
            })
            .catch(() => {});

        // MATCH is the live 3D table: no overlay of its own, so
        // an empty div keeps the state machine total. The HUD
        // owns the in-match UI. RESULT is now a real overlay -
        // see matchResultView below.
        const matchEl = document.createElement("div");

        // ---- SEARCHING ----
        //
        // Built here rather than in AppShell or ViewState: those
        // two are deliberately DOM-free so they can be tested
        // without a browser. This is the only place that owns
        // elements, so it is the only place that makes one.
        //
        // The Cancel button is the whole point. Between
        // matchmaking:join and paidGame:started the player's
        // stake is LOCKED, and until this existed the only way
        // out was the 10-minute reaper.
        const searchingEl = document.createElement("div");

        // --show always (2026-12-07). .p3d-over is opacity 0 with no
        // pointer events until --show is added, and nothing ever
        // added it here: the whole time a player searched they saw
        // a bare table, and a tap on CANCEL landed on the canvas
        // behind it. ViewState still hides this with display: none
        // whenever it is not the current view.
        searchingEl.className = "p3d-overlay p3d-over p3d-over--show";

        // Wave 26 B3: the prototype Finding-opponent screen
        // (ProtoMatchmaking) is the searching internals. The
        // overlay wrapper + ViewState registration stay as
        // they were; the component owns radar/clock/seats and
        // its own Cancel button. searchingView below keeps
        // the AppShell shape and the FOUND_STALL escape.
        const protoMatchmaking = new ProtoMatchmaking({});
        if (protoMatchmaking.element) {
            searchingEl.appendChild(protoMatchmaking.element);
        }

        container.append(matchEl, searchingEl);

        // ---- PROGRESSION SCREENS ----
        //
        // Overlays on the same running scene, exactly like the
        // lobby. Each is display-only: they read from
        // ProfileClient and hold no rating, XP or money logic.
        const profileView = createLazyView({
            viewState, viewName: VIEW.PROFILE,
            load: async () => {
                const { default: ProfileView } =
                    await import("./ui/ProfileView.js");
                return new ProfileView({
                    profileClient: ProfileClient,
                    onBack: () => viewState.show(VIEW.LOBBY),
                    // Same sign-out as before, only the button moved: the
                    // lobby's logout() clears the session and the shell
                    // takes the player to the sign-in screen.
                    onLogout: () => lobbyView.logout(),
                    onBoardEquipped: (designId) =>
                        applyBoardDesign(designId),
                    // Rewards (2026-12-12, plan §12/§13): daily rewards
                    // and temporary skins. The view is display-only;
                    // the server decides every reward.
                    rewardsClient: RewardsClient,
                    // The line under Limits: none set, or how much.
                    limitsClient: ResponsibleClient,
                    onAvatarChanged: (avatar) => showMyAvatar(avatar),
                    // Locked picker avatar -> honest BUY·SOON page
                    // (earned stays earned; back returns to profile).
                    onBuyAvatar: (avatarId) => {
                        if (openStep213Page) {
                            openStep213Page("buy-avatar",
                                VIEW.PROFILE, avatarId);
                        }
                    },
                    // Wave 26: page wallet pill + shop-badges door.
                    onNavigate: (id) => {
                        if (typeof lobbyView.onNavigate === "function") {
                            lobbyView.onNavigate(id);
                        }
                    }
                });
            }
        });

        // ---- STEP 213 TRUST PAGES ----
        // Step 261 (backlog A11 phase 5): all five pages are
        // lazy (one shared TrustViews chunk, loaded on first
        // open through the entry refresh; not idle-prefetched
        // - they sit behind Profile/Settings doors, not
        // primary nav, like FairPlay/MutedBlocked). The
        // synchronous shell calls queue/replay in lazyView:
        // reportProblemView.setMatchContext (history Report
        // door) and addToHomeView.setInstallPrompt (boot).
        // Your game / Match history read ProfileClient;
        // Report a problem writes through SupportClient
        // (a class or a singleton, whichever the client
        // module exports - both shapes are honoured; it
        // loads with that page since Step 269, below).
        // Back targets follow the page that opened them:
        // profile for Your game / All matches, settings for
        // Help / Add to Home Screen, help for Report.
        const trustBack = {
            [VIEW.YOUR_GAME]: VIEW.PROFILE,
            [VIEW.MATCH_HISTORY]: VIEW.PROFILE,
            [VIEW.REPORT_PROBLEM]: VIEW.HELP,
            [VIEW.HELP]: VIEW.SETTINGS,
            [VIEW.ADD_TO_HOME]: VIEW.SETTINGS,
            // Step 345 remaining screens: task pages, back to
            // the door that opened them (origin overrides).
            [VIEW.ACCOUNT]: VIEW.SETTINGS,
            [VIEW.SUPPORT]: VIEW.HELP,
            [VIEW.BLOCKED]: VIEW.SETTINGS,
            [VIEW.TERMS_PRIVACY]: VIEW.SETTINGS
        };
        const trustWallet = () => {
            if (typeof lobbyView.onNavigate === "function") {
                lobbyView.onNavigate("wallet");
            }
        };
        // Step 353 batch 1: proto top-bar bell.
        const trustNotifications = () => {
            if (typeof lobbyView.onNavigate === "function") {
                lobbyView.onNavigate("notifications");
            }
        };
        const yourGameView = createLazyView({
            viewState, viewName: VIEW.YOUR_GAME,
            // Its Back button was visible in the eager
            // build (not in the menu-replaces-back
            // loop), so the lazy swap must not hide it.
            hideBackButton: false,
            load: async () => {
                const { YourGameView } =
                    await import("./ui/TrustViews.js");
                return new YourGameView({
                    profileClient: ProfileClient,
                    onBack: () => viewState.show(trustBack[VIEW.YOUR_GAME]),
                    onWallet: trustWallet,
                    onNotifications: trustNotifications,
                    onNavigate: (id) => {
                        if (id === "practice") {
                            viewState.show(VIEW.LOBBY);
                            lobbyView.openPractice();
                            return;
                        }
                        if (openStep213Page) {
                            openStep213Page(id, VIEW.YOUR_GAME);
                        }
                    }
                });
            }
        });
        const matchHistoryView = createLazyView({
            viewState, viewName: VIEW.MATCH_HISTORY,
            // Its Back button was visible in the eager
            // build (not in the menu-replaces-back
            // loop), so the lazy swap must not hide it.
            hideBackButton: false,
            load: async () => {
                const { MatchHistoryView } =
                    await import("./ui/TrustViews.js");
                return new MatchHistoryView({
                    profileClient: ProfileClient,
                    onBack: () =>
                        viewState.show(trustBack[VIEW.MATCH_HISTORY]),
                    onWallet: trustWallet,
                    onNotifications: trustNotifications,
                    onReplay: () => lobbyView.onNavigate("replays"),
                    onReport: (match) => {
                        reportProblemView.setMatchContext(match);
                        if (openStep213Page) {
                            openStep213Page("report",
                                VIEW.MATCH_HISTORY);
                        }
                    }
                });
            }
        });
        const reportProblemView = createLazyView({
            viewState, viewName: VIEW.REPORT_PROBLEM,
            // Its Back button was visible in the eager
            // build (not in the menu-replaces-back
            // loop), so the lazy swap must not hide it.
            hideBackButton: false,
            load: async () => {
                const [{ ReportProblemView },
                    { default: SupportClient }] =
                    await Promise.all([
                        import("./ui/TrustViews.js"),
                        import("../network/SupportClient.js")
                    ]);
                const supportClient =
                    typeof SupportClient === "function"
                        ? new SupportClient() : SupportClient;
                return new ReportProblemView({
                    supportClient,
                    onBack: () =>
                        viewState.show(trustBack[VIEW.REPORT_PROBLEM]),
                    onWallet: trustWallet,
                    onNotifications: trustNotifications,
                    // Design BACK TO HISTORY on the sent panel.
                    onNavigate: (id) => {
                        if (id === "match-history" && openStep213Page) {
                            openStep213Page("match-history",
                                VIEW.REPORT_PROBLEM);
                        }
                    }
                });
            }
        });
        const helpView = createLazyView({
            viewState, viewName: VIEW.HELP,
            // Its Back button was visible in the eager
            // build (not in the menu-replaces-back
            // loop), so the lazy swap must not hide it.
            hideBackButton: false,
            load: async () => {
                const { HelpView } =
                    await import("./ui/TrustViews.js");
                return new HelpView({
                    onBack: () => viewState.show(trustBack[VIEW.HELP]),
                    onWallet: trustWallet,
                    onNotifications: trustNotifications,
                    onNavigate: (id) => {
                        if ((id === "report" || id === "support" ||
                            id === "terms" ||
                            id === "add-to-home") &&
                            openStep213Page) {
                            openStep213Page(id, VIEW.HELP);
                        } else {
                            openTrustPage(id);
                        }
                    }
                });
            }
        });
        const addToHomeView = createLazyView({
            viewState, viewName: VIEW.ADD_TO_HOME,
            // Its Back button was visible in the eager
            // build (not in the menu-replaces-back
            // loop), so the lazy swap must not hide it.
            hideBackButton: false,
            load: async () => {
                const { AddToHomeView } =
                    await import("./ui/TrustViews.js");
                return new AddToHomeView({
                    onBack: () =>
                        viewState.show(trustBack[VIEW.ADD_TO_HOME]),
                    onWallet: trustWallet
                });
            }
        });
        // ---- STEP 345 REMAINING SCREENS ----
        // Account / Message support / Blocked / Terms and
        // privacy: one lazy chunk (RemainingScreens.js).
        // Delete-account files a staff-visible request
        // (Step 409, receipt only - nothing is deleted by
        // the tap); terms stay read-only, no fake ACCEPT.
        const accountView = createLazyView({
            viewState, viewName: VIEW.ACCOUNT,
            hideBackButton: false,
            load: async () => {
                const [{ AccountView },
                    { default: SupportClient }] =
                    await Promise.all([
                        import("./ui/RemainingScreens.js"),
                        import("../network/SupportClient.js")
                    ]);
                return new AccountView({
                    doc: document,
                    getAccount: () => ({
                        username: AuthClient.username,
                        email: knownEmail,
                        emailVerified: knownEmailVerified
                    }),
                    onBack: () =>
                        viewState.show(trustBack[VIEW.ACCOUNT]),
                    onWallet: trustWallet,
                    onNotifications: trustNotifications,
                    onChangeEmail: () =>
                        verifyView.open({ email: knownEmail }),
                    onChangePassword: () =>
                        forgotView.open({ email: knownEmail }),
                    onSignOut: () => lobbyView.logout(),
                    onDeleteAccountRequest: () =>
                        SupportClient.deleteAccountRequest(),
                    onTerms: () => {
                        if (openStep213Page) {
                            openStep213Page("terms", VIEW.ACCOUNT);
                        }
                    }
                });
            }
        });
        const supportView = createLazyView({
            viewState, viewName: VIEW.SUPPORT,
            hideBackButton: false,
            load: async () => {
                const [{ SupportView },
                    { default: SupportClient }] =
                    await Promise.all([
                        import("./ui/RemainingScreens.js"),
                        import("../network/SupportClient.js")
                    ]);
                return new SupportView({
                    doc: document,
                    supportClient:
                        typeof SupportClient === "function"
                            ? new SupportClient() : SupportClient,
                    onBack: () =>
                        viewState.show(trustBack[VIEW.SUPPORT]),
                    onWallet: trustWallet,
                    onNotifications: trustNotifications,
                    onReportMatch: () => {
                        if (openStep213Page) {
                            openStep213Page("match-history",
                                VIEW.SUPPORT);
                        }
                    }
                });
            }
        });
        const blockedView = createLazyView({
            viewState, viewName: VIEW.BLOCKED,
            hideBackButton: false,
            load: async () => {
                const { BlockedView } =
                    await import("./ui/RemainingScreens.js");
                return new BlockedView({
                    doc: document,
                    chatClient: ChatClient,
                    onBack: () =>
                        viewState.show(trustBack[VIEW.BLOCKED]),
                    onWallet: trustWallet,
                    onNotifications: trustNotifications,
                    onPractice: () => {
                        viewState.show(VIEW.LOBBY);
                        lobbyView.openPractice();
                    },
                    onTerms: () => {
                        if (openStep213Page) {
                            openStep213Page("terms", VIEW.BLOCKED);
                        }
                    },
                    onLobby: () => viewState.show(VIEW.LOBBY)
                });
            }
        });
        const termsPrivacyView = createLazyView({
            viewState, viewName: VIEW.TERMS_PRIVACY,
            hideBackButton: false,
            load: async () => {
                const { TermsPrivacyView } =
                    await import("./ui/RemainingScreens.js");
                return new TermsPrivacyView({
                    doc: document,
                    onBack: () => viewState.show(
                        trustBack[VIEW.TERMS_PRIVACY]),
                    onWallet: trustWallet
                });
            }
        });
        // ---- STEP 214 MISSING BOARDS ----
        // Loss care (25/26): callbacks reuse the result
        // card's own paths - practice, limits, play-again -
        // so no new money path exists here.
        lossCareView = new LossCareView({
            onBack: () => viewState.show(VIEW.LOBBY),
            onPractice: () => {
                viewState.show(VIEW.LOBBY);
                lobbyView.openPractice();
            },
            onLowerVenue: (tier) => {
                viewState.show(VIEW.VENUES);
                if (tier && tier.id) {
                    venuesView.selectTier(tier.id);
                }
            },
            onLimits: async () => {
                viewState.show(VIEW.WALLET);
                await walletPanel.load();
                walletPanel.openLimits();
            },
            onRematch: async (loss) => {
                if (loss && loss.challenge) {
                    challengeAgain(loss.challenge);
                    return;
                }
                try {
                    await lobbyView.refreshBalance();
                } catch { /* lobby shows it */ }
                viewState.show(VIEW.LOBBY);
                if (typeof lobbyView.playAgain === "function") {
                    lobbyView.playAgain();
                }
            },
            onHome: () => {
                lobbyView.refreshBalance();
                viewState.show(VIEW.LOBBY);
            }
        });
        const streakGoalsView = createLazyView({
            viewState, viewName: VIEW.STREAK_GOALS,
            // Its Back button was visible in the eager
            // build (not in the menu-replaces-back
            // loop), so the lazy swap must not hide it.
            hideBackButton: false,
            load: async () => {
                const { StreakGoalsView } =
                    await import("./ui/MissingScreensLazy.js");
                return new StreakGoalsView({
                    leagueClient: LeagueClient,
                    profileClient: ProfileClient,
                    // Step391: topbar pill/bell doors, the
                    // same trust destinations other pages use.
                    onWallet: trustWallet,
                    onNotifications: trustNotifications,
                    onBack: () => viewState.show(VIEW.SETTINGS),
                    onPractice: () => {
                        viewState.show(VIEW.LOBBY);
                        lobbyView.openPractice();
                    }
                });
            }
        });
        const privateLoungeView = createLazyView({
            viewState, viewName: VIEW.PRIVATE_LOUNGE,
            hideBackButton: false,
            load: async () => {
                const { PrivateLoungeView } =
                    await import("./ui/MissingScreensLazy.js");
                return new PrivateLoungeView({
                    challengeClient: ChallengeClient,
                    // Step460E: lounge SAY HELLO chips queue
                    // the same preset id for match start;
                    // they promised "ready to send" and
                    // were wired to nothing.
                    onPresetHello: (text) => {
                        pendingPresetHello = presetHelloId(text);
                    },
                    get myAvatar() { return myAvatar; },
            playerWeeklyClient: ProfileClient,
                    onBack: () => {
                        privateLoungeView.stop();
                        viewState.show(VIEW.CHALLENGES);
                        challengesBoard.refresh();
                    },
                    onAccepted: () => {
                        viewState.show(VIEW.CHALLENGES);
                        challengesBoard.refresh();
                    }
                });
            }
        });
        const buyAvatarView = createLazyView({
            viewState, viewName: VIEW.BUY_AVATAR,
            hideBackButton: false,
            load: async () => {
                const { BuyAvatarView } =
                    await import("./ui/MissingScreensLazy.js");
                return new BuyAvatarView({
                    profileClient: ProfileClient,
                    walletClient: WalletClient,
                    onBack: () => viewState.show(
                        trustBack[VIEW.BUY_AVATAR] || VIEW.SHOP),
                    onAvatarChanged: (avatar) => showMyAvatar(avatar)
                });
            }
        });

        // Step 223D missing pages. Incoming handlers arrive
        // per-open from the board (its own join/decline).
        let incomingHandlers = null;
        const dailySpinView = createLazyView({
            viewState, viewName: VIEW.DAILY_SPIN,
            hideBackButton: false,
            load: async () => {
                const { DailySpinView } =
                    await import("./ui/MissingPages223Lazy.js");
                return new DailySpinView({
                    walletClient: WalletClient,
                    // Step391: topbar pill/bell doors, the
                    // same trust destinations other pages use.
                    onWallet: trustWallet,
                    onNotifications: trustNotifications,
                    onBack: () => viewState.show(
                        trustBack[VIEW.DAILY_SPIN] || VIEW.LOBBY),
                    onFairPlay: () => fairPlay.open()
                });
            }
        });
        const firstGameView = new FirstGameView({
            onBack: () => viewState.show(
                trustBack[VIEW.FIRST_GAME] || VIEW.LOBBY),
            onStart: () => {
                markFirstGameSeen(
                    typeof localStorage !== "undefined"
                        ? localStorage : null);
                viewState.show(VIEW.LOBBY);
                lobbyView.openPracticePopup();
            },
            onSkip: () => {
                markFirstGameSeen(
                    typeof localStorage !== "undefined"
                        ? localStorage : null);
                const origin = trustBack[VIEW.FIRST_GAME];
                if (origin === VIEW.SETTINGS) {
                    viewState.show(VIEW.SETTINGS);
                } else {
                    viewState.show(VIEW.LOBBY);
                    lobbyView.openPracticePopup();
                }
            }
        });
        // Step 247 (A7): practice full page. Start/queue
        // return to the lobby first, exactly as closing
        // the popup did, so a refused start's status line
        // is visible and the queue debounce sees the
        // lobby's armed surfaces. Coach goes through the
        // lobby's own nav id, like the popup's navigate.
        const practiceView = createLazyView({
            viewState, viewName: VIEW.PRACTICE,
            hideBackButton: false,
            load: async () => {
                const { PracticeView } =
                    await import("./ui/MissingPages223Lazy.js");
                return new PracticeView({
                    // Step421A1 top chrome doors, same trust
                    // destinations Spin/Goals use.
                    onWallet: trustWallet,
                    onNotifications: trustNotifications,
                    // Step446C navbar: PLAY -> Home, rest lobby nav.
                    onNavigate: (id) => {
                        if (id === "play") {
                            viewState.show(VIEW.LOBBY);
                            return;
                        }
                        if (typeof lobbyView.onNavigate ===
                                "function") {
                            lobbyView.onNavigate(id);
                        }
                    },
                    onBack: () => viewState.show(
                        trustBack[VIEW.PRACTICE] || VIEW.LOBBY),
                    onStart: (levelId) => {
                        viewState.show(VIEW.LOBBY);
                        lobbyView.startPractice(levelId);
                    },
                    onPracticeQueue: () => {
                        viewState.show(VIEW.LOBBY);
                        lobbyView.startPracticeQueue();
                    },
                    onCoach: () => {
                        if (typeof lobbyView.onNavigate ===
                                "function") {
                            lobbyView.onNavigate("coach");
                        }
                    }
                });
            }
        });
        // Step353 batch3: dedicated Challenge-sent page;
        // cancel is the board's own path, handed per-open.
        let waitingHandlers = null;
        const challengeSentView = new ChallengeSentView({
            onBack: () => {
                challengeSentView.stop();
                viewState.show(VIEW.CHALLENGES);
                challengesBoard.refresh();
            },
            onCancel: (challenge) => waitingHandlers &&
                waitingHandlers.cancel(challenge)
        });
        // Step421P0: one door into the Waiting page -
        // board Open, board throw/rematch, and the
        // NewChallenge SEND all land here. Cancel is the
        // board's path when handed one, else the existing
        // ChallengeClient.cancel. Balance is the real
        // wallet figure or a dash, never invented.
        const openChallengeSent = (challenge, inviteeName,
                handlers) => {
            waitingHandlers = handlers || {
                cancel: (c) => ChallengeClient.cancel(c.id)
            };
            challengeSentView.show(challenge, inviteeName);
            viewState.show(VIEW.CHALLENGE_SENT);
            WalletClient.getMyWallet()
                .then((wallet) => {
                    if (viewState.getCurrentView() !==
                            VIEW.CHALLENGE_SENT) return;
                    challengeSentView.show(
                        challenge, inviteeName, {
                            balanceUnits: wallet &&
                                wallet.ok &&
                                wallet.wallet &&
                                Number.isSafeInteger(
                                    wallet.wallet
                                        .availableBalance)
                                ? wallet.wallet
                                    .availableBalance
                                : null
                        });
                }).catch(() => {});
        };
        /**
         * REMATCH after a challenge: the same one again, at the same
         * table. It used to replay the lobby's last 1v1 table, so a free
         * game with a friend could end in a USDT queue. A bracket or a
         * King run that goes on, and one the server won't repeat, lead to
         * the Challenges page.
         */
        let askingAgain = false;
        const challengeAgain = async (challenge) => {
            if (askingAgain) return;
            askingAgain = true;
            try {
                const again = challenge.status === "COMPLETED"
                    ? await ChallengeClient.rematch(challenge.id) : null;
                if (again && again.ok && again.challenge) {
                    openChallengeSent(again.challenge, null, null);
                    return;
                }
                viewState.show(VIEW.CHALLENGES);
                await challengesBoard.refresh();
                if (again) {
                    challengesBoard.setStatus(
                        challengeFailureText("rematch", again.reason));
                }
            } finally {
                askingAgain = false;
            }
        };
        incomingChallengeView = new IncomingChallengeView({
            onBack: () => {
                incomingChallengeView.stop();
                viewState.show(VIEW.CHALLENGES);
                challengesBoard.refresh();
            },
            onAccept: (challenge) => incomingHandlers &&
                incomingHandlers.accept(challenge),
            onDecline: (challenge) => incomingHandlers &&
                incomingHandlers.decline(challenge)
        });

        reconnectOverlay = new ReconnectOverlay({
            document,
            onRetry: () => {
                if (network.socket &&
                    !network.socket.connected) {
                    network.socket.connect();
                }
            }
        });

        openStep213Page = (id, origin = null, avatarId = null) => {
            const open = (view, refresh) => {
                if (origin) trustBack[view] = origin;
                viewState.show(view);
                if (refresh) refresh();
            };
            if (id === "your-game") {
                open(VIEW.YOUR_GAME,
                    () => yourGameView.refresh());
            } else if (id === "match-history") {
                open(VIEW.MATCH_HISTORY,
                    () => matchHistoryView.refresh());
            } else if (id === "report" ||
                id === "report-problem") {
                open(VIEW.REPORT_PROBLEM,
                    () => reportProblemView.refresh());
            } else if (id === "help") {
                open(VIEW.HELP, () => helpView.refresh());
            } else if (id === "add-to-home") {
                open(VIEW.ADD_TO_HOME,
                    () => addToHomeView.refresh());
            } else if (id === "streak-goals") {
                open(VIEW.STREAK_GOALS,
                    () => streakGoalsView.refresh());
            } else if (id === "private-lounge") {
                open(VIEW.PRIVATE_LOUNGE,
                    () => privateLoungeView.refresh());
            } else if (id === "buy-avatar") {
                if (avatarId) buyAvatarView.showAvatar(avatarId);
                open(VIEW.BUY_AVATAR);
            } else if (id === "daily-spin") {
                open(VIEW.DAILY_SPIN,
                    () => dailySpinView.refresh());
            } else if (id === "first-game") {
                firstGameView.show(
                    { username: AuthClient.username });
                open(VIEW.FIRST_GAME);
            } else if (id === "practice") {
                practiceView.show();
                open(VIEW.PRACTICE);
            } else if (id === "account") {
                open(VIEW.ACCOUNT, () => accountView.refresh());
            } else if (id === "support") {
                open(VIEW.SUPPORT, () => supportView.refresh());
            } else if (id === "blocked") {
                open(VIEW.BLOCKED, () => blockedView.refresh());
            } else if (id === "notifications") {
                trustNotifications();
            } else if (id === "terms" || id === "privacy") {
                open(VIEW.TERMS_PRIVACY,
                    () => termsPrivacyView.refresh(id));
            }
        };

        const leaderboardView = createLazyView({
            viewState, viewName: VIEW.LEADERBOARD,
            load: async () => {
                const { default: LeaderboardView } =
                    await import("./ui/LeaderboardView.js");
                return new LeaderboardView({
                    profileClient: ProfileClient,

                    // THIS WEEK (2026-12-08): the league table.
                    leagueClient: LeagueClient,
                    authClient: AuthClient,
                    onBack: () => viewState.show(VIEW.LOBBY),
                    onNavigate: (id) => {
                        if (typeof lobbyView.onNavigate ===
                                "function") {
                            lobbyView.onNavigate(id);
                        }
                    },
                    onPlayer: (entry) => {
                        viewState.show(VIEW.LOBBY);
                        lobbyView.openProtoPopup("player", entry);
                    }
                });
            }
        });

        // Friends (2026-12-07): requests, the list and who is
        // online. No match or money path behind it.
        const friendsView = createLazyView({
            viewState, viewName: VIEW.FRIENDS,
            load: async () => {
                const { default: FriendsView } =
                    await import("./ui/FriendsView.js");
                return new FriendsView({
                    friendsClient: FriendsClient,
                    // FinalFriends: invite opens the real invite
                    // page; your-games reads server history.
                    profileClient: ProfileClient,
                    onInvite: () => {
                        if (typeof lobbyView.onNavigate === "function") {
                            lobbyView.onNavigate("affiliate");
                        }
                    },
                    onBack: () => viewState.show(VIEW.LOBBY),
                    // Step355B design topbar (balance fed by
                    // refreshHud setBalances).
                    onWallet: trustWallet,
                    onNotifications: trustNotifications,
                    onChange: () => lobbyView.refreshFriends(),

                    // CHALLENGE (2026-12-14; private since Wave 6):
                    // opens the board compose for a private duel with
                    // this friend; posts nothing by itself.
                    onChallenge: (friend, mode) => {
                        viewState.show(VIEW.CHALLENGES);
                        challengesBoard.openForFriend(
                            friend && friend.username,
                            friend && friend.id,
                            mode && mode.category);
                        challengesBoard.refresh();
                    },
                    // Step353 batch4: real invite-link
                    // field (affiliate payload), lazy.
                    inviteClient: {
                        getStats: async () =>
                            (await import(
                                "../network/AffiliateClient.js"
                            )).default.getStats()
                    },

                    // MESSAGE (Wave 26): the chat drawer's Friends
                    // tab owns DM threads; open it over the lobby
                    // straight onto this friend's thread.
                    onMessage: (friend) => {
                        if (!friend || !friend.username) return;
                        viewState.show(VIEW.LOBBY);
                        chatDrawer.setLobbyVisible(true);
                        chatDrawer.open("friends");
                        chatDrawer.openDm(friend.username);
                    },

                    // WATCH (2026-12-08): asks the server; it decides.
                    onWatch: (friend) => {
                        if (!requestWatch(friend)) {
                            friendsView._status(
                                WATCH_REFUSAL_WORDS.UNAVAILABLE, "bad");
                        }
                    }
                });
            }
        });

        // Chat drawer (Wave24-A, 2026-12-17): GLOBAL CHAT
        // full page REMOVED. PUBG-style lobby chat bar +
        // drawer (World/Club/Friends/Challenges) over the
        // lobby. World reuses GlobalChatView embedded inside
        // ChatDrawer; club rides the lazy Ws5Client.
        const lazyClubClient = {
            getMyClub: async () =>
                (await import("../network/Ws5Client.js")).default.getMyClub(),
            getClubChat: async (id) =>
                (await import("../network/Ws5Client.js")).default.getClubChat(id),
            postClubChat: async (id, text) =>
                (await import("../network/Ws5Client.js")).default.postClubChat(id, text)
        };
        const resolvePlayer = async (player) => {
            if (player && player.id) return player;
            const found = await FriendsClient.search(player.username)
                .catch(() => null);
            const hit = found && Array.isArray(found.players)
                ? found.players.find((x) =>
                    String(x.username).toLowerCase() ===
                    String(player.username).toLowerCase())
                : null;
            return hit || player;
        };
        const chatDrawer = new ChatDrawer({
            chatClient: ChatClient,
            onWallet: () => {
                chatDrawer.close();
                trustWallet();
            },
            getSocket: () => network.socket,
            // Step 184: live identity for own-message
            // Report/Block hiding. AuthClient persists the
            // username on login/register/refresh and clears
            // it on logout; null (unknown) keeps the buttons
            // and lets the server decide.
            getCurrentUsername: () => AuthClient.username,
            clubClient: lazyClubClient,
            friendsClient: FriendsClient,
            dmClient: DirectMessageClient,
            challengeClient: ChallengeClient,
            onComposeChallenge: () => {
                chatDrawer.close();
                viewState.show(VIEW.CHALLENGES);
                challengesBoard.refresh();
            },
            onChallengePlayer: async (player) => {
                const target = await resolvePlayer(player);
                viewState.show(VIEW.CHALLENGES);
                challengesBoard.openForFriend(
                    target.username, target.id || null);
                challengesBoard.refresh();
            },
            onWatchPlayer: async (player) => {
                const target = await resolvePlayer(player);
                if (!requestWatch(target)) {
                    chatDrawer.openProfileCard(player);
                }
            },
            onJoinChallenge: (challenge, result) => {
                challengesBoard.refresh();
                if (result && result.started) {
                    chatDrawer.close();
                    viewState.show(VIEW.CHALLENGES);
                }
            }
        });

        // Challenges (2026-12-12, WS1): the CoC-style board.
        // CHAT-HOOK (Worker D, 2026-12-12): onChallengePosted
        // is wired to Global Chat - the server posts the card
        // itself when the challenge is accepted, and this
        // refresh pulls it in if the live announcement was
        // missed. The board never posts a card of its own: a
        // client-posted card could name a challenge that does
        // not exist.
        const challengesBoard = createLazyView({
            viewState, viewName: VIEW.CHALLENGES,
            load: async () => {
                const { default: ChallengesBoard } =
                    await import("./ui/ChallengesBoard.js");
                return new ChallengesBoard({
                    challengeClient: ChallengeClient,
                    onWallet: trustWallet,
                    // Step446A wiring: deposit + opens the
                    // honest SOON sheet while money is OFF.
                    onDeposit: () => openDepositFromLobby(),
                    onNotifications: trustNotifications,
                    // Step 214 (36/37): waiting card -> private lounge.
                    onOpenLounge: (challenge, inviteeName) => {
                        privateLoungeView.showChallenge(
                            challenge, inviteeName);
                        viewState.show(VIEW.PRIVATE_LOUNGE);
                    },
                    // Step 223D (66/67): dedicated incoming page;
                    // accept/decline are the board's own paths.
                    // Step353 batch3: sent card -> dedicated
                    // Challenge-sent page (FinalWaiting).
                    onOpenWaiting: (challenge, inviteeName, handlers) =>
                        openChallengeSent(challenge,
                            inviteeName, handlers),
                    // Step422: challenge-join door.
                    onConfirmJoin: (challenge) => {
                        viewState.show(VIEW.LOBBY);
                        lobbyView.openProtoPopup("challenge-join", challenge);
                    },
                    onOpenIncoming: (challenge, handlers) => {
                        incomingHandlers = handlers;
                        incomingChallengeView.show(challenge);
                        viewState.show(VIEW.INCOMING_CHALLENGE);
                        Promise.all([
                            WalletClient.getMyWallet().catch(() => null),
                            ProfileClient.getMyProfile().catch(() => null)
                        ]).then(([wallet, profile]) => {
                            if (viewState.getCurrentView() !==
                                VIEW.INCOMING_CHALLENGE) return;
                            const prof = profile && profile.ok
                                ? (profile.profile || profile) : null;
                            incomingChallengeView.show(challenge, {
                                balanceUnits: wallet && wallet.ok &&
                                    wallet.wallet &&
                                    Number.isSafeInteger(
                                        wallet.wallet
                                            .availableBalance)
                                    ? wallet.wallet
                                        .availableBalance : null,
                                myRating: prof &&
                                    Number.isInteger(prof.rating)
                                    ? prof.rating : null,
                                myAvatar: prof &&
                                    typeof prof.avatar === "string"
                                    ? prof.avatar : myAvatar
                            });
                        }).catch(() => {});
                    },
                    onBack: () => viewState.show(VIEW.LOBBY),
                    // Step421B1: NEW CHALLENGE opens the
                    // New Challenge page (lobby popup).
                    onNewChallenge: () => {
                        if (!lobbyView.protoPopups) {
                            return false;
                        }
                        viewState.show(VIEW.LOBBY);
                        lobbyView.protoPopups.open(
                            "challenge-create");
                        return true;
                    },
                    onChallengePosted: () => {
                        chatDrawer.refreshWorld();
                    },
                    onMatchReady: (challenge) => {
                        // A filled challenge already owns its table
                        // (ChallengeService created the match row).
                        // Entry is the player's ENTER TABLE tap in MY
                        // CHALLENGES (never auto-seated at a paid
                        // table), exactly like the tournament PLAY
                        // button.
                        challengesBoard.setStatus(
                            "Your challenge filled — tap ENTER TABLE " +
                            "in MY CHALLENGES.");
                        challengesBoard.refresh();
                    },
                    // P0-1 ENTER: the SAME readyPaidMatch the 1v1 lobby
                    // and tournament PLAY button use; the table opens
                    // on the server's paidGame:started and settlement
                    // runs through the one engine funnel.
                    onEnterMatch: (challenge, matchId, matchStatus) => {
                        if (!matchId) {
                            return;
                        }
                        network.matchId = matchId;
                        ensureEngine();
                        if (matchStatus === "PLAYING") {
                            // Already live (both readied): rejoin the
                            // table view; socket sync restores state.
                            viewState.show(VIEW.MATCH);
                            return;
                        }
                        network.readyPaidMatch(matchId);
                        challengesBoard.setStatus(
                            "At your table — waiting for your opponent " +
                            "to enter.");
                    }
                });
            }
        });

        // WS5 views (2026-12-13): seasons, clubs, replays.
        // Display-only, like the chat and the challenges board:
        // every figure on them came from Ws5Client, and each
        // refetches on entry from the lobby.
        const seasonsView = createLazyView({
            viewState, viewName: VIEW.SEASONS,
            load: async () => {
                const [{ default: SeasonsView },
                    { default: Ws5Client }] = await Promise.all([
                    import("./ui/SeasonsView.js"),
                    import("../network/Ws5Client.js")
                ]);
                return new SeasonsView({
                    ws5Client: Ws5Client,
                    onBack: () => viewState.show(VIEW.LOBBY),
                    onNavigate: (id) => {
                        if (typeof lobbyView.onNavigate ===
                            "function") {
                            lobbyView.onNavigate(id);
                        }
                    }
                });
            }
        });

        const clubsView = createLazyView({
            viewState, viewName: VIEW.CLUBS,
            load: async () => {
                const [{ default: ClubsView },
                    { default: Ws5Client }] = await Promise.all([
                    import("./ui/ClubsView.js"),
                    import("../network/Ws5Client.js")
                ]);
                return new ClubsView({
                    ws5Client: Ws5Client,
                    // Step 186: club-chat Block rides the one
                    // game-wide block list (ChatClient), and
                    // own messages hide it via the live
                    // username getter (Step 184 rule).
                    chatClient: ChatClient,
                    getCurrentUsername: () => AuthClient.username,
                    // Step 191: the club room for the live
                    // auto-hide announce, same socket the
                    // chat drawer and notifications ride.
                    getSocket: () => network.socket,
                    myUserId: AuthClient.userId,
                    // Step 249 (223a #2): member-row actions
                    // on the Clubs landing, same contracts as
                    // FriendsView - CHALLENGE opens the
                    // private-duel compose (sends nothing),
                    // WATCH asks the server, which decides.
                    onChallengeMember: (member) => {
                        viewState.show(VIEW.CHALLENGES);
                        challengesBoard.openForFriend(
                            member && member.username,
                            member && member.userId);
                        challengesBoard.refresh();
                    },
                    onMessageMember: (member) => {
                        if (!member?.username) return;
                        viewState.show(VIEW.LOBBY);
                        chatDrawer.setLobbyVisible(true);
                        chatDrawer.open("friends");
                        chatDrawer.openDm(member.username);
                    },
                    onWatchMember: (member) => {
                        const target = member && {
                            id: member.userId,
                            username: member.username
                        };
                        if (!requestWatch(target) &&
                            typeof watchNotice === "function") {
                            watchNotice(
                                WATCH_REFUSAL_WORDS.UNAVAILABLE);
                        }
                    },
                    // Step355B design topbar.
                    onWallet: trustWallet,
                    onNotifications: trustNotifications,
                    onBack: () => viewState.show(VIEW.LOBBY)
                });
            }
        });

        const replaysView = createLazyView({
            viewState, viewName: VIEW.REPLAYS,
            // Step352: task page, no tab bar - Back must stay
            // (lazy default hid it, trapping My Matches).
            hideBackButton: false,
            load: async () => {
                const [{ default: ReplaysView },
                    { default: Ws5Client }] = await Promise.all([
                    import("./ui/ReplaysView.js"),
                    import("../network/Ws5Client.js")
                ]);
                return new ReplaysView({
                    ws5Client: Ws5Client,
                    onBack: () => viewState.show(VIEW.LOBBY),
                    onPractice: () => {
                        viewState.show(VIEW.LOBBY);
                        lobbyView.openPractice();
                    }
                });
            }
        });

        // Coach / drills (2026-12-15): DrillService +
        // ShotCoachService had a backend and no UI entry.
        // Display-only on Ws5Client, refetched on entry like
        // the INVITE page (load-on-entry).
        const coachDrillsView = createLazyView({
            viewState, viewName: VIEW.COACH,
            load: async () => {
                const [{ default: CoachDrillsView },
                    { default: Ws5Client }] = await Promise.all([
                    import("./ui/CoachDrillsView.js"),
                    import("../network/Ws5Client.js")
                ]);
                return new CoachDrillsView({
                    ws5Client: Ws5Client,
                    onBack: () => viewState.show(VIEW.LOBBY)
                });
            }
        });

        // Notifications (2026-12-13, plan P5): the in-app list.
        // Display-only, like the chat and the WS5 views: every
        // row on it came from NotificationClient, and it
        // refetches on entry from the lobby. Live arrivals come
        // on the socket (notification:new), bound inside the
        // view; opening the list marks it read.
        const notificationsView = createLazyView({
            viewState, viewName: VIEW.NOTIFICATIONS,
            hideBackButton: false, // Step352: same trap as Replays
            load: async () => {
                const { default: NotificationsView } =
                    await import("./ui/NotificationsView.js");
                const view = new NotificationsView({
            notificationClient: NotificationClient,
            friendAction: FriendsClient,
            onWallet: trustWallet,
            onNotifications: trustNotifications,
            getSocket: () => network.socket,
            onBack: () => viewState.show(VIEW.LOBBY),
            // Deep links (Wave 13): a tapped row opens the
            // screen it is about, through the same lobby
            // navigation every menu entry uses - so each
            // destination refetches on entry as usual. The
            // lobby link (YOUR_TURN) returns to the lobby,
            // where the held-match card lives.
            onNavigate: (link) => {
                if (!link) {
                    return;
                }
                if (link.view === "lobby") {
                    viewState.show(VIEW.LOBBY);
                    return;
                }
                if (typeof lobbyView.onNavigate === "function") {
                    lobbyView.onNavigate(link.view);
                }
            }
                });
                // The list and the lobby badge share one
                // count: when the list loads or clears, the
                // badge follows at once instead of waiting
                // for the next lobby poll. Assigned here,
                // before the view can open/refresh, so no
                // badge update is lost to the lazy load;
                // before first open the lobby poll owns it.
                view.onUnreadCount = (count) => {
                    lobbyView.setNotificationUnread(count);
                };
                return view;
            }
        });

        // Admin reported-messages review (Step 203):
        // read-only queue over GET /api/chat/admin/reports.
        // The drawer entry stays hidden until the probe in
        // refreshHud succeeds - the server decides who is a
        // platform admin, never a client flag.
        const adminReportsView = createLazyView({
            viewState, viewName: VIEW.ADMIN_REPORTS,
            // Its Back button was visible in the eager build
            // (it is not in the menu-replaces-back loop), so
            // the lazy swap must not hide it.
            hideBackButton: false,
            load: async () => {
                const { default: AdminReportsView } =
                    await import("./ui/AdminReportsView.js");
                return new AdminReportsView({
                    chatClient: ChatClient,
                    onBack: () => viewState.show(VIEW.LOBBY)
                });
            }
        });

        // Affiliate / invite (2026-12-15, §7). AffiliateView is a
        // section component (like RewardsView inside the profile),
        // so the shell wraps it in the standard overlay + card to
        // give it a page of its own behind the INVITE menu entry.
        // Display-only; load() refetches on every entry.
        // No viewState/viewName: the registered element is
        // the affiliatePage wrapper below, which never
        // changes; the lazy placeholder swaps inside its card.
        const affiliateView = createLazyView({
            load: async () => {
                const [{ default: AffiliateView },
                    { default: AffiliateClient }] =
                    await Promise.all([
                        import("./ui/AffiliateView.js"),
                        import("../network/AffiliateClient.js")
                    ]);
                return new AffiliateView({
                    affiliateClient: AffiliateClient,
                    // Step449E: back/exit like every page.
                    onBack: () => viewState.show(VIEW.LOBBY)
                });
            }
        });

        // Step454G batch G marketing (money OFF): founding-
        // table interest + Player Passport. Section
        // components wrapped in overlay + card like Invite;
        // ProfileClient feeds the real record / name only.
        // Step455D: Back returns where the player came
        // from - Profile tiles land back on Profile, the
        // drawer/cross-links on the lobby (home). Cross-
        // links between the two pages keep the origin.
        let marketingReturn = VIEW.LOBBY;
        const marketingBack = () =>
            viewState.show(marketingReturn);
        const foundingTableView = createLazyView({
            load: async () => {
                const [{ FoundingTableView },
                    { default: ProfileClient }] =
                    await Promise.all([
                        import("./ui/MarketingViews.js"),
                        import("../network/ProfileClient.js")
                    ]);
                return new FoundingTableView({
                    profileClient: ProfileClient,
                    onBack: marketingBack,
                    onNavigate: (id) =>
                        lobbyView.onNavigate(id)
                });
            }
        });
        const playerPassportView = createLazyView({
            load: async () => {
                const [{ PlayerPassportView },
                    { default: ProfileClient }] =
                    await Promise.all([
                        import("./ui/MarketingViews.js"),
                        import("../network/ProfileClient.js")
                    ]);
                return new PlayerPassportView({
                    profileClient: ProfileClient,
                    onBack: marketingBack,
                    onNavigate: (id) =>
                        lobbyView.onNavigate(id)
                });
            }
        });

        // Step 255: leaderboard (bottom tab) + friends are
        // primary nav destinations, so they idle-prefetch
        // from the lobby like the WS5 pages; sign-in never
        // pays for them and first tap stays instant.
        lazyViewsToPrefetch.push(seasonsView, clubsView,
            replaysView, coachDrillsView, affiliateView,
            foundingTableView, playerPassportView,
            notificationsView,
            leaderboardView, friendsView);

        // Step 275: ProtoPopups bodies are lazy behind the
        // eager shell in LobbyView; idle-prefetch them from
        // the lobby like the door pages so a home popup tap
        // stays instant and the sign-in form never pays.
        lazyViewsToPrefetch.push({
            preload: () => lobbyView.protoPopups
                ? lobbyView.protoPopups.preload() : null
        });

        // Step 277/311: ChatDrawer Club/Friends/Challenges
        // tab bodies and the World view are lazy behind
        // the eager shell (bar/preview/unread stay eager;
        // first lobby entry also starts the World chunk
        // for preview warming); idle-prefetch from the
        // lobby so a first tab tap stays instant.
        lazyViewsToPrefetch.push({
            preload: () => chatDrawer.preload()
        });

        const affiliatePage = document.createElement("div");
        affiliatePage.className = "p3d-over p3d-over--show p3d-affiliate-page";
        const affiliateCard = document.createElement("div");
        affiliateCard.className = "p3d-over__card";
        if (affiliateView.element) {
            affiliateCard.appendChild(affiliateView.element);
        }
        affiliatePage.appendChild(affiliateCard);

        // Step454G: same page shape as Invite (overlay +
        // card; card-in transition from arenaTheme).
        const foundingTablePage = document.createElement("div");
        foundingTablePage.className =
            "p3d-over p3d-over--show p3d-mkt-page";
        const foundingTableCard = document.createElement("div");
        foundingTableCard.className = "p3d-over__card";
        if (foundingTableView.element) {
            foundingTableCard.appendChild(foundingTableView.element);
        }
        foundingTablePage.appendChild(foundingTableCard);
        const playerPassportPage = document.createElement("div");
        playerPassportPage.className =
            "p3d-over p3d-over--show p3d-mkt-page";
        const playerPassportCard = document.createElement("div");
        playerPassportCard.className = "p3d-over__card";
        if (playerPassportView.element) {
            playerPassportCard.appendChild(
                playerPassportView.element);
        }
        playerPassportPage.appendChild(playerPassportCard);

        // Settings (2026-12-15, section 2 + 9). Same page
        // shape as Invite: a section in the standard overlay
        // and card, behind the SETTINGS menu entry. The view
        // reports patches; changePreference persists and
        // applies them. Resolved preferences render on entry.
        // No viewState/viewName: the registered element is
        // the settingsPage wrapper below, which never
        // changes; the lazy placeholder swaps inside its
        // card (same shape as Affiliate). Entry has no
        // refresh() call, so viewState.onChange preloads on
        // VIEW.SETTINGS and the lobby idle-prefetches it.
        // Step427B S2: masked account email for the
        // Settings ACCOUNT row (first char + bullets +
        // domain; raw address never reaches the view).
        const maskSettingsEmail = (email) => {
            if (typeof email !== "string") return null;
            const at = email.indexOf("@");
            if (at < 1 || at === email.length - 1) {
                return null;
            }
            return email[0] + "\u2022".repeat(5) +
                email.slice(at);
        };
        settingsView = createLazyView({
            // Its Back button was visible in the eager build
            // (not in the menu-replaces-back loop), so the
            // lazy swap must not hide it.
            hideBackButton: false,
            load: async () => {
                const { default: SettingsView } =
                    await import("./ui/SettingsView.js");
                return new SettingsView({
            accountEmailMasked:
                maskSettingsEmail(knownEmail),
            onChange: (patch) => changePreference(patch),
            onWallet: trustWallet,
            onNotifications: trustNotifications,
            onBack: () => viewState.show(VIEW.LOBBY),
            onNavigateTrust: (id) => {
                if ((id === "help" || id === "add-to-home" ||
                    id === "streak-goals" ||
                    id === "account" || id === "blocked" ||
                    id === "terms" || id === "support" ||
                    id === "first-game") &&
                    openStep213Page) {
                    openStep213Page(id, VIEW.SETTINGS);
                } else {
                    openTrustPage(id);
                }
            }
                });
            }
        });
        lazyViewsToPrefetch.push(settingsView);

        const settingsPage = document.createElement("div");
        settingsPage.className = "p3d-over p3d-over--show p3d-settings-page";
        const settingsCard = document.createElement("div");
        settingsCard.className = "p3d-over__card";
        if (settingsView.element) {
            settingsCard.appendChild(settingsView.element);
        }
        settingsPage.appendChild(settingsCard);

        // First paint already honours the device copy and the
        // default, in the lobby as much as the match; the
        // account copy joins after sign-in.
        applyEffectivePreferences({ force: true });
        refreshAccountPreferences();

        // Where the watching flow says what happened: the friends
        // page's own status line, and a fresh list under it.
        watchNotice = (text, kind = "good") => {
            friendsView.refresh();
            if (text) {
                friendsView._status(text, kind);
            }
        };

        // The lobby side of watching (§9): refusals as a lobby
        // status line, the strip's list, and the result card
        // whose back tap leaves and returns to the origin.
        watchLobbyNotice = (text) => {
            // Wave 9: "" clears - the "Setting up the table…"
            // loading line must not outlive the table opening.
            // Callers that mean "say nothing" already guard on
            // a truthy text before calling (stopWatching).
            lobbyView.setStatus(text || "");
        };
        watchListSink = (matches) => {
            lobbyView.setWatchMatches(matches);
        };
        spectatorResultView = new SpectatorResultView({
            onClose: () => { stopWatching(""); }
        });

        // ---- WALLET (CP215) ----
        //
        // Display-only, like the two above. It holds no balance of
        // its own: every figure on it came from GET /wallet/me and
        // GET /wallet/me/transactions, both authenticated and both
        // taking no user parameter. Deposit and withdrawal are
        // rendered as unavailable because they ARE unavailable -
        // there is no payment rail and payout sending is disabled.
        const walletPanel = createLazyView({
            viewState, viewName: VIEW.WALLET,
            // Step396: lazy default hid Wallet's Back button
            // (trap: no back/nav, browser-back left the SPA).
            hideBackButton: false,
            load: async () => {
                const [{ default: WalletPanel },
                    { default: SupportClient }] =
                    await Promise.all([
                        import("./ui/WalletPanel.js"),
                        import("../network/SupportClient.js")
                    ]);
                const panel = new WalletPanel({
                    client: WalletClient,

                    // The player's own deposit limit, under
                    // LIMITS & TIME CHECK. The server
                    // enforces it; this only shows it.
                    limitsClient: ResponsibleClient,
                    onSelfExclusionRequest: (days) =>
                        SupportClient.selfExclusionRequest(days),
                    onBack: () => viewState.show(VIEW.LOBBY),
                    // Wave 26: coins pill + shop door.
                    rewardsClient: RewardsClient,
                    onNavigate: (id) => {
                        if (typeof lobbyView.onNavigate ===
                                "function") {
                            lobbyView.onNavigate(id);
                        }
                    }
                });
                // The panel's element exists only after
                // mount builds its page shell; mount with
                // no parent so lazyView can swap the real
                // element in for the placeholder.
                panel.mount(null);
                return panel;
            }
        });

        // Are the money rails open? (2026-12-14) The server
        // derives this from the enforced allowlists; until it
        // answers, lobby DEPOSIT and wallet DEPOSIT/WITHDRAW
        // stay in their honest SOON state. A failure leaves
        // them SOON - never bright on a guess.
        // SHOP (Wave 24-B): icon stays while deposits are OFF,
        // honestly DEPOSIT SOON; gathers cues/rewards/wallet.
        const shopView = createLazyView({
            viewState, viewName: VIEW.SHOP,
            // Its Back button was visible in the eager
            // build (not in the menu-replaces-back loop),
            // so the lazy swap must not hide it.
            hideBackButton: false,
            load: async () => {
                // ShopPages is ShopView with the new Featured,
                // Inventory and Badges & Avatars pages on top.
                const { default: ShopView } =
                    await import("./ui/ShopPages.js");
                return new ShopView({
                    onBack: () => viewState.show(VIEW.LOBBY),
                    // Wave 26 B7: real inventory clients (cues /
                    // skins+boards / badges+avatars). Same callbacks
                    // the profile sections use, so an equip or avatar
                    // change here repaints the table/home at once.
                    cuesClient: CuesClient,
                    rewardsClient: RewardsClient,
                    profileClient: ProfileClient,
                    onCueEquipped: (skinId) => applyCueSkin(skinId),
                    onBoardEquipped: (designId) =>
                        applyBoardDesign(designId),
                    onCuePurchased: () => lobbyView.refreshBalance(),
                    onAvatarChanged: (avatar) => showMyAvatar(avatar),
                    // Step 214 (86/87): locked avatar -> SOON buy page.
                    onBuyAvatar: (avatarId) => {
                        trustBack[VIEW.BUY_AVATAR] = VIEW.SHOP;
                        buyAvatarView.showAvatar(avatarId);
                        viewState.show(VIEW.BUY_AVATAR);
                    },
                    onNavigate: (id) => {
                        if (typeof lobbyView.onNavigate === "function") {
                            lobbyView.onNavigate(id);
                        }
                    }
                });
            }
        });

        // Step 259: profile + challenges + shop are primary
        // nav destinations, so they idle-prefetch from the
        // lobby like leaderboard/friends; sign-in never pays
        // for them and first tap stays instant. Step 309:
        // the wallet joins them - it is the lobby money
        // door and the PLAY-shortfall landing, so its first
        // tap stays instant too; prefetching only downloads
        // the chunk, the rails word is still the server's.
        lazyViewsToPrefetch.push(profileView,
            challengesBoard, shopView, walletPanel);

        // VENUES (Wave 26 B2): the prototype all-16 page.
        // Step420A (issues 1-3): a card tap only selects
        // the shared venue and returns to Choose refreshed
        // (PLAY there is the guarded room path); Back
        // returns to Choose when that is where All Venues
        // was opened from, selection kept either way.
        let venuesReturnToChoose = false;
        let venuesActivityTimer = null;
        // Step427A: sequence guard + has-answer for keep-last.
        let venuesActivitySeq = 0;
        let venuesActivityHasAnswer = false;
        const stopVenuesActivity = () => {
            if (venuesActivityTimer) {
                clearInterval(venuesActivityTimer);
                venuesActivityTimer = null;
            }
        };
        const refreshVenuesActivity = () => {
            // Real crowd counts, same server feed the lobby
            // polls. Step427A: sequence-guarded (entry fetch +
            // interval tick can no longer land out of order)
            // and a failure KEEPS the last answer instead of
            // blinking the cards to dash; dash only before the
            // first answer. (The page's own refreshActivity,
            // used on mode/filter change, has the same rules.)
            const seq = ++venuesActivitySeq;
            return LobbyClient.getActivity()
                .then((r) => {
                    if (seq !== venuesActivitySeq) return;
                    if (r && r.ok &&
                            Array.isArray(r.tables)) {
                        venuesActivityHasAnswer = true;
                        venuesView.setActivity(r.tables);
                        protoMatchmaking.setActivity(
                            Number.isInteger(r.online)
                                ? r.online : null);
                    } else if (!venuesActivityHasAnswer) {
                        venuesView.setActivity(null);
                    }
                }).catch(() => {
                    if (seq !== venuesActivitySeq) return;
                    if (!venuesActivityHasAnswer) {
                        venuesView.setActivity(null);
                    }
                });
        };
        const venuesView = createLazyView({
            viewState, viewName: VIEW.VENUES,
            // Step424A: All Venues back must stay visible
            // (lazy default hid it; harness bypassed lazy).
            hideBackButton: false,
            load: async () => {
                const { ProtoVenues } =
                    await import("./ui/ProtoVenuesLazy.js");
                return new ProtoVenues({
                    activityClient: LobbyClient,
                    displayCounts: true,
                    onBack: () => {
                        stopVenuesActivity();
                        viewState.show(VIEW.LOBBY);
                        if (venuesReturnToChoose) {
                            venuesReturnToChoose = false;
                            lobbyView.openChooseTable();
                        }
                    },
                    onSelect: (tier, modeSize, index) => {
                        stopVenuesActivity();
                        venuesReturnToChoose = false;
                        viewState.show(VIEW.LOBBY);
                        lobbyView.openChooseTable(
                            index, modeSize);
                    },
                    onNavigate: (id) => {
                        if (typeof lobbyView.onNavigate ===
                                "function") {
                            lobbyView.onNavigate(id);
                        }
                    },
                    onPlay: (entryFeeUnits, tier, modeSize) => {
                        const index = STAKE_TIERS.findIndex(
                            (t) => t.id === (tier && tier.id));
                        if (index < 0) return;
                        if (lobbyView._protoPlayVenue(
                                index, modeSize)) {
                            // The search screen replaces this
                            // page; AppShell shows SEARCHING
                            // on join.
                        }
                    },
                    onPresetHello: (text) => {
                        // Step460E: queue the preset id for
                        // match start. Sending at tap time
                        // named a match the server may not
                        // have seated yet (silent drop), and
                        // as typed text it was refused anyway.
                        pendingPresetHello = presetHelloId(text);
                    },
                    onShortfall: () => {
                        if (typeof lobbyView.onNavigate ===
                                "function") {
                            lobbyView.onNavigate("wallet");
                        }
                    }
                });
            }
        });

        // Step 265: venues is a primary play destination
        // (home venues door + drawer), so it idle-prefetches
        // from the lobby like profile/challenges/shop;
        // sign-in never pays for it and first tap stays
        // instant. If a tap beats the idle load, setMode /
        // selectTier trigger it and queue exact state.
        lazyViewsToPrefetch.push(venuesView);

        // Step424A: Knockouts is built below this read;
        // hold the rails word and hand it over there.
        const moneyRailsHolder = { result: null, koView: null, joinView: null, hudView: null };
        LobbyClient.getMoneyRails()
            .then((result) => {
                if (result && result.ok) {
                    moneyRailsHolder.result = result;
                    document.body.dataset.money =
                        result.depositsEnabled === true &&
                        result.payoutsEnabled === true
                            ? "live" : "demo";
                    announceMoneyRails(result);
                    if (moneyRailsHolder.koView) {
                        moneyRailsHolder.koView
                            .setMoneyRails(result);
                    }
                    if (moneyRailsHolder.joinView) {
                        moneyRailsHolder.joinView
                            .setMoneyRails(result);
                    }
                    loginView.setMoneyRails(result);
                    lobbyView.setMoneyRails(result);
                    // Step425A: batch-A pages label the demo
                    // balance until both rails open (lazy
                    // shells queue + replay setMoneyRails).
                    venuesView.setMoneyRails(result);
                    dailySpinView.setMoneyRails(result);
                    streakGoalsView.setMoneyRails(result);
                    practiceView.setMoneyRails(result);
                    walletPanel.setMoneyRails(result);
                    shopView.setMoneyRails(result);
                    profileView.setMoneyRails(result);
                    // Step426A: challenges + bracket pills
                    // label the demo balance too.
                    challengesBoard.setMoneyRails?.(result);
                    // Step446A wiring: HUD deposit label
                    // follows the same server rails.
                    if (moneyRailsHolder.hudView) {
                        moneyRailsHolder.hudView
                            .setMoneyRails?.(result);
                    }
                    tournamentDetailView
                        .setMoneyRails?.(result);
                }
            })
            .catch(() => {});

        // ---- TOURNAMENTS ----
        //
        // Two overlays on the same running scene. Both are
        // display-only: every figure they show - entry fee, pool,
        // bracket, champion, payout - was computed server-side
        // and arrives over TournamentClient. Neither file
        // contains a prize split or an advancement rule.
        tournamentDetailView = new TournamentDetailView({
            tournamentClient: TournamentClient,
            authClient: AuthClient,
            onWallet: trustWallet,
            onNotifications: trustNotifications,

            onBack: () => viewState.show(VIEW.TOURNAMENT),

            // Joining and leaving the tournament's socket room
            // follows the screen. The SERVER decides whether the
            // join is allowed; this only asks.
            // Asking is PENDING, not success. The server answers
            // on tournament:subscribed and that answer is the
            // only thing that sets SUBSCRIBED.
            onSubscribe: (id) => {
                tournamentSession.markSubscribePending(id);
                network.subscribeTournament(id);
            },

            onUnsubscribe: (id) => network.unsubscribeTournament(id),

            // The PLAY YOUR MATCH button. It does not ready
            // anything itself - it asks the session, which
            // re-reads from the server before deciding. That
            // keeps ONE route from a bracket into a table
            // (onEnterMatch, below) rather than two that could
            // drift apart.
            onPlayMatch: (matchId) => tournamentSession
                .enterMatch(matchId),

            // The SAME confirmation the list uses. The detail
            // screen had no entry action at all before this - a
            // player who opened a tournament had to go back to the
            // list to enter it - and adding a second register()
            // call here would have meant two join paths, only one
            // of which warned what the entry fee costs.
            onJoin: (tournament) => {

                if (tournamentJoinDialog) {
                    tournamentJoinDialog.show(tournament);
                }

            },

            // ---- LEAVE (the knockout waiting room) ----
            //
            // The server decides; this only asks. On success the
            // seat and the entry are already back (the server
            // committed), so the player returns to the lobby with
            // the amount said plainly and a fresh balance. On a
            // refusal the screen says why and gives the button back.
            onLeave: async (tournament) => {

                const id = tournament && tournament.id;

                if (!id) {
                    return;
                }

                const result = await TournamentClient.leave(id);

                if (!result.ok) {
                    tournamentDetailView.setLeaveError(result.reason);
                    tournamentDetailView.refresh();
                    return;
                }

                tournamentDetailView.leave();

                if (tournamentSession.tournamentId === id) {
                    tournamentSession.unfollow();
                }

                viewState.show(VIEW.LOBBY);
                lobbyView.refreshBalance();
                lobbyView.showFeedback("LEFT_KNOCKOUT", {
                    refundedUnits: result.refundedUnits
                });

            }
        });

        // ---- THE IN-MATCH BRACKET (G5) ----
        //
        // NOT registered with viewState, deliberately. ViewState
        // shows exactly one view and hides the rest, so
        // registering this would hide VIEW.MATCH - the one thing
        // the overlay exists to avoid. It is a layer over the live
        // table instead, and the match underneath is never left.
        //
        // It is given no client and no session, only snapshots, so
        // it cannot fetch, subscribe, unsubscribe, ready or enter
        // a match. That is structural rather than a rule to
        // remember.
        tournamentOverlay = new TournamentOverlay({
            authClient: AuthClient
        });

        tournamentOverlay.mount(container);

        // ---- THE BRACKET-MATCH RESULT CARD (G6) ----
        //
        // Also a layer rather than a ViewState entry: it sits over
        // TOURNAMENT_DETAIL, so VIEW BRACKET is a dismiss and not
        // a navigation. Given no client and no session - only a
        // payload and a snapshot - so it cannot fetch, ready or
        // enter anything.
        tournamentResultView = new TournamentResultView({
            authClient: AuthClient,

            onReturnToLobby: () => viewState.show(VIEW.LOBBY),

            // ---- PLAY NEXT MATCH ----
            //
            // The SAME entry path as the bracket's own PLAY
            // button: enterMatch() re-reads from the server, checks
            // the refreshed state is playable and that the id
            // matches the server's my-match, and only then readies.
            // No second matchmaking route exists, the client never
            // picks the opponent or the match, and the server
            // re-authorises the ready regardless.
            onPlayNextMatch: (matchId) => {

                if (!tournamentSession || !matchId) {
                    return;
                }

                tournamentSession.enterMatch(matchId);

            }
        });

        tournamentResultView.mount(container);

        // Escape closes it. Bound here rather than inside the
        // overlay: this listener lives for the whole page, and a
        // component that outlives every match should not be the
        // thing holding a document-level key handler.
        //
        // It returns early unless the board is open, so it changes
        // nothing about 1v1 play or any other screen.
        document.addEventListener("keydown", (event) => {

            if (tournamentOverlay) {
                tournamentOverlay.handleKeydown(event);
            }

            if (tournamentResultView) {
                tournamentResultView.handleKeydown(event);
            }

            if (tournamentJoinDialog) {
                tournamentJoinDialog.handleKeydown(event);
            }

        });

        // Step 267: the tournament list is lazy (see the
        // import note); options/callbacks identical, entry
        // refresh() is the delegate that loads it.
        // Step424A: Back stays visible (hideBackButton
        // false) - the menu-replaces-back hide left
        // Knockouts with no visible way out.
        const tournamentLobbyView = createLazyView({
            viewState, viewName: VIEW.TOURNAMENT,
            // Step424A: Knockouts back/close stay visible.
            hideBackButton: false,
            load: async () => {
                const { default: TournamentLobbyView } =
                    await import(
                        "./ui/TournamentLobbyView.js");
                return new TournamentLobbyView({
                tournamentClient: TournamentClient,
                onWallet: trustWallet,
                onNotifications: trustNotifications,
                onBack: () => viewState.show(VIEW.LOBBY),

                onOpen: (id) => {
                    viewState.show(VIEW.TOURNAMENT_DETAIL);
                    tournamentDetailView.open(id);
                    tournamentSession.follow(id).refresh();
                },

                // Joining from the LIST subscribes too. Otherwise a
                // player who never opened the detail screen would
                // miss their own tournament starting.
                onRegistered: (id) => {
                    tournamentSession.follow(id);
                    tournamentSession.markSubscribePending(id);
                    network.subscribeTournament(id);
                    tournamentSession.refresh();
                },

                // ---- CONFIRM BEFORE SPENDING ----
                //
                // The entry fee is escrowed on registration, so a
                // mis-tap on a phone used to cost real money with no
                // warning. The dialog shows the SERVER's fee, pool and
                // balance and then calls the SAME register endpoint.
                onConfirmJoin: (tournament) => {

                    if (tournamentJoinDialog) {
                        tournamentJoinDialog.show(tournament);
                    }

                }
                });
            }
        });

        // Built after the lobby so it can hand a successful join
        // straight back into the lobby's existing follow-and-
        // subscribe path - no second registration route exists.
        // Step 267: the join-confirm dialog is lazy too -
        // a layer, not a ViewState entry, so no viewName;
        // show(tournament) is the entry delegate (exact
        // server row, balance read fresh on arrival, no
        // escrow before Confirm) and handleKeydown is a
        // no-download no-op until it exists.
        tournamentJoinDialog = createLazyView({
            hideBackButton: false,
            load: async () => {
                const { default: TournamentJoinDialog } =
                    await import(
                        "./ui/TournamentJoinDialog.js");
                return new TournamentJoinDialog({
                tournamentClient: TournamentClient,
                walletClient: WalletClient,

                onJoined: (id) => {

                    // Exactly what a list-page join already did.
                    tournamentSession.follow(id);
                    tournamentSession.markSubscribePending(id);
                    network.subscribeTournament(id);
                    tournamentSession.refresh();

                    // Both screens are re-read from the server rather
                    // than incremented locally: the count after a join
                    // is the server's to state, and whichever screen
                    // the player joined from must show it.
                    tournamentLobbyView.refresh();

                    // Harmless when the detail screen was never
                    // opened - refresh() returns early without a
                    // tournament id.
                    tournamentDetailView.refresh();

                },

                onViewTournament: (id) => {
                    viewState.show(VIEW.TOURNAMENT_DETAIL);
                    tournamentDetailView.open(id);
                    tournamentSession.follow(id).refresh();
                },

                // The existing deposit affordance lives on the lobby.
                onDeposit: () => viewState.show(VIEW.LOBBY)
                });
            }
        });

        // Step 267: the knockouts door is a primary play
        // destination (home EVENT card + drawer), so the
        // list and its confirm dialog idle-prefetch from
        // the lobby like venues/profile/challenges/shop;
        // sign-in never pays and the first tap stays
        // instant. A tap that beats the idle load triggers
        // it through refresh()/show() instead.
        lazyViewsToPrefetch.push(tournamentLobbyView,
            tournamentJoinDialog);
        moneyRailsHolder.koView = tournamentLobbyView;
        // Step434D: join dialog gets the same rails word so
        // its paid confirm reads JOIN \u00b7 SOON (disabled)
        // while deposits are off, matching the lobby.
        moneyRailsHolder.joinView = tournamentJoinDialog;
        if (moneyRailsHolder.result) {
            tournamentLobbyView.setMoneyRails(
                moneyRailsHolder.result);
            tournamentJoinDialog.setMoneyRails(
                moneyRailsHolder.result);
        }

        tournamentJoinDialog.mount(container);

        // ---- THE SESSION ----
        //
        // The piece that turns a bracket event into an actual
        // game. Before it, tournament:matchReady only refreshed a
        // screen and the player had nowhere to go.
        //
        // It holds no gameplay: onEnterMatch is the SAME
        // readyPaidMatch the 1v1 lobby calls, so the table still
        // opens on the server's paidGame:started, and settlement,
        // forfeit and disconnect all keep running through the one
        // funnel they already used.
        //
        // onEnterMatch fires ONLY from the PLAY YOUR MATCH button,
        // never from a bracket event. A tournament match is real
        // money, and a player who is not at the keyboard when the
        // bracket moves must not be seated at one and forfeited.
        tournamentSession = new TournamentSession({
            tournamentClient: TournamentClient,
            authClient: AuthClient,

            // The bracket produced a match for this player. Show
            // it; do not start it. The button lives on the detail
            // view, so that is where they need to be looking -
            // this replaces the old jump straight into the game
            // with a jump to the screen that offers it.
            //
            // ---- ONLY FOR THE TOURNAMENT BEING SHOWN ----
            //
            // A player entered in two tournaments receives events
            // from both. This callback ignored its tournamentId
            // argument and navigated unconditionally, so a match
            // becoming ready in tournament A would show the
            // TOURNAMENT_DETAIL screen - which is displaying B.
            // The player was bounced to a screen that had nothing
            // to do with the event, and the screen it landed on
            // did not offer the match that triggered it.
            //
            // The id comes from the SERVER's payload, via
            // _offerIfMine, so this is a real identity check
            // rather than a guess. A's offer is still recorded by
            // the session and still surfaces the moment the player
            // opens A - it simply no longer hijacks B.
            onMatchOffered: (matchId, tournamentId) => {

                if (viewState.getCurrentView() === VIEW.MATCH) {
                    return;
                }

                // Foreign tournament: the player is deliberately
                // looking at something else. Do not move them.
                if (tournamentId &&
                    tournamentId !== tournamentSession.tournamentId) {
                    return;
                }

                viewState.show(VIEW.TOURNAMENT_DETAIL);

            },

            onEnterMatch: (matchId) => {

                if (!matchId) {
                    return;
                }

                // A fresh attempt clears the previous refusal, so
                // a stale "that match is not yours" cannot sit
                // over a match that is now legitimately starting.
                tournamentDetailView.setRefusalNotice(null);

                network.matchId = matchId;
                // Wave 9: warm the table alongside the ready
                // handshake, not after paidGame:started.
                ensureEngine();
                network.readyPaidMatch(matchId);

            },

            // The player's own screen follows their state. A
            // finished tournament lands on the detail view, which
            // is where the champion and the server's payouts are
            // shown.
            onStateChange: (state) => {

                tournamentDetailView.setPlayerState(state);

                if (state === TOURNAMENT_STATE.PLAYING) {
                    return;
                }

                if (TERMINAL_STATES.includes(state) &&
                    viewState.getCurrentView() === VIEW.MATCH) {

                    viewState.show(VIEW.TOURNAMENT_DETAIL);

                }

            },

            onRefresh: () => {

                tournamentDetailView.applySession(tournamentSession);

                // The bracket moved while the player was looking
                // at it. Redraw from the snapshot the session just
                // produced - no polling, no second subscription,
                // no fetch of its own.
                if (tournamentOverlay &&
                    tournamentOverlay.isOpen()) {

                    tournamentOverlay.update(
                        tournamentSession.snapshot());

                }

                // The result card was shown from the settled
                // payload, possibly before this refetch landed.
                // Feed it the fresh standing so a card that said
                // VICTORY becomes CHAMPION in place.
                if (tournamentResultView) {

                    tournamentResultView.applySnapshot(
                        tournamentSession.snapshot());

                }

            },

            onFinished: (snapshot) => {

                tournamentDetailView.applyFinished({
                    tournamentId: snapshot.tournamentId,
                    championId: snapshot.championId,
                    payouts: snapshot.payouts
                });

                if (tournamentOverlay &&
                    tournamentOverlay.isOpen()) {

                    tournamentOverlay.update(
                        tournamentSession.snapshot());

                }

                // ---- EITHER ORDER MUST WORK ----
                //
                // Winning the final emits TOURNAMENT_ADVANCE and
                // tournament:finished with no guaranteed order.
                // finished-first: the snapshot already says
                // CHAMPION and show() renders it that way.
                // advance-first: the card is up saying VICTORY and
                // this upgrades it. One card either way - the call
                // is a no-op when nothing is showing.
                if (tournamentResultView) {
                    tournamentResultView.applySnapshot(snapshot);
                }

                // ---- J3: DO NOT YANK A PLAYER OFF A LIVE TABLE ----
                //
                // This navigated unconditionally, unlike its two
                // siblings above which both check VIEW.MATCH. A
                // tournament:finished arriving mid-game would have
                // pulled the player off a running table - and if
                // that table were their own final, off a match
                // whose result was still settling.
                //
                // The finished payload is NOT dropped: the detail
                // view has already been given it, so the champion
                // and the server's payouts are waiting the moment
                // the match ends and the normal gameOver path
                // shows that screen. Only the navigation is
                // deferred, and only while a table is live.
                if (viewState.getCurrentView() === VIEW.MATCH) {
                    return;
                }

                viewState.show(VIEW.TOURNAMENT_DETAIL);

            }
        });

        // Every tournament event means "the bracket moved". The
        // session refetches from the server rather than patching
        // itself from the payload - an event says that something
        // changed, the server says what it changed to. A forged
        // or replayed payload therefore buys an attacker one
        // redundant GET and nothing else.
        network.onTournamentMatchReady = (data) => {
            tournamentSession.handleMatchReady(data);
            tournamentDetailView.applyChanged(data);
            if (!effectivePreferences ||
                effectivePreferences.alertKnockout !== false) {
                maybePhoneAlert("8BallX",
                    "Your knockout match is ready.");
            }
        };

        // Round one arrives on tournament:started rather than
        // tournament:matchReady, but it is the same thing: a
        // bracket match this player may now play. Routed through
        // the same handler so the first match behaves exactly
        // like the third.
        network.onTournamentStarted = (data) => {
            tournamentSession.handleStarted(data);
            tournamentDetailView.applyChanged(data);
        };

        network.onTournamentRegistrationChanged = (data) =>
            tournamentDetailView.applyChanged(data);

        network.onTournamentFinished = (data) => {
            tournamentSession.handleFinished(data);
            tournamentDetailView.applyFinished(data);
        };

        // ---- RECONNECT ----
        //
        // The server rejoins the socket to its tournament rooms
        // from tournament_players; this rebuilds the CLIENT's
        // picture the same way - by asking. Nothing is restored
        // from local state, because local state is exactly what a
        // reconnect cannot vouch for.
        // ---- G1: A REFUSED SUBSCRIPTION MUST NOT BE SILENT ----
        //
        // NetworkManager has always fired this callback and
        // nothing consumed it, so a refusal reached the console
        // and stopped there. The player kept looking at a detail
        // screen that had quietly stopped updating, with no way
        // to tell a finished tournament from a dead socket.
        //
        // The screen does NOT become wrong when this happens -
        // the bracket came from REST, which does not depend on
        // the socket room - so the correct behaviour is to say
        // "this is a snapshot now" and re-read, not to navigate
        // anywhere. Nothing here routes to the lobby, and nothing
        // retries the subscription: three of the four refusal
        // reasons are permanent for this client, and retrying
        // inside the refusal handler is how a storm starts.
        network.onTournamentSubscribed = (payload) => {

            if (!tournamentSession.handleSubscribed(payload)) {
                return;
            }

            tournamentDetailView.setSubscriptionNotice(
                tournamentSession.isSubscribed
                    ? null
                    : tournamentSession.subscriptionReason
            );

        };

        // A reconnect. The server rejoined the rooms and named
        // them, so a tournament in that list is confirmed live
        // again and any stale refusal notice can go.
        network.onTournamentResubscribed = (payload) => {

            if (tournamentSession.handleResubscribed(payload)) {
                tournamentDetailView.setSubscriptionNotice(null);
            }

            tournamentSession.restore();

        };

        // CHALLENGE A FRIEND (Wave13-C, 2026-12-15): the result
        // payload names no invitee (opponent is masked and may
        // not be a friend), so this tap must NOT create a
        // challenge - the old one-tap open PRACTICE post let
        // anyone take the seat while the label implied a friend.
        // Instead it opens the friend picker: each friend's
        // CHALLENGE button opens the board compose naming that
        // friend (openForFriend), and THROW there creates the
        // true private invitee-only challenge (mig 067: only
        // that friend can join, they are notified, no Global
        // Chat card). Nothing is posted, escrowed or charged by
        // arriving at the picker or the compose.
        matchResultView = new MatchResultView({
            authClient: AuthClient,

            // The coin shower's sound (2026-12-08). Through the
            // game's own sound engine, so the mute button rules it.
            onCoins: () => {
                if (gameSound) {
                    gameSound.coins();
                }
            },

            // The table PLAY AGAIN replays, named on the card.
            playAgainInfo: () => lobbyView.playAgainSummary(),

            // REPORT THIS MATCH (2026-12-08): four reasons, one
            // request. Only a paid match has an id the server can
            // find again, so a practice game shows no link.
            reportClient: {
                reasons: REPORT_REASONS,
                canReport: (matchId) => MATCH_ID_PATTERN.test(matchId),
                reportMatch: (matchId, reason) =>
                    FairPlayClient.reportMatch(matchId, reason)
            },

            // PLAY AGAIN replays the same table (2026-12-07): back to
            // the lobby, then the lobby's OWN PLAY AGAIN - the venue
            // button's guarded path, so a short balance still goes to
            // Deposit and a double tap still sends one join. It waits
            // for the fresh balance first: the figure from before the
            // match would be wrong both ways. When the lobby has
            // nothing to replay or is not armed, the player simply
            // lands in the lobby, as before. No join is emitted here.
            // After a challenge it's that challenge again instead.
            onPlayAgain: async (result) => {
                if (result && result.challenge) {
                    challengeAgain(result.challenge);
                    return;
                }
                try {
                    await lobbyView.refreshBalance();
                } catch {
                    // the lobby shows "Balance unavailable" itself
                }
                viewState.show(VIEW.LOBBY);
                if (typeof lobbyView.playAgain === "function") {
                    lobbyView.playAgain();
                }
            },

            onHistory: () => {
                if (openStep213Page) {
                    openStep213Page("match-history", VIEW.RESULT);
                }
            },

            // Step421E1: BEST SHOT replay door.
            onReplay: () => lobbyView.onNavigate("replays"),

            // Step353 batch6: Win today-footer LIMITS door.
            onLimits: async () => {
                viewState.show(VIEW.WALLET);
                await walletPanel.load();
                walletPanel.openLimits();
            },

            onReturnToLobby: () => {
                lobbyView.refreshBalance();
                viewState.show(VIEW.LOBBY);
            },

            // Wave13-C: pick the friend first, then the private
            // compose (see the note above the result view). No
            // ChallengeClient.create here - creating without an
            // invitedUserId would post an open challenge.
            onChallengeFriend: () => {
                viewState.show(VIEW.FRIENDS);
                friendsView.showChallengeHint();
                friendsView.refresh();
            }
        });

        profileView.mount(container);
        // Live recheck 20 Dec: ShopView + AdminReportsView
        // were registered/routed but never mounted, so
        // show() flipped display on detached elements and
        // the pages rendered blank/black live.
        shopView.mount(container);
        container.appendChild(adminReportsView.element);
        // Step 213 trust pages + the reconnect layer over
        // the table (mounted, never registered as a view).
        yourGameView.mount(container);
        matchHistoryView.mount(container);
        reportProblemView.mount(container);
        helpView.mount(container);
        addToHomeView.mount(container);
        accountView.mount(container);
        supportView.mount(container);
        blockedView.mount(container);
        termsPrivacyView.mount(container);
        lossCareView.mount(container);
        streakGoalsView.mount(container);
        privateLoungeView.mount(container);
        buyAvatarView.mount(container);
        dailySpinView.mount(container);
        firstGameView.mount(container);
        practiceView.mount(container);
        incomingChallengeView.mount(container);
        // Step422: CHALLENGE_SENT was registered/routed but
        // never mounted - blank page. Mount like incoming.
        challengeSentView.mount(container);
        reconnectOverlay.mount(container);
        leaderboardView.mount(container);
        friendsView.mount(container);
        spectatorResultView.mount(container);
        // Wave24 merge: mount into B's home chat-bar slot
        // (lobbyView.chatBarSlot, foot of home); bar/drawer
        // are fixed-position, slot keeps them lobby-scoped.
        chatDrawer.mount(lobbyView.chatBarSlot || container);
        challengesBoard.mount(container);
        // WS5 + notifications (2026-12-15 fix): these four were
        // built, registered with ViewState, routed from both
        // menus and refetched on entry, but never mounted - so
        // show() flipped display on elements that were not in
        // the document and the pages were unreachable. Mounting
        // here, with every other page, is the whole fix.
        venuesView.mount(container);
        seasonsView.mount(container);
        clubsView.mount(container);
        replaysView.mount(container);
        coachDrillsView.mount(container);
        notificationsView.mount(container);
        tournamentLobbyView.mount(container);
        tournamentDetailView.mount(container);
        matchResultView.mount(container);
        container.appendChild(affiliatePage);
        container.appendChild(foundingTablePage);
        container.appendChild(playerPassportPage);
        container.appendChild(settingsPage);

        // How long OPPONENT FOUND may sit before CANCEL comes back
        // (see setFound), and the timer that brings it back.
        const FOUND_STALL_MS = 15000;
        let foundStallTimer = null;

        // The shape AppShell expects: a status line and an
        // onCancel slot it fills in. setStake and setFound are
        // additive - AppShell probes for them and works without
        // them, which is what keeps its DOM-free tests valid.
        // Wave 26: every method delegates to ProtoMatchmaking
        // (radar, clock, seats); the FOUND_STALL escape and
        // opponent masking stay here, unchanged.
        const searchingView = {
            element: searchingEl,
            onCancel: null,

            setStatus(text) {
                protoMatchmaking.setStatus(text || "");
            },

            /** The room the player queued for. */
            setStake(tier, modeSize) {
                protoMatchmaking.setStake(tier, modeSize);
                clearTimeout(foundStallTimer);
                foundStallTimer = null;
            },

            /**
             * The other seat's username, from the server's
             * matchmaking:update (AppShell probes for this).
             * Masked (decision 12: first three characters plus
             * "###") before it reaches the component -
             * maskUsername is idempotent, so this seat can
             * never show a full opponent name whoever calls it.
             */
            setOpponent(name, rating = null, myRating = null,
                    level = null, extra = null) {
                protoMatchmaking.setOpponent(
                    maskUsername(name) || "OPPONENT",
                    rating, myRating, level, extra);
            },

            /**
             * Both seats are filled. Informational only - the
             * table still opens on the server's paidGame:started,
             * never on a click here. A manual gate would let a
             * player sit on a locked stake indefinitely.
             */
            setFound(found) {

                protoMatchmaking.setFound(found === true);

                // ---- AN OPPONENT WHO NEVER ARRIVES (2026-12-07) ----
                //
                // A player who queued and then closed the app stays
                // in the queue until the 10-minute reaper, and the
                // next player at that table is paired with them:
                // OPPONENT FOUND, stake locked, CANCEL off, and the
                // table never opens. Seen on staging. A real start
                // follows within a second or two, so after
                // FOUND_STALL_MS the way out comes back. The server
                // already lets either seat cancel a match that has
                // not started, and refunds both.
                clearTimeout(foundStallTimer);
                foundStallTimer = null;

                if (found === true) {
                    foundStallTimer = setTimeout(() => {
                        foundStallTimer = null;
                        if (protoMatchmaking.cancelButton) {
                            protoMatchmaking.cancelButton.disabled = false;
                        }
                        protoMatchmaking.setStatus(
                            "Your opponent has not connected. " +
                            "Cancel to get your entry back.");
                    }, FOUND_STALL_MS);
                }

            }
        };

        // The component's Cancel disables itself on tap
        // (cancelling twice would emit a second
        // matchmaking:cancel, which the server treats as an
        // already-cancelled no-op but which has no business
        // being sent) and hands over to AppShell's slot.
        protoMatchmaking.onCancel = () => {
            if (typeof searchingView.onCancel === "function") {
                searchingView.onCancel();
            }
        };

        loginView.mount(container);
        lobbyView.mount(container);

        // The PLAYING and WAITING boxes on the table picker: the
        // server's own numbers, read again while the picker is open.
        watchTableCounts(lobbyView);

        liveMatchCard = new LiveMatchCard({
            doc: document,
            host: lobbyView.bannerSlot || lobbyView.element,
            onRejoin: () => {
                heldLiveMatch = null;
                if (liveMatchCard) liveMatchCard.hide();
                // Wave 9: the table may still be loading (the
                // held match arrived before the lobby-idle
                // start finished). startNetworkMatch parks it
                // and the drain opens the table; this line is
                // the loading state meanwhile, cleared when
                // the match starts.
                if (!gameplay) {
                    lobbyView.setStatus("Setting up the table…");
                }
                startNetworkMatch();
            },
            onExpire: () => {
                // Server timer/forfeit decides; card just goes.
                heldLiveMatch = null;
            }
        });

        viewState.register(VIEW.LOGIN, loginView.element);
        viewState.register(VIEW.LOBBY, lobbyView.element);
        viewState.register(VIEW.SEARCHING, searchingEl);
        viewState.register(VIEW.MATCH, matchEl);
        viewState.register(VIEW.RESULT, matchResultView.element);
        viewState.register(VIEW.PROFILE, profileView.element);
        viewState.register(VIEW.YOUR_GAME, yourGameView.element);
        viewState.register(
            VIEW.MATCH_HISTORY, matchHistoryView.element);
        viewState.register(
            VIEW.REPORT_PROBLEM, reportProblemView.element);
        viewState.register(VIEW.HELP, helpView.element);
        viewState.register(
            VIEW.ADD_TO_HOME, addToHomeView.element);
        viewState.register(VIEW.ACCOUNT, accountView.element);
        viewState.register(VIEW.SUPPORT, supportView.element);
        viewState.register(VIEW.BLOCKED, blockedView.element);
        viewState.register(
            VIEW.TERMS_PRIVACY, termsPrivacyView.element);
        viewState.register(VIEW.LOSS_CARE, lossCareView.element);
        viewState.register(
            VIEW.STREAK_GOALS, streakGoalsView.element);
        viewState.register(
            VIEW.PRIVATE_LOUNGE, privateLoungeView.element);
        viewState.register(
            VIEW.BUY_AVATAR, buyAvatarView.element);
        viewState.register(
            VIEW.DAILY_SPIN, dailySpinView.element);
        viewState.register(
            VIEW.FIRST_GAME, firstGameView.element);
        viewState.register(
            VIEW.PRACTICE, practiceView.element);
        viewState.register(VIEW.INCOMING_CHALLENGE,
            incomingChallengeView.element);
        viewState.register(VIEW.CHALLENGE_SENT,
            challengeSentView.element);
        viewState.register(VIEW.WALLET, walletPanel.mount(container));
        viewState.register(VIEW.SHOP, shopView.element);
        viewState.register(VIEW.VENUES, venuesView.element);
        viewState.register(
            VIEW.LEADERBOARD, leaderboardView.element);
        viewState.register(VIEW.FRIENDS, friendsView.element);
        viewState.register(VIEW.CHALLENGES, challengesBoard.element);
        viewState.register(VIEW.SEASONS, seasonsView.element);
        viewState.register(VIEW.CLUBS, clubsView.element);
        viewState.register(VIEW.REPLAYS, replaysView.element);
        viewState.register(VIEW.COACH, coachDrillsView.element);
        viewState.register(
            VIEW.NOTIFICATIONS, notificationsView.element);
        viewState.register(
            VIEW.ADMIN_REPORTS, adminReportsView.element);
        viewState.register(VIEW.AFFILIATE, affiliatePage);
        viewState.register(
            VIEW.FOUNDING_TABLE, foundingTablePage);
        viewState.register(
            VIEW.PLAYER_PASSPORT, playerPassportPage);
        viewState.register(VIEW.SETTINGS, settingsPage);
        viewState.register(
            VIEW.TOURNAMENT, tournamentLobbyView.element);
        viewState.register(
            VIEW.TOURNAMENT_DETAIL, tournamentDetailView.element);

        // Step446E (Sir 21:22): clean Home from anywhere -
        // popup stack, both drawers and chat closed, modes
        // showing. Reassigned once the page chrome exists.
        let goHomeCentral = () => {
            lobbyView.goHomeClean();
            viewState.show(VIEW.LOBBY);
        };

        // Sidebar navigation. Each screen refetches on entry -
        // a profile is stale the moment a match ends, and a
        // cached one would show a rating the server has moved.
        lobbyView.onNavigate = (id, payload = null) => {

            // Wave 24-B home ids. PLAY is home itself; SPECIAL
            // opens the panel on home; CUES / FREE REWARDS land
            // on their profile sections; SHOP is its own screen.
            // Step446E: logo/HOME and generic PLAY from
            // inside any page/option land on clean Home
            // only; PLAY on clean Home opens play options.
            if (id === "home") {
                goHomeCentral();
                return;
            }

            if (id === "play") {
                if (playNavDecision(
                        viewState.getCurrentView(),
                        lobbyView.playOptionsOpen()) ===
                        "options") {
                    lobbyView.openPlayOptions();
                } else {
                    goHomeCentral();
                }
                return;
            }

            if (id === "special") {
                if (viewState.getCurrentView() !==
                        VIEW.LOBBY) {
                    goHomeCentral();
                    return;
                }
                lobbyView.openPlaySpecial();
                return;
            }

            // Cues have one home, the Shop's Cues tab.
            if (id === "cues") {
                viewState.show(VIEW.SHOP);
                shopView.setTab(1);
                shopView.refresh();
                refreshHud();
                return;
            }

            if (id === "rewards") {
                viewState.show(VIEW.PROFILE);
                profileView.refresh();
                profileView.openSection(id);
                return;
            }

            if (id === "venues" ||
                    id === "venues-from-choose") {
                venuesReturnToChoose =
                    id === "venues-from-choose";
                // Shared selection/mode, visible on entry.
                venuesView.setMode(
                    lobbyView.currentMode().size);
                venuesView.selectTier(
                    STAKE_TIERS[
                        lobbyView.activeVenueIndex()]?.id);
                viewState.show(VIEW.VENUES);
                refreshHud();
                refreshVenuesActivity();
                stopVenuesActivity();
                venuesActivityTimer = setInterval(
                    refreshVenuesActivity, 20_000);
                if (venuesActivityTimer &&
                        typeof venuesActivityTimer.unref ===
                            "function") {
                    venuesActivityTimer.unref();
                }
                return;
            }
            stopVenuesActivity();

            if (id === "shop" || id === "shop-badges") {
                viewState.show(VIEW.SHOP);
                if (id === "shop-badges") {
                    shopView.setTab(3);
                }
                shopView.refresh();
                refreshHud();
                return;
            }

            if (id === "profile") {
                viewState.show(VIEW.PROFILE);
                profileView.refresh();
                // From the bar: the player, not a page left open.
                profileView.openSection("overview");
                return;
            }

            if (id === "leaderboard") {
                viewState.show(VIEW.LEADERBOARD);
                // Step453C: keep page/mode/scroll place on
                // re-entry (no refresh to page 1).
                leaderboardView.refresh();
                return;
            }

            if (id === "friends") {
                viewState.show(VIEW.FRIENDS);
                friendsView.refresh();
                return;
            }

            if (id === "chat") {
                // Wave24-A: no chat page - open the drawer
                // over the lobby (legacy id kept for callers).
                viewState.show(VIEW.LOBBY);
                chatDrawer.setLobbyVisible(true);
                chatDrawer.open("world");
                return;
            }

            if (id === "wallet") {
                viewState.show(VIEW.WALLET);

                // Refetched on entry, never cached: a stake locked
                // for a match that has since settled would leave a
                // remembered balance wrong in the direction that
                // matters most.
                walletPanel.load();
                return;
            }

            if (id === "tournament") {
                viewState.show(VIEW.TOURNAMENT);
                tournamentLobbyView.refresh();
            }

            if (id === "challenges") {
                viewState.show(VIEW.CHALLENGES);
                challengesBoard.refresh();
                return;
            }

            // Step421P0: NewChallenge SEND landed here
            // with the server challenge - Waiting page,
            // cancel via ChallengeClient (openChallengeSent
            // default). No payload = honest board fallback.
            if (id === "challenge-sent") {
                if (payload && payload.challenge) {
                    openChallengeSent(payload.challenge,
                        payload.inviteeName || null, null);
                } else {
                    viewState.show(VIEW.CHALLENGES);
                    challengesBoard.refresh();
                }
                return;
            }

            if (id === "seasons") {
                viewState.show(VIEW.SEASONS);
                seasonsView.refresh();
                return;
            }

            if (id === "clubs") {
                viewState.show(VIEW.CLUBS);
                clubsView.refresh();
                return;
            }

            if (id === "replays") {
                viewState.show(VIEW.REPLAYS);
                replaysView.refresh();
                return;
            }

            if (id === "coach") {
                viewState.show(VIEW.COACH);
                coachDrillsView.load();
                return;
            }

            if (id === "notifications") {
                viewState.show(VIEW.NOTIFICATIONS);
                notificationsView.open();
                return;
            }

            if (id === "admin-reports") {
                viewState.show(VIEW.ADMIN_REPORTS);
                adminReportsView.refresh();
                return;
            }

            if (id === "affiliate") {
                viewState.show(VIEW.AFFILIATE);
                affiliateView.load();
                return;
            }

            // Step454G marketing pages (drawer / Profile
            // tiles / cross-links all land here).
            if (id === "founding-table") {
                if (viewState.current !== VIEW.PLAYER_PASSPORT) {
                    marketingReturn =
                        viewState.current === VIEW.PROFILE
                            ? VIEW.PROFILE : VIEW.LOBBY;
                }
                viewState.show(VIEW.FOUNDING_TABLE);
                foundingTableView.load();
                return;
            }

            if (id === "player-passport") {
                if (viewState.current !== VIEW.FOUNDING_TABLE) {
                    marketingReturn =
                        viewState.current === VIEW.PROFILE
                            ? VIEW.PROFILE : VIEW.LOBBY;
                }
                viewState.show(VIEW.PLAYER_PASSPORT);
                playerPassportView.load();
                return;
            }

            if (id === "fair-play" || id === "limits" ||
                id === "muted") {
                openTrustPage(id);
                return;
            }

            // Step 213: profile doors + trust pages.
            if (id === "your-game" || id === "match-history") {
                if (openStep213Page) {
                    openStep213Page(id, VIEW.PROFILE);
                }
                return;
            }

            if (id === "help" || id === "add-to-home" ||
                id === "report" || id === "report-problem") {
                if (openStep213Page) openStep213Page(id);
                return;
            }

            if (id === "daily-spin" || id === "first-game" ||
                id === "practice") {
                if (openStep213Page) {
                    openStep213Page(id, VIEW.LOBBY);
                }
                return;
            }

            if (id === "menu") { pageDrawer.show(); return; }
            if (id === "settings") {
                viewState.show(VIEW.SETTINGS);
                applyEffectivePreferences();
                refreshAccountPreferences();
                return;
            }

        };

        // ---- THE MENU ON EVERY PAGE (2026-12-08) ----
        //
        // The pages behind the lobby's menu had only BACK TO LOBBY.
        // They now carry the same menu, so any page is one tap from
        // any other. It goes through the lobby's own handler above;
        // PLAY is the lobby itself.
        // Wave 24-B: drawer for sub-pages (MORE) + currency
        // HUD on top of every non-table screen. The lobby
        // carries the same furniture in its own header, so
        // the HUD hides there, on LOGIN and on MATCH.
        const pageDrawer = new NavDrawer({
            icons: NAV_ICONS,
            onNavigate: (id) => lobbyView.onNavigate(id)
        });
        if (pageDrawer.element) {
            document.body.appendChild(pageDrawer.element);
        }

        const currencyHud = new CurrencyHud({
            icons: NAV_ICONS,
            onNavigate: (id) => lobbyView.onNavigate(id),
            // Step446A wiring: honest SOON while money OFF.
            onDeposit: () => openDepositFromLobby()
        });
        moneyRailsHolder.hudView = currencyHud;
        if (moneyRailsHolder.result) {
            currencyHud.setMoneyRails?.(
                moneyRailsHolder.result);
        }
        if (currencyHud.element) {
            document.body.appendChild(currencyHud.element);
        }

        // One throttled feed for HUD + lobby chips + shop:
        // server figures only, failures keep the last/dash.
        let hudAt = 0;
        let adminProbeDone = false;
        const refreshHud = () => {
            const nowMs = Date.now();
            if (nowMs - hudAt < 15000) return;
            hudAt = nowMs;
            WalletClient.getMyWallet()
                .then((r) => {
                    if (r && r.ok) {
                        // Step454D cycle22: WalletClient
                        // returns { ok, wallet: {...} };
                        // the flat read fed undefined to
                        // every pill (HUD/shop/spin/venues
                        // dash on live path; fixtures feed
                        // setBalances directly). Cash only:
                        // bonus stays labelled in Wallet,
                        // never folded into the pill.
                        const cashUnits = r.wallet &&
                            Number.isSafeInteger(
                                r.wallet.availableBalance)
                            ? r.wallet.availableBalance
                            : undefined;
                        currencyHud.setUsdtUnits(cashUnits);
                        shopView.setBalances({
                            usdtText: formatUsdt(
                                cashUnits,
                                { group: true }) });
                        const usdtText = formatUsdt(
                            cashUnits,
                            { group: true })
                            .replace(/\s*USDT$/i, "");
                        profileView.setBalances(
                            { usdt: usdtText });
                        leaderboardView.setBalances(
                            { usdt: usdtText });
                        seasonsView.loadedView?.setBalances(
                            { usdt: usdtText });
                        venuesView.setBalances(
                            { usdt: usdtText });
                        venuesView.setBalance(cashUnits);
                        // Step355B: social-page topbar pills
                        // (lazy shells queue setBalances).
                        friendsView.setBalances(
                            { usdt: usdtText });
                        clubsView.setBalances(
                            { usdt: usdtText });
                        notificationsView.setBalances(
                            { usdt: usdtText });
                        mutedBlocked.setBalances(
                            { usdt: usdtText });
                        // Step391: Spin/Goals topbar pills
                        // (lazy shells queue setBalances).
                        dailySpinView.setBalances(
                            { usdt: usdtText });
                        streakGoalsView.setBalances(
                            { usdt: usdtText });
                        practiceView.setBalances(
                            { usdt: usdtText });
                        chatDrawer.setBalances(
                            { usdt: usdtText });
                        // Step421B1: board/bracket own
                        // header balance pills.
                        challengesBoard.setBalances(
                            { usdt: usdtText });
                        if (tournamentDetailView) {
                            tournamentDetailView.setBalances(
                                { usdt: usdtText });
                        }
                        // Step420B issue 12: Settings header
                        // pill shows the real amount + USDT.
                        if (settingsView) {
                            settingsView.setBalances(
                                { usdt: usdtText });
                        }
                    }
                }).catch(() => {});
            RewardsClient.me()
                .then((r) => {
                    const coins = r && r.ok
                        ? (r.coins ?? (r.me && r.me.coins))
                        : null;
                    if (Number.isSafeInteger(coins)) {
                        currencyHud.setCoins(coins);
                        lobbyView.setCoins(coins);
                        shopView.setBalances({ coins });
                        profileView.setBalances({ coins });
                        leaderboardView.setBalances({ coins });
                        seasonsView.loadedView?.setBalances(
                            { coins });
                        venuesView.setBalances({ coins });
                    }
                    // Wave 25 COLLECT wheel state, same read.
                    lobbyView.setRewardsState(
                        r && r.ok ? r : null);
                    // Step427: equipped board skin, same read.
                    if (r && r.ok &&
                            typeof r.equippedBoard === "string") {
                        applyBoardDesign(r.equippedBoard);
                    }
                }).catch(() => {});
            ProfileClient.getMyProfile()
                .then((r) => {
                    const prof = r && r.ok
                        ? (r.profile || r) : null;
                    if (prof && prof.username) {
                        const prog = prof.progression || {};
                        const identity = {
                            username: prof.username,
                            level: prof.level ?? null,
                            xp: prog.intoLevel ?? prof.xp ?? null,
                            xpNext: prog.levelSpan ?? null,
                            uid: prof.publicUid ?? prof.id ?? null };
                        currencyHud.setIdentity(identity);
                        lobbyView.setIdentity(identity);
                        showMyAvatar(prof.avatar, prof.username);
                        // Step421B1: Search/Vs "you" card -
                        // real name/avatar/level/rating.
                        if (typeof protoMatchmaking !==
                                "undefined" && protoMatchmaking) {
                            protoMatchmaking.setMe({
                                username: prof.username,
                                avatar: prof.avatar || null,
                                level: prof.level ?? null,
                                rating: Number.isInteger(
                                    prof.rating)
                                    ? prof.rating : null
                            });
                        }
                    }
                }).catch(() => {});
            // Step 203: one probe per session decides whether
            // the admin reported-messages entry exists at all.
            // Success (platform admin) reveals it in both
            // drawers; a refusal leaves it hidden for good. A
            // network failure retries on the next feed tick.
            if (!adminProbeDone) {
                ChatClient.listAdminReports(1)
                    .then((r) => {
                        if (r && r.ok) {
                            adminProbeDone = true;
                            lobbyView.setAdminReportsVisible(true);
                            pageDrawer.setAdminReportsVisible(true);
                        } else if (r && (r.status === 403 ||
                            r.reason === "NOT_PLATFORM_ADMIN")) {
                            adminProbeDone = true;
                        }
                    }).catch(() => {});
            }
            NotificationClient.list()
                .then((r) => {
                    if (r && r.ok &&
                        Number.isInteger(r.unreadCount)) {
                        currencyHud.setNotificationUnread(
                            r.unreadCount);
                        pageDrawer.setNotificationUnread(
                            r.unreadCount);
                        lobbyView.setNotificationUnread(
                            r.unreadCount);
                        if (settingsView &&
                            settingsView.loadedView &&
                            typeof settingsView.loadedView
                                .setNotificationUnread ===
                                "function") {
                            settingsView.loadedView
                                .setNotificationUnread(
                                    r.unreadCount);
                        }
                    }
                }).catch(() => {});
            // Step427B S2: real muted/blocked count for
            // Settings, same throttled feed, only once the
            // settings view exists. Failure keeps unknown
            // (no invented count).
            if (settingsView && settingsView.loadedView &&
                    typeof settingsView.loadedView
                        .setAccountInfo === "function") {
                ChatClient.listBlocks()
                    .then((r) => {
                        if (r && r.ok &&
                                Array.isArray(r.blocks)) {
                            settingsView.loadedView
                                .setAccountInfo({
                                    mutedCount:
                                        r.blocks.length
                                });
                        }
                    }).catch(() => {});
            }
            // Wave 25 left league panel, same throttled feed.
            LeagueClient.getLeague()
                .then((r) => {
                    lobbyView.setLeague(r && r.ok ? r : null);
                }).catch(() => lobbyView.setLeague(null));
            import("../network/Ws5Client.js")
                .then(({ default: Ws5Client }) =>
                    Ws5Client.getMySeason())
                .then((r) => {
                    if (r && r.ok) {
                        lobbyView.setSeasonProgress(r);
                    }
                }).catch(() => {});
        };

        const pageNav = new PageNav({
            icons: NAV_ICONS,
            onMore: () => pageDrawer.show(),
            onNavigate: (id) => {
                // Step446E: dock PLAY inside a page goes
                // Home only (stale popups closed); the
                // next PLAY on Home opens play options.
                lobbyView.onNavigate(id);
            }
        });

        if (pageNav.element) {
            document.body.appendChild(pageNav.element);
        }

        // Step446E central navigation (Sir 21:22): one
        // delegated logo handler covers every brand
        // instance (incl. ChallengesBoard span + CurrencyHud
        // menu brand in non-owned files); the Home chip is
        // the explicit exit on Affiliate (no back/logo).
        const homeChip = createHomeChip(
            document, () => goHomeCentral());
        document.body.appendChild(homeChip.element);
        goHomeCentral = () => {
            pageDrawer.close();
            if (chatDrawer &&
                    typeof chatDrawer.close === "function") {
                chatDrawer.close();
            }
            lobbyView.goHomeClean();
            viewState.show(VIEW.LOBBY);
        };
        installCentralNavigation(document, {
            getView: () => viewState.getCurrentView(),
            goHome: () => goHomeCentral()
        });

        // Wave 24-B: every sub-page shows the 5-entry bar;
        // only CLUBS/FRIENDS/SHOP light their own entry, the
        // rest are reached via MORE/drawer and light nothing.
        // Step 213 tab bar: Leaderboard/Shop/raised PLAY/
        // Clubs/Profile. Sub-pages map to "none" (bar shown,
        // no tab current) so PLAY stays one tap away.
        const PAGE_OF_VIEW = {
            [VIEW.PROFILE]: "profile",
            [VIEW.LEADERBOARD]: "leaderboard",
            [VIEW.WALLET]: null, // Step340 chrome.json task page, no tab bar
            [VIEW.SHOP]: "shop", // Step459B: Shop is a dock tab; dock stays (Badges/Avatars tabs too), fixed size
            [VIEW.TOURNAMENT]: null, // Step340 Knockouts task page
            [VIEW.TOURNAMENT_DETAIL]: null, // Step340 Bracket task page
            [VIEW.CHALLENGES]: "none",
            [VIEW.FRIENDS]: "none",
            [VIEW.SEASONS]: "none",
            [VIEW.CLUBS]: "clubs",
            [VIEW.REPLAYS]: null, // Step341 chrome.json task/no-chrome page, no tab bar
            [VIEW.COACH]: "none",
            [VIEW.NOTIFICATIONS]: null, // Step341 chrome.json task/no-chrome page, no tab bar
            [VIEW.ADMIN_REPORTS]: "none",
            [VIEW.AFFILIATE]: "none",
            [VIEW.FOUNDING_TABLE]: "none",
            [VIEW.PLAYER_PASSPORT]: "none",
            [VIEW.SETTINGS]: "none",
            [VIEW.YOUR_GAME]: null, // Step341 chrome.json task/no-chrome page, no tab bar
            [VIEW.MATCH_HISTORY]: null, // Step341 chrome.json task/no-chrome page, no tab bar
            [VIEW.REPORT_PROBLEM]: null, // Step341 chrome.json task/no-chrome page, no tab bar
            [VIEW.HELP]: null, // Step341 chrome.json task/no-chrome page, no tab bar
            [VIEW.ADD_TO_HOME]: null, // Step341 chrome.json task/no-chrome page, no tab bar
            [VIEW.LOSS_CARE]: null, // Step341 Loss no chrome, no tab bar
            [VIEW.STREAK_GOALS]: "none",
            [VIEW.PRIVATE_LOUNGE]: null, // Step341 chrome.json task/no-chrome page, no tab bar
            [VIEW.BUY_AVATAR]: null, // Step340 overlay, no chrome
            [VIEW.DAILY_SPIN]: "none",
            // Step421A1: FirstShot is a teach surface with
            // no dock (design); Practice carries the dock.
            [VIEW.FIRST_GAME]: null,
            [VIEW.PRACTICE]: null, // Step446C page carries own navbar
            [VIEW.INCOMING_CHALLENGE]: null, // Step339: chrome.json overlay, no tab bar (DECLINE was under dock)
            [VIEW.CHALLENGE_SENT]: null, // Step353 batch3 FinalWaiting: no tab bar, cancel pinned
            [VIEW.VENUES]: null,
            [VIEW.ACCOUNT]: null, // Step345 chrome.json task page
            [VIEW.SUPPORT]: null, // Step345 chrome.json task page
            [VIEW.BLOCKED]: null, // Step345 chrome.json task page
            [VIEW.TERMS_PRIVACY]: null // Step345, back only
        };


        // The menu replaces BACK TO LOBBY on these pages. The buttons
        // stay in the page (their handlers and tests are untouched)
        // and are simply not shown.
        // Step343: REPLAYS/NOTIFICATIONS left this list when
        // Step341 took their tab bar (chrome.json task pages,
        // Notifications back:true) - hiding Back too trapped
        // both pages with no way out. Same fix Step338 made
        // for Venues and Step340 for Wallet/Tournament.
        for (const page of [profileView, leaderboardView, friendsView,
            challengesBoard,
            seasonsView, clubsView, coachDrillsView]) {
            if (page && page.backButton && page.backButton.style) {
                page.backButton.style.display = "none";
            }
        }

        const afterScreenAwake = viewState.onChange;

        viewState.onChange = (name) => {

            if (typeof afterScreenAwake === "function") {
                afterScreenAwake(name);
            }

            const page = PAGE_OF_VIEW[name] || null;

            // Settings entry (menu or a trust page's Back)
            // has no refresh() call to start the lazy load,
            // so showing the view is the trigger (Step 257).
            if (name === VIEW.SETTINGS && settingsView) {
                settingsView.preload();
            }

            pageNav.show(page);
            // Step446E: chip per exit inventory; plain-span
            // logos become labelled Home doors (again after
            // lazy pages render their headers).
            homeChip.show(name);
            enhanceLogoTargets(document, name);
            // Step453C: a fast move to MATCH/SEARCHING
            // inside 450ms must not enhance logos with the
            // stale view name (inert there).
            setTimeout(() => {
                if (viewState.getCurrentView() === name) {
                    enhanceLogoTargets(document, name);
                }
            }, 450);
            // Wave24-A integration point: chat bar lives on
            // the lobby only; leaving closes the drawer.
            chatDrawer.setLobbyVisible(name === VIEW.LOBBY);

            // Currency HUD: every screen except sign-in, the
            // table (its own HUD) and home (its header is the
            // HUD). Refresh is throttled inside refreshHud.
            // Wave 26: proto pages carry their own header +
            // wallet pill; the fixed CurrencyHud bar would
            // sit on top of it. It stays on the pages with
            // no pill of their own (friends/clubs/...).
            currencyHud.show(
                name !== VIEW.LOGIN && name !== VIEW.MATCH &&
                name !== VIEW.SEARCHING &&
                name !== VIEW.LOBBY && name !== VIEW.PROFILE &&
                name !== VIEW.LEADERBOARD &&
                name !== VIEW.WALLET && name !== VIEW.SHOP &&
                name !== VIEW.SEASONS && name !== VIEW.VENUES &&
                name !== VIEW.YOUR_GAME &&
                name !== VIEW.MATCH_HISTORY &&
                name !== VIEW.REPORT_PROBLEM &&
                name !== VIEW.HELP &&
                name !== VIEW.ADD_TO_HOME &&
                // Missing screens carry their own Back head;
                // the fixed HUD top bar covered it (live
                // recheck: streak-goals Back unreachable).
                name !== VIEW.LOSS_CARE &&
                name !== VIEW.STREAK_GOALS &&
                name !== VIEW.PRIVATE_LOUNGE &&
                name !== VIEW.BUY_AVATAR &&
                name !== VIEW.DAILY_SPIN &&
                name !== VIEW.FIRST_GAME &&
                name !== VIEW.PRACTICE &&
                name !== VIEW.INCOMING_CHALLENGE &&
                name !== VIEW.CHALLENGE_SENT &&
                name !== VIEW.REPLAYS &&
                name !== VIEW.NOTIFICATIONS &&
                // Step355B: Friends/Clubs carry the design
                // topbar themselves; the fixed HUD would
                // double it. Profile stays on the tab bar,
                // Settings in the drawer/profile.
                name !== VIEW.SETTINGS &&
                name !== VIEW.FRIENDS &&
                name !== VIEW.CLUBS &&
                name !== VIEW.ACCOUNT && name !== VIEW.SUPPORT &&
                name !== VIEW.BLOCKED &&
                name !== VIEW.TERMS_PRIVACY &&
                // Step421B1: these paint their own
                // 8BALLX/balance header.
                name !== VIEW.CHALLENGES &&
                name !== VIEW.TOURNAMENT_DETAIL);
            if (name !== VIEW.LOGIN && name !== VIEW.MATCH) {
                refreshHud();
            }

            // The page ends where the menu begins, so the menu never
            // covers its last row - nor a row pinned to its foot, as
            // the leaderboard's "You" is. Each page is a full-screen
            // layer holding one scrolling card: the layer is cut
            // short by the menu's height and the card fills it.
            const element = viewState.views.get(name);

            if (page && element) {
                // Step 214: helper only tweaks a real card
                // child; proto-page headers must not get
                // min-height:100% (blank Trust body bug).
                applyPageNavInset(element);
            }

        };

        ensureArenaTheme(document);
        // Fire-and-forget: defaults render until/unless the
        // admin has overridden something (ui/branding.js).
        void loadBranding();

        shell = new AppShell({
            viewState,
            authClient: AuthClient,
            networkManager: network,
            loginView,
            lobbyView,
            searchingView
        });

        // Play hands straight to the shell, which owns the
        // SEARCHING lifecycle. The stake comes from the room the
        // player picked - one of a fixed set, never typed - and
        // the server re-checks it against its own allowlist in
        // server/config/stakes.js regardless.
        lobbyView.onPlay = (entryFee, tier) => {
            trackLaunch("match_start", { mode: "1v1" });

            // Wave 9: intent to play is a table need. Start
            // the engine now so its download overlaps the
            // SEARCHING screen instead of the match start;
            // startNetworkMatch() parks and drains if the
            // opponent arrives first.
            ensureEngine();

            searchingView.setFound(false);
            searchingView.setStake(tier);

            shell.startMatchmaking(entryFee, tier);

            prepareVenue(entryFee);

        };

        // PRACTICE (2026-12-07): free, against the computer, on this
        // device. Nothing is sent to the server, and the table names
        // the computer for the whole game.
        lobbyView.onPractice = (level) => {
            startPractice(level, lobbyView).catch((error) => {
                console.error("[practice] could not start:", error);
            });
        };

        // BOT MATCH (2026-12-13): the practice queue filled. The
        // local bot game starts from here — no ready handshake, no
        // paidGame:started.
        shell.onBotMatchFound = (info) => {
            startBotMatch(info).catch((error) => {
                console.error("[bot-match] could not start:", error);
            });
        };

        // 4X / 8X / 16X: a seat in a knockout of that size at the
        // chosen venue. The server picks or opens the event, takes
        // the entry into escrow and starts it when the last seat
        // fills; this only asks, then shows the event's page.
        const QUICK_JOIN_FEEDBACK = {
            TOURNAMENT_FULL: "TOURNAMENT_FULL",
            REGISTRATION_CLOSED: "TOURNAMENT_CLOSED",
            COMPLIANCE_NOT_AVAILABLE: "MONEY_NOT_OPEN",
            NETWORK: "OFFLINE",
            TIMEOUT: "OFFLINE"
        };

        lobbyView.onTournamentPlay = async ({ size, entryFeeUnits }) => {

            // Wave 9: as onPlay - a bracket seat is intent to
            // play, so warm the table while the event fills.
            ensureEngine();

            prepareVenue(entryFeeUnits);

            const result = await TournamentClient.quickJoin(
                size, entryFeeUnits);

            lobbyView.releasePlay();

            if (!result.ok) {
                if (result.reason === "INSUFFICIENT_FUNDS") {
                    const required = Number(result.required);
                    const available = Number(result.available);
                    lobbyView.showFeedback("INSUFFICIENT_BALANCE", {
                        shortfallUnits:
                            Number.isSafeInteger(required) &&
                            Number.isSafeInteger(available)
                                ? required - available : null,
                        entryFeeUnits
                    });
                    return;
                }
                lobbyView.showFeedback(
                    QUICK_JOIN_FEEDBACK[result.reason] || "SERVER_ERROR");
                return;
            }

            const id = result.tournament && result.tournament.id;

            if (!id) {
                lobbyView.showFeedback("SERVER_ERROR");
                return;
            }

            lobbyView.refreshBalance();
            tournamentSession.follow(id);
            tournamentSession.markSubscribePending(id);
            network.subscribeTournament(id);
            tournamentSession.refresh();
            viewState.show(VIEW.TOURNAMENT_DETAIL);
            tournamentDetailView.open(id);

        };

        // ---- PLAY IS LIVE ----
        //
        // This is the single switch for real-money 1V1. Until it
        // was added, LobbyView constructed with playEnabled=false,
        // no click listener was attached, and the onPlay handler
        // above could never fire - the whole flow was wired and
        // inert.
        //
        // Enabling it attaches the listener and swaps the label
        // from "1V1 PAID MATCH — COMING SOON" to "1V1 PAID MATCH".
        // From here a click locks a real 2 USDT escrow.
        //
        // Nothing else changed to switch it on: matchmaking, the
        // SEARCHING lifecycle, ready, the server-authoritative
        // simulation and settlement were already complete and
        // tested. This line only stops holding them back.
        lobbyView.setPlayEnabled(true);

        // The live counts on the mode and venue cards. Asks only
        // while the lobby is on screen; reads, never decides.
        lobbyView.startActivity();

        // ---- PLAY IT AS AN APP (2026-12-07) ----
        //
        // The install card at the top of the lobby, and the service
        // worker that makes the site installable. Neither sends
        // anything anywhere: see InstallPrompt and public/sw.js.
        const installPrompt = new InstallPrompt().start();

        if (installPrompt.element) {
            lobbyView.mountBanner(installPrompt.element);
        }

        // Step 213: the Add to Home Screen page plays the
        // same one browser offer as the lobby card.
        addToHomeView.setInstallPrompt(installPrompt);

        registerServiceWorker();

        // ---- TIME CHECK ----
        //
        // Every 30 minutes of a signed-in session, the next time the
        // lobby is on screen (never mid-match), a card shows how long
        // the player has been here and - from the server's ledger -
        // entries, payouts and the net result over that time.
        const realityCheck = new RealityCheck({
            doc: document,
            client: ResponsibleClient,
            auth: AuthClient,
            isLobbyOnScreen: () => viewState.isVisible(VIEW.LOBBY),
            onLogout: () => lobbyView.logout(),
            onLimits: async () => {
                viewState.show(VIEW.WALLET);
                await walletPanel.load();
                walletPanel.openLimits();
            }
        });
        realityCheck.start();
        // Limits page "Preview the time check" (Wave 27).
        walletPanel.onPreviewTimeCheck = () => realityCheck.show();

        // ---- THE DAILY STREAK (2026-12-08) ----
        //
        // With the lobby on screen, the server is asked once a day
        // to count today, and the lobby shows the day number and the
        // next cue. Coming in is enough: no match and no deposit
        // keeps a streak. The count and the cue are the server's.
        const streakChip = new StreakChip({
            client: LeagueClient,
            auth: AuthClient,
            isLobbyOnScreen: () => viewState.isVisible(VIEW.LOBBY),
            show: (words) => lobbyView.setStreak(words)
        });
        streakChip.start();

        // ---- ACCOUNT RECOVERY ----
        //
        // Three full-screen pages over whatever is showing: forgot
        // password (the login's link), reset password (the emailed
        // link, #reset=<token>) and verify email (after sign-up, and
        // from the wallet's CONFIRM EMAIL line). Every decision - is
        // the link good, is the code right, may another be sent - is
        // the server's (AccountRecoveryService).
        let knownEmail = null;
        let knownEmailVerified = null;

        const forgotView = new ForgotPasswordView({
            doc: document,
            client: AccountClient
        });

        const verifyView = new VerifyEmailView({
            doc: document,
            client: AccountClient,
            onDone: () => walletPanel.setEmailVerified(true)
        });

        const resetView = new ResetPasswordView({
            doc: document,
            client: AccountClient,
            onForgot: () => forgotView.open(),
            onDone: () => {
                // The server has revoked every session the account
                // had; this tab's goes too, then the sign-in screen.
                if (AuthClient.accessToken || AuthClient.hasSession) {
                    lobbyView.logout();
                }
                loginView.notice(
                    "Password saved. Log in with your new password.");
            }
        });

        loginView.onForgot = (typed) => forgotView.open({ email: typed });
        // Step 345: the 18+ line's Terms link opens the
        // in-app Terms and privacy page (was unwired).
        loginView.onTerms = (tab) => {
            if (openStep213Page) {
                openStep213Page(tab === "privacy"
                    ? "privacy" : "terms", VIEW.LOGIN);
            }
        };

        // A new account goes straight to "check your email".
        loginView.onRegistered = (result) => {
            const user = result && result.user;
            if (user && user.emailVerified === false) {
                verifyView.open({ email: user.email, afterSignUp: true });
            }
        };

        walletPanel.onVerifyEmail = () =>
            verifyView.open({ email: knownEmail });

        // Every session answer (sign-in, sign-up, refresh) carries
        // whether the address is confirmed; the wallet shows the
        // CONFIRM EMAIL line while it is not.
        AuthClient.onTokenRefreshed((_token, result) => {
            // The account preferences join the read order as
            // soon as a session exists (2026-12-15).
            refreshAccountPreferences();
            const user = result && result.user;
            if (user && typeof user.emailVerified === "boolean") {
                knownEmail = typeof user.email === "string"
                    ? user.email : null;
                knownEmailVerified = user.emailVerified;
                walletPanel.setEmailVerified(user.emailVerified);
                if (settingsView && settingsView.loadedView &&
                        typeof settingsView.loadedView
                            .setAccountInfo === "function") {
                    settingsView.loadedView.setAccountInfo({
                        accountEmailMasked:
                            maskSettingsEmail(knownEmail)
                    });
                }
            }
        });

        // A reset link opens the reset page. The token is read once
        // and wiped from the address bar, so it is not left in the
        // history or passed on with a copied URL.
        const resetToken = readResetToken(window.location.hash);

        if (resetToken) {
            try {
                window.history.replaceState(null, "",
                    window.location.pathname + window.location.search);
            } catch {
                // the page still works with the fragment in place
            }
            resetView.open(resetToken);
        }

        // A replay share link opens the recipient view the
        // same way: token read once, wiped from the address
        // bar (never left in history or a copied URL), and
        // ReplaysView consumes it via getSharedReplay. The
        // view keeps the token, so TRY AGAIN still works if
        // the recipient has to sign in first. Guarded: a bad
        // fragment must never stop the shell starting.
        try {
            const shareToken =
                readShareTokenFromHash(window.location.hash);
            if (shareToken) {
                try {
                    window.history.replaceState(null, "",
                        window.location.pathname +
                        window.location.search);
                } catch {
                    // the page still works with the fragment
                }
                viewState.show(VIEW.REPLAYS);
                replaysView.loadShared(shareToken);
            }
        } catch (error) {
            console.error("[replays] share link failed:",
                error && error.message);
        }

        shell.start();

        // Cold start with a stored session: shell.start()
        // has just created the socket and begun connecting.
        // Bind the reconnect/terminal listeners NOW, in the
        // same tick, before any server packet can arrive -
        // match:liveMatch / paidGame:started for a match
        // left mid-game must route straight back to that
        // table, and an opponent-away notice during engine
        // load must not be missed. Previously these bound
        // only when a match started, so the cold-start
        // liveMatch was always missed. No socket (signed
        // out) is a no-op; the login path binds on first
        // paidGame:started instead.
        bindTerminalReturn();

        // ---- FACEBOOK SIGN-IN (2026-12-07) ----
        //
        // The button is switched on only when the server says the
        // sign-in exists. A tap is a plain navigation to the server's
        // route; Facebook's own page does the rest, and the server
        // sends the browser back here with one word in ?fb=. On a
        // success the session cookie is already set, so a refresh
        // gives this page its access token, exactly as a reload does.
        // Guarded: nothing here may stop the rest of the shell
        // from starting.
        try {
            startFacebookSignIn(loginView, () => {
                if (typeof loginView.onSuccess === "function") {
                    loginView.onSuccess();
                }
            });
        } catch (error) {
            console.error("[facebook] sign-in setup failed:", error && error.message);
        }

        // ---- GOOGLE SIGN-IN (2026-12-11) ----
        //
        // Same shape as Facebook above: the button is switched on
        // only when the server says the sign-in exists, a tap is a
        // plain navigation to the server's route, Google's own page
        // does the rest, and the server sends the browser back here
        // with one word in ?google=. Guarded the same way.
        try {
            startGoogleSignIn(loginView, () => {
                if (typeof loginView.onSuccess === "function") {
                    loginView.onSuccess();
                }
            });
        } catch (error) {
            console.error("[google] sign-in setup failed:", error && error.message);
        }

        // ---- G2: A REFUSED BRACKET READY IS NOT A FAILED SEARCH
        //
        // AppShell binds onPaidMatchError to _onSearchFailed,
        // which clears the searching state and shows the LOBBY
        // with a matchmaking message. That is right for a 1v1 -
        // the player was queuing and the queue failed.
        //
        // It is wrong for a tournament. The bracket refuses a
        // ready for NOT_YOUR_MATCH, ELIMINATED,
        // NODE_ALREADY_RESOLVED and friends, and none of those
        // mean "matchmaking failed". Dropping the player into the
        // lobby loses the tournament they are still entered in,
        // and tells them the wrong thing about why.
        //
        // ---- WHY WRAP RATHER THAN REPLACE ----
        // Assigning onPaidMatchError here would overwrite
        // AppShell's binding and break the 1v1 path. The previous
        // handler is captured and called for everything that is
        // not ours, so non-tournament behaviour is byte-identical.
        //
        // The decision of whose match it is belongs to the
        // session, not to this file and not to AppShell -
        // isTournamentMatch() checks the server's own my-match
        // answer plus the ids this session actually tried to
        // enter. Nothing branches on the reason string.
        const shellPaidMatchError = network.onPaidMatchError;

        network.onPaidMatchError = (payload) => {

            const matchId = payload && payload.matchId;

            // `error` is the bracket's code; `message` is the
            // generic ready failure. Only the id decides routing.
            const reason = payload && payload.error
                ? payload.error
                : null;

            const handled = tournamentSession &&
                tournamentSession.handleMatchEntryRefused(
                    matchId, reason);

            if (handled) {

                tournamentDetailView.setRefusalNotice(reason);

                viewState.show(VIEW.TOURNAMENT_DETAIL);

                return;

            }

            if (typeof shellPaidMatchError === "function") {
                shellPaidMatchError(payload);
            }

        };

        window.poolShell = shell;
        window.poolSearching = searchingView;
        window.poolViews = viewState;

        // A match that started while the UI was still being
        // built, or while the gameplay chunk was still in
        // flight. No-ops unless the engine is ready too.
        drainPendingMatch();

    } catch (error) {

        splash.hide();
        // Without the shell there is no way to sign in, so this
        // is fatal to the session and must be loud.
        console.error(
            "UI shell failed to initialise:",
            error
        );

    }

}

// ------------------------------------------------------------
// DEBUG CONTROLS
// ------------------------------------------------------------
// Development only. Not wired to any production UI, and to be
// removed once real controls exist.

function installDebugKeys(gameplay) {

    window.addEventListener("keydown", (event) => {

        // Ignore while typing in a field, and never hijack a
        // modified shortcut (Ctrl/Cmd/Alt+R is reload, not
        // reset - Step 223E).
        if (event.ctrlKey || event.metaKey || event.altKey) {
            return;
        }
        if (
            event.target &&
            (/^(INPUT|TEXTAREA|SELECT)$/.test(
                event.target.tagName) ||
             event.target.isContentEditable)
        ) {
            return;
        }

        switch (event.key.toLowerCase()) {

            // The 1 / 2 camera-mode keys are gone. They were the
            // only remaining way to leave the top-down view, and
            // gameplay is now always top-down - a debug key that
            // can tilt the table mid-shot is not a debug key, it
            // is a way to play a different game.
            //
            // setCameraMode() itself is untouched: it remains
            // available to gameplay code.

            case "r":
                console.log("Reset:", gameplay.resetGame());
                break;

            case "b":
                console.log(
                    "Break request:",
                    gameplay.breakRack(0.95)
                );
                break;

            case "c":
                gameplay.cue.toggleVisible();
                break;

            case "g":
                gameplay.debugGame();
                gameplay.debugHUD();
                break;

            case "p":
                console.table(gameplay.physicsState().balls);
                console.log(gameplay.physicsState());
                break;

            default:
                break;

        }

    });

}

// Step439 (Sir, 27 Dec): phone entry kept the browser bar, so
// the game never felt native. Browsers refuse fullscreen on
// load (gesture required); the first tap anywhere enters it
// seamlessly on touch devices that support it. Installed,
// the manifest display:fullscreen does it from frame one.
// iPhone Safari has no element fullscreen - standalone
// install is its honest path, no nagging here. Orientation
// lock follows the player's chosen presentation.
let fullscreenHandle = armFirstTapFullscreen({
    lockOrientation: () => appliedOrientation
});

boot();

// ============================================================
// Facebook sign-in, client side (2026-12-07)
// ============================================================

// A function, not a const: the shell is built while this module is
// still evaluating, before a const declared down here exists.
function facebookResults() {
    return {
        cancelled: "Facebook sign-in was cancelled.",
        email_exists: "That Facebook email already has an account here. " +
            "Sign in with your password, then connect Facebook from the Friends screen.",
        taken: "That Facebook account is already connected to another player.",
        already_linked: "This account is already connected to a different Facebook account.",
        expired: "That Facebook sign-in timed out or started in another browser. Try again.",
        failed: "Facebook sign-in didn't work. Try again.",
        consent: "Please confirm you are 18 or older and accept the Terms first.",
        off: "Facebook sign-in isn't switched on yet."
    };
}

function startFacebookSignIn(loginView, signedIn) {

    if (typeof window === "undefined" || !loginView) {
        return;
    }

    loginView.onSocial = (id) => {
        if (id === "facebook") {
            window.location.assign(`${API_BASE}/auth/facebook/start?consent=1`);
        }
    };

    // Settle either way: the button starts neutral/loading, so a
    // disabled answer - or a failed/unparseable status fetch, the
    // fallback - must actively switch it to SOON, and only an
    // enabled answer switches it on (2026-12-14 SOON-flash fix).
    fetch(`${API_BASE}/auth/facebook/status`, { credentials: "same-origin" })
        .then((r) => r.json())
        .then((body) => {
            if (typeof loginView.setProviderEnabled === "function") {
                loginView.setProviderEnabled("facebook",
                    Boolean(body && body.success && body.enabled === true));
            }
        })
        .catch(() => {
            if (typeof loginView.setProviderEnabled === "function") {
                loginView.setProviderEnabled("facebook", false);
            }
        });

    const params = new URLSearchParams(window.location.search);
    const word = params.get("fb");

    if (!word) {
        return;
    }

    // One word, read once: take it out of the address bar so a reload
    // does not replay it.
    params.delete("fb");
    const rest = params.toString();
    window.history.replaceState(null, "",
        window.location.pathname + (rest ? `?${rest}` : "") + window.location.hash);

    const FACEBOOK_RESULTS = facebookResults();

    if (word === "new") {
        // Affiliate (§7, 2026-12-15): a brand-new OAuth account has
        // consumed any captured invite code server-side; drop the
        // landing copy so it cannot attribute a later signup.
        clearStoredRef();
    }

    if (word === "ok" || word === "new" || word === "linked") {
        AuthClient.refresh()
            .then(() => signedIn())
            .catch(() => loginView.showNotice &&
                loginView.showNotice(FACEBOOK_RESULTS.failed, "error"));
        return;
    }

    if (FACEBOOK_RESULTS[word] && typeof loginView.showNotice === "function") {
        loginView.showNotice(FACEBOOK_RESULTS[word], word === "cancelled" ? "info" : "error");
    }

}

// ============================================================
// Google sign-in, client side (2026-12-11)
// ============================================================
//
// Mirrors startFacebookSignIn above: the button is switched on
// only when the server says the sign-in exists, a tap is a plain
// navigation to the server's route, Google's own page does the
// rest, and the server sends the browser back here with one word
// in ?google=. On a success the session cookie is already set,
// so a refresh gives this page its access token, exactly as a
// reload does.
//
// The server route lives under /api/auth/google for the status
// check and the start navigation (the same /api topology as
// Facebook's); Google itself calls back to /auth/google/callback,
// the redirect URI registered in the Console client - the server
// mounts the same router there too. See googleAuth.routes.js.

function googleResults() {
    return {
        cancelled: "Google sign-in was cancelled.",
        email_exists: "That Google email already has an account here. " +
            "Sign in with your password, then connect Google from your profile.",
        taken: "That Google account is already connected to another player.",
        already_linked: "This account is already connected to a different Google account.",
        expired: "That Google sign-in timed out or started in another browser. Try again.",
        failed: "Google sign-in didn't work. Try again.",
        consent: "Please confirm you are 18 or older and accept the Terms first.",
        off: "Google sign-in isn't switched on yet."
    };
}

function startGoogleSignIn(loginView, signedIn) {

    if (typeof window === "undefined" || !loginView) {
        return;
    }

    // Chain onto whatever onSocial already does (Facebook's):
    // replacing it would switch Facebook off again.
    const previousOnSocial = loginView.onSocial;

    loginView.onSocial = (id) => {
        if (id === "google") {
            window.location.assign(`${API_BASE}/auth/google/start?consent=1`);
            return;
        }
        if (typeof previousOnSocial === "function") {
            previousOnSocial(id);
        }
    };

    // Settle either way: the button starts neutral/loading, so a
    // disabled answer - or a failed/unparseable status fetch, the
    // fallback - must actively switch it to SOON, and only an
    // enabled answer switches it on (2026-12-14 SOON-flash fix).
    fetch(`${API_BASE}/auth/google/status`, { credentials: "same-origin" })
        .then((r) => r.json())
        .then((body) => {
            if (typeof loginView.setProviderEnabled === "function") {
                loginView.setProviderEnabled("google",
                    Boolean(body && body.success && body.enabled === true));
            }
        })
        .catch(() => {
            if (typeof loginView.setProviderEnabled === "function") {
                loginView.setProviderEnabled("google", false);
            }
        });

    const params = new URLSearchParams(window.location.search);
    const word = params.get("google");

    if (!word) {
        return;
    }

    // One word, read once: take it out of the address bar so a reload
    // does not replay it.
    params.delete("google");
    const rest = params.toString();
    window.history.replaceState(null, "",
        window.location.pathname + (rest ? `?${rest}` : "") + window.location.hash);

    const GOOGLE_RESULTS = googleResults();

    if (word === "new") {
        // Affiliate (§7, 2026-12-15): a brand-new OAuth account has
        // consumed any captured invite code server-side; drop the
        // landing copy so it cannot attribute a later signup.
        clearStoredRef();
    }

    if (word === "ok" || word === "new" || word === "linked") {
        AuthClient.refresh()
            .then(() => signedIn())
            .catch(() => loginView.showNotice &&
                loginView.showNotice(GOOGLE_RESULTS.failed, "error"));
        return;
    }

    if (GOOGLE_RESULTS[word] && typeof loginView.showNotice === "function") {
        loginView.showNotice(GOOGLE_RESULTS[word], word === "cancelled" ? "info" : "error");
    }

}
