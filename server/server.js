import {
    isAllowedEntryFee,
    allowedEntryFeeList
} from "./config/stakes.js";

import {
    describeEnvironmentPosture,
    environmentBannerLines,
    describeMoneyDatabasePosture,
    moneyDatabaseRefusalLines,
    describeTestOverridePosture,
    testOverrideRefusalLines,
    readDeclaredNodeEnv,
    resolveListenHost,
    testHooksEnabled
} from "./config/environment.js";

import pgPool from "./config/database.js";
import { handleSocketDisconnect } from "./net/handleDisconnect.js";
import {
    recordPlayerLeft,
    clearPlayerLeft,
    matchPresenceLockKey
} from "./net/playerPresence.js";
import PlayerDisconnectGrace from "./net/PlayerDisconnectGrace.js";
import MatchAbandonmentService, {
    PLAYING_ABANDONMENT_SWEEP_INTERVAL_MS,
    PLAYING_RECONCILIATION_BOOT_GRACE_MS,
    STRANDED_MATCH_TIMEOUT_MS,
    TURN_TIMEOUT_MS
} from "./services/MatchAbandonmentService.js";
import {
    MatchShotClock,
    TIMEOUTS_TO_LOSE,
    TABLE_READY_WAIT_MS,
    replayAllowanceMs,
    idleBackstopMs,
    firstTurnBackstopMs
} from "./net/ShotClock.js";

import express from "express";
import http from "http";
import cors from "cors";
import walletRoutes from "./routes/wallet.routes.js";
import matchRoutes from "./routes/match.routes.js";
import authRoutes from "./routes/auth.routes.js";
import profileRoutes from "./routes/profile.routes.js";
import tournamentRoutes from "./routes/tournament.routes.js";
import { createChallengeRouter } from "./routes/challenge.routes.js";
import ChallengeService from "./services/ChallengeService.js";
import { createLobbyRouter } from "./routes/lobby.routes.js";
import { createFriendsRouter } from "./routes/friends.routes.js";
import { createChatRouter } from "./routes/chat.routes.js";
import { createDirectMessagesRouter } from "./routes/directMessages.routes.js";
import DirectMessageService, { PostgresDirectMessageStore } from "./services/DirectMessageService.js";
import { bind as bindDirectMessageNotifier } from "./net/directMessageNotifier.js";
import { createNotificationsRouter } from "./routes/notifications.routes.js";
import NotificationService, {
    NOTIFICATION_KINDS,
    PostgresNotificationStore,
    turnDedupeKey
} from "./services/NotificationService.js";
import {
    bind as bindNotificationNotifier,
    userRoom,
    announceNotification
} from "./net/notificationNotifier.js";
import {
    VOID_DETAIL_EVENT,
    readVoidDetail,
    sendVoidDetails
} from "./net/voidDetail.js";
import ChatService, { PostgresChatStore } from "./services/ChatService.js";
import { bind as bindChatNotifier, setViewerBlockCheck as setChatBlockCheck, setBlockersOfCheck as setChatBlockersOfCheck, announceChatMessage } from "./net/chatNotifier.js";
import { registerChatSocket } from "./socket/chatSocket.js";
import {
    bind as bindClubChatNotifier,
    setMembershipCheck as setClubChatMembershipCheck,
    setViewerBlockCheck as setClubChatBlockCheck
} from "./net/clubChatNotifier.js";
import { registerClubChatSocket }
    from "./socket/clubChatSocket.js";
import { createFairPlayRouter } from "./routes/fairplay.routes.js";
import { createSupportRouter } from "./routes/support.routes.js";
import { createLeagueRouter } from "./routes/league.routes.js";
import { findEmote, emoteAllowed } from "../shared/constants/Emotes.js";
import { isVenueId } from "../src/challenges/ChallengeVenue.js";
import {
    matchChatHasFreeText, MATCH_CHAT_REJECTION,
    MATCH_CHAT_COOLDOWN_REJECTION,
    MATCH_CHAT_UNKNOWN_REJECTION
} from "./services/MatchChatPolicy.js";
import FriendshipService from "./services/FriendshipService.js";
import { getInfluencerConfig } from "./services/InfluencerService.js";
import {
    partnerBadgeLabel
} from "../shared/identity/partnerBadge.js";
import {
    MAX_WATCHERS, WATCH_REFUSED, watchVerdict, watchMatchVerdict,
    isPlayingLive, publicSeat, isHighStakeSession,
    listPublicWatchMatches, countWatchers
} from "./net/spectate.js";
import {
    SpectateBroadcastBuffer, watcherRoom,
    delaySecondsForSession,
    DEFAULT_SPECTATE_BROADCAST_DELAY,
    validateSpectateBroadcastDelay
} from "./net/spectateBroadcast.js";
import {
    readSpectateBroadcastDelay
} from "./services/PlatformConfigService.js";
import { CoinsLedger } from "./services/CoinsService.js";
import MissionService from "./services/MissionService.js";
import ClubService from "./services/ClubService.js";
import ReplayService from "./services/ReplayService.js";
import DrillService from "./services/DrillService.js";
import { tableSnapshotForGame } from "./services/tableSnapshot.js";
import { createSeasonsRouter } from "./routes/seasons.routes.js";
import {
    startSeasonRolloverScheduler,
    stopSeasonRolloverScheduler
} from "./jobs/SeasonRolloverScheduler.js";
import {
    startShareTokenSweeper,
    stopShareTokenSweeper
} from "./jobs/ShareTokenSweeperScheduler.js";
import { createMissionsRouter } from "./routes/missions.routes.js";
import { createClubsRouter } from "./routes/clubs.routes.js";
import {
    createReplaysRouter, createCoachRouter
} from "./routes/replays.routes.js";
import { createDrillsRouter } from "./routes/drills.routes.js";
import FairPlayService from "./services/FairPlayService.js";
import ShotRecorder from "./services/ShotRecorder.js";
import {
    BoardSnapshotStore,
    restoreBoardSnapshot,
    snapshotRefusal
} from "./services/BoardSnapshotService.js";
// The ONE shot-stats feed (2026-12-12, cross-workstream
// issue 7): settlePaidMatch summarises the recorder through
// this, and the drill feed's consumer lives in
// SkillPointService.
import { summarizeMatchShots } from "./services/ShotStatsFeed.js";
// Wave 4: score / opponentScore / bestShotImageUrl for the
// settled pool:gameOver payload (the §6 winning card).
import { buildWinningCardFields }
    from "./services/WinningCardPayload.js";
import { recordDrillResult } from "./services/SkillPointService.js";
import { createCuesRouter } from "./routes/cues.routes.js";
import { createRewardsRouter } from "./routes/rewards.routes.js";
import CueSkinService from "./services/CueSkinService.js";
import BadgeService from "./services/BadgeService.js";
import { DEFAULT_CUE_SKIN, findCueSkin } from "./config/cueSkins.js";
import { createFacebookAuthRouter } from "./routes/facebookAuth.routes.js";
import { createGoogleAuthRouter } from "./routes/googleAuth.routes.js";
import { createResponsibleRouter } from "./routes/responsible.routes.js";
import { createAffiliateRouter } from "./routes/affiliate.routes.js";
import { createPreferencesRouter }
    from "./routes/preferences.routes.js";
import PreferencesService
    from "./services/PreferencesService.js";
import { createPaymentsRouter }
    from "./routes/payments.routes.js";
import paymentIntentRoutes
    from "./routes/paymentIntents.routes.js";
import gatewayTopupRoutes
    from "./routes/gatewayTopup.routes.js";
import reconciliationRoutes
    from "./routes/reconciliation.routes.js";
import {
    recordReconciliationFindings,
    RECONCILIATION_OUTCOME
} from "./reconciliation/ReconciliationDiscrepancyStore.js";
import {
    noteReconciliationStarted,
    noteReconciliationCompleted,
    consoleSink
} from "./reconciliation/ReconciliationOperationalState.js";

// CP209. Composition only: logs through the existing consoleSink,
// then offers the event to the alert contract. No transport is
// registered, so this records NOT_CONFIGURED and returns.
import { createAlertingSink } from "./reconciliation/AlertSink.js";

const reconciliationAlertSink = createAlertingSink(consoleSink);
import {
    beginRun,
    completeRun
} from "./reconciliation/ReconciliationRunStore.js";
import {
    WORKER,
    DRAIN_RESULT,
    enterWorker,
    noteWorkerRejected,
    drainWorkers,
    inFlightWorkerCount as trackedWorkerCount,
    describeWorkerTracker,
    SHUTDOWN_WORKER_DRAIN_MS
} from "./lifecycle/WorkerTracker.js";
import destinationRoutes from "./routes/destinations.routes.js";
import withdrawalRoutes
    from "./routes/withdrawals.routes.js";
import authenticate from "./middleware/authenticate.js";
import { createWithdrawalHoldGuard }
    from "./services/AccountRecoveryService.js";
import { defaultMailer } from "./mail/Mailer.js";
import TournamentService from "./services/TournamentService.js";
import {
    DEV_ORIGINS,
    PRIVATE_LAN_ORIGIN,
    isOriginAllowed,
    effectiveOrigins,
    isMisconfiguredForProduction,
    resolvePort,
    resolveShutdownDrainMs,
    resolveTrustProxy,
    isTrustProxyConfigured
} from "./config/deployment.js";
import securityHeaders from "./middleware/securityHeaders.js";
import { rateLimit, apiRateLimit } from "./middleware/rateLimit.js";
import { reportError } from "./operations/errorHook.js";
import { requireHttps } from "./middleware/requireHttps.js";
import { rawBody, RAW_BODY_PATH } from "./middleware/rawBody.js";
import {
    reapPaymentEvents,
    attemptPaymentEventCredit
} from "./payments/PaymentEventRecovery.js";

// CP221. The payout recovery sweep. It ASKS a rail what happened
// to an operation; there is no call to submit() anywhere in it,
// and with no rail configured it claims no row and consumes no
// attempt. See the wiring note in runReaperOnce.
import {
    reapPayouts,
    RECOVERY_OUTCOME
} from "./payments/PayoutRecoveryWorker.js";

// Step 406: read-only money-rails reconciliation report,
// logged on the reaper tick only when rows need attention.
import { moneyRailsReport }
    from "./payments/MoneyRailsReconciliation.js";

// CP222. The one real-money eligibility boundary. Fail-closed:
// with no approved compliance policy it refuses every account.
import {
    requireRealMoneyEligibility
} from "./compliance/EligibilityService.js";

import { MONEY_ACTION } from "./compliance/ComplianceModel.js";
import {
    creditPaymentEvent
} from "./payments/PaymentCreditProcessor.js";

// Step 369: a finalised IPN ingest attempts the claim/credit
// inline - the same attemptPaymentEventCredit/creditPaymentEvent
// pair the recovery reaper below uses as backstop, minus the
// grace wait. The route itself imports no money code; the
// callback is injected here, where both halves already live.
// Money posture is unchanged: credit still refuses while the
// deposit network allowlist is empty.
const paymentsRoutes = createPaymentsRouter({
    onFinalisedIngest: (result) =>
        attemptPaymentEventCredit(result.eventId, {
            process: creditPaymentEvent
        })
});
import {
    reconcileWallets
} from "./wallet/LedgerReconciliation.js";

// CP235. Approval drift detection, on the reconciliation cadence
// this file already owns. Read-only: it verifies CP233 approval
// records through CP234 and records what drifted. It enables
// nothing, revokes nothing and moves no money.
import {
    reconcileApprovalDrift
} from "./reconciliation/ApprovalDriftReconciliation.js";

// CP245. The third sweep in the tick this file already owns.
// Read-only: nine SELECTs over the CP239-CP242 lifecycle tables
// and one call to the discrepancy store CP189 already built. It
// detects an artifact that has become inconsistent since it was
// written - which nothing else watches for, because every
// `needs_*` trigger is BEFORE INSERT. It resolves nothing,
// activates nothing and deletes nothing.
import {
    reconcileControlPlane
} from "./reconciliation/ControlPlaneRecoveryReconciliation.js";
import { createHealthRouter } from "./routes/health.routes.js";
import { createAdminRouter } from "./routes/admin.routes.js";
import { createAdminWithdrawalsRouter } from "./routes/adminWithdrawals.routes.js";
import {
    createBrandingRouter,
    createAdminBrandingRouter
} from "./routes/branding.routes.js";
import { registerPayoutValidators } from "./payments/registerPayoutValidators.js";

// CP205 operational metrics. Observe-only: this import brings in
// a module that itself imports nothing, plus a collector that
// only READS existing describe*() functions.
import {
    httpMetricsMiddleware
} from "./operations/OperationalMetrics.js";

import {
    noteShutdownStarted,
    noteDrainResult
} from "./operations/MetricsCollector.js";
import { pendingMigrations } from "../database/migrate.js";
import {
    subscribe as subscribeToTournament,
    unsubscribe as unsubscribeFromTournament,
    restoreSubscriptions as restoreTournamentSubscriptions,
    tournamentRoom
} from "./net/tournamentRooms.js";
import {
    bind as bindTournamentNotifier,
    registrationChanged as notifyTournamentRegistration,
    tournamentStarted as notifyTournamentStarted
} from "./net/tournamentNotifier.js";
import MatchmakingService from "./services/MatchmakingService.js";
import MatchService from "./services/MatchService.js";
import {
    sweepBotFills,
    sweepStaleBotMatches,
    finishBotMatch,
    touchBotMatchActivity,
    replayBotFillForResume,
    BOT_FILL_SWEEP_MS
} from "./bots/botMatchmaking.js";
// Disclosed House Computer fallback: paid 1v1 auto-seat after 10s and
// knockout bracket fill. Bots are identified server-side by their
// @8ball.bot email domain and always shown as "House Computer".
import {
    HOUSE_BOT_FILL_WAIT_MS,
    HOUSE_BOT_TOURNAMENT_FILL_WAIT_MS,
    HOUSE_BOT_OFFER_SWEEP_MS,
    HOUSE_BOT_PLAY_TICK_MS,
    HOUSE_BOT_BASE_WIN_PCT,
    isHouseBotId,
    listHouseBotIds,
    pickAvailableHouseBotForStake,
    pickHouseBotsForStakes,
    nextHouseBotStrength,
    houseBotStrengthToSkill,
    houseBotDisplayName,
    loadHouseBotLearning,
    saveHouseBotLearning
} from "./bots/houseBots.js";
import { createHouseBotPlay } from "./bots/houseBotPlay.js";
import {
    listPaidHouseAutoSeatCandidates,
    listOpenTournamentsForHouseFill,
    listWaitingTournamentBotMatches
} from "./bots/houseFallback.js";
import {
    HouseChatDirector,
    listHouseChatAccounts
} from "./bots/houseChatDirector.js";
import MatchSettlementService
    from "./services/MatchSettlementService.js";
import PoolMatchState, {
    SHOT_REJECT,

    // CP313.4A: read-only, for the test-rack seam's BREAK
    // precondition. Already exported by PoolMatchState
    // (:1328); importing it adds nothing to that file.
    GAME_STATE
} from "./game/PoolMatchState.js";
import AuthService from "./services/AuthService.js";
import { Server } from "socket.io";

const onlinePlayers = {};
const invitations = {};

// ---- A SEARCH WHOSE PLAYER HAS GONE (2026-12-07) ----
//
// A player who queued and then closed the app stayed WAITING for
// the reaper's ten minutes, with their stake locked, and the next
// player at that table was seated opposite them: OPPONENT FOUND and
// a table that never opened. Seen on staging. join1v1 now seats no
// one opposite an offline player; this releases the search itself
// once the app has been gone QUEUE_DISCONNECT_GRACE_MS. A reload or
// a short network drop comes back well inside that, and a player
// who is back online keeps their search.
//
// The refund is MatchmakingService.cancelWaitingMatch, the Cancel
// button's own transaction, run as the system actor like the
// reaper. Nothing here touches money directly.
const QUEUE_DISCONNECT_GRACE_MS = 20_000;
const RESUME_MATCH_ID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const queueReleaseTimers = new Map();

/** Tells every still-connected seat that the search is over. */
function tellSearchCancelled(result, reason) {
    for (const playerId of result.players || []) {
        const socketId = onlinePlayers[playerId];
        if (socketId) {
            io.to(socketId).emit("matchmaking:cancelled", {
                matchId: result.matchId,
                refundedCount: result.refundedCount,
                reason
            });
        }
    }
}

function armQueueRelease(userId) {

    // A shutdown drops every socket itself; those disconnects are
    // ours, not the players', and must not release anyone's search.
    if (!userId || isShuttingDown()) {
        return;
    }

    clearTimeout(queueReleaseTimers.get(userId));

    const timer = setTimeout(async () => {

        queueReleaseTimers.delete(userId);

        // Back online: their search stands.
        if (onlinePlayers[userId] || isShuttingDown()) {
            return;
        }

        const leaveWorker = enterWorker(WORKER.REAPER);

        try {

            const results =
                await MatchmakingService.cancelWaitingMatchesOf(userId);

            for (const result of results) {
                if (result.ok && result.refundedCount > 0) {
                    console.log(
                        `[matchmaking] released search ` +
                        `match=${result.matchId} user=${userId} ` +
                        `refunded=${result.refundedCount} ` +
                        "(app gone)"
                    );
                    tellSearchCancelled(result, "PLAYER_LEFT");
                }
            }

        } catch (error) {

            console.error(
                `[matchmaking] release after disconnect failed ` +
                `user=${userId}: ${error.message}`
            );

        } finally {
            leaveWorker();
        }

    }, QUEUE_DISCONNECT_GRACE_MS);

    // A pending release must not hold the process open on its own.
    if (typeof timer.unref === "function") {
        timer.unref();
    }

    queueReleaseTimers.set(userId, timer);

}

// In-memory paid match sessions, keyed by match id. Note this is
// process-local: it does not survive a restart and will not work
// across multiple server instances. The authoritative record is
// the `matches` / `match_players` rows in Postgres - this is just
// the live socket-layer view of them.
const paidGameSessions = new Map();

// Live 8-ball gameplay state, keyed by match id. In-memory and
// process-local, like paidGameSessions above: the authoritative
// money/match record stays in Postgres, this holds only turn and
// rules state for a match in progress.
const poolGames = new Map();

/**
 * In-memory mirror of matches.started_at / last_activity_at, for
 * the live matches this process is holding.
 *
 * ---- WHY A MIRROR AND NOT A QUERY ----
 *
 * A reconnecting player needs the turn deadline in the SAME
 * message as the board. Reading it from Postgres first put a
 * round trip in front of the sync emit, which is exactly what
 * the reconnect path has always promised not to do - see the
 * comment above clearPlayerLeft in the pool:syncState handler,
 * and DisconnectOwnershipTest J9.
 *
 * This makes the deadline derivable synchronously instead.
 *
 * ---- WHY THAT IS SAFE ----
 *
 * poolGames.set has exactly TWO call sites: the
 * paidMatch:ready handler (a match starting) and
 * restorePlayingMatchAfterRestart (Wave 18: a PLAYING match
 * whose board snapshot survived a restart, rebuilt when a
 * seated player reconnects). poolGames is NEVER rebuilt at
 * boot - there is no startup scan, so a restart alone arms no
 * clock and no grace timer for absent players. A live entry
 * therefore means this process either watched the match start
 * or rebuilt it from its snapshot under the match row lock,
 * and in both cases it knows the stamps it wrote: the ready
 * path mirrors the columns it just wrote, the restore path
 * reads started_at from the row and stamps lastActivityAt
 * with the activity bump it commits in the same transaction.
 *
 * After a restart both maps are empty until a seated player
 * reconnects and the restore succeeds. A reconnect that
 * cannot restore (no snapshot, a refused snapshot, a match no
 * longer PLAYING) finds no live game and returns before
 * reaching any of this, exactly as before Wave 18 - those
 * matches remain the durable reconciliation sweep's job.
 *
 * ---- WHAT THIS IS NOT ----
 *
 * NOT the enforcement authority. The abandonment sweep reads the
 * durable columns and nothing else; that is what actually takes
 * a player's stake. This is a display source for a countdown,
 * and it holds the same two values in the same shape so the same
 * pure helper reads both - agreement is structural, not a
 * coincidence to be maintained by hand.
 *
 * Entries are removed alongside poolGames, and every read is
 * gated on the live game, so a stamp can never outlive its match
 * or be seen by another one.
 *
 * @type {Map<string, {startedAt: number, lastActivityAt: number}>}
 */
const matchTurnStamps = new Map();

function getPoolGame(matchId) {
    return poolGames.get(matchId) || null;
}

// ============================================================
// CP313.4A: TEST-RACK AVAILABILITY
// ============================================================
//
// Snapshotted at module load, exactly like DEV_MONEY_ENDPOINTS in
// match.routes.js. A constant rather than a live read so a
// process cannot be talked into enabling this later by mutating
// process.env at runtime.
//
// This is the ONLY switch. There is deliberately no opt-in
// variable. CP532A: it is available ONLY under NODE_ENV=test
// (its one consumer is the cp3134 e2e spec, whose launcher arms
// test). Unset, development, production or anything else -> off.
export const TEST_RACK_AVAILABLE =
    testHooksEnabled(process.env.NODE_ENV);

// ---- geometry, chosen once so it is reproducible ----
//
// Distances are in table units, derived at call time from the
// real pocket coordinates the physics world already publishes.
// Nothing here is a physics constant and nothing is imported
// from the frozen modules.
const TEST_RACK_EIGHT_GAP = 0.30;
const TEST_RACK_CUE_GAP = 0.55;
const TEST_RACK_CORRIDOR_CLEARANCE = 0.34;

/**
 * Arranges a live simulation for a one-shot early-8 finish.
 *
 * PURE STAGING. Reads pocket positions, writes ball positions,
 * stops what it moved. It does not consult or modify GameRules,
 * and it returns geometry rather than a verdict.
 *
 * @param {object} gameplay - the live GameplayScene inside
 *   ServerPoolSimulation. Only already-public members are used.
 * @returns {object} ok + the staged geometry, or a refusal.
 */
function stageTerminalRack(gameplay) {

    const pockets =
        gameplay.physicsWorld &&
        gameplay.physicsWorld.colliders
            ? gameplay.physicsWorld.colliders.pockets
            : null;

    if (!pockets || pockets.length === 0) {
        return { ok: false, reason: "NO_POCKETS" };
    }

    const eightBall = gameplay.rack.balls.find(
        (ball) => ball.number === 8);

    const cueBall = gameplay.rack.cueBall;

    if (!eightBall || !cueBall) {
        return { ok: false, reason: "NO_EIGHT_OR_CUE" };
    }

    // The 8 must still be on the table. If a previous shot
    // already sank it the match is over and this seam has
    // nothing to arrange - refused rather than silently
    // resurrecting a pocketed ball.
    if (gameplay.pockets.isPocketed(eightBall)) {
        return { ok: false, reason: "EIGHT_ALREADY_POTTED" };
    }

    // ---- the target ----
    //
    // Pocket 0, deterministically. Which pocket it is does not
    // matter to the rules - what matters is that the 8 is NOT
    // called, so `calledCorrectly` is false and `tooEarly`
    // decides the verdict either way.
    const target = { x: pockets[0].x, z: pockets[0].z };

    // Unit vector pointing from the table centre out to that
    // pocket. The 8 and the cue ball are placed back along it.
    const length = Math.hypot(target.x, target.z);

    if (!(length > 0)) {
        return { ok: false, reason: "DEGENERATE_POCKET" };
    }

    const ux = target.x / length;
    const uz = target.z / length;

    const eight = {
        x: target.x - ux * TEST_RACK_EIGHT_GAP,
        z: target.z - uz * TEST_RACK_EIGHT_GAP
    };

    const cue = {
        x: target.x - ux * (TEST_RACK_EIGHT_GAP + TEST_RACK_CUE_GAP),
        z: target.z - uz * (TEST_RACK_EIGHT_GAP + TEST_RACK_CUE_GAP)
    };

    // The shot direction the caller should send. Reported so
    // CP313.4B aims with the server's own number instead of
    // recomputing table geometry in the browser.
    const direction = { x: ux, z: uz };

    // ---- park everything else off the corridor ----
    //
    // Perpendicular offsets, alternating sides and stepping
    // outward, so no two parked balls overlap and none of them
    // can be clipped by the cue ball on its way to the 8.
    const px = -uz;
    const pz = ux;

    let parked = 0;

    for (const ball of gameplay.rack.balls) {

        if (ball === cueBall || ball === eightBall) {
            continue;
        }

        if (gameplay.pockets.isPocketed(ball)) {
            continue;
        }

        const side = parked % 2 === 0 ? 1 : -1;
        const rank = Math.floor(parked / 2) + 1;
        const offset =
            side * (TEST_RACK_CORRIDOR_CLEARANCE + rank * 0.14);

        ball.setPosition(
            px * offset - ux * (rank * 0.16),
            pz * offset - uz * (rank * 0.16)
        );

        ball.stop();

        parked += 1;

    }

    eightBall.setPosition(eight.x, eight.z);
    eightBall.stop();

    cueBall.setPosition(cue.x, cue.z);
    cueBall.stop();

    return {
        ok: true, cue, eight, target, direction, parked
    };

}

/**
 * Drops a match's live state. One place, so the two maps cannot
 * drift apart.
 */
function forgetMatchTurnStamps(matchId) {

    // The match's shot clock lives in its stamps entry, so every
    // teardown that drops the mirror also stops the clock - no
    // timer can outlive the match and fire into a dead table.
    const stamps = matchTurnStamps.get(matchId);

    if (stamps && stamps.clock) {
        stamps.clock.stop();
    }

    matchTurnStamps.delete(matchId);
}

/**
 * The turn deadline for a LIVE match, computed synchronously.
 *
 * Gated on poolGames: if this process is not holding the match,
 * there is no countdown to report, whatever may or may not be
 * left in the mirror. That gate is what makes a stale stamp
 * unobservable rather than merely unlikely.
 *
 * ---- THE SHOT CLOCK IS THE ONE DEFINITION ----
 *
 * The countdown a player watches is the match's shot clock
 * (server/net/ShotClock.js), and the timeout that ends their
 * turn fires from that same deadline - the display and the rule
 * cannot drift apart. Before the break clock starts (a table
 * still opening) this is an explicit null: no countdown yet.
 *
 * @param {string} matchId
 * @returns {{serverNow: number, turnDeadline: number|null,
 *            turnPhase: string|null, turnWindowMs: number|null}}
 */
function turnDeadlinePayload(matchId) {

    const none = {
        serverNow: Date.now(),
        turnDeadline: null,
        turnPhase: null,
        turnWindowMs: null
    };

    const game = poolGames.get(matchId);

    if (!game) {
        return none;
    }

    // A decided game has no running turn. The settlement paths
    // drop the match from poolGames moments later, but a
    // reconnect landing in that window must not be shown a
    // countdown on a finished rack.
    if (game.rules && game.rules.gameOver === true) {
        return none;
    }

    const stamps = matchTurnStamps.get(matchId);

    if (!stamps || !stamps.clock) {
        return none;
    }

    return stamps.clock.payload();

}

// ============================================================
// SHOT CLOCK - 30 SECONDS A TURN, THE BREAK INCLUDED
// ============================================================
//
// See server/net/ShotClock.js for the rule and the state
// machine. What lives here is only the wiring: starting the
// clock when both tables are up, arming each turn, and turning a
// lapse into a foul - or, on the third in a row, into a forfeit
// that only the settlement service's durable guard can let
// through.

/**
 * The length of one turn. The test-only POOL_TURN_TIMEOUT_MS seam
 * shortens it (see resolveTurnTimeoutOverrideMs); otherwise it is
 * TURN_TIMEOUT_MS, the product's 30 seconds.
 */
const turnTimeoutOverrideMs = resolveTurnTimeoutOverrideMs();

const SHOT_CLOCK_LENGTH_MS =
    turnTimeoutOverrideMs === undefined
        ? TURN_TIMEOUT_MS
        : turnTimeoutOverrideMs;

// ---- THE DURABLE SWEEP IS A BACKSTOP BEHIND THE CLOCK ----
//
// A turn's thirty seconds are enforced by the shot clock, and
// running out of them is a foul, not a lost match. So the
// connected-idle sweep (MatchAbandonmentService) must never reach
// an idle turn before the clock does: its windows are four shot
// clocks (plus the table wait on the opening turn) - longer than
// a healthy match ever goes without recording a shot or a
// timeout. It still forfeits a connected player if the clock
// itself ever failed. Both scale with the test-only seam above.
const SWEEP_TURN_BACKSTOP_MS = idleBackstopMs(SHOT_CLOCK_LENGTH_MS);

const SWEEP_FIRST_TURN_BACKSTOP_MS =
    firstTurnBackstopMs(SHOT_CLOCK_LENGTH_MS, TABLE_READY_WAIT_MS);

/**
 * A new clock for a match that has just gone PLAYING. It waits
 * for both tables (see the pool:syncState handler) and starts on
 * its own after TABLE_READY_WAIT_MS if one never arrives.
 */
function createShotClock(matchId, userIds) {

    return new MatchShotClock({
        userIds,
        shotClockMs: SHOT_CLOCK_LENGTH_MS,
        tableReadyWaitMs: TABLE_READY_WAIT_MS,
        onStartDue: () => startShotClock(matchId),
        onLapse: (turnNo) => onShotClockLapsed(matchId, turnNo)
    });

}

/**
 * Is this player sitting at this table right now? True while one of
 * their sockets is in the match's own room. Anything that goes wrong
 * here reads as "no": a notification too many is better than a turn
 * nobody heard about.
 */
async function isAtTable(matchId, userId) {

    try {

        const there = await io.in(`match:${matchId}`).fetchSockets();

        return there.some((socket) => socket.data.userId === userId);

    } catch {

        return false;

    }

}

/**
 * YOUR_TURN notification (plan P5, 2026-12-13).
 *
 * The turn has changed to `playerId` in `matchId`: store one
 * YOUR_TURN notification for them and announce it live to
 * their room. Best-effort, never fatal: a failure here is
 * logged and the turn - which the pool:turnChanged emit next
 * to the call already announced - stands. The dedupe key is
 * per (match, turn number), so a re-armed turn cannot
 * double-notify; the caller passes the turn number the clock
 * just armed (armTurn's return), never a number it guessed.
 * The helper is not awaited by its callers: the turn must not
 * wait on a database insert.
 *
 * Not called for a decided game: the winner has no next turn,
 * and the shot-resolution caller skips it when
 * result.gameOver is true.
 *
 * Only for a player who is not at the table (2027-01-01). One who
 * is sees the turn there; the bell used to collect one of these
 * for every turn, a dozen after a single match.
 */
function notifyTurnChange(matchId, playerId, turnNo) {

    if (!matchId || !playerId || !Number.isInteger(turnNo)) {
        return;
    }

    isAtTable(matchId, playerId).then((seated) => seated
        ? null
        : notificationService.create({
            userId: playerId,
            kind: NOTIFICATION_KINDS.YOUR_TURN,
            matchId,
            dedupeKey: turnDedupeKey(matchId, turnNo)
        })
    ).then((result) => {
        if (result && result.ok && result.created &&
            result.notification) {
            announceNotification(playerId, result.notification);
        }
    }).catch((error) => {
        console.error(
            "[notifications] your-turn notification failed for " +
            `match ${matchId} - turn stands: ${error.message}`);
    });

}

/**
 * Starts the match's clock and its first turn - once. Called
 * when the second table reports in, or when the wait runs out.
 */
function startShotClock(matchId) {

    const game = poolGames.get(matchId);
    const stamps = matchTurnStamps.get(matchId);

    if (!game || !stamps || !stamps.clock) {
        return false;
    }

    if (!stamps.clock.start()) {
        return false;
    }

    if (game.rules && game.rules.gameOver === true) {
        return false;
    }

    const armed = stamps.clock.armTurn(0);

    emitToMatch(matchId, "pool:turnChanged", {
        matchId,
        currentPlayerId: game.currentUserId,
        currentPlayerSeat: game.rules.currentPlayerId,
        ...turnDeadlinePayload(matchId)
    });

    // The first turn is a turn like any other: the player whose
    // turn it is hears about it in-app. `armed` is the turn the
    // clock just armed (turn 1); null only if the clock refused
    // to arm, in which case there is no turn to notify.
    if (armed) {
        notifyTurnChange(matchId, game.currentUserId, armed.turnNo);
    }

    return true;

}

/**
 * Arms the next turn after the server has moved the game on (a
 * resolved shot, a timeout, a refused forfeit).
 *
 * @param {string} matchId
 * @param {number} [allowanceMs] - replay time, see ShotClock.js
 */
function armNextTurn(matchId, allowanceMs = 0) {

    const game = poolGames.get(matchId);
    const stamps = matchTurnStamps.get(matchId);

    if (!stamps || !stamps.clock) {
        return null;
    }

    if (!game || (game.rules && game.rules.gameOver === true)) {
        stamps.clock.halt();
        return null;
    }

    return stamps.clock.armTurn(allowanceMs);

}

/**
 * Why the shot clock refuses a shot right now, or null.
 *
 * WAITING_FOR_OPPONENT before the clock has started (the other
 * table is not up yet - play begins when both players are at the
 * table); TIME_EXPIRED while a third timeout in a row is being
 * settled. A match this process holds no clock for is not refused
 * here.
 *
 * @param {string} matchId
 * @returns {string|null}
 */
function shotClockRefusal(matchId) {

    const clock = (matchTurnStamps.get(matchId) || {}).clock;

    if (!clock) {
        return null;
    }

    if (!clock.started) {
        return SHOT_REJECT.WAITING_FOR_OPPONENT;
    }

    if (clock.settling) {
        return SHOT_REJECT.TIME_EXPIRED;
    }

    return null;

}

/**
 * Tells both players that a timeout moved the turn on: the full
 * board (nothing moved, but whose turn it is and ball in hand
 * did), the fresh deadline, and what happened, for the banner.
 */
function broadcastTimeout(matchId, game, timeout) {

    emitToMatch(matchId, "pool:syncState", {
        ...game.toSyncState(),
        ...turnDeadlinePayload(matchId),
        timeout
    });

}

/**
 * A timeout foul has passed the turn: record it, start the next
 * turn's clock, tell both players.
 *
 * ---- A TIMEOUT IS ACTIVITY ----
 *
 * Like a resolved shot, and for the same reason: the server
 * moved the game on. It is decided by the server's own timer,
 * never by a client message, so it cannot be used to keep a dead
 * match looking alive - and without it the durable backstop
 * would read a match that is changing hands every thirty seconds
 * as idle.
 */
function announceTimeoutFoul(matchId, game, timeout) {

    recordMatchActivity(matchId);

    const armed = armNextTurn(matchId, 0);

    broadcastTimeout(matchId, game, timeout);

    // The timeout passed the turn: applyTurnTimeout already
    // moved game.currentUserId to the next player, and the
    // clock just armed their turn. They hear about it in-app.
    // The forfeit path never reaches here - onShotClockLapsed
    // settles it instead - so there is always a next player.
    if (armed) {
        notifyTurnChange(matchId, game.currentUserId, armed.turnNo);
    }

}

/**
 * A turn's time (plus grace) is up.
 *
 * Re-checks everything against the live board - the timer may
 * have lost a race with a shot - then counts the timeout. Below
 * TIMEOUTS_TO_LOSE in a row it is a foul and play goes on. At
 * TIMEOUTS_TO_LOSE the match is settled for the opponent through
 * settlePaidMatch with requireIdleSince, so the durable
 * last_activity_at has the final word; if the settlement is
 * refused (a player has left and the abandonment path owns the
 * match, say), the timeout is a foul like any other.
 */
function onShotClockLapsed(matchId, turnNo) {

    const game = poolGames.get(matchId);
    const stamps = matchTurnStamps.get(matchId);

    if (!game || !stamps || !stamps.clock) {
        return;
    }

    const clock = stamps.clock;

    if (!clock.isCurrent(turnNo) || clock.settling) {
        return;
    }

    if (game.rules.gameOver === true) {
        clock.halt();
        return;
    }

    // A shot beat the buzzer and is being simulated. Its result
    // arms the next turn; this one is over either way.
    if (game.shotInProgress) {
        return;
    }

    const userId = game.currentUserId;
    const seat = game.rules.currentPlayerId;

    const verdict = game.applyTurnTimeout(userId, TIMEOUTS_TO_LOSE);

    if (!verdict.applied) {
        return;
    }

    // Wave 17: the streak (and, below the forfeit limit, the
    // passed turn + ball in hand) is board state; persist
    // it best-effort before either path announces anything.
    void boardSnapshots.save(game, "timeout");

    if (!verdict.forfeit) {

        const passed = verdict.passed || {};

        console.log(
            `[clock] match=${matchId} timeout ${verdict.streak}/` +
            `${TIMEOUTS_TO_LOSE}: ${userId} ran out of time` +
            (passed.breakPassed ? " - opponent breaks" : " - ball in hand")
        );

        announceTimeoutFoul(matchId, game, {
            userId,
            seat,
            streak: verdict.streak,
            limit: TIMEOUTS_TO_LOSE,
            breakPassed: passed.breakPassed === true,
            forfeit: false
        });

        return;

    }

    // ---- THE THIRD IN A ROW ----
    //
    // The board is untouched and no activity is recorded: the
    // settlement guard must see this turn exactly as idle as it
    // is. Until the settlement answers, the clock is halted and
    // a late shot from the timed-out player is refused.
    clock.settling = true;
    clock.halt();

    console.log(
        `[clock] match=${matchId} timeout ${verdict.streak}/` +
        `${TIMEOUTS_TO_LOSE}: ${userId} loses on time, ` +
        `${verdict.winnerUserId} wins - settling.`
    );

    broadcastTimeout(matchId, game, {
        userId,
        seat,
        streak: verdict.streak,
        limit: TIMEOUTS_TO_LOSE,
        breakPassed: false,
        forfeit: true
    });

    settlePaidMatch(matchId, verdict.winnerUserId, {
        requireIdleSince: {
            userId,
            timeoutMs: SHOT_CLOCK_LENGTH_MS
        }
    }).then((outcome) => {

        if (outcome) {
            // Settled: settlePaidMatch has told both players and
            // dropped the match (and with it this clock).
            return;
        }

        // Refused. Play on, with the timeout as a foul.
        const live = poolGames.get(matchId);
        const liveStamps = matchTurnStamps.get(matchId);

        if (!live || !liveStamps || liveStamps.clock !== clock) {
            return;
        }

        clock.settling = false;

        if (live.rules.gameOver === true ||
            live.currentUserId !== userId) {
            return;
        }

        const passed = live.passTurnAfterTimeout() || {};

        // Wave 17: forfeit refused, turn passed as a foul -
        // persist the board the players continue from.
        void boardSnapshots.save(live, "timeout-forfeit-refused");

        console.warn(
            `[clock] match=${matchId} timeout forfeit not ` +
            "settled - the turn passes instead."
        );

        announceTimeoutFoul(matchId, live, {
            userId,
            seat,
            streak: verdict.streak,
            limit: TIMEOUTS_TO_LOSE,
            breakPassed: passed.breakPassed === true,
            forfeit: false
        });

    });

}

// ============================================================
// PAID MATCH COMPLETION
// ============================================================
//
// The single production path from an authoritative game over to
// settled money. Until this existed, a finished real-money match
// left both escrows LOCKED and the match row stuck on PLAYING -
// settleMatch() was only reachable from a dev REST endpoint.
//
// Accounting is NOT duplicated here. MatchSettlementService owns
// the whole transaction: escrow FOR UPDATE, wallet updates,
// ledger rows, escrow -> SETTLED, and (added with this change)
// the matches row. This function only decides WHEN to call it and
// what to do afterwards.
//
// Fire-and-forget by design: it is invoked from inside the
// setImmediate that resolves a shot, and the players have already
// been told the outcome. Awaiting it there would stall the
// simulation loop behind a database write.
/**
 * Advances a tournament after one of its bracket matches settled.
 *
 * ---- WHY THIS IS FIRE-AND-FORGET ----
 * The match itself is already settled and committed by the time
 * this runs. Advancement is a separate transaction with its own
 * status guard, so a failure here leaves the match FINISHED and
 * the bracket un-advanced - recoverable by calling
 * recordMatchResult again with the same match id, which is
 * idempotent. Making the players wait on it would delay the
 * game-over card for no safety benefit.
 *
 * ---- EXACTLY ONCE ----
 * Neither step trusts being called once. recordMatchResult
 * returns alreadyAdvanced for a resolved node; finalize returns
 * alreadyFinalized for a paid tournament. Both guards are
 * database rows under FOR UPDATE, so a duplicate game-over, a
 * retry or a process restart all converge on the same outcome.
 */
function advanceTournament(matchId, outcome) {

    return TournamentService.recordMatchResult(matchId)
        .then((advanced) => {

            if (!advanced.success) {

                console.error(
                    `[tournament] advancement refused for match=` +
                    `${matchId}: ${advanced.reason}`
                );

                return null;

            }

            if (advanced.alreadyAdvanced) {

                console.log(
                    `[tournament] match=${matchId} was already ` +
                    "advanced - nothing to do."
                );

                return null;

            }

            // Tell the room which matches just became playable.
            // Identity only: no pool figure, no payout, no
            // wallet state.
            for (const next of advanced.nextMatches) {

                io.to(`tournament:${advanced.tournamentId}`)
                    .emit("tournament:matchReady", {
                        tournamentId: advanced.tournamentId,
                        matchId: next.matchId,
                        tournamentMatchId: next.node,
                        players: [next.playerA, next.playerB]
                    });

            }

            if (!advanced.tournamentComplete) {
                return null;
            }

            // ---- THE FINAL RESOLVED ----
            //
            // finalize() takes no standings and no amounts: it
            // derives both from the persisted bracket inside its
            // own transaction.
            return TournamentService
                .finalize(advanced.tournamentId)
                .then((result) => {

                    if (!result.success) {

                        console.error(
                            `[tournament] finalisation refused for ` +
                            `${advanced.tournamentId}: ${result.reason}`
                        );

                        return null;

                    }

                    console.log(
                        `[tournament] ${advanced.tournamentId} ` +
                        `finished, champion=${result.championId}` +
                        (result.alreadyFinalized
                            ? " (already paid)" : "")
                    );

                    io.to(`tournament:${advanced.tournamentId}`)
                        .emit("tournament:finished", {
                            tournamentId: advanced.tournamentId,
                            championId: result.championId,
                            payouts: result.payouts || []
                        });

                    return result;

                });

        })
        .catch((error) => {

            // Never fatal to the match that just settled - its
            // money is already committed. Logged loudly because
            // the bracket now needs a retry.
            console.error(
                `[tournament] advancement failed for match=` +
                `${matchId}: ${error.message}`
            );

            return null;

        });

}

// ---- SHUTDOWN STATE ----
//
// Module scope so both stopServer() and the signal handlers see
// the same values. shutdownPromise doubles as the idempotency
// guard: non-null means a shutdown has begun.
let shutdownPromise = null;

// Settlements currently between BEGIN and COMMIT. A graceful
// shutdown waits for this to reach zero before closing sockets,
// because these are the transactions that move real money.
let inFlightSettlements = 0;

// ---- PRESENCE WRITES IN FLIGHT (CP61) ----
//
// Disconnect handling currently running, counted so a graceful
// shutdown can wait for it before pgPool.end() closes the pool
// underneath it.
//
// ---- WHY THIS NEEDED ITS OWN COUNTER ----
//
// The settlement drain above does not cover these. io.close()
// fires a 'disconnect' for every live socket, each of which runs
// handleSocketDisconnect -> recordPlayerLeft, and that call is
// deliberately NOT awaited (a socket 'disconnect' listener has
// nobody to await it). So the writes were racing pgPool.end():
// if the pool closed first the query failed, and the failure is
// swallowed and logged by handleDisconnect.
//
// ---- WHY THAT MATTERED ENOUGH TO FIX ----
//
// A missing match_players.left_at is not cosmetic. It is the
// only column findAbandonedMatches discovers a departed player
// by, and findIdleTurnCandidates cannot see a match this process
// no longer holds. A PLAYING match whose left_at was never
// written is therefore invisible to BOTH arms of the abandonment
// sweep, and its escrows stay LOCKED - the state
// server/tests/StrandedMatchTest.js characterizes.
//
// This does not fix that gap; a crash still loses the write and
// durable recovery is a separate problem. It removes the case
// where an ORDERLY shutdown created it.
//
// ---- WHY IT COUNTS THE WHOLE HANDLER, NOT EACH WRITE ----
//
// handleSocketDisconnect awaits its persistLeft calls in
// SEQUENCE, one per match. Counting each write individually
// leaves a gap: match 1's finally decrements to zero before
// match 2's call increments it again, so a barrier polling for
// zero could exit between them while writes remain. Counting the
// enclosing promise has no such gap.
let inFlightPresenceWrites = 0;

/**
 * How long a graceful shutdown waits for presence writes.
 *
 * Deliberately its own small budget rather than the settlement
 * drainMs. These are single-row UPDATEs on a primary key, not
 * money transactions, so they need milliseconds; and drainMs
 * defaults to 0 for direct stopServer() callers, which would
 * disable the barrier for exactly the tests that need it.
 */
export const SHUTDOWN_PRESENCE_DRAIN_MS = 5_000;

/**
 * Records that the SERVER resolved a shot for this match.
 *
 * ---- WHAT COUNTS AS ACTIVITY ----
 * Exactly one thing: a shot that reached resolveShot() and came
 * back without an error. By that point validateShot has already
 * required the match to be live, the caller to be a player, the
 * turn to be theirs, no shot to be in flight, the clientShotId
 * to be new, and the power and direction to be finite and in
 * range - with the identity taken from the verified handshake,
 * never the payload.
 *
 * So this timestamp cannot be advanced by a client sending
 * messages. A reconnect, a pool:syncState, a paidMatch:ready, a
 * rejected shot, a duplicate clientShotId or any arbitrary
 * socket traffic all leave it untouched. That matters: the whole
 * point of the column is to tell a genuinely idle match from a
 * busy one, and a signal a client could forge would let a dead
 * match be kept alive - or, worse, let a live one look dead.
 *
 * ---- FIRE AND FORGET, DELIBERATELY ----
 * Not awaited, and its failure is swallowed after logging. The
 * shot has already been simulated and broadcast by the time this
 * runs; making gameplay wait on a bookkeeping write, or letting
 * a database blip reject a shot the players have already seen
 * resolve, would be a far worse trade than a slightly stale
 * timestamp. A missed write costs reconciliation precision, not
 * correctness - the next resolved shot writes it again.
 *
 * ---- AND status = 'PLAYING' ----
 * The guard is load-bearing, not decorative. resolveShot runs
 * inside a setImmediate, so this can land after the match has
 * already been settled or voided by another path. Without the
 * predicate a late write would stamp fresh activity onto a
 * FINISHED or CANCELLED match, which is exactly the state a
 * future reconciliation must be able to trust.
 *
 * Nothing reads this column yet. Phase 6S-C instruments only.
 *
 * @param {string} matchId
 */
// ---- THE SHOT RECORD (2026-12-08) ----
//
// Every shot the server resolves is noted here, in memory, and the
// list is written to match_shot_records when the match's board
// leaves poolGames. It exists so a reported match can be reviewed
// against what the server itself saw. Nothing reads it to judge a
// shot, move a turn or pay anyone - see ShotRecorder.js - and
// neither function below can throw into a match.
const shotRecorder = new ShotRecorder();

// ---- BOARD SNAPSHOTS (Wave 17, 2026-12-15) ----
// Server-restart board recovery, part (a): persistence only.
// Every board mutation site below calls
// boardSnapshots.save(game, reason) fire-and-forget after
// the mutation completes: match start (paidMatch:ready),
// shot resolve (including the error/throw paths, where
// beginShot already consumed the shot id and sequence),
// timeout pass and forfeit-refusal pass
// (onShotClockLapsed), cue-ball placement
// (pool:placeCueBall) and rematch. beginShot is NOT a hook
// on purpose - a crash mid-shot must leave the pre-shot
// snapshot standing so the in-flight shot id is not in the
// restored ledger (see BoardSnapshotService). save() never
// throws and is never awaited: a failed write (pre-075
// table missing, database hiccup) loses restart recovery
// for that mutation and nothing else - it must never block
// or roll back gameplay or money. Wave 18 (part b) reads
// the table in exactly one place:
// restorePlayingMatchAfterRestart, reached only from
// rehydratePlayingMatch when a seated player reconnects to
// a PLAYING match this process does not hold. There is
// deliberately no boot scan (see that helper).
const boardSnapshots = new BoardSnapshotStore(pgPool);

// ---- WS5 (2026-12-12): seasons, missions, clubs, replays, drills ----
//
// Missions keep their own store in memory for the skeleton
// (v1); clubs (071), replays and drills (074) are durable
// in Postgres. Coins are
// NOT in-memory: they live in Postgres (coin_balances /
// coin_transactions) behind a CoinsLedger over CoinsService,
// so a restart keeps every balance. None of them touches
// money: Coins are the only currency here, and the ledger
// has no wallet, no USDT and no conversion.
const coinService = new CoinsLedger(pgPool);
const missionService = new MissionService({ coins: coinService });
const replayService = new ReplayService();
// The replay LIST is durable (listMine pages
// match_shot_records/matches for the caller's own seats),
// and detail/clip/slow-mo/share/coach load the same stored
// record on a memory miss (ensureReplay), so pre-restart
// matches stay watchable by their seated players.
replayService.attachDatabase(pgPool);
const drillService = new DrillService({
    coins: coinService,
    // Active drills, completions/feed and the anti-farming
    // limits in Postgres (migration 074) - they survive
    // restarts/deploys. Pre-074 the drills routes fail
    // closed (503), never a silent memory fallback.
    db: pgPool,
    // ---- THE DRILL-FEED CONSUMER (2026-12-12,
    // cross-workstream issue 7) ----
    //
    // Each completed drill's feed record is applied to the
    // player's practice-band hidden point (sub-scores only -
    // a drill never moves the point, the match counts or a
    // streak; see SkillPointService.recordDrillResult).
    // Best-effort and un-awaited: the drill is already
    // scored and paid by the time this runs, and a
    // statistics write must never fail it or undo its Coins.
    onFeedRecord: (record) => {
        recordDrillResult(pgPool, {
            userId: record.userId,
            record
        }).catch((error) => {
            console.error(
                "[skill-point] drill feed failed for " +
                `${record.userId}: ` + (error && error.message));
        });
    }
});
// One chat store for both chats (Wave 11, 2026-12-15): the
// Global Chat service below and club chat's block lookup
// share it, so chat_blocks is one block list for the whole
// game - a player blocked in Global Chat is hidden in club
// chat too, through the same getBlockedAuthorIds query.
const chatStore = new PostgresChatStore(pgPool);
const clubService = new ClubService({
    // Clubs, membership, wins and club challenges in Postgres
    // (migration 071) - they survive restarts/deploys. Club
    // chat history stays per-process until the chat_messages
    // channel seam; its membership gate reads club_members.
    db: pgPool,
    // The same users row PostgresChatStore reads for Global
    // Chat (username, created_at, matches_played) - no email,
    // no balance, nothing from the wallet.
    getAccount: async (userId) => {
        const { rows } = await pgPool.query(
            `SELECT username, created_at, matches_played
               FROM users WHERE id = $1`,
            [userId]
        );
        return rows[0] || null;
    },
    // Per-viewer block filter for club chat history, from
    // the same chat_blocks store Global Chat filters by.
    getBlockedAuthorIds: (viewerId) =>
        chatStore.getBlockedAuthorIds(viewerId)
});

function keepShotRecord(matchId) {

    try {

        const shots = shotRecorder.take(matchId);

        if (!shots || shots.length === 0) {
            return;
        }

        // WS5: the replay keeps the same shots (shot-by-shot,
        // with the pre-shot tables the coach plans on), and
        // the missions count the pots. Neither can throw into
        // a teardown, and neither touches money.
        replayService.recordMatch(matchId, {
            players: paidGameSessions.get(matchId)?.players || [],
            shots
        });
        missionService.recordShots(shots);

        // Not awaited: a teardown never waits on this write, and
        // saveShotRecord catches its own failures.
        void FairPlayService.saveShotRecord(pgPool, matchId, shots);

    } catch (error) {

        console.error(
            `[fairplay] shot record skipped match=${matchId}: ` +
            (error && error.message));

    }

}

// ---- ONE HOOK, NOT ONE CALL PER TEARDOWN ----
//
// A board leaves memory in six places (normal game over, forfeit,
// void, a settlement that lost a race, and two failure paths), and
// the next person to add a seventh should not have to remember this
// file exists. So the record is kept where every one of them
// already goes: poolGames.delete. The map's own delete runs first
// and its answer is returned untouched; keepShotRecord then runs,
// and cannot throw. Nothing else about the map changes.
{
    const dropBoard = poolGames.delete.bind(poolGames);

    poolGames.delete = (matchId) => {

        const had = dropBoard(matchId);

        keepShotRecord(matchId);

        return had;

    };
}

// ============================================================
// SPECTATE BROADCAST (Wave 5): the watcher room + delay buffer
// ============================================================
//
// Watchers never join `match:<id>`. Every broadcast to a
// match room goes through emitToMatch below, which ALSO
// publishes it to the SpectateBroadcastBuffer: sanitized
// (no money, no full names, allowlisted events only) and
// re-emitted to `watch:<id>` - synchronously while the
// delay is OFF (today's timing and order), or queued behind
// the configured delay when Sir turns it on. The delay is
// platform_config `spectate_broadcast_delay`, cached here
// and refreshed at boot, at match creation and on spectate
// traffic (15s TTL); a match's delay is fixed when its
// session is created, so a config change applies to new
// matches and can never un-delay or freeze a live broadcast.
// See net/spectateBroadcast.js for the buffer itself.

let spectateDelayConfig = { ...DEFAULT_SPECTATE_BROADCAST_DELAY };
let spectateDelayConfigAt = 0;

async function refreshSpectateDelayConfig(force = false) {

    if (!force && Date.now() - spectateDelayConfigAt < 15_000) {
        return spectateDelayConfig;
    }

    try {
        spectateDelayConfig =
            await readSpectateBroadcastDelay(pgPool);
        spectateDelayConfigAt = Date.now();
    } catch (error) {
        // Keep the last known config (OFF until first read):
        // a database hiccup must not change a live broadcast
        // policy mid-match either way.
        console.error(
            "[watch] broadcast-delay config read failed, " +
            `keeping current: ${error.message}`);
    }

    return spectateDelayConfig;

}

const spectateBroadcast = new SpectateBroadcastBuffer({
    // `io` is built below; read at call time, like
    // broadcastWatcherCount already does.
    emit: (room, event, payload) => io.to(room).emit(event, payload),
    onOverflow: (matchId, dropped) => console.warn(
        `[watch] broadcast buffer overflow match=${matchId} ` +
        `dropped=${dropped} expendable event(s)`)
});

/** Fix (or read) this session's watcher delay, in seconds. */
function watcherDelayFor(session) {

    return spectateBroadcast.register(
        session.matchId,
        delaySecondsForSession(spectateDelayConfig, session));

}

/**
 * Record the board as it stands, for a delayed joiner to be
 * handed at its delayed moment. Best-effort: a snapshot
 * failure must never disturb the match it describes.
 */
function captureWatcherSnapshot(matchId) {

    const game = poolGames.get(matchId);

    if (!game) {
        return;
    }

    try {
        spectateBroadcast.recordSnapshot(matchId, {
            ...game.toSyncState(),
            ...turnDeadlinePayload(matchId)
        });
    } catch (error) {
        console.error(
            `[watch] snapshot skipped match=${matchId}: ` +
            error.message);
    }

}

const SNAPSHOT_AFTER = new Set([
    "pool:shotResult", "pool:turnChanged", "pool:syncState",
    "pool:ballInHand", "pool:cueBallPlaced", "pool:gameOver",
    "pool:matchVoided", "pool:matchCancelled"
]);

/**
 * THE match-room broadcast. The seated players hear it now,
 * exactly as before; the watchers hear the sanitized event
 * through the buffer - now while OFF, delayed when on.
 * Every `io.to(match:...)` in this file goes through here;
 * a direct one would put watchers back on live information
 * (and, on the settled gameOver, on the money).
 */
function emitToMatch(matchId, event, payload) {

    io.to(`match:${matchId}`).emit(event, payload);
    spectateBroadcast.publish(matchId, event, payload);

    if (SNAPSHOT_AFTER.has(event)) {
        captureWatcherSnapshot(matchId);
    }

}

/**
 * Step 349: a voided match's PRIVATE figures. The room event
 * above never carries money (watchers hear it); instead each
 * seated player is sent only their own entryReturnedUnits /
 * balanceUnits on their own user:<id> room - the
 * notificationNotifier pattern - read from the committed
 * refund rows (net/voidDetail.js). Best-effort and
 * fire-and-forget: the refund is already durable, a failed
 * detail only leaves the card's figure rows empty, and no
 * figure is ever logged.
 */
function sendPrivateVoidDetails(matchId) {

    sendVoidDetails({
        db: pgPool,
        matchId,
        emitToUser: (userId, payload) =>
            io.to(userRoom(userId))
                .emit(VOID_DETAIL_EVENT, payload),
        onError: (userId, error) => console.error(
            "[void] private detail failed for " +
            `match=${matchId} user=${userId}: ${error.message}`)
    }).catch((error) => {

        console.error(
            "[void] private details failed for " +
            `match=${matchId}: ${error.message}`);

    });

}

function clearWatchBoardTimer(socket) {

    if (socket.data.watchBoardTimer) {
        clearTimeout(socket.data.watchBoardTimer);
        socket.data.watchBoardTimer = null;
    }

}

/**
 * The board, for a socket that is only WATCHING (2026-12-08;
 * delayed join, Wave 5).
 *
 * Delay OFF: the same snapshot a player's pool:syncState
 * answer carries, live, as today. Delay ON: the newest
 * recorded snapshot at or before now-minus-delay - never
 * the live board, which would hand a joiner the present
 * the delay exists to withhold. Inside the match's first
 * delay window no snapshot has crossed yet, so the board
 * is sent when the first one does, if this socket is still
 * watching. None of what is done for a player happens
 * either way: no presence, no grace timer, no left_at.
 */
function sendBoardToWatcher(socket, game) {

    const matchId = game.matchId;

    if (spectateBroadcast.delaySeconds(matchId) === 0) {
        socket.emit("pool:syncState", {
            ...game.toSyncState(),
            ...turnDeadlinePayload(matchId)
        });
        return;
    }

    const snapshot = spectateBroadcast.snapshotFor(matchId);

    if (snapshot) {
        socket.emit("pool:syncState", snapshot);
        return;
    }

    const dueAt = spectateBroadcast.nextSnapshotAt(matchId);

    if (dueAt !== null) {
        clearWatchBoardTimer(socket);
        const timer = setTimeout(() => {
            socket.data.watchBoardTimer = null;
            if (socket.data.watching === matchId) {
                sendBoardToWatcher(socket, game);
            }
        }, Math.max(0, dueAt - Date.now()) + 5);
        if (typeof timer.unref === "function") {
            timer.unref();
        }
        socket.data.watchBoardTimer = timer;
    }

}

function recordMatchActivity(matchId) {

    if (!matchId) {
        return;
    }

    // ---- THE IN-MEMORY MIRROR MOVES WITH THE COLUMN ----
    //
    // Stamped HERE, inside the single writer, rather than at the
    // call site: this function is the one place last_activity_at
    // ever advances, so there is no second path that could move
    // one and not the other.
    //
    // Only an EXISTING entry is updated. A match this process is
    // not holding gets no stamp - the mirror is created once, at
    // paidMatch:ready, and never conjured into being by a late
    // write.
    //
    // Date.now() rather than the database's NOW(): the two differ
    // by the round trip, which is milliseconds and display-only.
    // The sweep reads the column, never this.
    const stamps = matchTurnStamps.get(matchId);

    if (stamps) {
        stamps.lastActivityAt = Date.now();
    }

    pgPool.query(
        `
        UPDATE matches
        SET last_activity_at = NOW()
        WHERE id = $1
        AND status = 'PLAYING'
        `,
        [matchId]
    ).catch((error) => {

        console.error(
            `[activity] could not record activity for ` +
            `match=${matchId}: ${error.message}`
        );

    });

}

/**
 * Tells a match how many are watching it (§9 finish,
 * 2026-12-15; delayed count, Wave 5): the seated players
 * hear the count now, the watchers hear it through the
 * broadcast buffer - now while OFF, on the same delay as
 * the shots when on, so the count can never announce a
 * result (or a departure) before the delayed stream does.
 * A count only - never who. Fire-and-forget: a failed count
 * must never disturb the match it describes. `io` is read
 * at call time (handlers only), long after it is built
 * below.
 */
function broadcastWatcherCount(matchId) {

    if (typeof matchId !== "string" || matchId === "") {
        return;
    }

    io.in(watcherRoom(matchId)).fetchSockets()
        .then((sockets) => {
            const payload = {
                matchId,
                count: countWatchers(sockets, matchId)
            };
            io.to(`match:${matchId}`)
                .emit("spectate:watchers", payload);
            spectateBroadcast.publish(
                matchId, "spectate:watchers", payload);
        })
        .catch(() => {});

}

/**
 * The winner's slot-1 featured badge id for the winning
 * card, or null. Read AFTER the settlement commits, never
 * inside its transaction: the progression rows do not join
 * user_badges, and a join there would defeat the savepoint
 * guard that keeps a missing badge table from aborting a
 * payout. Best-effort exactly like the ready handler's seat
 * badges - BadgeService reads a pre-061 database as nobody
 * featuring anything, and any other failure is logged and
 * reads as no badge, so this can never turn a committed
 * settlement into a reported failure. A progression that
 * already carries the badge is honoured without a query.
 */
async function winnerFeaturedBadge(winnerId, progression) {

    const winner = progression && progression.winner;

    // Settlement attaches featuredBadge (id or null) after
    // COMMIT; when the field is present it is the answer and
    // no second query runs.
    if (winner && "featuredBadge" in winner) {
        return typeof winner.featuredBadge === "string" &&
            winner.featuredBadge
            ? winner.featuredBadge
            : null;
    }

    try {

        const featured = await BadgeService
            .featuredBadgeForUsers(pgPool, [winnerId]);

        return featured.get(winnerId) || null;

    } catch (error) {

        console.error(
            "[badges] winning-card featured badge unavailable " +
            `winner=${winnerId}: ${error.message}`
        );

        return null;

    }

}

// options (P1F-96) is forwarded to MatchSettlementService.settleMatch
// unchanged. Only the disconnect-grace wiring passes it; a normal
// game over passes two arguments, so options is undefined and
// settleMatch applies its own `options = {}` default exactly as
// before.
//
// ---- WHAT IT RESOLVES (P1F-98) ----
//
// The committed settlement result - paid or bracket - when, and
// only when, a settlement committed. null on every other path:
// missing identities, no live game, a repeat, a cancelled match, a
// refused forfeit, or a failure. It never rejects. The grace timer
// relies on exactly this to tell a forfeit that happened from one
// that did not; nothing derives money from the value, and the
// normal game over ignores it.
function settlePaidMatch(matchId, winnerId, options = undefined) {

    if (!matchId || !winnerId) {

        console.error(
            "[settle] refusing to settle without both a matchId " +
            `and an authoritative winner (match=${matchId} ` +
            `winner=${winnerId})`
        );

        return Promise.resolve(null);

    }

    // Only matches this server is actually running. A match id
    // that is not in poolGames was never started here, so it is
    // not ours to settle.
    if (!poolGames.has(matchId)) {

        console.warn(
            `[settle] no live game for match=${matchId} - skipped.`
        );

        return Promise.resolve(null);

    }

    // WS5: the seats as they stand before settlement, for the
    // mission record. Copied here because settlement drops the
    // match; the .then below only knows the winner.
    const seatedUserIds = [...(poolGames.get(matchId)?.userIds || [])];

    // ---- THE SHOT-STATS FEED (2026-12-12,
    // cross-workstream issue 7) ----
    //
    // ONE feed from the ShotRecorder into settlement. The
    // recorder is PEEKED, not taken: the teardown still takes
    // the shots (keepShotRecord, on poolGames.delete below),
    // so a settlement that throws leaves the shots here for
    // the retry, and a settlement that commits still writes
    // them once. The summary rides into settleMatch as
    // options.shotFeed, where the settlement transaction
    // consumes the per-player stats (hidden-point sub-scores)
    // and, after COMMIT, the loser's rated shots (best-shot
    // prize). A peek or a summary that fails is not a
    // settlement failure: the feed is null and settlement
    // proceeds exactly as it did before the feed existed
    // (win/loss only, no prize attempt).
    let shotFeed = null;
    let recordedShots = null;

    try {

        const recorded = shotRecorder.peek(matchId);
        recordedShots = recorded;

        if (recorded && recorded.length > 0) {
            shotFeed = summarizeMatchShots(recorded, {
                winnerUserId: winnerId
            });
        }

    } catch (error) {

        console.error(
            `[settle] shot feed skipped match=${matchId}: ` +
            (error && error.message));

        shotFeed = null;

    }

    // ---- WINNING-CARD FIELDS (Wave 4) ----
    //
    // Score and the best-shot still for the settled payload,
    // derived NOW while the live game and the recorder still
    // hold the match - settlement deletes both. Pure report
    // of the server's own record; buildWinningCardFields
    // never throws and degrades to nulls, so a match with no
    // recorded shots settles exactly as before. The featured
    // badge joins after commit (winnerFeaturedBadge above):
    // the fields are rebuilt in the .then below from these
    // same captured inputs plus the badge, so the emit
    // carries payload.featuredBadge the card renders.
    const winningCardGame = poolGames.get(matchId) || null;
    let winningCardFields = buildWinningCardFields({
        winnerId,
        seatedUserIds,
        game: winningCardGame,
        recordedShots: recordedShots || [],
        shotFeed
    });

    // ---- COUNTED FOR SHUTDOWN ----
    //
    // settleMatch owns the transaction that moves real USDT. A
    // graceful shutdown waits for this count to reach zero before
    // closing anything, so a payout is never cut off between its
    // wallet UPDATE and its COMMIT.
    //
    // ---- WHAT THIS DOES AND DOES NOT COVER ----
    // It covers the settlement transaction itself. It does NOT
    // cover tournament advancement or finalisation, because
    // advanceTournament() is deliberately fire-and-forget and is
    // not part of this promise chain - see its own header. That
    // is safe by construction rather than by luck: both are
    // guarded by a database row status under FOR UPDATE, so an
    // interrupted advancement is retried rather than lost, and
    // finalize() is idempotent.
    //
    // Purely additive: incremented here, decremented in a
    // finally. No branch, value or timing of the settlement is
    // touched.
    inFlightSettlements += 1;

    return MatchSettlementService
        .settleMatch(matchId, winnerId, { ...(options || {}), shotFeed })
        .finally(() => {

            inFlightSettlements -= 1;

        })
        .then(async (outcome) => {

            console.log(
                `[settle] match=${matchId} winner=${winnerId} ` +
                `pot=${outcome.totalPot} settled.`
            );

            // Disclosed House Computer adaptive strength: one update
            // per committed house-vs-human match. Every terminal
            // path (shots, forfeit, disconnect grace, bracket) that
            // actually settled reaches this funnel; house-vs-house
            // and non-bot matches are ignored inside the function.
            // It only sets the next match's AI skill, never money.
            recordHouseBotOutcome(matchId, winnerId, seatedUserIds);

            // The winner's slot-1 featured badge for the
            // card, read now the settlement has committed.
            // winnerFeaturedBadge never throws, so a badge
            // failure cannot reach the .catch below and
            // misreport a committed settlement.
            winningCardFields = buildWinningCardFields({
                winnerId,
                seatedUserIds,
                game: winningCardGame,
                recordedShots: recordedShots || [],
                shotFeed,
                featuredBadge: await winnerFeaturedBadge(
                    winnerId, outcome.progression),
                progression: outcome.progression || null
            });

            // WS5: missions, after the money settled - a duel
            // win, and a bracket match for everyone seated.
            // Never throws into a settlement.
            try {
                missionService.recordMatchEnd({
                    matchId,
                    winnerId,
                    playerUserIds: seatedUserIds,
                    kind: outcome.status === "TOURNAMENT_ADVANCE"
                        ? "bracket"
                        : "duel"
                });
            } catch (error) {
                console.error(
                    `[missions] match end skipped match=${matchId}: ` +
                    (error && error.message));
            }

            // ---- TOURNAMENT BRACKET MATCH ----
            //
            // settleMatch returns TOURNAMENT_ADVANCE for a
            // zero-fee bracket match: the result is recorded and
            // progression is applied, but no money moved because
            // the entry fee lives in the tournament pool.
            //
            // Advancement is handed to the tournament layer here,
            // which is the ONE funnel every terminal path already
            // reaches - a normal game over, a forfeit and the
            // disconnect grace timer all call this function. That
            // is why there is no second trigger anywhere.
            //
            // recordMatchResult takes only the match id. It reads
            // the winner from the FINISHED match row itself, so
            // nothing a client sent can steer the bracket.
            if (outcome.status === "TOURNAMENT_ADVANCE") {

                advanceTournament(matchId, outcome);

                // The tournament path emits its own game-over
                // below; there is no pot to report.
                emitToMatch(matchId, "pool:gameOver", {
                    matchId,
                    winnerId,
                    settled: true,
                    status: "TOURNAMENT_ADVANCE",
                    tournamentId: outcome.tournamentId,
                    totalPot: 0,
                    winnerStake: 0,
                    loserStake: 0,
                    progression: outcome.progression || null,

                    // §6 winning card: score + best-shot still.
                    ...winningCardFields
                });

                poolGames.delete(matchId);
                paidGameSessions.delete(matchId);
                forgetMatchTurnStamps(matchId);

                // ---- A COMMITTED BRACKET RESULT IS RETURNED (P1F-98) ----
                //
                // Exactly as the paid branch below returns its result:
                // this settlement committed. It used to return null,
                // which made a committed bracket forfeit look the same
                // as a refusal to the grace timer. The emit, the
                // advancement hand-off and the cleanup above are
                // unchanged.
                return outcome;

            }

            // Second pool:gameOver, same event name on purpose.
            // The first one already told both clients WHO won so
            // the result appears instantly; this one tells them
            // the money actually moved. Reusing the event keeps
            // the existing protocol intact - a client that only
            // understands {matchId, winnerId} still works.
            emitToMatch(matchId, "pool:gameOver", {
                matchId,
                winnerId,
                settled: true,
                status: "SETTLED",
                totalPot: outcome.totalPot,
                winnerStake: outcome.winnerStake,
                loserStake: outcome.loserStake,

                // What the winner was actually credited - the pot
                // less the platform fee - and that fee, both as the
                // settlement transaction wrote them (2026-12-07).
                // The result card showed the pot as the prize, so a
                // winner was told 2 USDT and credited 1.8.
                winnerPayout: outcome.winnerPayout,
                platformFee: outcome.platformFee,

                // Rating, XP and level for BOTH players, exactly
                // as RankingService wrote them inside the
                // settlement transaction. Not recalculated here
                // and not recalculable by the client - it is a
                // report of committed rows.
                //
                // Both sides are sent because one event serves
                // the whole room; each client picks its own by id.
                // The shape is toPublicProfile(), so it carries
                // no email, hash or token.
                progression: outcome.progression || null,

                // §6 winning card: score + best-shot still,
                // from the server's shot record (Wave 4).
                ...winningCardFields,

                ...challengeOnCard(outcome)
            });

            // ---- cleanup, ONLY after the money is safe ----
            //
            // If settlement threw, these stay in memory on
            // purpose: the live state is the only thing that
            // makes a retry or a manual recovery possible, and
            // dropping it would strand the escrows silently.
            poolGames.delete(matchId);
            paidGameSessions.delete(matchId);
            forgetMatchTurnStamps(matchId);

            return outcome;

        })
        .catch((error) => {

            // A repeat game over finds the escrows already
            // SETTLED and settleMatch throws rather than paying
            // twice. That is the desired outcome, not a fault -
            // log it quietly and leave state alone.
            const alreadySettled =
                /already/i.test(error.message || "");

            if (alreadySettled) {

                console.warn(
                    `[settle] match=${matchId} already settled ` +
                    "- no second payout."
                );

                return null;

            }

            // ---- THE MATCH WAS CANCELLED FIRST (P1F-96, M3) ----
            //
            // A void, a stranded-match void or a tournament
            // cancellation took the match row before this
            // settlement did, and its own transaction already
            // returned the stakes. There is nothing to pay and
            // nothing pending, so settlementPending would be a
            // false statement. MatchVoidService's VOID_STATUS is
            // CANCELLED, so every one of those reaches here with
            // the same refusal.
            //
            // Matched on the exact status refusal from
            // MatchSettlementService, never on "CANCELLED" alone.
            // CANCELLED is terminal - verified under the match row
            // lock - so this match's live state can go. The
            // canceller's own callback drops the same keys; doing
            // it twice is harmless.
            const cancelledFirst =
                /status is CANCELLED, expected PLAYING/
                    .test(error.message || "");

            if (cancelledFirst) {

                console.warn(
                    `[settle] match=${matchId} was cancelled ` +
                    "before it could settle - nothing to pay, " +
                    "no settlement pending."
                );

                poolGames.delete(matchId);
                paidGameSessions.delete(matchId);
                forgetMatchTurnStamps(matchId);

                return null;

            }

            // ---- A REFUSED GRACE FORFEIT (P1F-96, H1) ----
            //
            // Reachable only when the caller asked for the
            // durable-presence re-check - today, only the
            // disconnect-grace wiring. The player reconnected (or
            // is otherwise no longer recorded as departed), so the
            // match is still PLAYING and still being played. No
            // emit, and the live state is KEPT so play continues.
            //
            // Without the option, the same text is not a known
            // refusal and falls through to the failure branch.
            const forfeitRefused =
                Boolean(options && options.requireAbandonedBy) &&
                /no longer abandoned/.test(error.message || "");

            if (forfeitRefused) {

                console.warn(
                    `[settle] match=${matchId} forfeit refused: ` +
                    "the player reconnected or is no longer " +
                    "abandoned - play continues."
                );

                return null;

            }

            // ---- A REFUSED TIMEOUT FORFEIT (shot clock) ----
            //
            // Reachable only from the shot clock's third-timeout
            // forfeit, the one caller that passes requireIdleSince.
            // The durable guard said no: the turn moved on, or a
            // player has left and the abandonment path owns the
            // match. Nothing was paid and the match is still being
            // played, so no game over is announced - the clock
            // passes the turn as an ordinary timeout instead.
            const timeoutRefused =
                Boolean(options && options.requireIdleSince) &&
                /no longer idle|abandonment path owns this match/
                    .test(error.message || "");

            if (timeoutRefused) {

                console.warn(
                    `[settle] match=${matchId} timeout forfeit ` +
                    "refused by the durable guard - play continues."
                );

                return null;

            }

            console.error(
                `[settle] FAILED match=${matchId} ` +
                `winner=${winnerId}: ${error.message}`,
                "Escrows remain LOCKED and the live game state " +
                "has been kept for recovery."
            );

            // Tell the players the truth: the game is over, but
            // the money has NOT moved. Deliberately no retry hook
            // for the client - recovering a stuck escrow is the
            // server's job, never the browser's.
            emitToMatch(matchId, "pool:gameOver", {
                matchId,
                winnerId,
                settled: false,
                settlementPending: true
            });

            return null;

        });

}

// Single source of truth for allowed browser origins, shared by
// the Express CORS middleware and the Socket.IO server below.
// These were previously separate, which is exactly how you end up
// with working sockets and a blocked REST call.
// ---- ORIGINS ----
//
// The allowlist moved to config/deployment.js in Phase 6L. It
// used to be these two loopback entries and nothing else, which
// meant a deployed frontend on a real domain was refused by both
// Express CORS and the Socket.IO handshake - the server could not
// serve its own production client.
//
// DEV_ORIGINS below is the same pair, re-exported from there so
// development is byte-for-byte unchanged. Production origins come
// from ALLOWED_ORIGINS, and in production the loopback entries
// are dropped entirely.
//
// The decision lives in that module rather than here because
// this file cannot be imported by a test - it binds a port at
// module scope - and an authorization rule in front of real
// wallets should not be untestable.
const ALLOWED_ORIGINS = DEV_ORIGINS;

// ---- LAN ORIGINS, DEVELOPMENT ONLY ----
//
// Testing on a phone means the browser's Origin is the PC's LAN
// address, e.g. http://192.168.0.186:5173 - not localhost. The
// fixed list above rejects it, so REST and the socket handshake
// both fail with an opaque CORS error.
//
// This matches private address space only (RFC1918 plus
// link-local), only on the Vite dev ports, and only when
// NODE_ENV is not production. `npm start` arms production, so a
// real deployment keeps exactly the explicit allowlist it had
// before this change - nothing here widens it.
//
// A wildcard was deliberately not used: the handshake carries a
// bearer token, and `credentials: true` with origin "*" is both
// unsafe and rejected by browsers. parseAllowedOrigins() now
// discards "*" explicitly if anyone sets it.
//
// The pattern itself moved to config/deployment.js with the rest
// of the origin policy and is imported above.

// One implementation, shared by Express CORS and the Socket.IO
// handshake below. Delegated so both layers cannot drift apart
// and so the policy is testable on its own.
function isAllowedOrigin(origin) {

    return isOriginAllowed(origin);

}

/** cors + Socket.IO both accept this (origin, callback) form. */
function corsOriginCheck(origin, callback) {

    if (isAllowedOrigin(origin)) {
        return callback(null, true);
    }

    return callback(
        new Error(`Origin not allowed by CORS: ${origin}`)
    );

}

// Step407 crash reporting. No handler existed: a crash was a
// journal line nobody was alerted on. Report, then exit(1)
// exactly as Node's default would - systemd restarts the unit;
// swallowing a crash and limping on corrupt state is worse.
// Best-effort flush: race the webhook against 2.5s.
function installCrashHandlers() {
let crashReported = false;
for (const [event, kind] of [
    ["uncaughtException", "uncaught_exception"],
    ["unhandledRejection", "unhandled_rejection"]
]) {
    process.on(event, (error) => {
        console.error(`[crash] ${kind}:`,
            error && error.stack ? error.stack : error);
        if (crashReported) process.exit(1);
        crashReported = true;
        Promise.race([
            reportError(kind, error),
            new Promise((r) => setTimeout(r, 2500))
        ]).finally(() => process.exit(1));
    });
}
}

const app = express();

// ---- TRUST PROXY ----
//
// Off unless TRUST_PROXY says otherwise. It decides what req.ip
// is, and req.ip is not cosmetic here: it keys the auth rate
// limiter below and it is stored as ip_address against every
// refresh token. Behind a load balancer with this unset, both
// collapse onto the balancer's address - one shared rate-limit
// bucket for the whole internet, and a useless audit trail.
//
// It stays off by default because trusting X-Forwarded-For when
// nothing strips it lets a client choose its own identity, which
// is worse than the problem it solves.
app.set("trust proxy", resolveTrustProxy(process.env));

// Advertising the framework is a free hint. Also removed
// per-response by the middleware below, so losing this line
// cannot silently reinstate the header.
app.disable("x-powered-by");

// ---- SECURITY HEADERS ----
//
// First, so they are present on EVERY response including CORS
// preflights, 404s and anything the error handler returns. A
// header policy that only covers the happy path is not a policy.
// Address validators for the payout rail (USDT on TRON). Registered
// once at boot with the attestation evidence the registry demands.
registerPayoutValidators();

app.use(securityHeaders({ env: process.env }));

// ---- OPERATIONAL METRICS, OBSERVE-ONLY ----
//
// CP205. Placed here, above the health router, so probes and 404s
// are counted too - an instance answering nothing but /healthz
// looks identical to a healthy one unless the probes are visible.
//
// ---- WHY THIS CANNOT CHANGE BEHAVIOUR ----
//
// It registers a res.once("finish") listener and calls next()
// synchronously. 'finish' fires after the response has already
// been flushed, so nothing it does can alter a status code, a
// header or a body. It reads only req.method, req.url and
// res.statusCode - never the body, cookies or Authorization - and
// it swallows its own errors, because a counter must never be
// able to fail a request that already succeeded.
//
// Route order below is untouched.
app.use(httpMetricsMiddleware());

// ---- HEALTH, BEFORE EVERYTHING THAT COULD REFUSE IT ----
//
// Mounted above CORS, the HTTPS gate, the body parser and every
// router. A probe must not be able to fail because of an origin
// rule, a scheme check or a malformed body - those would get the
// container killed for reasons that have nothing to do with its
// health.
//
// isShuttingDown is passed as a function rather than a value so
// the route reads the CURRENT state: the whole point is that it
// flips to 503 the instant SIGTERM arrives, while the 6L drain
// keeps serving existing work.
app.use(createHealthRouter({
    isShuttingDown: () => isShuttingDown(),
    db: pgPool
}));

// ---- HTTPS ----
//
// Enforced in production once TRUST_PROXY tells us how to detect
// the scheme. Health probes above are already answered and are
// exempt anyway.
app.use(requireHttps({ env: process.env }));

// MUST come before express.json() and before any route mounting,
// otherwise the browser's OPTIONS preflight reaches the router
// (or the JSON body parser) without ever receiving CORS headers.
//
// Note: the cors package answers preflight automatically, so no
// separate app.options() handler is needed.
app.use(
    cors({
        origin: corsOriginCheck,
        credentials: true,
        methods: [
            "GET",
            "POST",
            "PUT",
            "PATCH",
            "DELETE",
            "OPTIONS"
        ],
        allowedHeaders: [
            "Content-Type",
            "Authorization"
        ]
    })
);

// ---- RESERVED RAW-BODY PATH ----
//
// MUST be above express.json(). A signed webhook is verified
// against the exact bytes that arrived, and once the JSON parser
// has run those bytes are gone - JSON.stringify(req.body) is a
// different byte sequence and will not reproduce the digest.
//
// Scoped to ONE prefix. Every other route reaches express.json()
// below exactly as it did before, and this line changes nothing
// about any of them.
//
// ---- THIS SERVES NOTHING ----
// It reserves a path; it does not route one. No handler is
// mounted beneath RAW_BODY_PATH anywhere in this repository, so a
// request there is parsed and then falls through to the 404
// handler like any other unknown path. There is no payment
// provider, no PaymentService and no deposit path yet - see
// server/middleware/rawBody.js.
app.use(RAW_BODY_PATH, rawBody());

// Step407 global API ceiling (300/min per token-hash or IP,
// bounded store). Health probes above are exempt by mount
// order; /api/auth keeps its stricter 20/15min limiter below.
// Covers branding/admin/chat/DM/etc. that had no limiter.
app.use("/api", apiRateLimit({ env: process.env }));

// Step 214B branding. Mounted BEFORE express.json() on purpose:
// its 100 kB default would 413 a base64 image upload before the
// route saw it. The admin router carries its own body parsers
// AFTER its PLATFORM_ADMIN gate, so no unauthenticated body is
// parsed large. Public GET /api/branding rides along here; it
// has no body and is unaffected by the early mount.
app.use("/api/branding", createBrandingRouter());
app.use("/api/admin/branding", createAdminBrandingRouter());

// Explicit 100kb (the Express default, pinned so a future
// default change cannot silently widen the body surface).
// Branding uploads carry their own parser after the admin gate.
app.use(express.json({ limit: "100kb" }));

// ---- AUTH RATE LIMIT ----
//
// Every account here holds a real USDT balance, so an
// unthrottled login is an invitation to credential-stuff
// wallets. Applied to the whole /api/auth router - login,
// register and refresh are all worth protecting, and /me and
// /logout being covered too costs a legitimate client nothing at
// 20 requests per 15 minutes.
//
// Kept on a module-scope handle so the shutdown path can stop
// its prune timer.
const authRateLimit = rateLimit({
    env: process.env,
    code: "TOO_MANY_REQUESTS"
});

// Facebook sign-in (2026-12-07). Mounted ahead of /api/auth so
// its requests are counted by the auth limiter once, on start and
// callback only - not on the /status check the login screen makes.
// Off by default (Step 370): FACEBOOK_LOGIN_ENABLED=true plus
// FACEBOOK_APP_ID / FACEBOOK_APP_SECRET switch it on; credentials
// alone never do. See FacebookAuthService.js.
app.use(
    "/api/auth/facebook",
    createFacebookAuthRouter({ limiter: authRateLimit })
);

// Google sign-in (2026-12-11). The Console client registers its
// redirect URI at /auth/google/callback - NOT under /api - so
// this router is mounted there first: that is the mount Google
// actually calls back to. It is ALSO mounted under /api/auth,
// like Facebook's, so the login screen's /status check works
// through the same /api topology and dev proxy; the /api
// mount's /callback cannot complete a sign-in (the nonce cookie
// is scoped to /auth/google), which is by design - see
// googleAuth.routes.js. Off unless GOOGLE_CLIENT_ID and
// GOOGLE_CLIENT_SECRET are set. The deploy must proxy
// /auth/google/ to this server (nginx), exactly as it already
// proxies /api/ - otherwise Google's redirect never reaches it.
const googleAuthRouter = createGoogleAuthRouter({ limiter: authRateLimit });
app.use("/auth/google", googleAuthRouter);
app.use("/api/auth/google", googleAuthRouter);

app.use(
    "/api/auth",
    authRateLimit,
    authRoutes
);

app.use(
    "/api/wallet",
    walletRoutes
);

// Profile, match history and the leaderboard. Every route is
// authenticated and read-only except PATCH /me, which can reach
// username and avatar and nothing else. No route here can write
// a rating, XP, win count or any monetary value - those change
// only inside MatchSettlementService's transaction.
app.use(
    "/api/profile",
    profileRoutes
);

// The cue shop (2026-12-08): cosmetic cue skins, bought from the
// player's own balance in one transaction with the ledger row, and
// the skin they play with. The only input is a skin id; the price
// is the server's. Nothing in the game reads a skin.
app.use(
    "/api/cues",
    createCuesRouter()
);

// Rewards + economy (2026-12-12, plan §12/§13): Coins (free,
// never USDT), daily rewards, temporary skins, board designs.
// Mounted beside the cue shop; the routes never touch a wallet
// except a board-design purchase, which uses the same pattern
// as the cue shop.
app.use(
    "/api/rewards",
    createRewardsRouter()
);

// Player-facing tournament routes: list, detail, my-match and
// registration. Lifecycle operations - start, finalize, cancel -
// are deliberately NOT routed. There is no admin role to guard
// them with, and a fake one protecting real payouts would be
// worse than no route at all; they stay server-internal.
app.use(
    "/api/tournaments",
    tournamentRoutes
);

// Lobby activity: how many players are playing and waiting at each
// table, as COUNTS ONLY - no ids or names. Authenticated, read-only:
// it reads the same paid-session map the game runs on plus three
// SELECTs, and writes, moves and decides nothing. See the file.
app.use(
    "/api/lobby",
    createLobbyRouter({
        // onlineCount: players with a live socket right now, one
        // per player however many tabs they have open. A count
        // only - the lobby's "live now" line shows it.
        getLiveState: () => ({
            paidGameSessions,
            onlineCount: Object.keys(onlinePlayers).length
        })
    })
);

// Global Chat (2026-12-12, Phase 1). One instance serves the
// REST router below and the socket handler in the connection
// block, so a message is judged by the same service whichever
// way it arrives. The store is the production pool; the
// service's rate state is per-process, the mutes persist in
// chat_mutes (migration 051).
const chatService = new ChatService({
    // The shared store declared with clubService above: one
    // chat_blocks list filters both chats (Wave 11).
    store: chatStore
});


// Notifications (2026-12-13, plan P5). One instance serves
// the REST router below, the challenge hooks (join / start)
// and the turn hook in this file, so a notification is
// created by the same service whichever event produced it.
// The store is the production pool; the table is migration
// 054. In-app only: no push provider is wired anywhere.
const notificationService = new NotificationService({
    store: new PostgresNotificationStore(pgPool)
});

// Friends (2026-12-07). Online status comes from the same live
// socket map, and the router shows it for accepted friends only.
app.use(
    "/api/friends",
    createFriendsRouter({
        isOnline: (userId) =>
            Object.prototype.hasOwnProperty.call(
                onlinePlayers, String(userId)),

        // Seated at a live match right now (2026-12-08), so a
        // friend's row can offer WATCH. Memory only.
        isPlaying: (userId) =>
            isPlayingLive(String(userId), { paidGameSessions, poolGames }),

        // Wave 13: friend request/accept notifications, the
        // SAME instance as /api/notifications.
        notifications: notificationService
    })
);

// Global Chat (2026-12-12, Phase 1): one channel, text only,
// rate-limited and muted server-side in ChatService. The
// broadcast to the room goes through chatNotifier, bound to
// `io` below; unbound it is a silent no-op, so a message the
// REST route accepted is still stored even if no socket is
// listening. See server/routes/chat.routes.js.
app.use("/api/chat", createChatRouter({
    chatService,
    getOnlineCount: () => Object.keys(onlinePlayers).length,
    // Step 201: the admin reported-messages review queue
    // merges club chat's ephemeral reports with Global's
    // persisted ones, so the router needs the same
    // ClubService instance /api/clubs serves.
    clubService
}));

// Friend direct messages (2026-12-17, migration 078):
// accepted-friends-only private threads. The service checks
// friendship, block (either direction) and chat mute on
// every send; a stored message is announced live to the
// recipient's user room through directMessageNotifier, bound
// below. See server/services/DirectMessageService.js.
const directMessageService = new DirectMessageService({
    store: new PostgresDirectMessageStore(pgPool)
});
app.use("/api/dm",
    createDirectMessagesRouter({ directMessageService }));

// Notifications (2026-12-13, plan P5): list + unread count,
// mark one read, mark all read. Authenticated; acts for the
// token's subject. The live announcement (notification:new)
// is sent by the event that created the row, never by this
// router - see server/net/notificationNotifier.js.
app.use("/api/notifications",
    createNotificationsRouter({ notificationService }));

// Challenges (2026-12-12, WS1): CoC-style challenge board -
// create / join / escrow / start / result / rematch. Lifecycle
// settlement stays server-internal in ChallengeService; see
// server/routes/challenge.routes.js for what is not routed.
// The router gets the SAME chatService as /api/chat (Worker D):
// a posted challenge gets its Global Chat card from it.
// It also gets the SAME notificationService as
// /api/notifications: a join notifies the creator and a start
// notifies every seated player (ChallengeService's
// constructor note).
// One instance: the router, the paidMatch:ready challenge
// authorization and the reaper's challenge expiry sweep all
// judge through the same service (P0-1).
const challengeService = new ChallengeService(undefined, {
    notifications: notificationService
});
app.use("/api/challenges", createChallengeRouter({
    service: challengeService,
    chatService,
    notifications: notificationService
}));

// Fair play (2026-12-08): a player reports a match they were
// seated in. Reports are read by staff through /api/admin; this
// router only receives them.
app.use("/api/fairplay", createFairPlayRouter());

// Report a problem (Step 213): a signed-in player files a
// general problem report (match/payment/account/bug/other,
// migration 079) and reads back their own. Filing moves no
// money and reverses nothing - it is a message to staff.
app.use("/api/support", createSupportRouter());

// The weekly league and the daily streak (2026-12-08). Both give a
// cue skin and nothing else; neither route reads or moves money.
app.use("/api/league", createLeagueRouter());

// Seasons, missions, clubs, replays, drills, shot coach (WS5,
// 2026-12-12). Coins are the only currency here - never USDT,
// never a wallet. Rollover is a scheduled job, not a route:
// there is no admin role to guard it with.
app.use("/api/seasons", createSeasonsRouter());
app.use("/api/missions", createMissionsRouter({ missions: missionService }));
app.use("/api/clubs", createClubsRouter({
    clubs: clubService,
    // Step421C1: real member presence, same live socket
    // map + seated-match check the friends router uses.
    isOnline: (userId) =>
        Object.prototype.hasOwnProperty.call(
            onlinePlayers, String(userId)),
    isPlaying: (userId) =>
        isPlayingLive(String(userId),
            { paidGameSessions, poolGames }),
    // Wave 13: club-challenge notifications to the
    // challenged club's members, same instance as above.
    notifications: notificationService
}));
app.use("/api/replays", createReplaysRouter({ replays: replayService }));
app.use("/api/coach", createCoachRouter({ replays: replayService }));
app.use("/api/drills", createDrillsRouter({ drills: drillService }));

// Affiliate tracking (2026-12-15, client changes §7): own invite
// code/stats + admin read-only aggregates. Tracking only - no
// benefits, no money; attribution/events are recorded inside
// signup/settlement/deposit transactions, never via HTTP writes.
app.use("/api/affiliate", createAffiliateRouter());

// Settings preferences (2026-12-15, client changes section 2
// + section 9): own account copy of orientation/sound/
// vibration/allow-watch (migration 063). Authenticated; acts
// for the token's player only; moves no money.
app.use("/api/preferences", createPreferencesRouter());

// Responsible play: the player's own deposit limit (enforced where
// deposits are created, DepositIntentService.createIntent) and the
// numbers behind the session check-in. Authenticated; acts on the
// token's player only; moves no money.
app.use(
    "/api/responsible",
    createResponsibleRouter()
);

// match.routes.js is entirely dev/test endpoints: it can create
// matches, add players, force ready states and trigger paid
// joins. Every route now requires a verified bearer token, and
// every one 404s when NODE_ENV=production - which the production
// start path (server/start-production.js) now guarantees.
app.use(
    "/api/match",
    matchRoutes
);

// The payment webhook. Mounted on the prefix rawBody() already
// reserved above express.json(), so the handler receives the
// exact bytes the provider signed rather than a re-serialisation
// of a parsed object.
//
// NOT devOnly, deliberately: a webhook that only exists in
// development is not a webhook. The gate is the SECRET - with
// none configured every request here answers 404 and nothing can
// be ingested. See config/payments.js.
//
// The router itself moves no money: it records that an event
// arrived, then (Step 369) invokes the injected inline credit
// attempt for a finalised event - same claim/credit transaction
// as the recovery reaper, which remains the backstop.
// Mounted on RAW_BODY_PATH itself - the SAME constant the body
// parser above uses. The route and the raw-byte capture cannot
// drift apart, because there is only one string.
app.use(
    RAW_BODY_PATH,
    paymentsRoutes
);

// Deposit intents. Mounted on the /api/payments PREFIX and
// therefore BELOW express.json(), because unlike the webhook this
// is an ordinary authenticated JSON endpoint - the caller is a
// logged-in player, not a payment rail, and there is no signature
// to verify against raw bytes.
//
// The webhook above is unaffected: rawBody() is scoped to
// RAW_BODY_PATH, which is more specific, and this router declares
// only /intents.
//
// This is the ONLY place a deposit beneficiary is ever chosen,
// and it chooses req.userId from a verified bearer token. It
// moves no money.
app.use(
    "/api/payments",
    paymentIntentRoutes
);

// Gateway topups (Wave24-C). DEMO gateway today, behind
// PAYMENT_GATEWAY=demo + DEMO_TOPUP_ENABLED=true; with the switch
// off every route 404s. Separate from the real deposit intents
// above: it opens no real-money path and the deposit allowlist
// stays empty. See config/gateway.js.
app.use(
    "/api/payments/gateway",
    gatewayTopupRoutes
);

// ---- WHAT A WITHDRAWAL NEEDS FIRST ----
//
// A confirmed email (403 EMAIL_NOT_CONFIRMED otherwise), and no
// password reset in the last 24 hours (403 WITHDRAWALS_PAUSED with
// the time it lifts): someone who has taken over the inbox can reset
// the password, but cannot also empty the balance in the same
// sitting. See AccountRecoveryService.withdrawalHold. Mounted on the
// exact path and AHEAD of the withdrawals router, so that router is
// unchanged and no reservation is attempted. Cancelling a withdrawal
// is a different path and is not affected. Fails closed: if this
// cannot be checked, the request waits (503).
app.post(
    "/api/payments/withdrawals",
    authenticate,
    createWithdrawalHoldGuard()
);

// Withdrawals. Same prefix, same position, same reasoning as the
// deposit intents above: an ordinary authenticated JSON endpoint,
// so BELOW express.json(), and below RAW_BODY_PATH, which is more
// specific and therefore unaffected.
//
// ---- WHY THIS MOUNT WAITED THREE STAGES ----
// The router was written and verified in Stage 4 and left
// deliberately unwired. Mounting it had two preconditions:
//
//   1. Stage 6A taught LedgerReconciliation that locked_balance
//      has two sources. Before that, every reservation made by a
//      real user would have been reported as a false
//      LOCKED_MISMATCH by the audit running below.
//
//   2. Stage 6B added owner cancellation. Before that,
//      releaseWithdrawal had no caller anywhere, so this mount
//      would have let a user lock their own funds with nothing
//      able to unlock them.
//
// ---- WHAT IT EXPOSES, EXACTLY ----
//   POST /api/payments/withdrawals            reserve
//   POST /api/payments/withdrawals/:id/cancel release
//
// Both authenticate first, both take their owner from the
// verified token, and neither sends money anywhere - there is
// still no payout path in this repository. A reservation moves
// available into locked on one wallet row; a cancellation moves
// it back. The sum never changes.
//
// reapWithdrawals stays DORMANT and unwired. It reports
// long-lived reservations and Phase 011 has no expiry decision
// for an operator to act on, so scheduling it would emit a log
// line nobody is authorised to answer.
app.use(
    "/api/payments",
    withdrawalRoutes
);

// Player payout addresses and the player's own withdrawal list.
// Reads and address bookkeeping only; see the file.
app.use(
    "/api/payments",
    destinationRoutes
);

// ============================================================
// RECONCILIATION REVIEW - OPERATOR ONLY
// ============================================================
//
// CP189. Four endpoints, all authenticated, all additionally
// gated on CP188's RECONCILIATION_OPERATOR capability - which
// migration 015 grants to NOBODY by default, so on a fresh
// deployment every one of them answers 403 to every user.
//
// ---- WHAT IT EXPOSES, EXACTLY ----
//   GET  /api/reconciliation/discrepancies
//   GET  /api/reconciliation/discrepancies/:id
//   POST /api/reconciliation/discrepancies/:id/acknowledge
//   POST /api/reconciliation/discrepancies/:id/resolve
//
// ---- IT IS NOT AN ADMIN SURFACE ----
// It is not part of /api/admin (the admin panel and the withdrawal
// review router, mounted below, are a separate surface with their
// own PLATFORM_ADMIN gate), and nothing here reaches a wallet, an
// escrow, a withdrawal or a payout. Acknowledging a CRITICAL
// discrepancy changes a status string on a report; the money it is
// a report ABOUT is untouched, and there is no endpoint in this
// router that could touch it.
app.use(
    "/api/reconciliation",
    reconciliationRoutes
);

// Admin panel. Read-mostly (players, live state, ledger, deposits,
// withdrawals, fees) plus account suspend/reinstate. Gated by
// PLATFORM_ADMIN in user_authorities - granted only by
// scripts/grant-admin.mjs. The live view reads the same socket
// server and paid-session map the game uses; nothing is written.
app.use(
    "/api/admin",
    createAdminRouter({
        getLiveState: () => ({ io, paidGameSessions, poolGames })
    })
);

// Operator review of withdrawals: take / paid / failed. The one
// money-moving admin surface, in its own router (see the file).
app.use(
    "/api/admin/withdrawals",
    createAdminWithdrawalsRouter()
);

// ============================================================
// ERROR HANDLER - LAST IN THE CHAIN
// ============================================================
//
// Express identifies an error handler by its FOUR parameters, and
// only consults it after every route. It must therefore stay
// below the app.use() calls above; moving it up silently disables
// it.
//
// ---- WHY THIS EXISTS ----
// There was no error handler at all, so anything a route threw
// reached Express's default - which serves a full STACK TRACE
// whenever NODE_ENV is not exactly "production". The most likely
// visitor was a rejected CORS origin, meaning the first thing a
// misconfigured deployment showed a user was server internals.
//
// ---- WHAT LEAVES THE PROCESS ----
// A code, and nothing else. Not error.message, not the stack, not
// the PostgreSQL error - a `pg` failure carries table and column
// names, constraint names and sometimes the offending values, and
// the constraint names in this schema describe the money model.
// All of it is logged server-side; none of it is serialised.
//
// `next` is unused but must be declared: a three-parameter
// function is a normal middleware to Express, not an error
// handler.
// eslint-disable-next-line no-unused-vars
app.use((error, req, res, next) => {

    // A CORS refusal is an expected outcome, not a fault. Logged
    // at warning level with the origin, because a legitimate
    // deployment failing here means ALLOWED_ORIGINS is wrong and
    // that is the one thing worth seeing in the log.
    const isCors = error &&
        typeof error.message === "string" &&
        error.message.startsWith("Origin not allowed by CORS");

    if (isCors) {

        console.warn(
            `[cors] refused origin: ${req.headers.origin}`);

        return res.status(403).json({
            success: false,
            error: { code: "ORIGIN_NOT_ALLOWED" }
        });

    }

    console.error(
        `[error] ${req.method} ${req.originalUrl}:`,
        error && error.stack ? error.stack : error
    );

    // A status already chosen by a route is honoured; anything
    // else is a fault and reports as one.
    const status = Number.isInteger(error && error.status) &&
        error.status >= 400 && error.status <= 599
        ? error.status
        : 500;

    // Step407: 5xx is an ops event, not just a log line.
    // Fire-and-forget; reportError never throws.
    if (status >= 500) {
        void reportError("http_5xx", error, {
            method: req.method, path: req.path, status
        });
    }

    return res.status(status).json({
        success: false,
        error: { code: "INTERNAL_ERROR" }
    });

});

const server = http.createServer(app);

// Step407 slow-loris bounds. Node defaults leave requestTimeout
// at 300s; headers must arrive in 15s and a whole request in
// 60s (generous for a 5MB branding upload on slow mobile,
// fatal to a drip-feed). Socket.IO's default 1MB message buffer
// is far above any legit game/chat emit (preset chat, shots):
// 64KB caps per-message memory an unauthenticated socket can
// force. Reconnect grace (120s) is app-level and unaffected.
server.headersTimeout = 15_000;
server.requestTimeout = 60_000;
server.keepAliveTimeout = 5_000;

const io = new Server(server, {
    // Step410 merge of three caps: security 64KB is strictest
    // and still >> any legit preset-chat/shot emit (Step407);
    // perf 100kB and load 256KB were looser bounds on the same
    // 1MB default. Load lane's deflate threshold kept: tiny
    // shot/chat frames are not worth shared-vCPU compression.
    maxHttpBufferSize: 64 * 1024,
    perMessageDeflate: { threshold: 4096 },
    cors: {
        // Same check as the Express middleware above. Explicit
        // origins rather than "*": the handshake carries a bearer
        // token, so this should not be world-open.
        origin: corsOriginCheck,
        methods: ["GET", "POST"],
        credentials: true
    }
});

// A tournament now starts itself from the REST registration
// route, which has no `io` of its own and cannot import this
// file without a cycle. This hands it one. Unbound, the notifier
// is a silent no-op, so importing the routes in a test emits
// nothing and crashes on nothing.
bindTournamentNotifier(io);

// Same seam for chat: the REST route announces accepted
// messages to the room through this, and the socket handler
// below does too. Unbound it is a silent no-op. The block
// check is wired here as well: a viewer who blocked the
// author never hears that author's message live (history is
// filtered the same way, in the service - see listRecent).
bindChatNotifier(io);
setChatBlockCheck((viewerId, authorId) =>
    chatService.isBlocked(viewerId, authorId));
setChatBlockersOfCheck((authorId) =>
    chatService.listBlockersOf(authorId));

// Same seam for the club-chat live announces (Steps 191,
// 195): the post route announces clubChat:message and the
// report route clubChat:messageHidden to the club's room
// through this. The membership check is wired here as
// well: each announce re-verifies every socket in the
// room, so a member who has left or been kicked since
// joining hears nothing (join itself is gated in
// clubChatSocket). The block check is the same
// chatService.isBlocked predicate Global Chat uses, over
// the one chat_blocks list: a viewer who blocked the
// author never hears that author's club message live,
// exactly as club history filters it. Unbound (or a check
// unwired) the message announce is a silent no-op - fail
// closed, history still delivers.
bindClubChatNotifier(io);
setClubChatMembershipCheck((clubId, userId) =>
    clubService.canUseClubChat(clubId, userId));
setClubChatBlockCheck((viewerId, authorId) =>
    chatService.isBlocked(viewerId, authorId));

// Same seam for notifications: a stored notification is
// announced live to its recipient's room (user:<id>) through
// this. Unbound it is a silent no-op, so a stored
// notification is never lost for want of a socket.
bindNotificationNotifier(io);

// Same seam for friend DMs: a stored message is announced
// live to its recipient's room (user:<id>) through this.
// Unbound it is a silent no-op, so a stored DM is never lost
// for want of a socket.
bindDirectMessageNotifier(io);

/**
 * What a seat at a challenge's table cost, for its two players' own
 * screens. The match row carries 0, the money is the challenge's. Null for
 * a bracket, where one table isn't the pot.
 */
async function challengeSeatEntry(db, matchId) {

    const { rows } = await db.query(
        `SELECT c.entry_fee
           FROM matches m
           JOIN challenges c ON c.id = m.challenge_id
          WHERE m.id = $1 AND c.category <> 'BRACKET'`,
        [matchId]);

    return rows.length ? Number(rows[0].entry_fee) : null;

}

/**
 * Which challenge a match belonged to, for its result card: the card names
 * its table, and offers the rematch of this one rather than of whatever
 * the player queued for last. Players only: a watcher's result is rebuilt
 * from named fields (spectateBroadcast).
 */
function challengeOnCard(outcome) {

    const challenge = outcome.challengeOutcome &&
        outcome.challengeOutcome.challenge;

    return challenge
        ? {
            challenge: {
                id: challenge.id,
                category: challenge.category,
                venueId: challenge.venueId,
                status: challenge.status
            }
        }
        : {};

}

function createPaidGameSession(match, players) {

    const roomCode = `match:${match.id}`;

    const session = {
        matchId: match.id,
        roomCode,
        mode: match.mode,

        // ---- VISUAL ONLY ----
        //
        // The stake the match was actually created at, so the
        // client can pick the right table venue. Read from the
        // match row that MatchmakingService already validated
        // and escrowed against - it is not a new authority and
        // nothing is decided from it here.
        //
        // Sent because BOTH clients must show the same room, and
        // a client that reconnects into a match it did not queue
        // for in this tab has no other way to know which one.
        // Deriving the venue from this authoritative amount is
        // what makes the two agree by construction.
        entryFee: Number(match.entry_fee),

        // Visual only, like the fee above: the table that was picked
        // for this match (2 Jan 2027). Set on challenge matches, whose
        // own entry_fee is 0 (the money is the challenge's). Null on
        // every other match: those follow their entry fee.
        venue: isVenueId(match.venue_id) ? match.venue_id : null,

        // What the two at this table each put in: the match's entry, or
        // the challenge's (null: not known, or a bracket's). For their
        // screens only. Apart from entryFee, because the Watch strip
        // reads that one, and a private challenge must not turn up there.
        seatEntry: match.mode === "CHALLENGE"
            ? match.seat_entry ?? null
            : Number(match.entry_fee),

        players: players.map((player) => ({
            userId: player.user_id,
            seatNumber: player.seat_number,

            // Display only: the HUD names each seat with it.
            // Seats, turns and money are decided by userId and
            // seatNumber, never by a name. A house-computer seat
            // is shown as the disclosed "H<public UID> · HOUSE"
            // label, never its human-style database username.
            username: player.house_bot === true
                ? houseBotDisplayName({
                    houseNumber: player.house_number,
                    publicUid: player.public_uid
                })
                : (typeof player.username === "string"
                    ? player.username
                    : null),

            // Disclosure flag: true for a disclosed House Computer
            // seat. Sabotage or masking of the name is bypassed
            // for this seat; nothing about rules or money reads it.
            houseBot: player.house_bot === true,

            // Display only (2026-12-08): the avatar id this player
            // chose, for the card over their seat. A short name
            // from the client's own set of drawings, never an image
            // or a URL; anything else is sent as none.
            avatar: typeof player.avatar === "string" &&
                /^[a-z0-9-]{1,24}$/.test(player.avatar)
                ? player.avatar
                : null,

            // Display only (2026-12-08): the cue skin this player
            // chose, so the other player's screen can paint it. A
            // look and nothing else - no rule, shot or payout reads
            // it. Anything that is not a catalog skin is the free cue.
            cueSkin: findCueSkin(player.cue_skin)
                ? player.cue_skin
                : DEFAULT_CUE_SKIN,

            // Display only (2026-12-08): the rating each player
            // carried INTO this match, so both can see who they
            // are up against. Matchmaking does not read it - a
            // table seats whoever has waited longest at the venue -
            // and neither does any rule, shot or payout.
            rating: Number.isInteger(player.rating)
                ? player.rating
                : null,

            // Partner mark (plan §8, Wave 4): display only,
            // beside the seat name for players and watchers
            // alike. Inert while nobody is marked. The label
            // is the configured one when the ready handler
            // fetched it, else the shared default.
            accountType: player.account_type === "influencer"
                ? "influencer"
                : "player",
            partnerBadge: partnerBadgeLabel({
                accountType: player.account_type,
                partnerBadge: typeof player.partner_badge_label === "string"
                    ? player.partner_badge_label
                    : null
            }),

            // Featured badge (plan §3, Wave 7): display only,
            // the seat's slot-1 badge id for the chip beside
            // the masked name on the lobby Watch strip (and
            // publicSeat generally). Fetched best-effort by
            // the ready handler like the cues above; absent
            // reads as none. No rule, shot or payout reads it.
            featuredBadge: typeof player.featured_badge === "string" &&
                /^[a-z0-9-]{1,64}$/.test(player.featured_badge)
                ? player.featured_badge
                : null,

            socketId: null
        })),

        status: "PLAYING",

        currentTurn:
            players.find(
                (player) => player.seat_number === 1
            )?.user_id || null,

        startedAt:
            match.started_at ||
            new Date().toISOString()
    };

    paidGameSessions.set(match.id, session);

    // Wave 5: this match's watcher delay is fixed NOW, from
    // the cached platform config, for the whole broadcast.
    watcherDelayFor(session);

    return session;
}

// ============================================================
// HOUSE COMPUTER FALLBACK - shared state
// ============================================================
//
// Only the DISCLOSED paid fallback uses these. A waiting player
// is offered a seat against a clearly labelled "House Computer"
// after HOUSE_BOT_FILL_WAIT_MS; nothing is seated until they
// accept. House bot ids are cached from the database email
// domain so no client payload ever decides who is a bot.

const houseBotIdSet = new Set();
let houseBotIdsRefreshedAt = 0;

// Adaptive house strength: one global, disclosed operating target learned
// from every completed house-bot vs human match. Starts at 70% AI win
// target; +5 points after a house win, -1 after a loss (see houseBots.js).
// It only picks the AI skill for the NEXT match - no shot is rigged, no
// outcome is pre-decided, and it never touches money or settlement.
let houseBotLearning = {
    strength: HOUSE_BOT_BASE_WIN_PCT,
    matches: 0,
    botWins: 0
};
let houseBotLearningLoaded = false;

function getHouseBotSkill() {
    return houseBotStrengthToSkill(houseBotLearning.strength);
}

function recordHouseBotOutcome(matchId, winnerId, userIds) {
    try {
        const ids = Array.isArray(userIds) ? userIds : [];
        const botIds = ids.filter((id) => isHouseBotId(id, houseBotIdSet));
        const humanIds = ids.filter((id) => !isHouseBotId(id, houseBotIdSet));
        // Learn only from house-vs-human paid play; house-vs-house
        // bracket matches carry no human signal.
        if (botIds.length !== 1 || humanIds.length < 1) {
            return false;
        }
        const botWon = String(winnerId) === String(botIds[0]);
        const previous = houseBotLearning.strength;
        houseBotLearning = {
            strength: nextHouseBotStrength(previous, botWon),
            matches: (houseBotLearning.matches || 0) + 1,
            botWins: (houseBotLearning.botWins || 0) + (botWon ? 1 : 0)
        };
        console.log(
            `[house-bot] learning match=${matchId} ` +
            `${botWon ? "win" : "loss"} strength ` +
            `${previous} -> ${houseBotLearning.strength} ` +
            `over ${houseBotLearning.matches} match(es)`
        );
        void saveHouseBotLearning(pgPool, houseBotLearning);
        return true;
    } catch (error) {
        console.error(
            `[house-bot] learning update skipped match=${matchId}: ` +
            (error && error.message));
        return false;
    }
}

async function refreshHouseBotIds(force = false) {
    if (!houseBotLearningLoaded) {
        const learned = await loadHouseBotLearning(pgPool);
        houseBotLearning = {
            strength: learned.strength,
            matches: learned.matches,
            botWins: learned.botWins
        };
        houseBotLearningLoaded = true;
    }
    if (!force && Date.now() - houseBotIdsRefreshedAt < 60_000 &&
        houseBotIdSet.size > 0) {
        return;
    }
    try {
        const ids = await listHouseBotIds(pgPool);
        houseBotIdSet.clear();
        for (const id of ids) {
            houseBotIdSet.add(id);
        }
        houseBotIdsRefreshedAt = Date.now();
    } catch (error) {
        console.error(
            `[house-bot] bot id refresh failed: ${error.message}`);
    }
}

// Serialises the server-side start of a bot-containing match.
const houseBotStartingMatches = new Set();

// ============================================================
// AUTHORITATIVE GAME START (server-orchestrated matches)
// ============================================================
//
// The human paidMatch:ready handler starts a match when both
// seats are READY. A bot never sends that event, so when the bot's
// READY lands AFTER the human's (or when both seats are bots) the
// server starts the match itself here.
//
// Same steps and payload as the paidMatch:ready block: session,
// socket association, authoritative PoolMatchState, clock, board
// snapshot and paidGame:started. House-computer seats report their
// table ready immediately (they have no client to open one), so
// the shot clock never waits on a bot's download.

async function startAuthoritativeGame(matchId, matchRow, playersInput) {

    if (!matchId || !matchRow) {
        return { started: false, reason: "BAD_INPUT" };
    }

    if (poolGames.has(matchId) || paidGameSessions.has(matchId) ||
        houseBotStartingMatches.has(matchId)) {
        return { started: false, reason: "ALREADY_STARTED" };
    }

    houseBotStartingMatches.add(matchId);

    try {

        const players = Array.isArray(playersInput) && playersInput.length > 0
            ? playersInput.map((p) => ({ ...p }))
            : await MatchService.getPlayers(matchId);

        if (!Array.isArray(players) || players.length < 2) {
            return { started: false, reason: "NO_PLAYERS" };
        }

        if (poolGames.has(matchId) || paidGameSessions.has(matchId)) {
            return { started: false, reason: "ALREADY_STARTED" };
        }

        try {
            const cues = await CueSkinService.equippedFor(
                pgPool, players.map((p) => p.user_id));
            for (const p of players) {
                p.cue_skin = cues.get(p.user_id);
            }
        } catch (error) {
            console.error(
                "[cues] skins unavailable " +
                `match=${matchId}: ${error.message}`);
        }

        try {
            const config = await getInfluencerConfig(pgPool);
            for (const p of players) {
                p.partner_badge_label = config.badgeLabel || null;
            }
        } catch (error) {
            console.error(
                "[partner] badge label unavailable " +
                `match=${matchId}: ${error.message}`);
        }

        await refreshSpectateDelayConfig();

        try {
            const featured = await BadgeService.featuredBadgeForUsers(
                pgPool, players.map((p) => p.user_id));
            for (const p of players) {
                p.featured_badge = featured.get(p.user_id) || null;
            }
        } catch (error) {
            console.error(
                "[badges] featured badges unavailable " +
                `match=${matchId}: ${error.message}`);
        }

        const roomCode = `match:${matchId}`;
        const session = createPaidGameSession(matchRow, players);

        for (const player of session.players) {
            const playerSocket = onlinePlayers[player.userId];
            if (playerSocket) {
                player.socketId = playerSocket;
            }
        }

        if (!poolGames.has(matchId)) {

            const ordered = [...players].sort(
                (a, b) => a.seat_number - b.seat_number);

            poolGames.set(
                matchId,
                await PoolMatchState.create(
                    matchId,
                    ordered.map((p) => p.user_id)
                )
            );

            void boardSnapshots.save(poolGames.get(matchId), "match-start");

            const startedAt = Date.now();
            const clock = createShotClock(
                matchId, ordered.map((p) => p.user_id));

            for (const p of ordered) {
                if (isHouseBotId(p.user_id, houseBotIdSet)) {
                    clock.noteTableReady(p.user_id);
                }
            }

            matchTurnStamps.set(matchId, {
                startedAt,
                lastActivityAt: startedAt,
                clock
            });

        }

        captureWatcherSnapshot(matchId);

        io.to(roomCode).emit("paidGame:started", {
            matchId: session.matchId,
            roomCode: session.roomCode,
            mode: session.mode,
            entryFee: session.seatEntry,
            venue: session.venue,
            players: session.players,
            currentTurn: session.currentTurn,
            startedAt: session.startedAt
        });

        console.log(
            "[house-bot] authoritative game started:",
            matchId
        );

        return { started: true };

    } catch (error) {

        console.error(
            `[house-bot] authoritative start failed ` +
            `match=${matchId}: ${error.message}`
        );

        return { started: false, reason: "ERROR" };

    } finally {

        houseBotStartingMatches.delete(matchId);

    }

}

// ============================================================
// PLAYING DISCONNECT GRACE
// ============================================================
//
// A dropped player gets PLAYING_DISCONNECT_GRACE_MS to come back
// before the match resolves in their opponent's favour.
//
// settleMatch is settlePaidMatch - the SAME function a normal
// game over calls. A forfeit is therefore not a second money
// path: it is the existing one, reached by a different trigger.
// settlePaidMatch already owns the broadcast, the poolGames /
// paidGameSessions cleanup and the "already settled" handling,
// and MatchSettlementService still refuses anything that is not
// PLAYING under its own row lock.
//
// IN MEMORY ONLY. A restart loses every armed timer and leaves
// those matches PLAYING with escrows LOCKED. match_players.left_at
// is already being written for exactly that recovery, but nothing
// reads it yet - the durable sweep is a later phase.
/**
 * The disconnect grace, when a TEST environment has overridden it.
 *
 * ---- WHY THIS SEAM EXISTS ----
 *
 * PLAYING_DISCONNECT_GRACE_MS is 120s and that is a product
 * decision about real money - a disconnected player's stake is at
 * risk once it expires. It is not tunable in production and this
 * does not make it so: with the variable absent, undefined is
 * passed and both services fall through to their own unchanged
 * default of 120_000.
 *
 * What it solves is narrower. A browser QA run that needs to
 * observe the disconnect -> grace -> abandonment lifecycle cannot
 * inject a scheduler or a clock into an already-running backend,
 * and the live wiring passed neither graceMs nor scheduler. The
 * alternative was a 120-second wait inside every such spec.
 *
 * Deliberately modelled on resolveTurnTimeoutOverrideMs above -
 * same env-var shape, same validation, same refusal policy, same
 * loud warning - because a second policy for the same kind of
 * seam is how the two drift apart.
 *
 * ---- WHY IT CANNOT LEAK INTO PRODUCTION ----
 *
 * e2e/support/testEnvironment.js spawns the backend with
 * `env: { ...process.env, ... }` (:919), so this is inherited from
 * whichever shell invoked Playwright. Scope is per INVOCATION: a
 * run that does not set it gets 120s. The warning below is the
 * proof a QA run can point at to show the override reached the
 * server, and the alarm if it is ever seen in a production log.
 */
function resolveDisconnectGraceOverrideMs() {

    const raw = process.env.POOL_DISCONNECT_GRACE_MS;

    if (raw === undefined || raw === null || raw === "") {
        return undefined;
    }

    const parsed = Number(raw);

    if (!Number.isFinite(parsed) || parsed <= 0) {

        console.warn(
            "[abandon] IGNORING POOL_DISCONNECT_GRACE_MS=" +
            `${JSON.stringify(raw)} - not a positive number. ` +
            "The default disconnect grace stands."
        );

        return undefined;

    }

    console.warn(
        `[abandon] DISCONNECT GRACE OVERRIDDEN to ${parsed}ms by ` +
        "POOL_DISCONNECT_GRACE_MS. This is a TEST-ONLY/QA seam, " +
        "the production default remains 120000ms, and it must " +
        "never be set for deployment."
    );

    return parsed;

}

/**
 * Resolved ONCE so both services below are given the same number.
 *
 * ---- WHY BOTH SERVICES, AND WHY NOT bootGraceMs ----
 *
 * PlayerDisconnectGrace.graceMs and
 * MatchAbandonmentService.graceMs are the SAME contract: "how long
 * a disconnected player has to come back". The service says so in
 * its own words at :460-464, and it defaults to the very same
 * constant, imported from PlayerDisconnectGrace at :58. The two
 * halves are the in-memory and durable routes to one decision, so
 * tuning one without the other would leave them disagreeing about
 * when a player has abandoned.
 *
 * bootGraceMs is deliberately NOT touched. It is
 * PLAYING_RECONCILIATION_BOOT_GRACE_MS (150s) and measures
 * something else entirely - how long after THIS PROCESS booted the
 * durable sweep must wait before trusting an empty poolGames map -
 * which is why the service keeps it in a separate field. Nor is
 * turnTimeoutMs touched: that is a CONNECTED player sitting on
 * their turn.
 */
const disconnectGraceOverrideMs =
    resolveDisconnectGraceOverrideMs();

const playerGrace = new PlayerDisconnectGrace({
    poolGames,

    // ---- DURABLE PRESENCE RE-CHECK (P1F-96, H1) ----
    //
    // loserId is the expiring timer's own verified userId. The
    // forfeit re-reads match_players.left_at under the settlement's
    // seat lock: graceMs 0 asks only "is left_at still set?" - the
    // timer has already measured the grace on this process's clock.
    // A reconnect that committed first makes the settlement refuse;
    // one that arrives after the lock waits for the COMMIT.
    //
    // Only this path passes the option. A normal game over still
    // calls settlePaidMatch with two arguments.
    //
    // ---- THE CALLBACK CONTRACT (P1F-98) ----
    //
    // Resolves what settlePaidMatch resolves: the committed result
    // when a settlement committed, null when nothing did - including
    // the refusal just below. PlayerDisconnectGrace counts and
    // reports a forfeit as settled only for a truthy result.
    settleMatch: (matchId, winnerId, loserId) => {

        if (!loserId) {

            console.error(
                "[grace] refusing to forfeit without a loser " +
                `(match=${matchId})`
            );

            return Promise.resolve(null);

        }

        return settlePaidMatch(matchId, winnerId, {
            requireAbandonedBy: { userId: loserId, graceMs: 0 }
        });

    },

    // undefined when unset, so PlayerDisconnectGrace applies its
    // own unchanged PLAYING_DISCONNECT_GRACE_MS. The default is
    // not restated here - one definition, in the class that owns
    // it.
    graceMs: disconnectGraceOverrideMs
});

// The DURABLE half of abandonment. playerGrace above covers the
// case where this process stays up; this covers the case where it
// does not. Both converge on the same settlement transaction, and
// that transaction's match row lock is what makes running both
// safe rather than merely unlikely to collide.
//
// poolGames is handed over for the gameOver interlock only. After
// a restart it is empty, and the service is explicitly written to
// treat that emptiness as evidence of NOTHING.
/**
 * The turn timeout, when a TEST environment has overridden it.
 *
 * ---- WHY THIS SEAM EXISTS ----
 *
 * TURN_TIMEOUT_MS is 30s and that is a product decision about
 * real money - see MatchAbandonmentService. It is not tunable in
 * production and this does not make it so: with the variable
 * absent, undefined is passed and the service falls through to
 * its own unchanged default.
 *
 * What it solves is narrower. gameplay-sync.spec.js drives two
 * real browsers through a deliberately expensive parity check,
 * and CP64 Phase 5 confirmed that its preparation between shot #1
 * settling and shot #2 being sent legitimately exceeds 30s - so
 * the idle-turn sweep forfeits a player who is not idle, they are
 * being measured. The suite was failing on a rule working
 * correctly.
 *
 * ---- WHY IT CANNOT LEAK INTO THE REAL TIMEOUT TEST ----
 *
 * e2e/support/testEnvironment.js spawns the backend with
 * `env: { ...process.env, ... }` (:539), so this is inherited
 * from whichever shell invoked Playwright. Scope is therefore per
 * INVOCATION: a run that does not set it gets 30s, which is what
 * gameplay-timeout.spec.js relies on when it asserts
 * `windowMs === TURN_TIMEOUT_MS` exactly.
 *
 * ---- VALIDATION IS DELIBERATELY UNFORGIVING ----
 *
 * A typo must not quietly change how long a player has before
 * their stake is taken. Anything not a finite positive number is
 * refused and the default stands, loudly.
 *
 * ---- WHAT IT SHORTENS NOW (shot clock, 2026-12-06) ----
 *
 * The turn's length is the SHOT CLOCK (SHOT_CLOCK_LENGTH_MS,
 * server/net/ShotClock.js): the countdown, the timeout foul and
 * the third-timeout forfeit all run from it, and the durable
 * sweep's backstop windows are derived from it. So this one seam
 * scales all of them together for a test run, and nothing else.
 * The wait for the second table (TABLE_READY_WAIT_MS) is not
 * overridable here.
 */
function resolveTurnTimeoutOverrideMs() {

    const raw = process.env.POOL_TURN_TIMEOUT_MS;

    if (raw === undefined || raw === null || raw === "") {
        return undefined;
    }

    const parsed = Number(raw);

    if (!Number.isFinite(parsed) || parsed <= 0) {

        console.warn(
            "[abandon] IGNORING POOL_TURN_TIMEOUT_MS=" +
            `${JSON.stringify(raw)} - not a positive number. ` +
            "The default turn timeout stands."
        );

        return undefined;

    }

    // Loud, and on purpose: this line is the proof a test run can
    // point at to show the override actually reached the server,
    // and the alarm if it is ever seen in a production log.
    console.warn(
        `[abandon] TURN TIMEOUT OVERRIDDEN to ${parsed}ms by ` +
        "POOL_TURN_TIMEOUT_MS. This is a TEST-ONLY seam and must " +
        "never be set in production."
    );

    return parsed;

}

const matchAbandonment = new MatchAbandonmentService({
    poolGames,

    // A backstop behind the shot clock - see SWEEP_TURN_BACKSTOP_MS.
    turnTimeoutMs: SWEEP_TURN_BACKSTOP_MS,
    firstTurnTimeoutMs: SWEEP_FIRST_TURN_BACKSTOP_MS,

    // The durable half of the SAME disconnect-grace contract. See
    // disconnectGraceOverrideMs above for why both services get
    // this and why bootGraceMs does not.
    graceMs: disconnectGraceOverrideMs,

    // ---- DURABLE ONE-SIDED FORFEIT ----
    //
    // The in-memory grace timer reaches settlePaidMatch, which
    // emits pool:gameOver and clears the live state. The durable
    // sweep calls MatchSettlementService directly, so before
    // 17.11g it did neither: after a restart the surviving player
    // was paid and never told.
    //
    // This is the same event and the same payload settlePaidMatch
    // sends - no new protocol, no reason field. Called only after
    // the settlement transaction has committed.
    onMatchSettled: (matchId, winnerId, outcome) => {

        // ---- A BRACKET MATCH MUST STILL ADVANCE ----
        //
        // settlePaidMatch - the path the LIVE grace timer takes -
        // has always branched here. This callback did not: it
        // ignored outcome.status and hardcoded "SETTLED".
        //
        // The consequence was a stranded tournament. A player
        // disconnects, the process restarts, and the DURABLE
        // sweep resolves the forfeit instead of the in-memory
        // timer. The match went FINISHED with a winner, and then
        // nothing: the loser was never ELIMINATED, the next node
        // was never created, and four entry fees stayed escrowed
        // behind a bracket that could not move.
        //
        // Every green suite reached settlement through
        // settlePaidMatch, so none of them could see it. The
        // durable sweep's own suite has no tournament coverage.
        //
        // This is the SAME call the live path makes, not a second
        // advancement mechanism. advanceTournament ->
        // recordMatchResult guards on the bracket node's resolved
        // flag under FOR UPDATE, so a duplicate sweep, a retry and
        // a restart all converge on one advancement.
        if (outcome.status === "TOURNAMENT_ADVANCE") {
            advanceTournament(matchId, outcome);
        }

        emitToMatch(matchId, "pool:gameOver", {
            matchId,
            winnerId,
            settled: true,

            // Reported, not assumed. A bracket match told the
            // client "SETTLED" would render the 1v1 money card
            // over a zero-pot match.
            status: outcome.status === "TOURNAMENT_ADVANCE"
                ? "TOURNAMENT_ADVANCE"
                : "SETTLED",

            totalPot: outcome.totalPot,
            winnerStake: outcome.winnerStake,
            loserStake: outcome.loserStake,

            // The credited payout and the fee, as on the live path.
            winnerPayout: outcome.winnerPayout,
            platformFee: outcome.platformFee,

            // Same committed progression the live path sends.
            // The durable sweep settles through the identical
            // MatchSettlementService transaction, so this is the
            // same object from the same write.
            progression: outcome.progression || null,

            // §6 winning card fields, as on the live path.
            // After a restart the recorder and the live game
            // are gone, so score / still degrade to nulls and
            // the card omits them - it never invents them.
            // The featured badge still rides: settlement
            // attached it to progression.winner after COMMIT.
            ...buildWinningCardFields({
                winnerId,
                seatedUserIds:
                    [...(poolGames.get(matchId)?.userIds || [])],
                game: poolGames.get(matchId) || null,
                recordedShots: shotRecorder.peek(matchId) || [],
                progression: outcome.progression || null
            }),

            ...challengeOnCard(outcome)
        });

        // Same cleanup semantics as settlePaidMatch: the live
        // state goes only once the money is safe. Without this
        // the durable path left a FINISHED match sitting in
        // poolGames forever.
        poolGames.delete(matchId);
        paidGameSessions.delete(matchId);
        forgetMatchTurnStamps(matchId);

    },

    // Told AFTER the refund has committed. A void ends the match
    // with no winner, so the normal pool:gameOver protocol does
    // not describe it - the room gets a dedicated terminal event
    // and the live state is dropped.
    onMatchVoided: (matchId) => {

        emitToMatch(matchId, "pool:matchVoided", {
            matchId,
            reason: "BOTH_PLAYERS_ABANDONED"
        });

        // Deliberately nothing else in the payload. No balance,
        // no escrow id, no amounts, no token - a returning
        // client reads its own wallet through the authenticated
        // GET /api/wallet/me, exactly as it does after a normal
        // settlement.
        poolGames.delete(matchId);
        paidGameSessions.delete(matchId);
        forgetMatchTurnStamps(matchId);

        // Step 349: each seated player privately gets their
        // OWN returned entry / balance (user:<id> room only,
        // never this room, never watchers). Both-abandoned
        // players are usually offline and miss it - the
        // reconnect path in reportTerminalOutcome re-sends
        // the same detail to that player's own socket.
        sendPrivateVoidDetails(matchId);

    },

    // ---- TOURNAMENT CANCELLATION (P1F-81 + Wave 19) ----
    //
    // Called by MatchAbandonmentService only AFTER the
    // TournamentService cancellation (double abandonment, or a
    // crash-stranded bracket match) has COMMITTED -
    // never for a refusal or a repeat. Everything here is
    // notification and in-memory cleanup; the money and every
    // status are already durable, so nothing below can undo or
    // misreport them. Each step is isolated so one failure cannot
    // stop the others, and the service wraps the whole call too.
    //
    // Identity only, like every other tournament event: ids and a
    // reason. No balance, no refund amount, no escrow - a client
    // reads its own wallet through GET /api/wallet/me.
    onTournamentCancelled: (result) => {

        const tournamentId = result && result.tournamentId;

        if (!tournamentId) {
            return;
        }

        const cancelledMatchIds = Array.isArray(result.cancelledMatchIds)
            ? result.cancelledMatchIds.map(String)
            : [];

        const payload = {
            tournamentId,
            // Which trigger cancelled it, from the committed
            // result; the double-abandonment value is the default
            // so older results keep the exact payload they had.
            reason: result.cancellationReason ||
                "BOTH_PLAYERS_ABANDONED",
            cancelledMatchIds
        };

        // ---- every entrant, and the tournament room ----
        //
        // The room reaches every subscribed socket. An entrant who
        // is online but not subscribed is reached on their current
        // socket. Chaining .to() makes ONE broadcast, so a socket in
        // both targets still receives the event exactly once.
        try {

            let target = io.to(tournamentRoom(tournamentId));

            for (const userId of result.entrantIds || []) {

                const socketId = onlinePlayers[String(userId)];

                if (socketId) {
                    target = target.to(socketId);
                }

            }

            target.emit("tournament:cancelled", payload);

        } catch (error) {

            console.error(
                "[tournament] cancellation notice failed for " +
                `${tournamentId}: ${error.message}`
            );

        }

        // ---- every cancelled match room, then its live state ----
        //
        // Same shape as onMatchVoided: a dedicated terminal event,
        // then the in-memory state goes. A grace timer still armed
        // for one of these matches finds no game and declines.
        for (const matchId of cancelledMatchIds) {

            try {

                emitToMatch(matchId, "pool:matchCancelled", {
                    matchId,
                    tournamentId,
                    reason: "TOURNAMENT_CANCELLED"
                });

            } catch (error) {

                console.error(
                    "[tournament] match cancellation notice failed " +
                    `for match=${matchId}: ${error.message}`
                );

            }

            poolGames.delete(matchId);
            paidGameSessions.delete(matchId);
            forgetMatchTurnStamps(matchId);

        }

        console.log(
            `[tournament] ${tournamentId} cancelled - ` +
            `${payload.reason}. ` +
            `matches=${cancelledMatchIds.length} ` +
            `refunded=${result.refundedPlayers}`
        );

    }
});

// ============================================================
// SOCKET AUTHENTICATION
// ============================================================
//
// Runs before any connection is established. A socket that gets
// past this has a verified userId pinned to socket.data, and that
// is the ONLY user identity the money-path handlers may use.
//
// Previously matchmaking:join and paidMatch:ready read userId out
// of the event payload, which meant any connected client could
// emit another player's UUID and lock that player's wallet funds
// into a match. Never reintroduce a client-supplied user id on
// these paths.

io.use((socket, next) => {

    const token =
        socket.handshake.auth?.token ||
        socket.handshake.headers?.authorization
            ?.replace(/^Bearer /, "");

    if (!token) {

        console.warn(
            "Socket handshake rejected: no token sent.",
            "Client must call connect(accessToken)."
        );

        return next(
            new Error("Authentication required.")
        );

    }

    try {

        const payload =
            AuthService.verifyAccessToken(token);

        socket.data.userId = payload.sub;
        socket.data.username = payload.username;

        return next();

    } catch (error) {

        const expired =
            error.name === "TokenExpiredError";

        console.warn(
            "Socket handshake rejected:",
            expired
                ? "token expired"
                : `invalid token (${error.message})`
        );

        return next(
            new Error(
                expired
                    ? "TOKEN_EXPIRED"
                    : "Invalid authentication token."
            )
        );

    }

});

// ============================================================
// TERMINAL OUTCOME FOR A MATCH THAT IS NO LONGER LIVE
// ============================================================
//
// Answers a sync request for a match this process is not running.
// Only a participant gets an answer, and the answer contains only
// what the client needs to stop waiting: the match id and why it
// ended. No balances, no escrow ids, no opponent detail.
async function reportTerminalOutcome(socket, matchId) {

    if (!matchId) {
        return;
    }

    try {

        const result = await pgPool.query(
            `
            SELECT m.status, m.winner_id
            FROM matches m
            JOIN match_players mp
              ON mp.match_id = m.id AND mp.user_id = $2
            WHERE m.id = $1
            `,
            [matchId, socket.data.userId]
        );

        if (result.rows.length === 0) {

            // Not a participant, or no such match. Same silence
            // either way - a non-participant must not be able to
            // tell those apart.
            return;

        }

        const { status, winner_id: winnerId } = result.rows[0];

        // CANCELLED with no winner is a void. CANCELLED with a
        // winner cannot happen, and FINISHED always has one.
        if (status === "CANCELLED" && winnerId === null) {

            socket.emit("pool:matchVoided", {
                matchId,
                reason: "BOTH_PLAYERS_ABANDONED"
            });

            // Step 349: this socket's player is a verified
            // participant (the JOIN above), so their OWN
            // returned entry / balance may follow on this
            // socket only - never the room, never a watcher.
            // Best-effort: a failed read leaves the card
            // without figure rows, exactly as before.
            try {

                const detail = await readVoidDetail(
                    pgPool, matchId, socket.data.userId);

                if (detail) {
                    socket.emit(VOID_DETAIL_EVENT, detail);
                }

            } catch (error) {

                console.error(
                    "[void] private detail failed for " +
                    `match=${matchId}: ${error.message}`);

            }

            return;

        }

        if (status === "FINISHED") {

            // §6 winning-card fields from the durable shot
            // record (Wave 4): a winner who reconnects after
            // the finish still gets score + best-shot still,
            // and the winner's slot-1 featured badge (no
            // progression rides this payload, so it is read
            // here). Best-effort - a missing record (or a
            // failed read) emits the payload exactly as
            // before.
            let winningCardFields = {
                score: null,
                opponentScore: null,
                bestShotImageUrl: null,
                featuredBadge: null
            };

            try {

                const record = await pgPool.query(
                    `
                    SELECT
                        (SELECT r.shots FROM match_shot_records r
                          WHERE r.match_id = $1) AS shots,
                        (SELECT ARRAY_AGG(mp.user_id)
                           FROM match_players mp
                          WHERE mp.match_id = $1) AS seated
                    `,
                    [matchId]
                );

                let shots = record.rows[0]?.shots;
                if (typeof shots === "string") {
                    shots = JSON.parse(shots);
                }

                winningCardFields = buildWinningCardFields({
                    winnerId,
                    seatedUserIds: record.rows[0]?.seated || [],
                    recordedShots:
                        Array.isArray(shots) ? shots : [],
                    featuredBadge: await winnerFeaturedBadge(
                        winnerId, null)
                });

            } catch (error) {

                console.error(
                    "[socket] winning-card fields skipped for " +
                    `match=${matchId}: ${error.message}`
                );

            }

            // Already-known protocol. The client's existing
            // game-over handler takes it from here.
            socket.emit("pool:gameOver", {
                matchId,
                winnerId,
                settled: true,
                status: "SETTLED",
                ...winningCardFields
            });

        }

    } catch (error) {

        console.error(
            "[socket] terminal outcome lookup failed for " +
            `match=${matchId}: ${error.message}`
        );

    }

}

// ============================================================
// RESTART BOARD RESTORE (Wave 18, 2026-12-16)
// ============================================================
//
// Server-restart board recovery, part (b): restore ON
// CONNECT only. Wave 17 persisted a board snapshot at every
// mutation; this is the one production reader. It is reached
// only from rehydratePlayingMatch below, when a seated player
// reconnects to a PLAYING match this process does not hold -
// the state a restart leaves behind.
//
// ---- DELIBERATE NON-GOAL: NO BOOT SCAN ----
// Nothing here runs at startup. Restoring every PLAYING match
// at boot would arm shot clocks and disconnect-grace timers
// for absent players and could move money (grace expiry,
// idle forfeit) with nobody present to play. A match nobody
// reconnects to stays exactly where the durable sweep arms
// already put it: abandoned (left_at stale -> forfeit),
// stranded (no left_at, activity stale -> void + refund),
// or idle. Restore changes none of that policy; it only
// gives a returning player their board back before those
// arms' windows close, and refreshes the timestamps those
// arms read so a just-restored match is not instantly
// discoverable by them.
//
// ---- FAIL-CLOSED, ALWAYS ----
// No snapshot, a snapshot this build refuses, a snapshot for
// other seats, a gameOver snapshot on a PLAYING row (an
// interrupted settlement - restoring it would resurrect a
// decided game; settling it from here would invent a money
// path), a match no longer PLAYING: every one returns
// { ok: false, reason } having inserted nothing and moved no
// money. The caller then behaves exactly as it did before
// Wave 18 - log, no emit, lobby. This helper never throws.
//
// ---- THE INTERLOCKS, AND WHY EACH IS LOAD-BEARING ----
// (1) Lock order: presence advisory lock, then the matches
//     row FOR UPDATE, then the seats FOR UPDATE. That is the
//     order MatchAbandonmentService.reconcileMatch (advisory
//     -> settle/void -> matches -> seats) and
//     recordPlayerLeft (advisory -> seat) already take, so
//     restore serialises against them instead of deadlocking.
//     Settlement and void both re-check status under the
//     matches row lock (MatchSettlementService,
//     MatchVoidService), so holding it across the status
//     re-check, snapshot load, board rebuild and map
//     insertion means a concurrent settle/void either
//     committed first (status is no longer PLAYING here ->
//     refuse) or waits, then re-reads the refreshed
//     activity/left_at this transaction commits and refuses
//     on its own guard, cleaning the maps via its own path
//     if it ever does proceed.
// (2) matches.last_activity_at is bumped to NOW() in the
//     same transaction. Without it the stranded and idle
//     arms, reading pre-crash activity, could void/forfeit
//     a match that was just handed back to its players.
// (3) Presence is re-derived from onlinePlayers, never from
//     the snapshot's disconnected set (stale by design -
//     connect/disconnect are not snapshot hooks). A seat
//     with a live socket gets left_at cleared; an absent
//     seat gets left_at = NOW() - a FRESH grace window
//     measured from the restore, not from before the crash -
//     and, after COMMIT, a grace timer. The fresh left_at
//     also keeps the stranded arm disjoint (it requires no
//     left_at at all) while the abandoned arm measures from
//     the restore.
// (4) Single-flight per matchId: both players reconnecting
//     at once share one restore promise and one board.
//     Insertion additionally re-checks the maps are still
//     absent, so a paidMatch:ready that landed meanwhile is
//     never overwritten.
// (5) The session's currentTurn is the restored game's
//     currentUserId, not createPaidGameSession's seat-1
//     default; the turn stamps carry the row's started_at
//     and the restore instant, with a fresh, unstarted shot
//     clock - pool:syncState's noteTableReady starts it when
//     both tables report, and the table-ready wait fallback
//     arms the current turn if one never does, exactly as at
//     match start.
//
// Display enrichments (cue skin, partner label, featured
// badge) mirror the ready handler, best-effort, each behind
// a SAVEPOINT: they run on the transaction's client, where
// a failed cosmetic read would otherwise abort the whole
// restore. A failure degrades display only, never the board.

const restoreInFlight = new Map();

function restorePlayingMatchAfterRestart(matchId, returningUserId) {

    const existing = restoreInFlight.get(matchId);

    if (existing) {
        return existing;
    }

    const run = doRestorePlayingMatch(matchId, returningUserId)
        .catch((error) => {

            // doRestorePlayingMatch is written never to throw;
            // this is the belt to that braces, because the
            // caller is a fire-and-forget connection path.
            console.error(
                `[rehydrate] restore failed match=${matchId}: ` +
                `${error && error.message}`);

            return { ok: false, reason: "RESTORE_FAILED" };

        })
        .finally(() => {

            if (restoreInFlight.get(matchId) === run) {
                restoreInFlight.delete(matchId);
            }

        });

    restoreInFlight.set(matchId, run);

    return run;

}

async function enrichRestoredPlayers(client, match, players) {

    const matchId = match.id;

    const attempt = async (label, fn) => {

        await client.query("SAVEPOINT wave18_enrich");

        try {
            await fn();
            await client.query("RELEASE SAVEPOINT wave18_enrich");
        } catch (error) {

            await client.query(
                "ROLLBACK TO SAVEPOINT wave18_enrich")
                .catch(() => {});

            console.error(
                `[rehydrate] ${label} unavailable ` +
                `match=${matchId}: ${error.message}`);

        }

    };

    await attempt("challenge entry", async () => {

        match.seat_entry = await challengeSeatEntry(client, matchId);

    });

    await attempt("cues", async () => {

        const cues = await CueSkinService.equippedFor(
            client, players.map((p) => p.user_id));

        for (const p of players) {
            p.cue_skin = cues.get(p.user_id);
        }

    });

    await attempt("partner", async () => {

        const config = await getInfluencerConfig(client);

        for (const p of players) {
            p.partner_badge_label = config.badgeLabel || null;
        }

    });

    await attempt("badges", async () => {

        const featured = await BadgeService
            .featuredBadgeForUsers(
                client, players.map((p) => p.user_id));

        for (const p of players) {
            p.featured_badge = featured.get(p.user_id) || null;
        }

    });

}

async function doRestorePlayingMatch(matchId, returningUserId) {

    if (poolGames.has(matchId) &&
        paidGameSessions.has(matchId)) {
        return { ok: true, restored: false, reason: "ALREADY_LIVE" };
    }

    if (poolGames.has(matchId) || paidGameSessions.has(matchId)) {

        // Half a live match is the ready handler mid-start (or
        // a teardown mid-flight). Overwriting either half
        // could replace a board that is about to be played on;
        // refusing is the pre-Wave-18 behaviour.
        return { ok: false, reason: "ALREADY_LIVE_PARTIAL" };

    }

    // Fix this session's watcher delay from current config,
    // as the ready handler does. Own try/catch inside; never
    // blocks the restore.
    await refreshSpectateDelayConfig();

    const client = await pgPool.connect();

    let inserted = false;
    let committed = false;

    try {

        await client.query("BEGIN");

        // Lock order (1) above: advisory, matches, seats.
        await client.query(
            "SELECT pg_advisory_xact_lock(hashtext($1))",
            [matchPresenceLockKey(matchId)]);

        const matchResult = await client.query(
            `SELECT id, mode, entry_fee, status, venue_id,
                    started_at, last_activity_at
               FROM matches
              WHERE id = $1
              FOR UPDATE`,
            [matchId]);

        if (matchResult.rows.length === 0) {
            await client.query("ROLLBACK");
            return { ok: false, reason: "NOT_FOUND" };
        }

        const match = matchResult.rows[0];

        if (match.status !== "PLAYING") {
            await client.query("ROLLBACK");
            return {
                ok: false,
                reason: `NOT_PLAYING:${match.status}`
            };
        }

        // The getPlayers shape createPaidGameSession consumes,
        // read under the seat lock so presence cannot change
        // between this read and the left_at writes below.
        const playersResult = await client.query(
            `SELECT mp.*, u.username, u.avatar, u.rating,
                    u.account_type
               FROM match_players mp
               JOIN users u ON u.id = mp.user_id
              WHERE mp.match_id = $1
              ORDER BY mp.seat_number ASC
              FOR UPDATE OF mp`,
            [matchId]);

        const players = playersResult.rows;

        if (players.length !== 2 ||
            players[0].seat_number !== 1 ||
            players[1].seat_number !== 2 ||
            players[0].user_id === players[1].user_id ||
            !players.some((p) => p.user_id === returningUserId)) {
            await client.query("ROLLBACK");
            return { ok: false, reason: "BAD_SEATS" };
        }

        let snapshot = null;

        try {

            const snapshotResult = await client.query(
                `SELECT snapshot FROM match_board_snapshots
                  WHERE match_id = $1`,
                [matchId]);

            snapshot = snapshotResult.rows.length > 0
                ? snapshotResult.rows[0].snapshot
                : null;

        } catch (error) {

            // Pre-075: no table, no snapshot, no restore -
            // the designed degradation, same as save().
            if (error && error.code === "42P01") {
                await client.query("ROLLBACK");
                return { ok: false, reason: "NO_SNAPSHOT" };
            }

            throw error;

        }

        if (!snapshot) {
            await client.query("ROLLBACK");
            return { ok: false, reason: "NO_SNAPSHOT" };
        }

        const refusal = snapshotRefusal(snapshot);

        if (refusal) {
            await client.query("ROLLBACK");
            return { ok: false, reason: `SNAPSHOT_${refusal}` };
        }

        if (snapshot.matchId !== matchId) {
            await client.query("ROLLBACK");
            return { ok: false, reason: "SNAPSHOT_MATCH_MISMATCH" };
        }

        const orderedUserIds = players.map((p) => p.user_id);

        if (snapshot.userIds[0] !== orderedUserIds[0] ||
            snapshot.userIds[1] !== orderedUserIds[1]) {
            await client.query("ROLLBACK");
            return { ok: false, reason: "SNAPSHOT_SEAT_MISMATCH" };
        }

        // A decided board on a PLAYING row is an interrupted
        // settlement. Restoring it would resurrect a finished
        // game; settling it here would invent a money path
        // this helper must not have. Fail closed and leave
        // the row to the existing sweep/settlement policy.
        if (snapshot.rules.gameOver === true ||
            (snapshot.rules.winner !== null &&
             snapshot.rules.winner !== undefined)) {
            await client.query("ROLLBACK");
            return { ok: false, reason: "GAME_OVER_SNAPSHOT" };
        }

        let game;

        try {
            game = await restoreBoardSnapshot(snapshot);
        } catch (error) {
            await client.query("ROLLBACK");
            return {
                ok: false,
                reason: `RESTORE_REFUSED:${error.message}`
            };
        }

        await enrichRestoredPlayers(client, match, players);

        // Presence from live sockets only (interlock 3). Read
        // as late as possible: the other seat may have
        // connected while the board was rebuilding, and the
        // returning seat may have dropped again.
        const connectedUserIds = orderedUserIds.filter(
            (userId) => Boolean(onlinePlayers[userId]));
        const absentUserIds = orderedUserIds.filter(
            (userId) => !onlinePlayers[userId]);

        for (const userId of orderedUserIds) {
            if (onlinePlayers[userId]) {
                game.markConnected(userId);
            } else {
                game.markDisconnected(userId);
            }
        }

        // Interlocks (2) and (3): fresh activity and fresh
        // presence, committed with the restore or not at all.
        await client.query(
            `UPDATE matches
                SET last_activity_at = NOW()
              WHERE id = $1 AND status = 'PLAYING'`,
            [matchId]);

        for (const player of players) {

            await client.query(
                `UPDATE match_players
                    SET left_at =
                        CASE WHEN $3 THEN NULL ELSE NOW() END
                  WHERE match_id = $1 AND user_id = $2`,
                [
                    matchId,
                    player.user_id,
                    Boolean(onlinePlayers[player.user_id])
                ]);

        }

        // Interlock (4): never overwrite a live half that
        // landed while this transaction waited or rebuilt.
        if (poolGames.has(matchId) ||
            paidGameSessions.has(matchId)) {
            await client.query("ROLLBACK");
            return { ok: false, reason: "ALREADY_LIVE_PARTIAL" };
        }

        const session = createPaidGameSession(match, players);

        session.currentTurn = game.currentUserId;

        for (const player of session.players) {

            const socketId = onlinePlayers[player.userId];

            if (socketId) {
                player.socketId = socketId;
            }

        }

        poolGames.set(matchId, game);

        const restoredAt = Date.now();
        const startedAtMs = match.started_at
            ? new Date(match.started_at).getTime()
            : restoredAt;

        matchTurnStamps.set(matchId, {
            startedAt: Number.isFinite(startedAtMs)
                ? startedAtMs
                : restoredAt,
            lastActivityAt: restoredAt,
            clock: createShotClock(matchId, orderedUserIds)
        });

        inserted = true;

        await client.query("COMMIT");
        committed = true;

        // After COMMIT only: a grace timer must never fire
        // against a restore that rolled back. Presence is
        // re-checked - a seat that connected in the commit
        // window is at the table, and its pool:syncState
        // clears left_at and cancels grace in the usual way.
        for (const userId of absentUserIds) {

            if (onlinePlayers[userId]) {
                game.markConnected(userId);
                continue;
            }

            playerGrace.arm(matchId, userId);

        }

        // The restored board, recorded for a delayed watcher
        // joiner, as at match start. Best-effort inside.
        captureWatcherSnapshot(matchId);

        console.log(
            `[rehydrate] match=${matchId} restored from board ` +
            `snapshot (shotSequence=${game.shotSequence || 0}, ` +
            `connected=${connectedUserIds.length}/2) - ` +
            "no money moved");

        return { ok: true, restored: true, session };

    } catch (error) {

        try {
            await client.query("ROLLBACK");
        } catch {
            // Already committed or already rolled back; the
            // cleanup below is what matters.
        }

        if (inserted && !committed) {

            // The maps were populated but the transaction did
            // not commit: the durable record never agreed to
            // this restore, so the live state must not stand.
            poolGames.delete(matchId);
            paidGameSessions.delete(matchId);
            forgetMatchTurnStamps(matchId);

        }

        console.error(
            `[rehydrate] restore failed match=${matchId}: ` +
            `${error && error.message}`);

        return { ok: false, reason: "RESTORE_FAILED" };

    } finally {

        client.release();

    }

}

// ============================================================
// PLAYING SESSION REHYDRATION
// ============================================================
//
// The 17.11h-5 blocker: a browser reload during a PLAYING paid
// match dropped the player into the lobby with no way back, and
// PLAYING_DISCONNECT_GRACE_MS later they forfeited their stake to
// an opponent who did nothing.
//
// The server could already do every part of the recovery -
// pool:syncState cancels the forfeit clock, restores the seat,
// re-joins the broadcast room, returns the board and clears
// left_at. The single missing link was that a freshly loaded page
// does not know its own matchId.
//
// ---- WHY NO NEW PROTOCOL ----
// This re-emits paidGame:started, the event the client already
// receives when a match begins, with the identical payload built
// from the identical session object. main3d.js binds
// onPaidGameStarted at module scope, so the whole existing chain
// runs untouched:
//
//   paidGame:started -> startNetworkMatch() -> initializeNetwork
//   -> joinMatch() -> requestSync() -> pool:syncState -> board,
//   room, grace cancelled, left_at cleared -> MATCH view
//
// Not one line of client code changes, and no event name is
// invented.
//
// ---- WHAT THIS DELIBERATELY DOES NOT DO ----
// No money path is reachable from here. It does not join
// matchmaking, does not call paidMatch:ready, does not create a
// match, an escrow or a ledger row, and does not touch
// settlement. It emits one event describing a match the database
// says this user is already in.
//
// ---- IDENTITY ----
// The matchId is produced by the query below from
// socket.data.userId - the verified handshake - and is never read
// from anything the client sent. A client cannot ask to be
// recovered into someone else's match because it cannot ask at
// all.
//
// ---- SCOPE BOUNDARY, STATED HONESTLY ----
// A live session/board is used as-is. When this process does
// not hold the match - the state a SERVER restart leaves -
// Wave 18 first tries restorePlayingMatchAfterRestart above:
// rebuild session, board, stamps and clock from the Wave 17
// snapshot, under the match row lock, refreshing activity
// and presence so the sweep arms cannot instantly take the
// restored match. Only a successful restore (or an already
// live match) reaches the emits below. A refused restore -
// no snapshot, a snapshot for other seats, a gameOver
// snapshot, a match no longer PLAYING - emits nothing,
// exactly as before Wave 18: sending the client to a table
// that cannot be synced is worse than the lobby. There is
// no boot scan; restore happens only when a seated player
// actually reconnects.
//
// ---- THE CRASH CASE (CP59 -> CP63 -> Wave 18) ----
// After a NON-GRACEFUL stop no socket 'disconnect' runs, so
// left_at may never be written and poolGames restarts empty.
// CP63 gave that state a money policy (the stranded arm:
// no left_at + stale activity -> void + refund, disjoint
// from the abandoned arm's stale-left_at forfeit). Wave 18
// adds the play policy on top, without changing either arm:
// if a seated player reconnects while the match is still
// PLAYING and its snapshot is usable, the board comes back
// and the timestamps the arms read are refreshed in the
// restore transaction. If nobody reconnects, or the
// snapshot is absent/refused, nothing here moves money and
// the existing arms remain the whole policy.
// server/tests/StrandedMatchTest.js pins the arms;
// server/tests/RestartBoardRestoreTest.js pins the restore.
//
// ---- WHY THIS TAKES A TIMESTAMP ----
//
// This is fire-and-forget: the connection handler has nobody to
// await it, so the query below runs at an arbitrary later moment.
// Without a boundary it therefore answered the wrong question -
// "is this user playing NOW?" rather than "was this user ALREADY
// playing when they connected?".
//
// The difference is a real race. A socket connects while its
// match is still WAITING; both players ready; readyAndCheckMatch
// flips the match to PLAYING and the room broadcast delivers
// paidGame:started; and only THEN does this query resolve, finds
// the match PLAYING, and emits a SECOND paidGame:started direct
// to that socket. The opponent sees one event, the player who
// connected last sees two, both carrying the same matchId.
//
// It is asymmetric by construction: whichever player connects
// closest to the start is the one whose query lands inside the
// window. PlayingRehydrationTest S3 catches it during setup,
// before any reconnect exists to blame.
//
// connectedAt closes it. A match that started AFTER this socket
// connected was announced to it by the room broadcast, and is by
// definition not something to recover.
async function rehydratePlayingMatch(socket, connectedAt) {

    const userId = socket.data.userId;

    if (!userId) {
        return null;
    }

    try {

        // Scoped to the caller by join, not by a WHERE clause the
        // client can influence. status = 'PLAYING' is what makes
        // this a recovery rather than a match lookup: WAITING,
        // FINISHED and CANCELLED all return nothing.
        //
        // ---- started_at < $2 IS THE RACE GUARD ----
        //
        // readyAndCheckMatch writes started_at in the SAME
        // transaction that sets status = 'PLAYING', so it is
        // exactly the instant the match became recoverable. A row
        // whose started_at is not strictly before this socket's
        // connection began after it, and the ready-path broadcast
        // already delivered its paidGame:started.
        //
        // A PLAYING match with a NULL started_at is excluded by
        // this comparison. That is deliberate: it cannot be shown
        // to predate the connection, and re-announcing a match on
        // an unprovable ordering is the defect being fixed.
        // readyAndCheckMatch always stamps it, so no reachable
        // row is lost.
        const result = await pgPool.query(
            `
            SELECT m.id
            FROM matches m
            JOIN match_players mp
              ON mp.match_id = m.id AND mp.user_id = $1
            WHERE m.status = 'PLAYING'
            AND m.started_at < $2::timestamptz
            ORDER BY m.started_at DESC NULLS LAST
            LIMIT 1
            `,
            [userId, connectedAt]
        );

        if (result.rows.length === 0) {
            return null;
        }

        const matchId = result.rows[0].id;

        let session = paidGameSessions.get(matchId);

        if (!session || !poolGames.has(matchId)) {

            // The database says PLAYING but this process has no
            // board - it restarted (or the ready handler is
            // mid-start). Wave 18: try to rebuild from the
            // board snapshot before giving up. Identity is
            // still only socket.data.userId, via userId above;
            // the helper re-derives seats from the database
            // under lock and refuses anything it cannot prove.
            const restore =
                await restorePlayingMatchAfterRestart(
                    matchId, userId);

            session = paidGameSessions.get(matchId);

            if (!restore.ok || !session ||
                !poolGames.has(matchId)) {

                console.log(
                    `[rehydrate] match=${matchId} is PLAYING but ` +
                    "has no live session in this process and " +
                    `restore refused (${restore.reason}) - ` +
                    "not recovering."
                );

                return null;
            }

        }

        // Keep the session's socket reference current so anything
        // that addresses a player directly reaches the new
        // socket. Same field paidMatch:ready sets; no new state.
        for (const player of session.players) {
            if (player.userId === userId) {
                player.socketId = socket.id;
            }
        }

        // ---- LIVE-MATCH CARD FACTS (2026-12-13 decision #4) ----
        // The lobby shows this player's existing match with a
        // live 120s rejoin countdown (src/game3d/ui/
        // LiveMatchCard.js). The card needs the deadline the
        // grace timer will actually fire on - only this process
        // knows it - so it is sent here, direct to the returning
        // player's own socket and nobody else's, BEFORE the
        // paidGame:started below so a client that prefers the
        // lobby card can hold that event until REJOIN is tapped.
        // reconnectDeadline is null when no grace timer is armed
        // (this socket never dropped - a second tab): the match
        // is live but no clock is running against this player.
        // Nothing here is new information to this player: their
        // own match, the opponent name already on their HUD, and
        // their own deadline. No balance, no hidden point.
        const opponent = session.players.find(
            (player) => player.userId !== userId
        );
        const reconnectDeadline =
            playerGrace.deadlineFor(matchId, userId);

        socket.emit("match:liveMatch", {
            matchId,
            opponentUsername:
                opponent && typeof opponent.username === "string"
                    ? opponent.username
                    : null,
            reconnectDeadline:
                reconnectDeadline === null
                    ? null
                    : new Date(reconnectDeadline).toISOString(),
            reconnectWindowMs: playerGrace.graceMs,
            serverNow: Date.now()
        });

        // The identical payload paidMatch:ready emits, from the
        // identical session. Direct to this socket, not to the
        // room: the opponent is mid-game and must not be told a
        // match they are already playing has "started".
        socket.emit("paidGame:started", {
            matchId: session.matchId,
            roomCode: session.roomCode,
            mode: session.mode,
            entryFee: session.seatEntry,
            venue: session.venue,
            players: session.players,
            currentTurn: session.currentTurn,
            startedAt: session.startedAt
        });

        console.log(
            `[rehydrate] user=${userId} recovered into live ` +
            `match=${matchId}`
        );

        return matchId;

    } catch (error) {

        // Never fatal. A failed recovery leaves the player in the
        // lobby exactly as before this existed - the pre-17.11h-6
        // behaviour - and the grace timer still governs the
        // outcome. Throwing here would break ordinary connections.
        console.error(
            "[rehydrate] lookup failed for user=" +
            `${socket.data.userId}: ${error.message}`
        );

        return null;

    }

}

io.on("connection", (socket) => {

    // Identity comes from the verified handshake, so the
    // userId -> socket mapping no longer depends on the client
    // remembering to emit registerPlayer.
    onlinePlayers[socket.data.userId] = socket.id;

    // The player's own room (plan P5, 2026-12-13): one socket
    // per tab, all of them in it, so a notification stored for
    // this player (notificationNotifier) reaches every tab they
    // have open and nobody else's. Membership comes from the
    // verified handshake, never from anything the client sent.
    socket.join(userRoom(socket.data.userId));

    // Recover a live PLAYING match, if this user was ALREADY in
    // one at this moment.
    //
    // Deliberately not awaited: a connection handler has nobody
    // to await it, and every other listener below must be bound
    // synchronously before any client traffic arrives. The emit
    // lands on a socket that is already connected.
    //
    // Because it is not awaited, the boundary has to be taken
    // HERE - synchronously, before any client traffic can start a
    // match - rather than inside the query, where it would
    // already be too late to mean "when this socket connected".
    const connectedAt = new Date();

    rehydratePlayingMatch(socket, connectedAt);

    // Rejoin every tournament room this user belongs in, so a
    // player who reloads mid-bracket is listening again before
    // they have finished rendering. Membership is re-read from
    // the database, not restored from anything the client sent -
    // a reconnect is not a chance to claim a room.
    //
    // Not awaited, for the same reason as the line above: a
    // connection handler has nobody to await it, and every
    // listener below must be bound synchronously before client
    // traffic arrives.
    restoreTournamentSubscriptions(socket)
        .then((ids) => {

            if (ids.length === 0) {
                return;
            }

            console.log(
                `[tournament] resubscribed ${socket.data.userId}` +
                ` to ${ids.length} tournament room(s).`
            );

            // Tell the client which rooms it is now in, so it can
            // rebuild its own picture. IDS ONLY: the client is
            // expected to go and ask the server what its status,
            // bracket and match actually are. Shipping that state
            // in a reconnect payload would create a second,
            // unverified source for exactly the values that must
            // never come from anywhere but a fresh read.
            socket.emit("tournament:resubscribed", {
                tournamentIds: ids
            });

        })
        .catch((error) => {

            // A missed resubscription costs a live update, not
            // correctness: every screen refetches on entry.
            console.error(
                "[tournament] resubscribe failed for " +
                `${socket.data.userId}: ${error.message}`
            );

        });

    console.log(
        "[socket] connected:",
        socket.id,
        "user:",
        socket.data.username,
        `(${socket.data.userId})`
    );

    socket.on("disconnect", (reason) => {

        // A watcher who closes the page leaves the count too
        // (§9): by 'disconnect' the socket is out of its rooms,
        // so the room's next count no longer includes it.
        if (socket.data.watching) {
            clearWatchBoardTimer(socket);
            broadcastWatcherCount(socket.data.watching);
            socket.data.watching = null;
        }

        // Delegated to handleSocketDisconnect so the decision can
        // be tested against real PoolMatchState instances - this
        // file cannot be imported by a test, because it listens
        // on a port and starts the reaper at module scope.
        //
        // The ownership rule it enforces: only the user's CURRENT
        // socket may mark that user away. A stale duplicate tab
        // closing is now a complete no-op for gameplay
        // connectivity, where it previously marked a connected
        // player disconnected in every live match.
        //
        // Now also persists match_players.left_at for each live
        // PLAYING match, so the disconnect survives a restart.
        // Nothing reads that column yet - no timer, no forfeit -
        // it is durable state only.
        //
        // The handler is async but is NOT awaited: a socket
        // 'disconnect' listener has nobody to await it. All the
        // in-memory work happens synchronously before its first
        // await, so the ownership decision is already final by
        // the time this returns. Only the database write is
        // outstanding.
        // Counted BEFORE the call, so a shutdown that begins in
        // the same tick already sees this handler as outstanding.
        // Purely additive: nothing below reads it, and no branch,
        // value or ordering of the disconnect changes.
        inFlightPresenceWrites += 1;

        handleSocketDisconnect({
            onlinePlayers,
            poolGames,
            // Wave 5: a match-room broadcast from the
            // disconnect handler goes through emitToMatch,
            // so watchers hear pool:playerDisconnected on
            // the same delay as everything else.
            emit: (room, event, payload) => {
                if (typeof room === "string" &&
                    room.startsWith("match:")) {
                    emitToMatch(room.slice(6), event, payload);
                } else {
                    io.to(room).emit(event, payload);
                }
            },
            userId: socket.data.userId,
            socketId: socket.id,
            persistLeft: recordPlayerLeft
        })
            .then((outcome) => {

                // Arm the grace clock for every match this
                // player was actually marked away in. Driven by
                // the handler's own result, so the 17.11a
                // ownership rule governs it too: a stale
                // duplicate socket marks nothing, therefore arms
                // nothing.
                //
                // arm() takes ONLY (matchId, userId). There is no
                // parameter through which a winner, a duration or
                // a callback could be supplied.
                for (const matchId of outcome.markedDisconnected) {
                    playerGrace.arm(matchId, socket.data.userId);
                    // Tell the seated opponent the exact deadline
                    // this timer will fire on, so their reconnect
                    // card counts down to the real moment instead
                    // of guessing a window. Watchers never hear
                    // it (not in WATCHER_EVENTS).
                    const deadline = playerGrace.deadlineFor(
                        matchId, socket.data.userId);
                    if (deadline !== null) {
                        emitToMatch(matchId,
                            "pool:playerReconnectDeadline", {
                                matchId,
                                playerId: socket.data.userId,
                                reconnectDeadline:
                                    new Date(deadline).toISOString(),
                                reconnectWindowMs: playerGrace.graceMs,
                                serverNow: Date.now()
                            });
                    }
                }

                // And any search they left running is released
                // if they do not come back (2026-12-07). Same
                // ownership rule: only the CURRENT socket's close.
                if (outcome.isCurrentSocket) {
                    armQueueRelease(socket.data.userId);
                }

                console.log(
                    "[socket] disconnected:",
                    socket.id,
                    "reason:",
                    reason,
                    outcome.isCurrentSocket
                        ? "(current socket; marked away in " +
                          `${outcome.emitted} match(es), ` +
                          `${outcome.persisted.length} persisted, ` +
                          `${playerGrace.size} grace timer(s) live)`
                        : "(stale duplicate socket - user still " +
                          "online, no gameplay change)"
                );

            })
            .catch((error) => {

                console.error(
                    "[socket] disconnect handling failed for " +
                    `${socket.id}: ${error.message}`
                );

            })

            // AFTER the catch, so it runs on both outcomes. A
            // presence write that fails must release the shutdown
            // barrier exactly as one that succeeds - the error is
            // already logged (by handleDisconnect for the write
            // itself, and by the catch above for anything else),
            // and a shutdown that waits forever for a write that
            // already failed would be a worse bug than the one
            // this barrier fixes.
            .finally(() => {

                inFlightPresenceWrites -= 1;

            });

    });

    // =========================================================
    // REAL DATABASE-BACKED MATCHMAKING
    // =========================================================
    // The ONLY matchmaking path. Until 19.5 there was a second,
    // legacy in-memory queue ("findMatch") pairing sockets with no
    // money involved; it and the whole room subsystem it fed have
    // been removed. This path writes a real `matches` row and locks
    // real escrow, so entryFee is in smallest units
    // (1 USDT = 1,000,000).

    socket.on(
        "matchmaking:join",
        async (data) => {

            try {

                const {
                    mode,
                    entryFee
                } = data || {};

                // Verified handshake identity only. Any userId in
                // `data` is ignored by design - trusting it would
                // let a client stake someone else's wallet.
                const userId = socket.data.userId;

                // ---- CP222: THE SOCKET IS NOT A BYPASS ----
                //
                // Matchmaking reserves a stake, so it is a
                // real-money action and calls the SAME evaluator
                // the two HTTP money routes call. A socket path
                // that skipped it would be the obvious way around
                // the boundary, and a reconnect would be the
                // second - so the check runs on every join rather
                // than being cached on the connection.
                //
                // Identity is the verified handshake's, exactly as
                // it already was two lines above.
                //
                // ---- 0-FEE PRACTICE IS NOT REAL MONEY ----
                // entryFee 0 is the practice queue: no stake, no
                // wallet lock, no escrow, bot-filled (join1v1's
                // own exception). Running the real-money gate
                // before the fee check blocked free practice
                // whenever no compliance policy was configured -
                // a money boundary refusing a path that moves
                // no money. Only a non-zero fee is evaluated;
                // the strict !== 0 means a string "0" or any
                // other shape still faces the gate and then the
                // allowlist below, never the practice queue.
                if (entryFee !== 0) {

                    const eligibility =
                        await requireRealMoneyEligibility(
                            userId, MONEY_ACTION.MATCH_ENTRY);

                    if (!eligibility.allowed) {

                        socket.emit("matchmaking:error", {
                            error: "COMPLIANCE_NOT_AVAILABLE",
                            reasons: eligibility.reasons
                        });

                        return;

                    }

                }

                if (mode !== "1V1") {

                    socket.emit(
                        "matchmaking:error",
                        {
                            message:
                                "Only 1V1 matchmaking is currently enabled."
                        }
                    );

                    return;
                }

                // Early reply only - the authoritative gate is
                // MatchmakingService.join1v1(), which re-checks
                // with the same shared allowlist. This exists so
                // a bad request gets a clean error without
                // entering matchmaking, NOT as the security
                // boundary. 0 is the practice queue (bot-filled,
                // no stake): the same one exception join1v1
                // makes, so the two gates cannot disagree.
                if (entryFee !== 0 && !isAllowedEntryFee(entryFee)) {

                    socket.emit(
                        "matchmaking:error",
                        {
                            message: "Invalid entry fee.",
                            allowed: allowedEntryFeeList()
                        }
                    );

                    return;
                }

                // Only seated opposite someone who is connected
                // (2026-12-07): see join1v1's onlineUserIds.
                const result =
                    await MatchmakingService.join1v1(
                        userId,
                        entryFee,
                        { onlineUserIds: Object.keys(onlinePlayers) }
                    );

                const roomCode =
                    `match:${result.match.id}`;

                socket.join(roomCode);

                // ---- NO ESCROW ID ----
                //
                // This used to include `escrow: result.escrow`,
                // the whole escrow row - primary key included.
                // POST /api/wallet/test-refund takes an escrowId
                // and (before this phase) refunded it with no
                // ownership check, so the server was handing
                // every joining player the exact handle needed to
                // pull their stake back out mid-match and strand
                // their opponent's.
                //
                // That endpoint is now ownership-checked, status-
                // checked and 404 in production, but the id still
                // has no business crossing the wire: nothing in
                // the client ever read it. Verified by grep -
                // NetworkManager logs the payload and forwards it
                // to onMatchmakingJoined, whose only subscriber
                // (BallDemoScene) also just logs it. A future
                // lobby that wants to show the locked amount can
                // read match.entry_fee, which is already here.
                socket.emit(
                    "matchmaking:joined",
                    {
                        success: true,
                        action: result.action,
                        match: result.match,
                        player: result.player
                        // Practice queue only. Co-founder decision 9
                        // (13 Dec 2026): no AI disclosure is sent to
                        // the client.
                    }
                );

                // Once both seats are filled the room is told who is
                // in them (2026-12-07), so the searching screen can
                // say YOU VS <name> instead of OPPONENT. The same
                // usernames the table already shows, from the same
                // MatchService.getPlayers; nothing about money. A
                // failed lookup leaves the list off, never the event.
                let seated = null;

                if (result.action === "JOINED") {
                    try {
                        const rows = await MatchService
                            .getPlayers(result.match.id);
                        seated = rows.map((p) => ({
                            userId: p.user_id,
                            username: p.username,
                            // Public already (the leaderboard);
                            // shown on the OPPONENT FOUND card.
                            rating: Number.isInteger(p.rating)
                                ? p.rating
                                : null,
                            // Step421B1: LEVEL chip + avatar
                            // art on the Vs card (public, as
                            // on the leaderboard/profile).
                            level: Number.isInteger(p.level)
                                ? p.level : null,
                            avatar: typeof p.avatar === "string"
                                ? p.avatar : null
                        }));
                        // Real head-to-head for the Vs games
                        // line; failure omits it, never fakes.
                        if (rows.length === 2) {
                            const h2h = await MatchService
                                .headToHead(rows[0].user_id,
                                    rows[1].user_id)
                                .catch(() => null);
                            if (h2h && h2h.played > 0) {
                                seated[0].games = {
                                    played: h2h.played,
                                    myWins: h2h.winsA,
                                    theirWins: h2h.winsB
                                };
                                seated[1].games = {
                                    played: h2h.played,
                                    myWins: h2h.winsB,
                                    theirWins: h2h.winsA
                                };
                            }
                        }
                    } catch (error) {
                        console.error(
                            "[matchmaking] seat names unavailable " +
                            `match=${result.match.id}: ${error.message}`
                        );
                    }
                }

                io.to(roomCode).emit(
                    "matchmaking:update",
                    {
                        matchId: result.match.id,
                        action: result.action,
                        ...(seated ? { players: seated } : {})
                    }
                );

                console.log(
                    "Matchmaking:",
                    userId,
                    "→",
                    result.match.id
                );

            } catch (error) {

                // ---- CP165: THE DETAIL STAYS HERE ----
                //
                // Unchanged: the operator still gets the whole
                // error object, stack included.
                console.error(
                    "Matchmaking error:",
                    error
                );

                // ---- CP165: THE SOCKET GETS A CODE ----
                //
                // This emitted `{ message: error.message }`. Every
                // throw that reaches this block went with it:
                // MatchService's domain errors, and any pg failure
                // raised inside the same transaction - constraint
                // names, relation names, connection detail.
                //
                // The pattern to copy was ninety lines below, in
                // the cancel handler: log the error, emit a fixed
                // code. That one has always been right; these two
                // were the outliers.
                //
                // SERVER_ERROR for everything UNPLANNED. Three
                // join refusals are expected outcomes the player
                // can act on, and flattening them told a player
                // with auto-matching off (or no balance) that
                // "something went wrong, try again" forever:
                //
                //   AUTO_MATCH_OFF       toggle is off
                //   INSUFFICIENT_BALANCE stake exceeds balance
                //   BOT_FILL_ONLY        partner paid queue
                //
                // They travel as a stable `error.code` set at
                // the throw site (MatchmakingService /
                // MatchService) and are passed through ONLY via
                // this allowlist - never the message, so CP165's
                // no-detail rule is unchanged. Any other code
                // (a pg error's, say) still becomes SERVER_ERROR.
                //
                // `reason` is the field the client already reads
                // for this event (see the cancel emit below, and
                // AppShell.searchFailureKey). `code` carries the
                // same value under the canonical name so a future
                // client can move to one field; they are assigned
                // from one constant and cannot disagree.
                const joinRefusalCodes = [
                    "AUTO_MATCH_OFF",
                    "INSUFFICIENT_BALANCE",
                    "BOT_FILL_ONLY"
                ];
                const refusalCode = error &&
                    joinRefusalCodes.includes(error.code)
                    ? error.code
                    : "SERVER_ERROR";
                socket.emit(
                    "matchmaking:error",
                    {
                        code: refusalCode,
                        reason: refusalCode
                    }
                );

            }

        }
    );

    // =========================================================
    // HOUSE COMPUTER FALLBACK - paid 1v1, disclosed, automatic
    // =========================================================
    //
    // No client event seats a house bot. The fallback sweeper
    // (sweepHouseBotAutoSeats) seats a funded, clearly labelled
    // "House Computer" automatically after 10 seconds with no
    // human opponent, through the same joinPaidMatch escrow path
    // a human uses, then emits the normal matchmaking:update
    // JOINED with houseBot: true so the waiting player's ready
    // handshake starts the game.

    // =========================================================
    // BOT MATCH RESULT (2026-12-13)
    // =========================================================
    //
    // The local bot game ended on the human's client, which
    // reports its winner. Identity is socket.data.userId from
    // the verified handshake — data.userId is never read, so a
    // client cannot finish someone else's match.
    //
    // This closes a PRACTICE bot match only (finishBotMatch
    // refuses anything with an escrow, anything not PLAYING,
    // and any reporter who is not the human seat). It moves no
    // money: the winner here is a record and an audit entry, not
    // a payout. A forged report can only lie about a free
    // practice game the reporter played — the same trust a
    // local PracticeMatch already runs on.
    //
    // Idempotent: a retried report for a finished match answers
    // alreadyFinished instead of failing.
    socket.on("botMatch:result", async (data) => {

        const matchId = (data || {}).matchId;
        const winnerUserId = (data || {}).winnerUserId;

        if (typeof matchId !== "string" ||
            typeof winnerUserId !== "string") {
            return;
        }

        try {

            const result = await finishBotMatch(pgPool, {
                matchId,
                winnerUserId,
                reporterUserId: socket.data.userId
            });

            if (!result.ok) {

                console.warn(
                    `[bot-match] result refused match=${matchId} ` +
                    `user=${socket.data.userId}: ${result.reason}`
                );

                return;

            }

            socket.emit("botMatch:finished", {
                matchId,
                winnerUserId: result.winnerUserId,
                result: result.result,
                alreadyFinished: result.alreadyFinished === true
            });

        } catch (error) {

            console.error(
                `[bot-match] result FAILED match=${matchId}: ` +
                error.message
            );

        }

    });

    // =========================================================
    // BOT MATCH ACTIVITY HEARTBEAT (Step 175, 2026-12-18)
    // =========================================================
    //
    // The local bot game heartbeats once a minute while it is
    // live, so matches.last_activity_at measures idleness and
    // the stale PLAYING cleanup on the bot-fill timer can never
    // cancel a game still being played past the stale window.
    // Identity is socket.data.userId from the verified
    // handshake - data.userId is never read. The touch itself
    // is one conditional UPDATE in touchBotMatchActivity: it
    // advances activity only for the verified human seat of a
    // 0-fee, escrow-free bot match, at most once a minute, and
    // identifies the match from the database alone, so it
    // keeps working after a restart lost the registry.
    // Fire-and-forget: no reply is owed, and a refusal (wrong
    // seat, human match, throttled) is indistinguishable from
    // success on the wire by design.
    socket.on("botMatch:activity", async (data) => {

        const matchId = (data || {}).matchId;

        if (typeof matchId !== "string") {
            return;
        }

        try {

            await touchBotMatchActivity(pgPool, {
                matchId,
                reporterUserId: socket.data.userId
            });

        } catch (error) {

            console.error(
                `[bot-match] activity FAILED match=${matchId}: ` +
                error.message
            );

        }

    });

    // =========================================================
    // CANCEL MATCHMAKING
    // =========================================================
    //
    // Lets a player leave a WAITING match and get their stake
    // back. Identity is socket.data.userId from the verified
    // handshake - data.userId is never read, so a client cannot
    // cancel someone else's match by naming them.
    //
    // Only controlled reasons reach the client. A PostgreSQL
    // error is logged server-side and reported as a generic
    // failure: it can carry table names, constraint names and
    // row detail.

    socket.on("matchmaking:cancel", async (data) => {

        const matchId = (data || {}).matchId;

        try {

            const result =
                await MatchmakingService.cancelWaitingMatch(
                    matchId,
                    socket.data.userId
                );

            if (!result.ok) {

                socket.emit("matchmaking:error", {
                    matchId,
                    reason: result.reason
                });

                return;

            }

            socket.emit("matchmaking:cancelled", {
                matchId: result.matchId,
                refundedCount: result.refundedCount,
                refundedAmount: result.refundedAmount,
                alreadyCancelled:
                    result.alreadyCancelled === true
            });

            // The opponent, if there was one, needs to know the
            // match is gone and their stake is back.
            for (const playerId of result.players || []) {

                if (playerId === socket.data.userId) {
                    continue;
                }

                const otherSocketId = onlinePlayers[playerId];

                if (otherSocketId) {

                    io.to(otherSocketId).emit(
                        "matchmaking:cancelled",
                        {
                            matchId: result.matchId,
                            cancelledBy: socket.data.userId,
                            refundedCount: result.refundedCount
                        }
                    );

                }

            }

        } catch (error) {

            console.error(
                `[matchmaking] cancel error match=${matchId} ` +
                `user=${socket.data.userId}: ${error.message}`
            );

            socket.emit("matchmaking:error", {
                matchId,
                reason: "CANCEL_FAILED"
            });

        }

    });

    // =========================================================
    // RESUME A SEARCH AFTER A RECONNECT (2026-12-07)
    // =========================================================
    //
    // socket.io gives a reconnecting client a NEW socket, and a
    // new socket is in no rooms. A player whose phone dropped off
    // while searching therefore missed everything broadcast to the
    // match room afterwards (the opponent joining, the match
    // starting) and sat on the searching screen with nothing
    // coming. Since the queue release above, a search whose player
    // stays away past QUEUE_DISCONNECT_GRACE_MS is also cancelled
    // and refunded while nobody is listening.
    //
    // The client sends this once per reconnect while it is
    // searching, naming the match the server gave it. The answer
    // is the server's own record, scoped to the caller by the join
    // on match_players, so it reveals nothing about a match the
    // caller is not seated in:
    //
    //   WAITING               back in the room, and told whether
    //                         the match is full (so it can ready)
    //   PLAYING               the same paidGame:started a mid-match
    //                         reconnect gets; the table's
    //                         pool:syncState then rejoins the room
    //   CANCELLED, unstarted  the search ended and was refunded
    //   FINISHED, or voided   the existing terminal report
    //   not the caller's      the search is over, nothing more
    //
    // Nothing here moves money or changes a match.

    socket.on("matchmaking:resume", async (data) => {

        const matchId = (data || {}).matchId;
        const userId = socket.data.userId;

        if (typeof matchId !== "string" ||
            !RESUME_MATCH_ID_RE.test(matchId)) {
            return;
        }

        try {

            const result = await pgPool.query(
                `
                SELECT m.status,
                       m.started_at,
                       m.tournament_id,
                       (SELECT COUNT(*)::int
                          FROM match_players p
                         WHERE p.match_id = m.id) AS seats
                FROM matches m
                JOIN match_players mp
                  ON mp.match_id = m.id AND mp.user_id = $2
                WHERE m.id = $1
                `,
                [matchId, userId]
            );

            if (result.rows.length === 0) {
                socket.emit("matchmaking:cancelled", {
                    matchId,
                    reason: "GONE"
                });
                return;
            }

            const row = result.rows[0];

            // Bracket matches are seated by the tournament, not by
            // a search, and have their own resubscribe path.
            if (row.tournament_id) {
                return;
            }

            if (row.status === "WAITING") {
                socket.join(`match:${matchId}`);
                socket.emit("matchmaking:resumed", {
                    matchId,
                    full: row.seats >= 2
                });
                return;
            }

            if (row.status === "CANCELLED" && row.started_at === null) {
                socket.emit("matchmaking:cancelled", {
                    matchId,
                    reason: "RELEASED"
                });
                return;
            }

            if (row.status === "PLAYING") {

                const session = paidGameSessions.get(matchId);

                if (!session || !poolGames.has(matchId)) {

                    // A bot match has no session and no poolGames
                    // entry: its game is local. If the fill landed
                    // while this socket was away, replay it so the
                    // searching screen can start the game instead
                    // of waiting on a match that already began.
                    const replay = await replayBotFillForResume(
                        pgPool, matchId, userId);

                    if (replay) {
                        socket.join(`match:${matchId}`);
                        socket.emit("matchmaking:update", {
                            matchId,
                            action: "BOT_FILLED",
                            bot: replay.bot,
                            botUserId: replay.botUserId,
                            players: replay.players
                        });
                    }

                    return;

                }

                for (const player of session.players) {
                    if (player.userId === userId) {
                        player.socketId = socket.id;
                    }
                }

                socket.emit("paidGame:started", {
                    matchId: session.matchId,
                    roomCode: session.roomCode,
                    mode: session.mode,
                    entryFee: session.seatEntry,
                    venue: session.venue,
                    players: session.players,
                    currentTurn: session.currentTurn,
                    startedAt: session.startedAt
                });

                return;

            }

            await reportTerminalOutcome(socket, matchId);

        } catch (error) {

            console.error(
                `[matchmaking] resume failed match=${matchId} ` +
                `user=${userId}: ${error.message}`
            );

        }

    });

    // =========================================================
    // 8-BALL GAMEPLAY PROTOCOL
    // =========================================================
    //
    // The client submits INPUT only: direction, power, english.
    // It never submits a winner, a foul, a turn or a pot - those
    // are the server's to decide, using the same GameRules the
    // client renders with.
    //
    // Identity always comes from socket.data.userId (the verified
    // handshake), never from the payload.
    //
    // ---- ENGLISH IS VALIDATED, THEN AUTHORITATIVE ----
    //
    // englishX/englishY are read, validated, and then used - by
    // the broadcast both clients replay from AND by the server's
    // own simulation. One value, decided once.
    //
    // Everything downstream takes `check.english`, the canonical
    // pair validateShot() returned, rather than the raw payload
    // fields. Those are not the same thing: absent means
    // centre-ball, and that rule is applied inside the validator.
    // Reading `data.englishX` here again would re-derive it, and
    // the two could drift.
    //
    // The client never submits an angular velocity. A tip offset
    // is a POSITION on the ball; CueStrike owns the spin that
    // comes out of it, on the server exactly as in the browser.
    //
    // ---- CALLED POCKET: VALIDATED, THEN AUTHORITATIVE ----
    //
    // Read, validated, and then used - by the broadcast both
    // clients replay from AND by the server's own simulation.
    // One value, decided once, taken from `check` rather than
    // from `data`.
    //
    // The client names a POCKET, never an outcome. Where the 8
    // actually went is decided by the server's own physics, from
    // the sensor that fired; no client can assert it, and no
    // client is asked.

    socket.on("pool:shot", (data) => {

        // ---- THE RAW CALL IS NAMED RAW ----
        //
        // `rawCalledPocket`, not `calledPocket`. The canonical
        // value further down is destructured out of the validation
        // verdict under the plain name, and two `const` bindings of
        // the same name in one block is a SyntaxError - which is
        // exactly what shipped: this file did not parse from the
        // commit that introduced the called pocket until the one
        // that renamed this.
        //
        // The distinct name is not just there to break the tie. It
        // is the point of the boundary: everything below
        // validateShot must read the VERDICT, and a raw payload
        // field that no longer answers to `calledPocket` cannot be
        // used downstream by accident.
        const {
            matchId,
            direction,
            power,
            englishX,
            englishY,
            calledPocket: rawCalledPocket,
            clientShotId,

            // ---- CP216: THE CLIENT'S OWN ASSUMPTION ----
            //
            // What the client believed the authoritative shot
            // sequence was when it composed this shot. Optional,
            // and it can only ever cause a REFUSAL - validateShot
            // never admits anything on the strength of it. See the
            // STALE_TURN note there.
            clientShotSequence
        } = data || {};

        const game = getPoolGame(matchId);

        if (!game) {

            socket.emit("pool:shotRejected", {
                clientShotId,
                reason: "MATCH_NOT_PLAYING"
            });

            return;

        }

        // ---- THE SHOT CLOCK HAS A SAY ----
        //
        // Refused before anything else is judged when the match
        // clock has not started (the opponent's table is not up
        // yet - play begins when both players are at the table),
        // or while this turn's third timeout in a row is being
        // settled. See shotClockRefusal.
        const clockRefusal = shotClockRefusal(matchId);

        if (clockRefusal) {

            socket.emit("pool:shotRejected", {
                clientShotId,
                reason: clockRefusal
            });

            return;

        }

        // The ONE place the raw call is read: on its way in, to be
        // validated. Never after.
        const check = game.validateShot(socket.data.userId, {
            direction,
            power,
            englishX,
            englishY,
            calledPocket: rawCalledPocket,
            clientShotId,
            clientShotSequence
        });

        if (!check.accepted) {

            // ---- CP216: A RETRANSMIT IS ANSWERED, NOT SCOLDED ----
            //
            // A duplicate of the MOST RECENT shot is overwhelmingly
            // a client that reconnected and does not know what
            // happened to the shot it sent. Refusing it tells that
            // client nothing it can act on; replaying the
            // authoritative result tells it exactly what the server
            // already decided.
            //
            // ---- WHAT THIS IS NOT ----
            //
            // Nothing is simulated, no turn moves, no money is
            // touched and no broadcast goes out: this emits the
            // stored result to the ONE socket that asked, on the
            // same channel it would have arrived on the first time.
            // The shot was not accepted - `check.accepted` is false
            // and stays false - so every path below is still
            // skipped.
            //
            // Scoped to the requesting socket deliberately. Sending
            // it to the room would show the opponent a shot result
            // a second time for a shot that happened once.
            if (check.reason === SHOT_REJECT.DUPLICATE_SHOT) {

                const replay = game.replayResultFor(clientShotId);

                if (replay) {

                    socket.emit(
                        "pool:shotResult",
                        { matchId, ...replay, replayed: true }
                    );

                    return;

                }

            }

            socket.emit("pool:shotRejected", {
                clientShotId,
                reason: check.reason
            });

            return;

        }

        // ---- CANONICAL ONLY, FROM HERE DOWN ----
        //
        // Everything below reads the VERDICT, never `data`. The
        // two are not interchangeable: absent english means
        // centre-ball and an absent call means null, and those
        // rules are applied inside validateShot(). Reaching back
        // to the raw payload would re-derive them, and the two
        // derivations could drift.
        //
        // Destructured together so the pair is obviously one
        // decision rather than two lookups.
        const { english, calledPocket } = check;

        const accepted = game.beginShot({
            direction,
            power,
            englishX: english.x,
            englishY: english.y,
            calledPocket,
            clientShotId
        });

        // Both clients start the SAME shot from the same input,
        // immediately, so the stroke appears live on both sides.
        emitToMatch(matchId, 
            "pool:shotAccepted",
            { matchId, ...accepted }
        );

        // The server now simulates the shot itself and produces
        // the authoritative outcome. The client is never asked
        // what happened.
        //
        // setImmediate yields first: a full break is ~300ms of
        // synchronous Rapier stepping, and running it inline
        // would block the event loop for every other match.
        setImmediate(() => {

            // ---- THE BOARD, FOR A REJECTION THAT ARRIVES LATE ----
            //
            // A rejection raised BEFORE pool:shotAccepted needs no
            // board: nothing was told to move, so nothing is
            // wrong. Once the acceptance has gone out both clients
            // are already replaying a shot the server may never
            // have simulated, and the rejection alone cannot stop
            // them - the local recovery calls are guarded to turn
            // states the client has already left. So the two
            // POST-ACCEPT rejections, and only those, carry the
            // authoritative board with them.
            //
            // ---- WHY IT LIVES INSIDE THE CALLBACK ----
            //
            // Both callers are here, so this is where it belongs -
            // and the stretch from socket.on to setImmediate is
            // the window PlayAuthorityTest F4 reads to prove
            // nothing awaits between validateShot and beginShot.
            // Adding to that prologue would have pushed the two
            // apart for no reason. It is unchanged.
            //
            // ---- WHY IT IS BUILT DEFENSIVELY ----
            //
            // One caller is the catch below, which exists because
            // the simulation just threw. Asking that same
            // simulation for a snapshot could throw again, and a
            // throw inside the containment would undo the
            // containment. So a failure here degrades to a
            // rejection WITHOUT a board - exactly the message the
            // client handled before CP37, and still handles.
            const authoritativeState = () => {

                try {
                    return game.toSyncState();
                } catch (error) {
                    console.error(
                        `[pool] could not snapshot ` +
                        `match=${matchId} for a rejected shot:`,
                        error
                    );
                    return undefined;
                }

            };

            // ---- THE ONLY PLACE A SIMULATION FAULT IS CONTAINED ----
            //
            // This callback runs from the event loop, not from the
            // socket emit, so by the time it executes there is
            // nothing of the handler left on the stack to catch
            // anything. An exception thrown by the authoritative
            // simulation therefore had no handler at all: it
            // reached the top as an uncaughtException and, with no
            // process-level handler installed, would take the whole
            // server down - and every other live paid match with
            // it.
            //
            // ---- WHY HERE AND NOT DEEPER ----
            // This boundary owns the protocol; PoolMatchState owns
            // its own state and already releases the shot lock in a
            // `finally`, letting the exception through on purpose.
            // Each layer repairs the thing it is responsible for,
            // and neither repairs the other's.
            //
            // ---- WHY NOT A PROCESS-LEVEL HANDLER ----
            // A global uncaughtException handler would catch this
            // and everything else, and could not know which match
            // failed or which player is still waiting for a reply.
            // Containment belongs where the context is.
            let result;

            // WS5: the table as it stood BEFORE this shot, for
            // the replay and the shot coach. Taken here - after
            // beginShot admitted the shot and before resolveShot
            // moves a ball - so it is the table the shooter
            // aimed at. A snapshot that cannot be built degrades
            // to null; a null table means that shot has no coach
            // line, not a failed shot.
            let preShotTable = null;

            try {
                preShotTable = tableSnapshotForGame(game);
            } catch {
                preShotTable = null;
            }

            try {

                result = game.resolveShot(
                    direction,
                    power,
                    english.x,
                    english.y,
                    calledPocket
                );

            } catch (error) {

                // Not swallowed. The stack is what makes the next
                // one diagnosable, and it stays on the server:
                // match, shot and server sequence identify WHICH
                // shot failed, and nothing here touches a user, a
                // wallet, a credential or a payment.
                console.error(
                    `[pool] simulation threw match=${matchId} ` +
                    `shot=${clientShotId} ` +
                    `seq=${accepted && accepted.serverShotId}:`,
                    error
                );

                // ---- ONE REJECTION, ON THE EXISTING CHANNEL ----
                //
                // The same event a refused shot already uses, so no
                // client needs new handling: PoolNetworkAdapter
                // clears pendingShot and re-arms for any reason it
                // is given.
                //
                // The reason is deliberately not `error.message` -
                // an internal fault is not a description a client
                // should receive, and a message can carry paths or
                // internals. SIMULATION_FAILED says the one thing
                // the client can act on.
                //
                // The `return` is what keeps it to one: nothing
                // below this runs, so a shot that never happened
                // produces no result, no turn change, no game over
                // and no settlement. The `if (result.error)` branch
                // below is unreachable on this path because
                // `result` was never assigned.
                // `state` is read AFTER resolveShot's `finally` has
                // released the shot lock, so the snapshot reports
                // shotInProgress=false - the board a client should
                // recover onto, not the one mid-shot.
                // A server fault is not the player's lost time: the
                // turn they still hold gets a fresh shot clock, and
                // the new deadline rides along with the board.
                armNextTurn(matchId, 0);

                // Wave 17: beginShot consumed the shot id and
                // sequence before the throw; persist that
                // ledger state best-effort so a restart cannot
                // re-admit the same id.
                void boardSnapshots.save(game, "shot-failed");

                emitToMatch(matchId, 
                    "pool:shotRejected",
                    {
                        clientShotId,
                        reason: SHOT_REJECT.SIMULATION_FAILED,
                        state: authoritativeState(),
                        ...turnDeadlinePayload(matchId)
                    }
                );

                return;

            }

            if (result.error) {

                console.error(
                    `[pool] simulation failed match=${matchId}:`,
                    result.error
                );

                // Same reasoning as the catch above: resolveShot
                // cleared shotInProgress before returning this
                // error, so the snapshot is post-lock and settled.
                // As above: a fresh clock for the turn still held.
                armNextTurn(matchId, 0);

                // Wave 17: same ledger-continuity write as the
                // throw path above.
                void boardSnapshots.save(game, "shot-failed");

                emitToMatch(matchId, 
                    "pool:shotRejected",
                    {
                        clientShotId,
                        reason: result.error,
                        state: authoritativeState(),
                        ...turnDeadlinePayload(matchId)
                    }
                );

                return;

            }

            console.log(
                `[pool] shot resolved match=${matchId} ` +
                `first=${result.firstContactBall} ` +
                `potted=[${result.pocketedBalls}] ` +
                `foul=${result.foul} ` +
                `(${result.simulationSteps} steps, ` +
                `${result.simulationMs}ms)`
            );

            recordMatchActivity(matchId);

            // Wave 17: the resolved board is the restart
            // recovery point. Best-effort and un-awaited -
            // the result emit and any settlement below never
            // wait on it.
            void boardSnapshots.save(game, "shot-resolved");

            // The server's own account of this shot, for review
            // (ShotRecorder). After the result is final; cannot
            // throw, and nothing below reads it.
            shotRecorder.add(matchId, {
                userId: socket.data.userId,
                direction,
                power,
                english,
                calledPocket,
                result,
                // WS5: the pre-shot table, for the replay and
                // the shot coach. Null when it could not be built.
                table: preShotTable
            });

            emitToMatch(matchId, 
                "pool:shotResult",
                { matchId, ...result }
            );

            // ---- THE AUTHORITATIVE TURN DEADLINE ----
            //
            // turnDeadline and serverNow travel TOGETHER and are
            // only ever meaningful as a pair. The client is told
            // "here is my clock, and here is when this turn dies
            // BY THAT clock" and subtracts, so a player whose
            // machine is set to next Tuesday still sees the same
            // countdown as their opponent. Sending the deadline
            // alone would make it a wall-clock claim, and half the
            // point of this is that the client's wall clock is not
            // to be trusted.
            //
            // The next turn's thirty seconds start when the balls
            // STOP on the players' screens, not at this verdict:
            // both clients now replay the shot for as long as the
            // server simulated it. armNextTurn adds that replay
            // time (from the server's own step count) and the
            // turn's lapse is scheduled from the same deadline the
            // payload carries. A decided game arms nothing and
            // reports turnDeadline null.
            const armed = armNextTurn(
                matchId,
                replayAllowanceMs(result.simulationSteps)
            );

            emitToMatch(matchId, 
                "pool:turnChanged",
                {
                    matchId,
                    currentPlayerId: result.nextPlayerId,
                    currentPlayerSeat: result.nextPlayerSeat,
                    ...turnDeadlinePayload(matchId)
                }
            );

            // The turn changed to result.nextPlayerId: they hear
            // about it in-app. Skipped when the game is decided
            // - the winner has no next turn - and when the clock
            // armed nothing (armNextTurn returns null for a
            // decided game). The turn number is the one the
            // clock just armed, from its return.
            if (!result.gameOver && armed) {
                notifyTurnChange(matchId, result.nextPlayerId,
                    armed.turnNo);
            }

            if (result.ballInHand) {

                emitToMatch(matchId, 
                    "pool:ballInHand",
                    {
                        matchId,
                        playerId: result.nextPlayerId,
                        ballInHandZone: result.ballInHandZone
                    }
                );

            }

            if (result.gameOver) {

                emitToMatch(matchId, 
                    "pool:gameOver",
                    { matchId, winnerId: result.winnerId }
                );

                // ---- SETTLE THE MONEY ----
                //
                // pool:gameOver is emitted FIRST, unchanged, so
                // the existing client protocol keeps working and
                // players see the result immediately rather than
                // waiting on a database round trip.
                //
                // The winner is result.winnerId, derived by
                // PoolMatchState from the server's own Rapier
                // simulation and GameRules. No client ever sends
                // a winner - pool:shotObserved was removed for
                // exactly this reason - so there is nothing here
                // to spoof.
                settlePaidMatch(matchId, result.winnerId);

            }

        });

    });

    // NOTE: pool:shotObserved has been REMOVED.
    //
    // It let the shooting client report firstContactBall,
    // pocketedBalls, scratch and railContact, which meant a
    // modified client could assert a false outcome. The server
    // now derives all of it from its own Rapier simulation, so
    // there is no client-authoritative path left to exploit.

    // ============================================================
    // CP313.4A: THE TEST-RACK SEAM
    // ============================================================
    //
    // Arranges an EXISTING authoritative match so that the next
    // NORMAL pool:shot can reach a real game-over. It is the
    // smallest thing that makes CP313.4B possible, and it is
    // deliberately the least powerful thing that works.
    //
    // ---- WHAT IT DOES ----
    // Moves balls. That is all. It positions the 8-ball and the
    // cue ball on a line into a chosen pocket, parks every other
    // active object ball well clear of that line, and stops
    // everything it touched.
    //
    // ---- WHAT IT DOES NOT DO ----
    // It does not declare a winner, set gameOver, set winnerId,
    // emit pool:gameOver, emit pool:shotResult, call settlement,
    // bypass pool:shot, call GameRules, or touch openTable,
    // pottedBalls, groups, the turn or ball-in-hand. The terminal
    // verdict is produced entirely by the next real shot going
    // through validateShot -> beginShot -> resolveShot ->
    // ServerPoolSimulation -> GameRules, unchanged.
    //
    // ---- WHY AN EARLY 8 ----
    // GameRules:838-870 - potting the 8 before clearing your
    // group is `tooEarly`, so `lost` is true, foulReason is
    // EIGHT_BALL_EARLY and `result.winner = opponent.id`. That is
    // a REAL terminal rule path, reachable in ONE shot, and the
    // winner it names is the opponent of whoever shoots. Nothing
    // here has to arrange a cleared group, which would take seven
    // more shots and would not be deterministic.
    //
    // ---- WHY THE BREAK MUST ALREADY BE GONE ----
    // GameRules:776-795 - on the break, an 8 down is `rerack`,
    // and the function RETURNS before anything terminal. A seam
    // that staged over a live break would produce a re-rack and
    // look like a physics failure. Refused here, loudly, rather
    // than left for CP313.4B to trip over.
    //
    // ---- WHY server.js AND NOT ServerPoolSimulation ----
    // server/game/* is inside PHYSICS-TEXT-DIGEST scope, which
    // hashes raw file text (scripts/physics-digest.mjs:212).
    // Measured in the CP313.4 audit: one added comment line in
    // ServerPoolSimulation.js moves that digest. This seam
    // therefore lives here and composes only accessors those
    // files ALREADY expose publicly and already use themselves -
    // rack.balls, ball.setPosition, ball.stop, pockets.isPocketed,
    // physicsWorld.colliders.pockets. No frozen file changes, and
    // all four digests stay byte-identical.
    //
    // ---- PRODUCTION ----
    // TEST_RACK_AVAILABLE is true only when NODE_ENV === "test"
    // (CP532A), snapshotted at module load exactly like devOnly in
    // match.routes.js. The handler is not registered at all
    // otherwise AND refuses at call time if it somehow is, so
    // neither guard is load-bearing alone.
    if (TEST_RACK_AVAILABLE) {
        socket.on("pool:testStageRack", (data, ack) => {

            const reply = (payload) => {
                if (typeof ack === "function") {
                    ack(payload);
                }
                return payload;
            };

            // Belt and braces: the registration above already
            // cannot happen outside test. This is the assertion
            // that makes that a fact rather than a convention.
            if (!testHooksEnabled(process.env.NODE_ENV)) {
                return reply({
                    ok: false,
                    reason: "TEST_RACK_UNAVAILABLE"
                });
            }

            const userId = socket.data ? socket.data.userId : null;

            // Unchanged authentication expectation: the socket's
            // verified identity, never a body field.
            if (!userId) {
                return reply({ ok: false, reason: "UNAUTHENTICATED" });
            }

            const matchId = data ? data.matchId : null;
            const game = getPoolGame(matchId);

            if (!game) {
                return reply({ ok: false, reason: "NO_MATCH" });
            }

            if (!game.isPlayer(userId)) {
                return reply({ ok: false, reason: "NOT_A_PLAYER" });
            }

            if (game.rules.gameOver) {
                return reply({ ok: false, reason: "ALREADY_OVER" });
            }

            if (game.shotInProgress) {
                return reply({
                    ok: false,
                    reason: "SHOT_IN_PROGRESS"
                });
            }

            if (game.rules.state === GAME_STATE.BREAK) {
                return reply({
                    ok: false,
                    reason: "BREAK_NOT_CONSUMED"
                });
            }

            const sim = game.simulation;
            const gameplay = sim ? sim.gameplay : null;

            if (!gameplay) {
                return reply({ ok: false, reason: "NO_SIMULATION" });
            }

            const staged = stageTerminalRack(gameplay);

            if (!staged.ok) {
                return reply(staged);
            }

            // ---- THE PREDICTION, DERIVED NOT INVENTED ----
            //
            // shooterId is the authoritative current seat.
            // expectedWinnerId is its opponent, by the SAME seat
            // mapping production uses. Nothing is assigned here -
            // these are reported so CP313.4B can assert the real
            // winnerId against a value computed BEFORE the shot,
            // rather than reading the answer off the result.
            const shooterId = game.currentUserId;
            const shooterSeat = game.seatOf(shooterId);
            const expectedWinnerId =
                game.userIdForSeat(shooterSeat === 1 ? 2 : 1);

            console.log(
                `[CP313.4 TEST RACK] match=${matchId} ` +
                `by=${userId} shooter=${shooterId} ` +
                `parked=${staged.parked}`
            );

            return reply({
                ok: true,
                matchId,
                shooterId,
                shooterSeat,
                expectedWinnerId,

                // Geometry the caller must NOT recompute.
                cue: staged.cue,
                eight: staged.eight,
                target: staged.target,
                direction: staged.direction,
                parked: staged.parked,

                // Proof the seam declared nothing. CP313.4B
                // asserts these are exactly this, so a future
                // seam that started cheating would be caught.
                ballInHandActive: game.rules.ballInHandActive === true,
                rules: {
                    gameOver: game.rules.gameOver,
                    winner: game.rules.winner,
                    openTable: game.rules.openTable,
                    pottedBalls: [...game.rules.pottedBalls]
                }
            });

        });
    }

    socket.on("pool:cueBallPlaced", (data) => {

        const { matchId, x, z } = data || {};

        const game = getPoolGame(matchId);

        if (!game) {

            // ---- CP84 DIAGNOSTIC ----
            //
            // This handler was silent on every path: a placement
            // that arrived and was accepted, one that arrived and
            // was refused, and one that never arrived at all were
            // indistinguishable from outside. That gap is what has
            // made the ball-in-hand round trip unfalsifiable.
            //
            // Ids only. No payload, no token, no wallet data.
            console.warn(
                `[CP84 SERVER PLACEMENT] match=${matchId} ` +
                `player=${socket.data.userId} result=NO_MATCH`
            );

            return;

        }

        const check = game.validatePlacement(
            socket.data.userId,
            { x, z }
        );

        console.log(
            `[CP84 SERVER PLACEMENT] match=${matchId} ` +
            `player=${socket.data.userId} ` +
            `result=${check.valid ? "ACCEPTED" : "REJECTED"}` +
            (check.valid
                ? ""
                : ` reason=${check.reason}` +
                  (check.detail ? ` detail=${check.detail}` : ""))
        );

        if (!check.valid) {

            // ---- A REFUSED PLACEMENT MUST SEND THE BOARD BACK ----
            //
            // The client has ALREADY moved its cue ball and cleared
            // ball-in-hand by the time this is emitted - place()
            // acts locally and then reports, which is what keeps
            // placement responsive. So a bare reason is not enough
            // here, however well it works for a refused shot: a
            // refused shot never happened, while a refused
            // placement has already happened on one screen.
            //
            // Left uncorrected the client would believe it may now
            // shoot while this server still holds
            // rules.ballInHand - and validateShot would then refuse
            // every shot it sent with NOT_BALL_IN_HAND until the
            // turn clock forfeited the match. That is precisely the
            // stuck state this checkpoint removes; reintroducing it
            // through the error path would be no better.
            //
            // state: is the CP37 mechanism, unchanged and reused.
            // _onShotRejected already restores ball-in-hand from a
            // rejection that carries a board, so this needs no new
            // client protocol - only the board it was always
            // missing.
            //
            // ---- BUT ONLY TO A PARTICIPANT ----
            //
            // validatePlacement refuses a non-participant with
            // NOT_A_PLAYER, and that refusal must stay exactly as
            // bare as it was. Attaching the board unconditionally
            // would let anyone who guessed a matchId read every
            // ball position in somebody else's paid match - the
            // same leak the pool:syncState handler already refuses
            // by checking isPlayer() before it emits anything.
            //
            // Nobody outside the match can be in the stuck state
            // this board exists to repair, so nothing is lost by
            // withholding it from them.
            //
            // Snapshot failure degrades to the old bare rejection
            // rather than throwing out of the handler, for the same
            // reason authoritativeState() does it in the shot path.
            let state = null;

            if (game.isPlayer(socket.data.userId)) {

                try {
                    state = game.toSyncState();
                } catch (error) {
                    console.error(
                        `[pool] could not snapshot after rejected ` +
                        `placement match=${matchId}: ${error.message}`
                    );
                }

            }

            socket.emit("pool:shotRejected", {
                reason: check.reason,
                state
            });

            return;

        }

        const placed = game.applyPlacement({ x, z });

        // Wave 17: cue-ball placement moves the board and
        // clears ball-in-hand; persist best-effort.
        void boardSnapshots.save(game, "cue-ball-placed");

        emitToMatch(matchId, 
            "pool:cueBallPlaced",
            { matchId, ...placed }
        );

    });

    socket.on("pool:syncState", async (data) => {

        const requestedMatchId = (data || {}).matchId;

        const game = getPoolGame(requestedMatchId);

        if (!game) {

            // No live game. Before 17.11d this returned in
            // silence, which left a player who came back after a
            // void staring at a frozen table with no explanation.
            //
            // The lookup is deliberately gated on participation
            // and reads only the terminal fact - it cannot be
            // used to enumerate other people's matches, and it
            // reveals no money. It also survives a restart, which
            // an in-memory record of voided matches would not.
            await reportTerminalOutcome(socket, requestedMatchId);

            return;

        }

        // Spectators are not supported yet, and a
        // non-participant must not be able to read match state.
        if (!game.isPlayer(socket.data.userId)) {

            // ---- A WATCHER GETS THE BOARD, AND NOTHING ELSE ----
            //
            // (2026-12-08) A socket that spectate:join admitted to
            // THIS match is sent the same board a player is, so its
            // table can be drawn. None of what follows for a player
            // happens: it is not marked connected, cancels no grace
            // timer, does not count as a table being ready for the
            // shot clock, and clears no left_at. A watcher arriving
            // or leaving is invisible to the match.
            if (socket.data.watching === game.matchId) {

                sendBoardToWatcher(socket, game);

                return;

            }

            socket.emit("pool:shotRejected", {
                reason: "NOT_A_PLAYER"
            });

            return;

        }

        // ---- CANCEL THE FORFEIT CLOCK, FIRST ----
        //
        // Before markConnected and before anything that can
        // throw. Identity is socket.data.userId from the verified
        // handshake and game.matchId from the isPlayer-checked
        // lookup above - a client cannot name a user or a match
        // here and cancel somebody else's clock.
        playerGrace.cancel(game.matchId, socket.data.userId);

        // Was this seat marked away? Read BEFORE
        // markConnected clears it: the opponent's OppAway
        // countdown card needs a real "back" signal, or it
        // stays up until the next shot/turn change even
        // though this player already returned in-window.
        const wasAway =
            game.disconnected &&
            game.disconnected.has(socket.data.userId);

        game.markConnected(socket.data.userId);

        // ---- RECONNECT: re-join the broadcast room ----
        //
        // Socket.IO gives a reconnecting client a BRAND NEW
        // socket, and room membership dies with the old one. The
        // room was only ever joined in matchmaking:join and
        // paidMatch:ready, both of which happen before the match
        // starts and neither of which runs again on reconnect.
        //
        // Without this line a reconnected player received their
        // sync snapshot (this handler emits direct to the socket)
        // and then nothing ever again - no shotAccepted, no
        // shotResult, no turnChanged - because every one of those
        // is an io.to(room) broadcast. The board would sit frozen
        // while the opponent played on.
        //
        // Safe to call repeatedly: join() on a room the socket is
        // already in is a no-op. And it is gated by the isPlayer
        // check above, so a client cannot use a forged matchId to
        // join a match it is not part of - membership comes from
        // socket.data.userId, set by the handshake guard.
        socket.join(`match:${game.matchId}`);

        // Tell the seated opponent this player is back, so
        // their OppAway countdown clears immediately. Only
        // on a real away -> back transition; a routine sync
        // from a player who never dropped emits nothing.
        // Identity is the handshake userId, as everywhere
        // in this handler.
        if (wasAway) {
            emitToMatch(game.matchId,
                "pool:playerReconnected", {
                    matchId: game.matchId,
                    playerId: socket.data.userId
                });
        }

        // ---- THIS PLAYER IS AT THE TABLE ----
        //
        // The game scene asks for the board the moment it binds
        // the match, so this request IS the player arriving at the
        // table. Once both have, the break's shot clock starts and
        // its deadline goes to the room - and, below, in this
        // player's own sync. Synchronous: no database, no await,
        // so nothing is put in front of the board.
        const shotClock =
            (matchTurnStamps.get(game.matchId) || {}).clock;

        if (shotClock &&
            shotClock.noteTableReady(socket.data.userId)) {
            startShotClock(game.matchId);
        }

        // ---- THE BOARD, PLUS THE CLOCK, IN ONE MESSAGE ----
        //
        // turnDeadlinePayload is SYNCHRONOUS. It reads the
        // in-memory mirror, not the database, precisely so that
        // nothing is awaited between here and the emit - the
        // reconnect path's oldest promise, and the one the
        // comment below and DisconnectOwnershipTest J9 both
        // depend on.
        //
        // The deadline has to travel WITH the board rather than
        // follow it: a countdown delivered a round trip later
        // would either need its own event or would start wrong
        // and visibly jump.
        //
        // toSyncState() stays DB-free and time-free - it is a
        // pure projection of board state, used in contexts with
        // no request in flight - so the clock is attached here,
        // at the emission site, rather than pushed down into
        // PoolMatchState.
        socket.emit("pool:syncState", {
            ...game.toSyncState(),
            ...turnDeadlinePayload(game.matchId)
        });

        // ---- CLEAR THE DURABLE DISCONNECT MARKER ----
        //
        // Deliberately AFTER the emit and deliberately not
        // awaited: a reconnecting player must not wait on a
        // database round trip to see their table again.
        //
        // CP53 added turnDeadline/serverNow/turnPhase to the
        // payload's CONTENT. Its TIMING is unchanged, and that
        // was the constraint that decided the design - the
        // deadline comes from the in-memory mirror rather than a
        // SELECT for exactly this reason.
        //
        // Identity is socket.data.userId - the verified
        // handshake - and game.matchId, which came from the
        // isPlayer-checked lookup above. Neither is read from
        // `data`, so a client cannot name a match or a user here
        // and clear somebody else's row.
        //
        // clearPlayerLeft carries its own AND m.status =
        // 'PLAYING' guard, so a late sync against a finished or
        // cancelled match changes nothing.
        clearPlayerLeft(game.matchId, socket.data.userId)
            .catch((error) => {

                console.error(
                    "[socket] failed to clear left_at for " +
                    `match=${game.matchId} ` +
                    `user=${socket.data.userId}: ${error.message}`
                );

            });

    });

    // ---- REMATCH AUTHORITY (17.11h-8) ----
    //
    // This handler used to check only isPlayer() and then call
    // game.rematch() unconditionally, which re-racked the table
    // and broadcast the fresh state to the room. In a LIVE paid
    // match that was a CRITICAL flaw: a losing participant could
    // reset the board on every shot, indefinitely, until their
    // opponent gave up and closed the tab - at which point the
    // abandonment grace expired and settlement paid the POT TO
    // THE CHEATER. The settlement was correct; the match had been
    // made unlosable.
    //
    // The decision now lives in PoolMatchState.canRematch(),
    // which reads the same state it protects. Every entry in
    // poolGames is a paid match - poolGames.set is reached only
    // from paidMatch:ready below and the Wave 18 restart
    // restore, both for matches already escrowed - so this
    // currently refuses in
    // all cases. Offline and friendly rematches are client-local
    // (GameplayHUD -> GameplayScene.resetGame()) and never reach
    // a socket, so nothing legitimate is broken.
    //
    // No new protocol: pool:shotRejected is the channel every
    // other gameplay handler already uses to refuse a request,
    // and the client's existing onShotRejected path handles it.
    // ---- EXIT & FORFEIT ----
    //
    // A seated player gives up the match on purpose. It is the
    // disconnect-grace forfeit with the grace set to zero and the
    // player's consent in place of a timer: the same persistence
    // (recordPlayerLeft), the same settlement guard
    // (requireAbandonedBy) and the same pool:gameOver broadcast.
    // Nothing is decided from the payload beyond WHICH match; the
    // loser is socket.data.userId and the winner is the other seat.
    socket.on("pool:forfeit", async (data) => {
        const game = getPoolGame((data || {}).matchId);
        const userId = socket.data.userId;
        if (!game || !game.isPlayer(userId)) {
            return;
        }
        if (game.rules && game.rules.gameOver === true) {
            return;
        }
        const opponents = (game.userIds || []).filter((id) => id !== userId);
        if (opponents.length !== 1) {
            return;
        }
        try {
            playerGrace.cancel(game.matchId, userId);
            await recordPlayerLeft(game.matchId, userId);
            emitToMatch(game.matchId, "pool:playerForfeited", {
                matchId: game.matchId,
                userId
            });
            console.log(`[forfeit] match=${game.matchId} by ${userId}`);
            await settlePaidMatch(game.matchId, opponents[0], {
                requireAbandonedBy: { userId, graceMs: 0 }
            });
        } catch (error) {
            console.error(
                `[forfeit] match=${game.matchId} failed: ${error.message}`);
        }
    });

    // ---- WATCHING A MATCH (2026-12-08; §9 finish 2026-12-15;
    // ---- watcher room + broadcast delay, Wave 5) ----
    //
    // See net/spectate.js for who may and what they are sent, and
    // net/spectateBroadcast.js for the room and the delay. Two
    // things are decided here because they need the database and
    // the socket: that the two are accepted friends, and the room.
    //
    // The watcher joins the WATCHER room (`watch:<id>`), never
    // the match room, and hears the sanitized broadcast through
    // the buffer - live while the delay is OFF, delayed when
    // on. It can DO nothing there: every table handler above
    // answers only a seated player. The one thing a watcher may
    // send is a fixed-phrase emote (pool:emote below) - never
    // free text, so there is no coaching channel to police.
    //
    // Two ways in: { userId } - a friend at a live table, any
    // stake - and { matchId } - the lobby Watch strip's public
    // high-stake list. Below the floor the matchId way still
    // needs friendship with a seat, so guessing a match id
    // admits nobody the friends rule would refuse.

    // The lobby strip's list. Answered to the asker only; the
    // list itself is net/spectate.js's (high-stake, live, masked
    // seats, watcher counts).
    socket.on("spectate:list", async () => {

        try {

            await refreshSpectateDelayConfig();

            const sockets = await io.fetchSockets();
            const counts = new Map();

            for (const s of sockets) {
                const watching = s.data && s.data.watching;
                if (typeof watching === "string" && watching) {
                    counts.set(watching, (counts.get(watching) || 0) + 1);
                }
            }

            // Wave 5: a delayed match's listed watcher count
            // is the count as the delayed stream has reached
            // it, not the live one. Admission still decides
            // FULL from the live room at join time.
            for (const matchId of counts.keys()) {
                if (spectateBroadcast.delaySeconds(matchId) > 0) {
                    counts.set(matchId, spectateBroadcast
                        .deliveredState(matchId).watcherCount);
                }
            }

            socket.emit("spectate:live", {
                matches: listPublicWatchMatches(
                    { paidGameSessions, poolGames }, counts),
                // The strip lists paid high-stake tables, so
                // this is the paid delay a watcher joining
                // one would be under.
                broadcastDelaySeconds: spectateDelayConfig.seconds
            });

        } catch (error) {

            console.error(
                "[watch] list failed: " + (error && error.message));

            socket.emit("spectate:live", {
                matches: [],
                broadcastDelaySeconds: spectateDelayConfig.seconds
            });

        }

    });

    socket.on("spectate:join", async (data) => {

        const watcherId = socket.data.userId;
        const targetId = (data || {}).userId;
        const targetMatchId = (data || {}).matchId;
        const byMatch = typeof targetMatchId === "string" &&
            targetMatchId !== "";

        const refuse = (reason) => socket.emit("spectate:refused", {
            userId: typeof targetId === "string" ? targetId : null,
            matchId: byMatch ? targetMatchId : null,
            reason
        });

        try {

            const first = byMatch
                ? watchMatchVerdict(
                    watcherId, targetMatchId,
                    { paidGameSessions, poolGames })
                : watchVerdict(
                    watcherId, targetId, { paidGameSessions, poolGames });

            if (!first.ok) {
                return refuse(first.reason);
            }

            // WS5: a high-stake match is public proof - anyone
            // may watch it, no friendship needed. Below the
            // floor, the friends-only rule still applies: a
            // friend of the named player, or (by match) a friend
            // of either seat.
            if (!isHighStakeSession(first.session)) {

                const targets = byMatch
                    ? first.session.players
                        .map((player) => player && player.userId)
                        .filter((id) => typeof id === "string" &&
                            id !== watcherId)
                    : [targetId];

                const answers = await Promise.all(targets.map((id) =>
                    FriendshipService.areFriends(
                        pgPool, watcherId, id)));

                if (!answers.some(Boolean)) {
                    return refuse(WATCH_REFUSED.NOT_FRIENDS);
                }

                // Section 9 opt-out (2026-12-15): either seat's
                // explicit allowWatch:false closes FRIEND
                // watching. Public high-stake admission above is
                // unchanged. Default ON; a read failure answers
                // allowed (PreferencesService) rather than
                // locking friends out on a database hiccup.
                const seatedIds = first.session.players
                    .map((player) => player && player.userId)
                    .filter((id) => typeof id === "string");
                const watchAllowed = await PreferencesService
                    .watchAllowedFor(pgPool, seatedIds);
                if (!watchAllowed) {
                    return refuse(WATCH_REFUSED.WATCH_DISABLED);
                }

            }

            // Asked again AFTER the await: the match may have ended,
            // or the watcher been seated somewhere, in the meantime.
            const verdict = byMatch
                ? watchMatchVerdict(
                    watcherId, targetMatchId,
                    { paidGameSessions, poolGames })
                : watchVerdict(
                    watcherId, targetId, { paidGameSessions, poolGames });

            if (!verdict.ok) {
                return refuse(verdict.reason);
            }

            const session = verdict.session;
            const room = watcherRoom(session.matchId);
            const delaySeconds = watcherDelayFor(session);

            const there = await io.in(room).fetchSockets();

            if (there.filter((s) =>
                s.data && s.data.watching === session.matchId &&
                s.id !== socket.id).length >= MAX_WATCHERS) {
                return refuse(WATCH_REFUSED.FULL);
            }

            if (!getPoolGame(session.matchId)) {
                return refuse(WATCH_REFUSED.NOT_PLAYING);
            }

            // One match at a time. Rejoining the SAME match (the
            // leave-and-come-back path) is not a switch and does
            // not double-count this socket.
            const previous = socket.data.watching &&
                socket.data.watching !== session.matchId
                ? socket.data.watching
                : null;

            if (previous) {
                clearWatchBoardTimer(socket);
                socket.leave(watcherRoom(previous));
            }

            const alreadyWatching =
                socket.data.watching === session.matchId;

            socket.data.watching = session.matchId;
            socket.join(room);

            // Wave 5: under a delay, the joined payload states
            // the turn and count as the DELAYED stream has
            // reached them - the live turn would leak the
            // present before the board even arrives. At delay
            // 0 these are the live values, as today.
            const delivered = delaySeconds > 0
                ? spectateBroadcast.deliveredState(session.matchId)
                : null;

            socket.emit("spectate:joined", {
                matchId: session.matchId,
                mode: session.mode,
                // Step421B1: venue entry (already public on
                // the watch list) so the pill can name the
                // venue; nothing about balances/payouts.
                entryFeeUnits: Number.isFinite(session.entryFee)
                    ? session.entryFee : null,
                // The table they play at, so the watcher sees the
                // same one.
                venue: session.venue,
                players: session.players.map(publicSeat),
                currentTurn: delivered
                    ? delivered.currentTurn
                    : session.currentTurn,
                watcherCount: delivered
                    ? delivered.watcherCount
                    : countWatchers(there, session.matchId) +
                        (alreadyWatching ? 0 : 1),
                broadcastDelaySeconds: delaySeconds
            });

            // The seated players are told someone is watching -
            // a count, never who.
            broadcastWatcherCount(session.matchId);

            if (previous) {
                broadcastWatcherCount(previous);
            }

            console.log(
                `[watch] user=${watcherId} watching match=${session.matchId}`);

        } catch (error) {

            console.error(
                `[watch] join failed user=${watcherId}: ` +
                (error && error.message));

            refuse(WATCH_REFUSED.UNAVAILABLE);

        }

    });

    socket.on("spectate:leave", () => {

        const matchId = socket.data.watching;

        if (!matchId) {
            return;
        }

        socket.data.watching = null;
        clearWatchBoardTimer(socket);

        // Only ever the watcher room this socket joined as a
        // watcher: a seated player is refused by spectate:join,
        // and the watcher room is never a match room, so this
        // cannot take a player out of their own match.
        socket.leave(watcherRoom(matchId));

        broadcastWatcherCount(matchId);

    });

    // ---- QUICK CHAT (2026-12-08; watcher emotes 2026-12-15) ----
    //
    // One of six fixed phrases, by id (shared/constants/Emotes.js).
    // A seated player of a live match may send one, and so may an
    // ADMITTED watcher of that match (§9: emote-only watchers -
    // fixed phrases, never free text, so no coaching channel), at
    // most once every EMOTE_COOLDOWN_MS either way. What is
    // relayed is the id, the VERIFIED sender (seated only - a
    // watcher's emote carries NO user id, Wave 5: the count
    // says how many watch, never who) and whether the sender
    // is only watching - never a string from the payload.
    // Seated players hear it now; watchers hear it through
    // the broadcast buffer, on the match's delay.
    // Batch G (Sir, 22 Dec): preset + emoji ONLY during a game,
    // whoever the opponent is. A payload carrying typed words
    // is refused to the sender only with pool:chatRejected
    // (PRESET_ONLY). Step460E: an unknown preset id and a
    // cooldown tap are refused the same honest way
    // (UNKNOWN_PRESET / COOLDOWN) instead of a silent drop
    // that looked like a dead chat button. Either way
    // nothing is relayed and the cooldown is not consumed.
    // A sender who is neither seated nor watching this
    // match still gets silence, so match ids cannot be
    // probed.
    //
    // It touches no game state. The board, the turn, the clock and
    // the money never hear about it.
    socket.on("pool:emote", (data) => {

        const game = getPoolGame((data || {}).matchId);
        const userId = socket.data.userId;

        if (!game) {
            return;
        }

        const seated = game.isPlayer(userId);
        const watchingThis = socket.data.watching === game.matchId;

        if (!seated && !watchingThis) {
            return;
        }

        if (matchChatHasFreeText(data)) {
            socket.emit("pool:chatRejected", {
                matchId: game.matchId, ...MATCH_CHAT_REJECTION
            });
            return;
        }

        const emote = findEmote((data || {}).id);

        if (!emote) {
            socket.emit("pool:chatRejected", {
                matchId: game.matchId,
                ...MATCH_CHAT_UNKNOWN_REJECTION
            });
            return;
        }

        const now = Date.now();

        if (!emoteAllowed(socket.data.lastEmoteAt, now)) {
            socket.emit("pool:chatRejected", {
                matchId: game.matchId,
                ...MATCH_CHAT_COOLDOWN_REJECTION
            });
            return;
        }

        socket.data.lastEmoteAt = now;

        emitToMatch(game.matchId, "pool:emote", {
            matchId: game.matchId,
            userId: seated ? userId : null,
            id: emote.id,
            watcher: !seated
        });

    });

    // ---- MATCH TYPED TEXT: REFUSED (Batch G, Sir 22 Dec) ----
    // During a game, opponent chat is preset templates + emoji
    // only - no custom message, friend/clubmate included (the
    // 17 Dec typing exception is superseded). Friend DMs, club
    // chat and World chat outside the match keep free typing.
    // pool:chatEligibility stays so an older client hides its
    // input row: the answer is now always freeText:false, no
    // relation lookup. pool:chatText stays only to refuse a
    // typed message cleanly (sender only, PRESET_ONLY) instead
    // of relaying it; a stranger naming a match still gets
    // silence, so match ids cannot be probed.
    socket.on("pool:chatEligibility", (data) => {
        const game = getPoolGame((data || {}).matchId);
        socket.emit("pool:chatEligibility", {
            matchId: game ? game.matchId
                : ((data || {}).matchId || null),
            freeText: false
        });
    });

    socket.on("pool:chatText", (data) => {
        const game = getPoolGame((data || {}).matchId);
        const userId = socket.data.userId;
        if (!game || (!game.isPlayer(userId) &&
                socket.data.watching !== game.matchId)) return;
        socket.emit("pool:chatRejected", {
            matchId: game.matchId, ...MATCH_CHAT_REJECTION
        });
    });

    socket.on("pool:rematch", (data) => {

        const game = getPoolGame((data || {}).matchId);

        // Unknown or already-torn-down match. Silent, exactly as
        // before: answering would let a caller probe which match
        // ids exist. Once settlement completes, poolGames.delete
        // makes a settled match land here too - so a rematch
        // cannot resurrect it.
        if (!game) {
            return;
        }

        // Identity from the verified handshake. A userId in the
        // payload is never read.
        const verdict = game.canRematch(socket.data.userId);

        if (!verdict.allowed) {

            // Refuse cleanly rather than silently mutating.
            // Direct to the requester - the opponent has no
            // reason to see a refused request.
            socket.emit("pool:shotRejected", {
                matchId: game.matchId,
                reason: verdict.reason
            });

            return;

        }

        // turnDeadline is explicitly null, not merely absent.
        //
        // Absent would be indistinguishable from "this payload
        // says nothing about the clock", and a client that keeps
        // its previous value on an absent field would carry the
        // OLD match's deadline onto a freshly racked table - a
        // countdown already expired, on a turn that just began.
        // Null is a statement: there is no deadline, clear it.
        //
        // Null is also the correct value here rather than a fresh
        // window. canRematch refuses for every entry in poolGames
        // (all of which are paid), so the only rematches that
        // reach this line are unpaid, and an unpaid table has no
        // forfeit clock to run. If that ever changes, this must
        // become a real deadline - the sweep would already be
        // enforcing one.
        const rematchState = game.rematch();

        // Wave 17: a re-racked board replaces the snapshot
        // (unreachable for paid matches today - canRematch
        // refuses - but the hook keeps the invariant that
        // every mutation site persists).
        void boardSnapshots.save(game, "rematch");

        emitToMatch(game.matchId, 
            "pool:syncState",
            {
                ...rematchState,
                serverNow: Date.now(),
                turnDeadline: null,
                turnPhase: null
            }
        );

    });

    // =========================================================
    // TOURNAMENT ROOM SUBSCRIPTION
    // =========================================================
    //
    // `tournament:<id>` was being broadcast into from the moment
    // advancement existed, but nothing ever joined it, so both
    // tournament events were landing in an empty room. These two
    // listeners are that missing half.
    //
    // The membership decision is NOT made here. It lives in
    // net/tournamentRooms.js, checked against tournament_players
    // on every subscribe, because an authorization rule that
    // cannot be imported by a test is a rule nobody has checked -
    // and this file cannot be imported by a test, it binds a
    // port at module scope.
    //
    // The user is socket.data.userId from the verified handshake.
    // Nothing here reads an identity out of the payload, so a
    // client cannot subscribe as somebody else by naming them.

    socket.on("tournament:subscribe", async (data) => {

        const tournamentId = (data || {}).tournamentId;

        try {

            const outcome = await subscribeToTournament(
                socket, tournamentId);

            socket.emit("tournament:subscribed", {
                tournamentId,
                subscribed: outcome.ok,
                reason: outcome.ok ? undefined : outcome.reason
            });

            if (!outcome.ok) {

                console.warn(
                    "[tournament] subscription refused for user=" +
                    `${socket.data.userId} tournament=` +
                    `${tournamentId}: ${outcome.reason}`
                );

            }

        } catch (error) {

            console.error(
                "[tournament] subscription failed for user=" +
                `${socket.data.userId}: ${error.message}`
            );

            socket.emit("tournament:subscribed", {
                tournamentId,
                subscribed: false,
                reason: "SUBSCRIPTION_FAILED"
            });

        }

    });

    socket.on("tournament:unsubscribe", (data) => {

        const tournamentId = (data || {}).tournamentId;

        const outcome = unsubscribeFromTournament(
            socket, tournamentId);

        socket.emit("tournament:unsubscribed", {
            tournamentId,
            unsubscribed: outcome.ok
        });

    });

    // Global Chat (2026-12-12, Phase 1). Joins the global
    // room and binds chat:join / chat:send. Identity is the
    // verified handshake (socket.data.userId), never the
    // payload. See server/socket/chatSocket.js.
    registerChatSocket(socket, {
        chatService,
            getOnlineCount: () =>
            Object.keys(onlinePlayers).length
    });

    // Club chat live message + hide (Steps 191, 195).
    // Binds clubChat:join / clubChat:leave: the join is
    // membership-gated server-side on the verified
    // handshake identity, so only members ever hear
    // clubChat:message / clubChat:messageHidden. See
    // server/socket/clubChatSocket.js.
    registerClubChatSocket(socket, { clubService });

    socket.on(
        "paidMatch:ready",
        async (data) => {

            try {

                const { matchId } = data || {};

                // Verified handshake identity only - see the
                // comment on io.use() above.
                const userId = socket.data.userId;

                if (!matchId) {
                    throw new Error(
                        "matchId is required."
                    );
                }

                // ---- TOURNAMENT AUTHORIZATION ----
                //
                // A bracket match is free, so none of the escrow
                // guards that protect a 1v1 apply to it. The
                // bracket is the only authority over who may play
                // one, and canPlayMatch is the only thing that
                // reads it: it re-derives the node from the
                // PERSISTED bracket and refuses an eliminated
                // player, a resolved node, a finished tournament
                // and anyone who is not one of the two sides.
                //
                // Checked here rather than trusted from the
                // client's tournament:matchReady handler, because
                // that handler is a suggestion and this is a
                // decision. A client that fabricated a matchId
                // and readied it gets refused on the bracket, not
                // on its own good manners.
                const authority =
                    await TournamentService.canPlayMatch(
                        matchId, userId);

                if (!authority.allowed &&
                    authority.reason !== "NOT_A_TOURNAMENT_MATCH") {

                    console.warn(
                        `[tournament] ready refused for user=` +
                        `${userId} match=${matchId}: ` +
                        authority.reason
                    );

                    socket.emit("paidMatch:error", {
                        matchId,
                        error: authority.reason
                    });

                    return;

                }

                // ---- CHALLENGE AUTHORIZATION (P0-1) ----
                //
                // Same shape as the tournament gate above: a
                // challenge table's entry fee already sits in
                // challenge escrow, so the persisted challenge
                // + bracket are the authority over who may
                // ready it. NOT_A_CHALLENGE_MATCH falls through
                // to the 1v1 path unchanged.
                const challengeAuthority =
                    await challengeService.canPlayMatch(
                        matchId, userId);

                if (!challengeAuthority.allowed &&
                    challengeAuthority.reason !==
                        "NOT_A_CHALLENGE_MATCH") {

                    console.warn(
                        `[challenge] ready refused for user=` +
                        `${userId} match=${matchId}: ` +
                        challengeAuthority.reason
                    );

                    socket.emit("paidMatch:error", {
                        matchId,
                        error: challengeAuthority.reason
                    });

                    return;

                }

                // ---- JOIN BEFORE THE FIRST AWAIT ----
                //
                // This used to sit below readyAndCheckMatch, which
                // meant the join happened AFTER an await - and
                // that lost real matches.
                //
                // Two players readying in the same event-loop
                // window both yield at an await. Whichever handler
                // resumes first joins, observes allPlayersReady
                // and emits paidGame:started TO THE ROOM. The
                // other socket has not resumed yet, so it is not
                // in the room, and the event it was entitled to is
                // gone. The server logs PAID GAME STARTED while
                // one player waits forever at a table that has
                // already begun.
                //
                // Joining here closes that window: the socket is
                // in the room before anything can yield, so no
                // interleaving can emit past it.
                //
                // ---- THIS GRANTS NOTHING ----
                // It sits AFTER the canPlayMatch gate above, which
                // has already refused an eliminated player, a
                // resolved node, a finished tournament and anyone
                // who is not one of the two sides. Room membership
                // only makes a socket able to RECEIVE an event it
                // is already entitled to; readyAndCheckMatch
                // remains the sole authority on ready state.
                const roomCode =
                    `match:${matchId}`;

                socket.join(roomCode);

                const result =
                    await MatchService.readyAndCheckMatch(
                        matchId,
                        userId
                    );

                io.to(roomCode).emit(
                    "paidMatch:update",
                    {
                        matchId,
                        player: result.player,
                        match: result.match,
                        allPlayersReady:
                            result.allPlayersReady
                    }
                );

                // Both players are now ready.
                if (result.allPlayersReady) {

                    const players =
                        await MatchService.getPlayers(
                            matchId
                        );

                    // Each player's chosen cue skin, for the other
                    // player's screen (2026-12-08). Looks only, and
                    // never worth a match: if the lookup fails the
                    // game starts with the free cue for everyone.
                    try {

                        const cues = await CueSkinService.equippedFor(
                            pgPool,
                            players.map((p) => p.user_id)
                        );

                        for (const p of players) {
                            p.cue_skin = cues.get(p.user_id);
                        }

                    } catch (error) {

                        console.error(
                            "[cues] skins unavailable " +
                            `match=${matchId}: ${error.message}`
                        );

                    }

                    // The configured partner badge label (§8),
                    // best-effort like the cues: a failed read
                    // falls back to the shared default label in
                    // createPaidGameSession, never blocks a match.
                    try {

                        const config =
                            await getInfluencerConfig(pgPool);

                        for (const p of players) {
                            p.partner_badge_label =
                                config.badgeLabel || null;
                        }

                    } catch (error) {

                        console.error(
                            "[partner] badge label unavailable " +
                            `match=${matchId}: ${error.message}`
                        );

                    }

                    // Wave 5: the watcher-delay config is
                    // refreshed (15s TTL, so usually no read)
                    // before the session fixes this match's
                    // delay. A failed read keeps the last
                    // known config and never blocks a match.
                    await refreshSpectateDelayConfig();

                    // Each seat's slot-1 featured badge (Wave 7),
                    // best-effort like the cues and the partner
                    // label: a failed read starts the match with
                    // no featured chips, never blocks it. The
                    // session seat is the Watch strip's source;
                    // publicSeat masks the name as before.
                    try {

                        const featured = await BadgeService
                            .featuredBadgeForUsers(
                                pgPool,
                                players.map((p) => p.user_id)
                            );

                        for (const p of players) {
                            p.featured_badge =
                                featured.get(p.user_id) || null;
                        }

                    } catch (error) {

                        console.error(
                            "[badges] featured badges unavailable " +
                            `match=${matchId}: ${error.message}`
                        );

                    }

                    // Best-effort like the looks above: without it
                    // the table shows no amount, as before.
                    try {
                        result.match.seat_entry =
                            await challengeSeatEntry(pgPool, matchId);
                    } catch (error) {
                        console.error(
                            "[challenge] entry unavailable " +
                            `match=${matchId}: ${error.message}`);
                    }

                    const session =
                        createPaidGameSession(
                            result.match,
                            players
                        );

                    // Associate currently connected sockets.
                    // onlinePlayers is now populated automatically
                    // on connection from the verified handshake
                    // identity, so this resolves for any player
                    // who is currently online.
                    for (const player of session.players) {

                        const playerSocket =
                            onlinePlayers[player.userId];

                        if (playerSocket) {
                            player.socketId =
                                playerSocket;
                        }
                    }

                    // Gameplay state for the match that just
                    // started. Seat order follows seat_number, so
                    // seat 1 breaks.
                    if (!poolGames.has(matchId)) {

                        const ordered = [...players].sort(
                            (a, b) => a.seat_number - b.seat_number
                        );

                        // Async: the authoritative simulation has
                        // to initialise Rapier before any body
                        // exists.
                        poolGames.set(
                            matchId,
                            await PoolMatchState.create(
                                matchId,
                                ordered.map((p) => p.user_id)
                            )
                        );

                        // Wave 17: the opening rack is the
                        // first recovery point - a restart
                        // before the break restores the rack
                        // and seat order, not nothing.
                        void boardSnapshots.save(
                            poolGames.get(matchId),
                            "match-start");

                        // ---- THE CLOCK STARTS HERE ----
                        //
                        // The only place a live match is born, so
                        // the only place its mirror is created.
                        //
                        // BOTH fields get the same value, which is
                        // not laziness - it mirrors what
                        // MatchService just wrote. That UPDATE
                        // sets started_at and last_activity_at in
                        // ONE statement, and NOW() is transaction
                        // time in PostgreSQL, so the two columns
                        // are EXACTLY equal until a shot resolves.
                        // Equality is how the first turn is
                        // recognised, here and in the sweep's SQL
                        // alike, so the mirror has to reproduce it
                        // rather than merely approximate it.
                        // ONE reading, used twice. Two Date.now()
                        // calls can straddle a millisecond tick,
                        // and a 1ms difference here would read as
                        // "a shot has resolved" - and the durable
                        // backstop's first-turn window would be
                        // measured as an ordinary turn's.
                        //
                        // The shot clock rides in the same entry
                        // (see ShotClock.js): it waits for both
                        // tables before the break's thirty seconds
                        // start, and every teardown that drops the
                        // mirror stops it.
                        const startedAt = Date.now();

                        matchTurnStamps.set(matchId, {
                            startedAt,
                            lastActivityAt: startedAt,
                            clock: createShotClock(
                                matchId,
                                ordered.map((p) => p.user_id)
                            )
                        });

                        // House Computer seats have no table to load:
                        // report their table ready immediately so the
                        // shot clock never waits on a bot.
                        for (const p of ordered) {
                            if (isHouseBotId(p.user_id, houseBotIdSet)) {
                                matchTurnStamps.get(matchId).clock
                                    .noteTableReady(p.user_id);
                            }
                        }

                    }

                    // Wave 5: the opening board, recorded for
                    // a delayed joiner. paidGame:started
                    // itself is seated-only (full usernames,
                    // entry fee) and never reaches watchers.
                    captureWatcherSnapshot(matchId);

                    io.to(roomCode).emit(
                        "paidGame:started",
                        {
                            matchId:
                                session.matchId,

                            roomCode:
                                session.roomCode,

                            mode:
                                session.mode,

                            // Visual only - selects the table
                            // venue. Both players receive the
                            // same value from this one emit.
                            entryFee:
                                session.seatEntry,

                            venue:
                                session.venue,

                            players:
                                session.players,

                            currentTurn:
                                session.currentTurn,

                            startedAt:
                                session.startedAt
                        }
                    );

                    console.log(
                        "PAID GAME STARTED:",
                        matchId
                    );
                }

            } catch (error) {

                // The operator keeps the whole error. Unchanged.
                console.error(
                    "paidMatch:ready error:",
                    error
                );

                // ---- CP165 ----
                //
                // The second of the two leaking emits. Same
                // reasoning as the matchmaking:join catch above.
                //
                // `error` rather than `reason` is the field name
                // this EVENT already uses for a code - see the
                // authority refusal emit earlier in this handler,
                // `{ matchId, error: authority.reason }` - and it
                // is what AppShell.searchFailureKey reads for
                // paidMatch:error. `code` mirrors it.
                socket.emit(
                    "paidMatch:error",
                    {
                        code: "SERVER_ERROR",
                        error: "SERVER_ERROR"
                    }
                );
            }

        }
    );

    // registerPlayer was removed in 19.5 along with the rest of
    // the legacy room subsystem. It existed for the friends /
    // invitation flow, whose handlers are now gone; no client
    // emits it, and it only repeated the assignment the
    // connection handler above already performs from the verified
    // handshake. A dead handler on the socket that carries real
    // money is surface with no purpose.






});

// ============================================================
// STALE WAITING MATCH RECOVERY
// ============================================================
//
// Escrow on an abandoned WAITING match used to stay LOCKED
// forever. This runs the reaper once at startup - recovering
// anything stranded by a previous crash or shutdown - and then
// on a timer.
//
// The reaper never touches PLAYING: abandonment mid-game is a
// separate product decision and is deliberately not handled here.
//
// Module-scope handle so the interval can only ever exist once.
// An interval created as an import side effect, or started twice,
// would double the sweep rate for no benefit - and the money path
// deserves exactly one scheduler.
const REAPER_INTERVAL_MS = 60_000;

let reaperTimer = null;
let reaperRunning = false;

/**
 * How many reaper ticks pass between full reconciliation runs.
 *
 * 15 at REAPER_INTERVAL_MS (60s) is roughly a quarter-hour. Not a
 * tuned figure - drift does not appear on a schedule - but an
 * order of magnitude that keeps a full scan off the per-minute
 * path while still catching a problem the same working day.
 *
 * Deliberately a plain counter rather than a second timer: the
 * reaper interval already exists, and a modulo on it cannot drift
 * out of step with the sweeps it accompanies.
 */
const RECONCILIATION_EVERY_N_TICKS = 15;

let reconciliationTick = 0;

async function runReaperOnce(label) {

    // ---- CP194: NO NEW WORK AFTER SHUTDOWN BEGINS ----
    //
    // FIRST, before the overlap check and before anything asks
    // PostgreSQL for work. This sweep touches five tables and the
    // pool is closed at the end of performShutdown; a sweep that
    // starts now would be racing that close.
    //
    // A timer callback already queued when clearInterval ran
    // arrives here too - clearing an interval does not un-queue a
    // callback that is already on the loop - which is exactly the
    // race this guard exists to lose safely.
    //
    // It returns null, the same value the overlap path returns,
    // rather than throwing. Shutting down is not an error.
    if (isShuttingDown()) {

        noteWorkerRejected();

        console.log(
            `[matchmaking] shutting down - reaper ${label} not ` +
            "started"
        );

        return null;

    }

    // A slow sweep must not overlap the next tick. The database
    // transaction is the real authority - overlapping runs are
    // safe, not corrupting - but running them serially keeps the
    // logs readable and the connection use bounded.
    if (reaperRunning) {

        console.warn(
            `[matchmaking] reaper still running - ${label} skipped`
        );

        return null;

    }

    reaperRunning = true;

    // ---- TRACKED FROM HERE UNTIL THE FINALLY ----
    //
    // Entered AFTER the two refusals, so a skipped sweep is not
    // counted as in-flight, and released in the same `finally`
    // that clears reaperRunning - so every exit path pairs:
    // normal return, early return, a crash inside any sweep, and
    // a throw from the run-history write.
    const leaveWorker = enterWorker(WORKER.REAPER);

    try {

        const summary =
            await MatchmakingService.reapStaleWaitingMatches();

        // Anyone still on the searching screen is told the match
        // is gone and their stake is back (2026-12-07). Before,
        // the refund happened and the screen never changed.
        for (const refunded of summary.refunded || []) {
            tellSearchCancelled(refunded, "EXPIRED");
        }

        if (summary.cancelled > 0 || summary.failed > 0) {

            console.log(
                `[matchmaking] reaper ${label}: ` +
                `examined=${summary.examined} ` +
                `cancelled=${summary.cancelled} ` +
                `skipped=${summary.skipped} ` +
                `failed=${summary.failed} ` +
                `amount=${summary.refundedAmount}`
            );

        }

        // ---- UNFILLED TOURNAMENTS ----
        //
        // The same failure the waiting-match reaper exists for,
        // one level up: a tournament that collected entry fees
        // and never reached capacity leaves those escrows LOCKED
        // with no player action that releases them.
        //
        // Extended onto THIS timer rather than given its own.
        // One scheduler for the money paths was a deliberate
        // decision above and it still holds - a second interval
        // would double the connection pressure and split the
        // recovery story across two places.
        //
        // The sweep itself is only a hint: cancel() re-checks the
        // row under FOR UPDATE, so a tournament that filled or
        // started between the scan and the call is refused there.
        try {

            const tournaments =
                await TournamentService.reapExpiredTournaments();

            if (tournaments.swept.length > 0) {

                console.log(
                    `[tournament] reaper ${label}: ` +
                    `scanned=${tournaments.scanned} ` +
                    `refunded=${tournaments.swept.length} ` +
                    `players=${tournaments.swept.reduce(
                        (n, t) => n + t.refundedPlayers, 0)} ` +
                    `amount=${tournaments.swept.reduce(
                        (n, t) => n + t.refundedUnits, 0)}`
                );

            }

        } catch (error) {

            // Isolated: a tournament failure must not stop the
            // matchmaking sweep from reporting.
            console.error(
                `[tournament] reaper ${label} crashed: ` +
                error.message
            );

        }

        // ---- FINALISATION RECOVERY ----
        //
        // A separate sweep from the expiry one above, because the
        // two do opposite things: that one CANCELS and refunds
        // unfilled tournaments, this one FINALISES and pays
        // decided ones. Sharing a query would put two money paths
        // behind one predicate.
        //
        // It exists because finalize() has a single production
        // caller, inside advanceTournament()'s fire-and-forget
        // chain. When that chain loses its process, the
        // tournament is left decided and unpaid with the whole
        // pool escrowed, and nothing else can see it - the expiry
        // sweep filters `bracket IS NULL`.
        //
        // Its own try/catch for the same reason as the block
        // above: a failure here must not stop the other two
        // sweeps from running or reporting.
        try {

            const recovered = await TournamentService
                .reapUnfinalisedTournaments();

            if (recovered.swept.length > 0) {

                console.log(
                    `[tournament] finalisation recovery ${label}: ` +
                    `scanned=${recovered.scanned} ` +
                    `finalised=${recovered.swept.length} ` +
                    `paid=${recovered.swept.reduce(
                        (n, t) => n + (t.payouts || []).length, 0)}`
                );

            }

        } catch (error) {

            console.error(
                `[tournament] finalisation recovery ${label} ` +
                `crashed: ${error.message}`
            );

        }

        // ---- CHALLENGE EXPIRY (P0-1) ----
        //
        // Open challenges past expiry refund; IN_PROGRESS /
        // PLAYING challenges past their no-show deadline
        // resolve (forfeit / void+bye / refund) so a filled
        // challenge can never lock escrow forever. Same
        // one-scheduler rule and own try/catch as the sweeps
        // above.
        try {

            const challenges =
                await challengeService.expireSweep({});

            if (challenges.expired.length > 0 ||
                (challenges.resolved || []).length > 0) {

                console.log(
                    `[challenge] reaper ${label}: ` +
                    `expired=${challenges.expired.length} ` +
                    `resolved=${(challenges.resolved || []).length}`
                );

            }

        } catch (error) {

            console.error(
                `[challenge] reaper ${label} crashed: ` +
                error.message
            );

        }

        // ---- PAYMENT EVENT RECOVERY - LIVE ----
        //
        // This sweep was deliberately dormant from Phase 010
        // Stage 5 onwards: it ran a read-only COUNT and returned,
        // because no processor existed that could resolve a
        // beneficiary. Stage 6 installs one, and this line is the
        // deliberate act that turns crediting on.
        //
        // ---- WHAT IT CAN NOW DO ----
        // For each stale RECEIVED or FAILED event it claims:
        // resolve the deposit reference to an intent, verify the
        // intent is ACTIVE, unexpired and matches in exact amount
        // and currency, credit the beneficiary named by THE
        // INTENT, write the ledger row bearing the payment
        // identity, consume the intent, and mark the event
        // CREDITED - all in one transaction.
        //
        // ---- WHAT STILL GATES IT ----
        // Nothing writes payment_events unless
        // PAYMENT_WEBHOOK_SECRET is configured, because the
        // webhook answers 404 without it. A deployment with no
        // secret therefore has no events, and this sweep credits
        // nothing. It fails closed.
        //
        // ---- MULTI-INSTANCE ----
        // reaperRunning stops this overlapping ITSELF, but not a
        // second instance. That is safe rather than merely
        // tolerated: the claim uses FOR UPDATE SKIP LOCKED, the
        // intent is consumed under its own row lock, and
        // idx_wallet_transactions_external_identity is the final
        // backstop. Five concurrent workers producing exactly one
        // credit is verified, not assumed.
        //
        // Its own try/catch for the same reason as the two blocks
        // above: a failure here must not stop them running.
        try {

            const events = await reapPaymentEvents({
                process: creditPaymentEvent
            });

            // Logged whenever anything was claimed, not only when
            // something went wrong: a credit is the single most
            // consequential thing this process does, and it
            // should leave a trace even when it succeeds.
            //
            // Counts only. No reference, no secret, no payload,
            // no user id.
            if (events.claimed > 0) {

                console.log(
                    `[payments] recovery ${label}: ` +
                    `scanned=${events.scanned} ` +
                    `credited=${events.credited} ` +
                    `rejected=${events.rejected} ` +
                    `failed=${events.failed} ` +
                    `deferred=${events.deferred}`
                );

            }

        } catch (error) {

            console.error(
                `[payments] payment event recovery ${label} ` +
                `crashed: ${error.message}`
            );

        }

        // ---- CP221: PAYOUT RECOVERY - IT ASKS, IT NEVER SENDS ----
        //
        // The last P1 from CP214. reapPayouts has existed since
        // CP181 with no production caller at all; CP219 recorded
        // that and deliberately left it unwired, because wiring it
        // then would have routed a scheduled sweep into
        // NullPayoutProvider and marched real withdrawals toward
        // REVIEW_REQUIRED - manufacturing human work out of the
        // absence of a rail.
        //
        // What changed is that the absence is now a SAFE NO-OP
        // rather than an error path. The sweep returns before
        // claiming anything when no provider is implemented
        // (CP181) and, as of CP221, when no payout network is
        // configured. Both are facts about configuration, and
        // neither costs a withdrawal an attempt.
        //
        // So today this runs every tick and does nothing, which is
        // the correct behaviour and is worth having wired: the day
        // a rail exists, recovery is already scheduled, already
        // drained on shutdown and already observed, rather than
        // being added in the same change that first moves money.
        //
        // ---- NO ARGUMENTS ----
        //
        // No provider, no allowlist, no limit. Every one of those
        // resolves to its production default - resolveProvider(),
        // SUPPORTED_PAYOUT_NETWORKS, the constants in that file -
        // and PayoutRecoveryWiringTest W4 pins that this call site
        // passes nothing that could widen them.
        //
        // Its own try/catch, for the same reason as the three
        // blocks above: a failure here must not stop them running.
        try {

            const payouts = await reapPayouts();

            // Logged only when something was actually claimed, or
            // when the posture changed from what an operator was
            // told at boot. A sweep that correctly did nothing,
            // every five minutes, forever, is not news.
            //
            // Counts and a stable code. No withdrawal id, no user
            // id, no amount, no destination, no provider response.
            if (payouts.claimed > 0) {

                console.log(
                    `[payouts] recovery ${label}: ` +
                    `claimed=${payouts.claimed} ` +
                    `settled=${payouts.settled} ` +
                    `released=${payouts.released} ` +
                    `review=${payouts.review} ` +
                    `escalated=${payouts.escalated} ` +
                    `unresolved=${payouts.unresolved}`
                );

            } else if (
                payouts.outcome === RECOVERY_OUTCOME.NO_PROVIDER ||
                payouts.outcome === RECOVERY_OUTCOME.NO_NETWORK
            ) {

                // Once per process, at startup, and never again on
                // a tick. An operator should learn that payout
                // recovery is inert - and why - without it
                // becoming five lines an hour in the log forever.
                if (label === "startup") {

                    console.log(
                        "[payouts] recovery inert: " +
                        `${payouts.outcome}. No payout was ` +
                        "submitted and no attempt was consumed."
                    );

                }

            }

        } catch (error) {

            console.error(
                `[payouts] payout recovery ${label} ` +
                `crashed: ${error.message}`
            );

        }

        // ---- Step 406: MONEY RAILS REPORT - READ ONLY ----
        // Counts only, and only when attention > 0: provisional
        // topups, held finalised IPNs, submitting/review
        // withdrawals, submitted-without-reference, or the
        // must-be-zero paid-without-tx bucket. The full report
        // (with ids) is the admin money-report endpoint.
        try {
            const moneyReport = await moneyRailsReport();
            if (moneyReport.attention > 0) {
                console.log(
                    `[money-rails] reconciliation ${label}: ` +
                    `attention=${moneyReport.attention} ` +
                    `provisionalTopups=` +
                    `${moneyReport.deposits.provisionalTopups.count} ` +
                    `heldEvents=` +
                    `${moneyReport.deposits.heldPaymentEvents.count} ` +
                    `review=` +
                    `${moneyReport.payouts.reviewRequired.count} ` +
                    `submittedNoReference=` +
                    `${moneyReport.payouts.submittedNoReference.count} ` +
                    `paidWithoutTx=` +
                    `${moneyReport.payouts.paidWithoutTx.count}`);
            }
        } catch (error) {
            console.error(
                `[money-rails] report ${label} crashed: ` +
                `${error.message}`);
        }

        // ---- LEDGER RECONCILIATION - DETECTION ONLY ----
        //
        // reconcileWallets compares every wallet balance against
        // the history its ledger records, and against outstanding
        // escrow. It repairs nothing: WalletLedgerHardeningTest
        // M1-M9 prove it issues no UPDATE, INSERT or DELETE,
        // opens no transaction and takes no row lock, and that
        // wallets.updated_at is not even touched by a full run.
        //
        // A disagreement between a balance and its ledger is a
        // symptom whose cause is unknown, and writing a
        // correction before the cause is known would destroy the
        // evidence needed to find it. This reports; a human
        // decides.
        //
        // ---- WHY NOT EVERY TICK ----
        // A full run reads every wallet, every ledger row for
        // those wallets, and every LOCKED escrow. At the reaper's
        // 60-second cadence that is a full scan a minute, which
        // costs more than the drift it is looking for.
        //
        // ---- WHY NOT THE `limit` PARAMETER ----
        // reconcileWallets accepts one, but it is not a safe
        // bounded sweep. The candidate query is
        // ORDER BY user_id LIMIT n, so a bounded call returns the
        // SAME lexicographically-first n wallets every time and
        // never reaches the rest - a scan that always checks the
        // same accounts is worse than none, because it looks like
        // coverage. Worse, the orphan-ledger check is gated on
        // `userId === null && limit === null`, so passing a limit
        // silently switches it off.
        //
        // So the scan stays whole and the CADENCE is reduced
        // instead. RECONCILIATION_EVERY_N_TICKS is a modulo on
        // the interval that already exists - no second timer, no
        // scheduler, no cursor state to keep correct.
        //
        // Startup always runs one: a process that has just
        // restarted is exactly when a half-finished money
        // operation is most likely to have left drift behind.
        reconciliationTick += 1;

        const reconcileNow =
            label === "startup" ||
            reconciliationTick % RECONCILIATION_EVERY_N_TICKS === 0;

        if (reconcileNow) {

            // Its own try/catch, for the same reason as the three
            // blocks above: a diagnostic must never be able to
            // stop the sweeps that recover money.
            try {

                // ---- CP191: THE RUN IS NOW OBSERVABLE ----
                //
                // Recorded BEFORE the scan, so a sweep that never
                // returns leaves runsStarted ahead of
                // runsCompleted rather than leaving no trace at
                // all. "Started and never finished" is a state an
                // operator needs to be able to see, and it is the
                // one a crash produces.
                //
                // Process-local and lost on restart, which the
                // snapshot says in its own payload (durable:
                // false). Durable execution history needs a table
                // and is deliberately not smuggled in here.
                noteReconciliationStarted();

                // ---- CP192: AND DURABLY ----
                //
                // Its OWN try/catch, and the reason is the
                // property CP192 exists to protect: run history
                // must never be able to hide a discrepancy
                // persistence failure. If this INSERT fails there
                // is simply no run row - the sweep proceeds, the
                // discrepancy store still records what it finds,
                // and CP191's process-local signal still fires.
                // History going missing must not take detection
                // with it.
                //
                // runId stays null on failure, and the completion
                // below is skipped rather than guessed.
                let runId = null;

                try {
                    runId = (await beginRun()).runId;
                } catch (error) {
                    console.error(
                        `[reconciliation] ${label} could not open ` +
                        `a run record: ${error.message}`
                    );
                }

                const audit = await reconcileWallets();

                // ---- CP189: THE FINDINGS BECOME DURABLE ----
                //
                // DETECTION IS STILL READ-ONLY. reconcileWallets
                // is unchanged - WalletLedgerHardeningTest M1-M9
                // prove it issues no UPDATE, INSERT or DELETE,
                // and CP189 did not touch it. What changed is
                // that its RESULT is now written somewhere an
                // operator can find it, instead of scrolling past
                // in a log.
                //
                // ---- IT WRITES A REPORT, NEVER A CORRECTION ----
                // recordReconciliationFindings touches exactly one
                // table, and it is not a wallet. No balance moves
                // because a discrepancy was stored.
                //
                // ---- SAFE TO REPEAT ----
                // The discrepancy identity is deterministic and
                // the partial unique index is the barrier, so a
                // sweep interrupted mid-write - by a shutdown, a
                // crash, or a second instance running the same
                // sweep - re-detects and recognises rather than
                // duplicating. That is why this can sit inside a
                // tick that CP181b showed has no drain barrier.
                //
                // Its own try/catch, like the four blocks around
                // it: a storage failure must not stop the sweeps
                // that recover money.
                try {

                    const stored =
                        await recordReconciliationFindings(
                            audit.discrepancies, {
                                source: "LedgerReconciliation"
                            });

                    // ---- CP190: A LOST FINDING IS NOT SILENT ----
                    //
                    // This was gated on `opened > 0` alone, and
                    // that gate is exactly where a storage outage
                    // disappeared. recordReconciliationFindings
                    // never throws for a per-finding failure - it
                    // catches and counts - so the outer handler
                    // below could not see one either. A sweep that
                    // detected ten discrepancies and stored NONE
                    // of them printed nothing at all and returned
                    // a summary identical to "every finding was
                    // malformed".
                    //
                    // The failure branch is therefore checked
                    // FIRST and is not gated on anything. A
                    // detector that cannot record what it found
                    // must say so; that is the whole reason the
                    // sweep exists.
                    if (stored.status ===
                        RECONCILIATION_OUTCOME.PERSISTENCE_FAILURE) {

                        // Counts only. No user id, no balance, no
                        // amount - and no error text, which is
                        // where a `pg` error names hosts, roles
                        // and databases.
                        console.error(
                            `[reconciliation] ${label}: ` +
                            "PERSISTENCE_FAILURE - findings were " +
                            "DETECTED but are NOT durable. " +
                            `attempted=${stored.attempted} ` +
                            `opened=${stored.opened} ` +
                            `seen=${stored.seen} ` +
                            `skipped=${stored.skipped} ` +
                            `failed=${stored.failed}. ` +
                            "The next sweep re-detects them; the " +
                            "deterministic key makes that safe."
                        );

                    } else if (stored.opened > 0) {

                        // Counts only. No user id, no balance.
                        console.error(
                            `[reconciliation] ${label}: ` +
                            `opened=${stored.opened} ` +
                            `seen=${stored.seen} ` +
                            `skipped=${stored.skipped}`
                        );

                    }

                    // ---- CP191: RECORD AND SIGNAL ----
                    //
                    // Inside CP189's guard, after the outcome is
                    // known. It takes counts, returns a snapshot
                    // and cannot throw - emitSignal swallows a
                    // failing sink and counts it instead, because
                    // this sits in the tick that also runs three
                    // sweeps which recover money.
                    //
                    // The new-incident signal is deduplicated by
                    // the DATABASE: `opened` counts rows the
                    // partial unique index agreed to create, so
                    // exactly one process ever reports a given
                    // discrepancy as new. Nothing here assumes a
                    // single instance.
                    // CP209: the same call, now with the sink
                    // that ALSO offers the event to the alert
                    // contract. With no transport registered that
                    // records NOT_CONFIGURED and returns, so
                    // behaviour here is unchanged - but the path
                    // from signal to transport now exists, and a
                    // future approved transport needs no edit to
                    // this file.
                    //
                    // The sink logs first and cannot throw; the
                    // alert promise carries its own .catch.
                    noteReconciliationCompleted(stored, {
                        sink: reconciliationAlertSink
                    });

                    // ---- CP192: STAMP THE RUN ----
                    //
                    // The outcome written is the one the store
                    // reported, verbatim. Migration 017's CHECK
                    // refuses the row if `failed` disagrees with
                    // `outcome`, so a run that lost a finding
                    // cannot be recorded as CLEAN.
                    //
                    // Its own guard, again. If this UPDATE fails
                    // the row keeps completed_at NULL - which
                    // reads as INCOMPLETE, never as CLEAN. Every
                    // way this can fail degrades toward "we do
                    // not know" rather than toward "fine".
                    if (runId !== null) {

                        try {
                            await completeRun({
                                runId, summary: stored
                            });
                        } catch (error) {
                            console.error(
                                `[reconciliation] ${label} could ` +
                                "not stamp the run record: " +
                                `${error.message}`
                            );
                        }

                    }

                } catch (error) {

                    console.error(
                        `[reconciliation] ${label} could not ` +
                        `store findings: ${error.message}`
                    );

                }

                if (audit.discrepancies.length > 0) {

                    // Counts only. No user id, no balance, no
                    // amount - a log line is not the place to
                    // publish whose account disagrees with its
                    // ledger.
                    // ---- A MAP, FOR THE CP167 REASON ----
                    //
                    // This was a plain object read as
                    // `codes[finding.code] || 0`, which is the
                    // exact idiom CP167 removed everywhere else:
                    // Object.freeze({}) does not detach
                    // Object.prototype, so a code of "constructor"
                    // or "toString" returns an inherited function
                    // rather than undefined and the `|| 0`
                    // fallback never fires.
                    //
                    // The five codes are internal constants today,
                    // so this was latent rather than live. It is
                    // changed because a counting table keyed by a
                    // value that arrives from another module is
                    // precisely the shape that stops being safe
                    // when somebody adds a sixth code, and a Map
                    // inherits nothing.
                    const codes = new Map();

                    for (const finding of audit.discrepancies) {
                        codes.set(finding.code,
                            (codes.get(finding.code) || 0) + 1);
                    }

                    console.error(
                        `[reconciliation] ${label}: ` +
                        `checked=${audit.checked} ` +
                        `balanced=${audit.balanced} ` +
                        `discrepancies=${audit.discrepancies.length} ` +
                        [...codes.entries()]
                            .map(([code, n]) => `${code}=${n}`)
                            .join(" ")
                    );

                }

            } catch (error) {

                console.error(
                    `[reconciliation] ${label} crashed: ` +
                    `${error.message}`
                );

            }

            // ---- CP235: APPROVAL DRIFT, ON THE SAME CADENCE ----
            //
            // Inside `reconcileNow`, so it shares the modulo this
            // block already established rather than adding a
            // second timer. CP189's comment made the argument -
            // "no second timer, no scheduler, no cursor state to
            // keep correct" - and it applies unchanged: a second
            // recurring worker would be a second thing to shut
            // down, a second thing to stop overlapping, and a
            // second thing to get wrong.
            //
            // ---- ITS OWN try/catch, LIKE EVERY BLOCK ABOVE ----
            //
            // A diagnostic must never stop the sweeps that
            // recover money. This one is the furthest from money
            // of any of them, which makes it the least entitled
            // to take them down.
            //
            // ---- IT DETECTS. IT DOES NOT REPAIR ----
            //
            // The sweep verifies approvals through CP234 and
            // records what drifted. It revokes no approval,
            // disables no rail, mutates no allowlist and moves no
            // money - ProductionApprovalDriftReconciliationTest
            // V-SAFE and P-AFTER assert all of that after forty
            // sweeps.
            //
            // There are zero approval records today, so this is a
            // query returning nothing until the day CP233's table
            // has a row in it.
            try {

                const approvalDrift =
                    await reconcileApprovalDrift();

                if (approvalDrift.status ===
                    RECONCILIATION_OUTCOME.PERSISTENCE_FAILURE) {

                    // Counts only. No approval id - it is a
                    // sha256 and a log line is not where one
                    // belongs - and no error text.
                    console.error(
                        `[approval-drift] ${label}: ` +
                        "PERSISTENCE_FAILURE - drift was " +
                        "DETECTED but is NOT durable. " +
                        `processed=${approvalDrift.processed} ` +
                        `failed=${approvalDrift.persistenceFailures}`
                    );

                } else if (approvalDrift.findingsOpened > 0) {

                    // NEW findings only. A finding that was
                    // already live is not news, and saying so
                    // every tick is how a monitor becomes noise.
                    console.error(
                        `[approval-drift] ${label}: ` +
                        `processed=${approvalDrift.processed} ` +
                        `opened=${approvalDrift.findingsOpened} ` +
                        `critical=${approvalDrift.criticalFindings} ` +
                        `high=${approvalDrift.highFindings}`
                    );

                }

            } catch (error) {

                console.error(
                    `[approval-drift] ${label} crashed: ` +
                    `${error.message}`
                );

            }

            // ---- CP245: THE CONTROL-PLANE RECOVERY SWEEP ----
            //
            // The third sweep in the SAME tick. Not a second
            // timer, not a second worker, not a second drain
            // barrier - the three things CP181b and CP195 spent
            // their effort making singular.
            //
            // ---- WHAT IT LOOKS FOR, AND WHY IT HAS TO ----
            //
            // Every `needs_*` trigger in migrations 025-031 is
            // BEFORE INSERT. Not one fires on UPDATE, and
            // nothing re-validates an artifact after it is
            // written. So revoking an activation authority today
            // leaves yesterday's ELIGIBLE handoff sitting there
            // looking valid.
            //
            // CP242 still refuses to execute such a handoff -
            // CP244's RV6 proved that - so it cannot cause an
            // activation. What it can do is go unnoticed, and
            // that is the gap this closes.
            //
            // ---- IT DETECTS. IT RESOLVES NOTHING ----
            //
            // Nine SELECTs and one call to the existing
            // discrepancy store. It cannot provision, approve,
            // hand off, execute, register a validator, change a
            // rail, resolve its own finding or delete the row it
            // is reporting. Detection and resolution are
            // separate authorities and CP236 owns the second.
            //
            // ---- ITS OWN try/catch, LIKE EVERY BLOCK ABOVE ----
            try {

                const recovery = await reconcileControlPlane();

                // A sweep that could not look must never be
                // reported as a sweep that looked and found
                // nothing. The inconclusive outcomes are
                // checked FIRST and are gated on nothing.
                if (!recovery.conclusive) {

                    // Counts and detector NAMES only. Never an
                    // artifact id, never a scope, never an error
                    // message - a `pg` error names hosts, roles
                    // and databases.
                    console.error(
                        `[control-plane] ${label}: ` +
                        `${recovery.outcome} - ` +
                        `ran=${recovery.detectorsRun}/` +
                        `${recovery.detectorsTotal} ` +
                        `detected=${recovery.findingsDetected} ` +
                        `failed=${recovery.detectorsFailed.length}`
                    );

                } else if (recovery.findingsOpened > 0) {

                    // NEW findings only. A finding that was
                    // already live is not news, and saying so
                    // every tick is how a monitor becomes noise.
                    console.error(
                        `[control-plane] ${label}: ` +
                        `opened=${recovery.findingsOpened} ` +
                        `seen=${recovery.findingsSeen} ` +
                        `detected=${recovery.findingsDetected}`
                    );

                }

            } catch (error) {

                console.error(
                    `[control-plane] ${label} crashed: ` +
                    `${error.message}`
                );

            }

        }

        return summary;

    } catch (error) {

        console.error(
            `[matchmaking] reaper ${label} crashed: ` +
            error.message
        );

        return null;

    } finally {

        reaperRunning = false;

        // CP194. Paired with enterWorker above. A crash in any of
        // the five sweeps reaches here, so the barrier can never
        // be held open by a worker that already died - which
        // would turn every later shutdown into a full drain
        // timeout for no reason.
        leaveWorker();

    }

}

function startStaleMatchReaper() {

    if (reaperTimer) {
        return reaperTimer;
    }

    reaperTimer = setInterval(
        () => runReaperOnce("tick"),
        REAPER_INTERVAL_MS
    );

    // Does not hold the process open on its own.
    if (typeof reaperTimer.unref === "function") {
        reaperTimer.unref();
    }

    return reaperTimer;

}

// ============================================================
// BOT-FILL SWEEP (2026-12-13)
// ============================================================
//
// Fills WAITING practice (0-fee) matches with a bot after
// BOT_FILL_WAIT_MS. Same shape as the stale-match reaper above:
// one timer, an overlap guard, a shutdown guard, and the same
// worker accounting — but it never touches money. A fill only
// ever seats a bot in a free match; paid matches are refused
// inside fillWaitingMatchWithBot, not here.
//
// The room is told with matchmaking:update action BOT_FILLED,
// carrying the bot's public identity + AI level, so the
// searching screen can name the opponent and show the level
// before the local game starts. The bot seat is appended to
// the players list by hand: MatchService.getPlayers joins
// users, and a bot has no users row, so the join drops it.

let botFillTimer = null;
let botFillRunning = false;

async function runBotFillOnce(label) {

    if (isShuttingDown()) {
        noteWorkerRejected();
        console.log(
            `[bot-match] shutting down - fill sweep ${label} ` +
            "not started"
        );
        return null;
    }

    if (botFillRunning) {
        console.warn(
            `[bot-match] fill sweep still running - ${label} skipped`
        );
        return null;
    }

    botFillRunning = true;

    const leaveWorker = enterWorker(WORKER.BOT_FILL);

    try {

        const summary = await sweepBotFills(pgPool);

        for (const filled of summary.filled || []) {

            const roomCode = `match:${filled.matchId}`;

            let players = [];

            try {
                players = (await MatchService.getPlayers(
                    filled.matchId
                )).map((p) => ({
                    userId: p.user_id,
                    username: p.username,
                    rating: Number.isInteger(p.rating) ? p.rating : null
                }));
            } catch (error) {
                console.error(
                    `[bot-match] seat names unavailable ` +
                    `match=${filled.matchId}: ${error.message}`
                );
            }

            // The bot's seat, which getPlayers drops (no users
            // row). Rating is null by design: the bot's trophies
            // are not a rating, and the searching screen leaves
            // the line empty rather than guess.
            players.push({
                userId: filled.botUserId,
                username: filled.bot.username,
                rating: null
            });

            io.to(roomCode).emit("matchmaking:update", {
                matchId: filled.matchId,
                action: "BOT_FILLED",
                bot: filled.bot,
                botUserId: filled.botUserId,
                players
            });

            console.log(
                `[bot-match] sweep ${label} filled ` +
                `match=${filled.matchId} ` +
                `bot=${filled.bot.username} ` +
                `level=${filled.bot.aiLevel}`
            );

        }

        // ---- STALE PLAYING BOT-MATCH CLEANUP (Wave 11,
        // 2026-12-15; bounded batch + heartbeat, Step 175) ----
        // A player who leaves mid bot game leaves a PLAYING
        // row no other sweep can close (the stranded void
        // refuses it: no escrows). Closed money-free here, on
        // this existing timer and cadence, at the existing
        // stranded threshold - no new timer, no new product
        // timeout - at most BOT_STALE_CLEANUP_BATCH_LIMIT rows
        // per tick, oldest first. A live game heartbeats its
        // activity (botMatch:activity), so only idle rows age
        // out. Isolated: a cleanup failure must not stop
        // the fill sweep from reporting.
        try {

            const stale = await sweepStaleBotMatches(pgPool, {
                staleAfterMs: STRANDED_MATCH_TIMEOUT_MS
            });

            if (stale.cleaned.length > 0 || stale.failed > 0) {

                console.log(
                    `[bot-match] stale cleanup ${label}: ` +
                    `examined=${stale.examined} ` +
                    `cleaned=${stale.cleaned.length} ` +
                    `skipped=${stale.skipped} ` +
                    `failed=${stale.failed} ` +
                    `limit=${stale.limit}`
                );

            }

        } catch (error) {

            console.error(
                `[bot-match] stale cleanup ${label} crashed: ` +
                error.message
            );

        }

        return summary;

    } catch (error) {

        console.error(
            `[bot-match] fill sweep ${label} crashed: ` +
            error.message
        );

        return null;

    } finally {

        botFillRunning = false;

        leaveWorker();

    }

}

function startBotFillSweeper() {

    if (botFillTimer) {
        return botFillTimer;
    }

    botFillTimer = setInterval(
        () => runBotFillOnce("tick"),
        BOT_FILL_SWEEP_MS
    );

    // Does not hold the process open on its own.
    if (typeof botFillTimer.unref === "function") {
        botFillTimer.unref();
    }

    return botFillTimer;

}

// ============================================================
// HOUSE COMPUTER FALLBACK SWEEP (paid 1v1 + knockout, disclosed)
// ============================================================
//
// One timer drives the disclosed fallback for PAID play only:
//
//   * paid 1v1: after 10s with no human, the waiting player is
//     automatically seated against a funded, clearly labelled
//     "House Computer" through the normal joinPaidMatch escrow
//     path and ready handshake. No prompt or client event is
//     involved; the seat label is the disclosure.
//   * knockout: an open tournament with at least one human and
//     empty seats after 10s is filled with funded house bots
//     through TournamentService.register; once full it starts
//     through TournamentService.start. Bot-vs-bot bracket
//     matches are resolved server-side with a random winner.
//
// Every write goes through the existing services and settlement;
// no money moves here. Same shape as the practice bot-fill sweep:
// one handle, overlap guard, shutdown guard, worker accounting.

let houseFallbackTimer = null;
let houseFallbackRunning = false;
let houseBotMatchResolving = new Set();

function shapeHouseBotSeatedPlayers(rows) {
    return rows.map((p) => {
        const isBot = p.house_bot === true;
        return {
            userId: p.user_id,
            username: isBot
                ? houseBotDisplayName({
                    houseNumber: p.house_number,
                    publicUid: p.public_uid
                })
                : p.username,
            rating: isBot ? null
                : (Number.isInteger(p.rating) ? p.rating : null),
            level: isBot ? null
                : (Number.isInteger(p.level) ? p.level : null),
            avatar: isBot ? null
                : (typeof p.avatar === "string" ? p.avatar : null),
            houseBot: isBot
        };
    });
}

async function sweepHouseBotAutoSeats() {

    const candidates = await listPaidHouseAutoSeatCandidates(pgPool, {
        waitMs: HOUSE_BOT_FILL_WAIT_MS
    });

    for (const candidate of candidates) {

        const matchId = candidate.match_id;
        const humanId = candidate.human_id;

        // Only seat while the waiting human is actually connected:
        // they still have to pass the normal ready handshake, and
        // a disconnected wait belongs to the normal reaper/refund
        // path. Never seat a bot into an abandoned search.
        if (!onlinePlayers[humanId]) {
            continue;
        }

        try {

            const pick = await pickAvailableHouseBotForStake(pgPool, {
                entryFeeUnits: Number(candidate.entry_fee),
                excludeUserIds: [humanId]
            });

            // No funded bot available: keep waiting, never seat
            // something the house cannot cover.
            if (!pick.ok) {
                continue;
            }

            const bot = pick.bot;

            try {
                await MatchService.joinPaidMatch(matchId, bot.id, 2);
            } catch (joinError) {
                // A human may have joined first, or the match was
                // cancelled/reaped between query and lock. The join
                // transaction is the authority; try again next tick
                // only if the match is still a one-human wait.
                console.warn(
                    `[house-bot] auto-seat refused match=${matchId}: ` +
                    (joinError && joinError.message));
                continue;
            }

            houseBotIdSet.add(bot.id);

            // Bot is READY before the seated update goes out, so
            // the human's ready reply sees allPlayersReady and the
            // existing authoritative start block starts the game.
            try {
                await MatchService.readyAndCheckMatch(matchId, bot.id);
            } catch (readyError) {
                console.error(
                    `[house-bot] bot ready failed match=${matchId}: ` +
                    (readyError && readyError.message));
            }

            const rows = await MatchService.getPlayers(matchId);
            const seated = shapeHouseBotSeatedPlayers(rows);

            emitToMatch(matchId, "matchmaking:update", {
                matchId,
                action: "JOINED",
                houseBot: true,
                players: seated
            });

            console.log(
                `[house-bot] auto-seated match=${matchId} ` +
                `bot=${bot.id} seat=2`
            );

        } catch (error) {

            console.error(
                `[house-bot] auto-seat failed match=${matchId}: ` +
                (error && error.message));

        }

    }

}

async function sweepTournamentFills() {

    const tournaments = await listOpenTournamentsForHouseFill(pgPool, {
        waitMs: HOUSE_BOT_TOURNAMENT_FILL_WAIT_MS
    });

    for (const tournament of tournaments) {

        const maxPlayers = Number(tournament.max_players);
        const registered = Number(tournament.registered_players);
        const missing = maxPlayers - registered;

        if (missing <= 0) {
            continue;
        }

        const pick = await pickHouseBotsForStakes(pgPool, {
            entryFeeUnits: Number(tournament.entry_fee),
            count: missing
        });

        // Not enough funded bots for every empty seat: leave the
        // tournament open for humans and keep waiting.
        if (!pick.ok) {
            continue;
        }

        let registeredBots = 0;

        for (const bot of pick.bots) {

            try {

                const result = await TournamentService.register(
                    tournament.id, bot.id);

                if (!result || !result.success) {
                    console.warn(
                        `[house-bot] tournament register refused ` +
                        `tournament=${tournament.id} bot=${bot.id}: ` +
                        (result && result.reason));
                    break;
                }

                houseBotIdSet.add(bot.id);
                registeredBots += 1;

                const pub = result.tournament || {};

                notifyTournamentRegistration({
                    tournamentId: tournament.id,
                    registeredPlayers: Number(pub.registeredPlayers) ||
                        (registered + registeredBots),
                    maxPlayers: Number(pub.maxPlayers) || maxPlayers,
                    status: pub.status || "REGISTRATION"
                });

                console.log(
                    `[house-bot] tournament filled ` +
                    `tournament=${tournament.id} bot=${bot.id} ` +
                    `seat=${registered + registeredBots}/${maxPlayers}`
                );

            } catch (error) {

                console.error(
                    `[house-bot] tournament register failed ` +
                    `tournament=${tournament.id} bot=${bot.id}: ` +
                    (error && error.message));

                break;

            }

        }

        if (registeredBots < missing) {
            continue;
        }

        try {

            const started = await TournamentService.start(tournament.id);

            if (started && started.success) {

                if (!started.alreadyStarted) {
                    console.log(
                        `[house-bot] tournament started with house ` +
                        `bots tournament=${tournament.id} ` +
                        `matches=${(started.matches || []).length}`
                    );
                    notifyTournamentStarted({
                        tournamentId: tournament.id,
                        matches: started.matches || []
                    });
                }

            } else {

                console.error(
                    `[house-bot] tournament start refused ` +
                    `tournament=${tournament.id}: ` +
                    (started && started.reason));

            }

        } catch (error) {

            console.error(
                `[house-bot] tournament start failed ` +
                `tournament=${tournament.id}: ` +
                (error && error.message));

        }

    }

}

async function sweepTournamentBotMatches() {

    const entries = await listWaitingTournamentBotMatches(pgPool);

    for (const entry of entries) {

        const matchId = entry.matchId;
        const seats = entry.players || [];
        const bots = seats.filter((p) => p.houseBot === true);

        if (bots.length === 0 || seats.length !== 2) {
            continue;
        }

        if (houseBotStartingMatches.has(matchId) ||
            houseBotMatchResolving.has(matchId)) {
            continue;
        }

        let lastReady = null;
        let allReady = false;

        for (const bot of bots) {

            if (bot.status !== "JOINED") {
                continue;
            }

            try {

                const result = await MatchService.readyAndCheckMatch(
                    matchId, bot.userId);

                lastReady = result;

                if (result && result.allPlayersReady) {
                    allReady = true;
                }

            } catch (error) {

                console.warn(
                    `[house-bot] bot ready refused match=${matchId} ` +
                    `bot=${bot.userId}: ` +
                    (error && error.message));

            }

        }

        if (!allReady) {
            // Waiting for the human seat to ready (or the bot was
            // already READY and the human has not yet).
            continue;
        }

        if (bots.length === 2) {

            houseBotMatchResolving.add(matchId);

            try {

                const ordered = [...seats].sort(
                    (a, b) => a.seatNumber - b.seatNumber);

                if (!poolGames.has(matchId)) {
                    poolGames.set(
                        matchId,
                        await PoolMatchState.create(
                            matchId,
                            ordered.map((p) => p.userId)
                        )
                    );
                }

                // Disclosed house-vs-house bracket match: no human
                // is seated, so the server draws the winner evenly
                // and settles through the normal bracket path.
                const winner =
                    ordered[Math.floor(Math.random() * ordered.length)]
                        .userId;

                console.log(
                    `[house-bot] house-vs-house match=${matchId} ` +
                    `tournament=${entry.tournamentId} ` +
                    `random winner=${winner}`
                );

                await settlePaidMatch(matchId, winner);

            } catch (error) {

                console.error(
                    `[house-bot] house-vs-house resolve failed ` +
                    `match=${matchId}: ` +
                    (error && error.message));

            } finally {

                houseBotMatchResolving.delete(matchId);

            }

        } else if (bots.length === 1 && lastReady && lastReady.match) {

            // The human readied first and the bot's READY just
            // completed the table: start it here, through the
            // same authoritative start the human handler uses.
            await startAuthoritativeGame(
                matchId, lastReady.match, null);

        }

    }

}

function getHouseBotPlay() {

    if (!houseBotPlayRunner) {
        houseBotPlayRunner = createHouseBotPlay({
            listMatches: () => poolGames,
            isHouseBot: (userId) => isHouseBotId(userId, houseBotIdSet),
            getClock: (matchId) =>
                (matchTurnStamps.get(matchId) || {}).clock || null,
            shotClockRefusal: (matchId) => shotClockRefusal(matchId),
            emitToMatch: (matchId, event, payload) =>
                emitToMatch(matchId, event, payload),
            tableSnapshotForGame: (game) => tableSnapshotForGame(game),
            boardSnapshots,
            shotRecorder,
            recordMatchActivity,
            replayAllowanceMs: (steps) => replayAllowanceMs(steps),
            armNextTurn: (matchId, allowanceMs) =>
                armNextTurn(matchId, allowanceMs),
            turnDeadlinePayload: (matchId) => turnDeadlinePayload(matchId),
            notifyTurnChange: (matchId, playerId, turnNo) =>
                notifyTurnChange(matchId, playerId, turnNo),
            getHouseBotStrength: () => houseBotLearning.strength,
            settlePaidMatch: (matchId, winnerId) =>
                settlePaidMatch(matchId, winnerId)
        });
    }
    return houseBotPlayRunner;
}

let houseBotPlayRunner = null;
let houseBotPlayTimer = null;

async function runHouseFallbackOnce(label) {

    if (isShuttingDown()) {
        noteWorkerRejected();
        console.log(
            `[house-bot] shutting down - fallback sweep ${label} ` +
            "not started"
        );
        return null;
    }

    if (houseFallbackRunning) {
        return null;
    }

    houseFallbackRunning = true;

    const leaveWorker = enterWorker(WORKER.BOT_FILL);

    try {

        await refreshHouseBotIds();

        try {
            await sweepHouseBotAutoSeats();
        } catch (error) {
            console.error(
                `[house-bot] offer sweep ${label} crashed: ` +
                (error && error.message));
        }

        try {
            await sweepTournamentFills();
        } catch (error) {
            console.error(
                `[house-bot] tournament fill sweep ${label} crashed: ` +
                (error && error.message));
        }

        try {
            await sweepTournamentBotMatches();
        } catch (error) {
            console.error(
                `[house-bot] bot match sweep ${label} crashed: ` +
                (error && error.message));
        }

        return true;

    } finally {

        houseFallbackRunning = false;
        leaveWorker();

    }

}

function startHouseFallbackSweepers() {

    if (!houseFallbackTimer) {
        houseFallbackTimer = setInterval(
            () => runHouseFallbackOnce("tick"),
            HOUSE_BOT_OFFER_SWEEP_MS
        );
        if (typeof houseFallbackTimer.unref === "function") {
            houseFallbackTimer.unref();
        }
    }

    if (!houseBotPlayTimer) {
        getHouseBotPlay();
        houseBotPlayTimer = setInterval(() => {
            try {
                getHouseBotPlay().tick();
            } catch (error) {
                console.error(
                    "[house-bot] play tick crashed: " +
                    (error && error.message));
            }
        }, HOUSE_BOT_PLAY_TICK_MS);
        if (typeof houseBotPlayTimer.unref === "function") {
            houseBotPlayTimer.unref();
        }
    }

    return houseFallbackTimer;

}

function stopHouseFallbackSweepers() {

    if (houseFallbackTimer) {
        clearInterval(houseFallbackTimer);
        houseFallbackTimer = null;
    }

    if (houseBotPlayTimer) {
        clearInterval(houseBotPlayTimer);
        houseBotPlayTimer = null;
    }

    if (houseBotPlayRunner) {
        houseBotPlayRunner.stop();
    }

}

// Disclosed World Chat director. It reuses @8ball.bot accounts but
// never touches matches/wallets; ChatService labels every public
// message. Started only with the other production sweeps.
let houseChatDirector = null;

function startHouseChatDirector() {

    if (houseChatDirector) {
        return houseChatDirector;
    }

    if (process.env.HOUSE_CHAT_BOTS_ENABLED === "false") {
        console.log("[house-chat] director disabled by HOUSE_CHAT_BOTS_ENABLED=false");
        return null;
    }

    houseChatDirector = new HouseChatDirector({
        listAccounts: () => listHouseChatAccounts(pgPool),
        postMessage: async ({ userId, text }) => {
            const result = await chatService.postHouseBotMessage({
                userId,
                text
            });
            if (result.ok) {
                announceChatMessage(result.message, {
                    authorUserId: userId
                });
            }
            return result;
        },
        logger: console
    });

    houseChatDirector.start();
    console.log("[house-chat] disclosed World Chat director started");
    return houseChatDirector;

}

function stopHouseChatDirector() {

    if (houseChatDirector) {
        houseChatDirector.stop();
        houseChatDirector = null;
    }

}

// ============================================================
// DURABLE PLAYING ABANDONMENT SWEEP
// ============================================================
//
// A SECOND scheduler, deliberately separate from the WAITING
// reaper above. They recover different things through different
// money paths - WAITING refunds via cancelWaitingMatch, PLAYING
// forfeits via settleMatch - and merging them would put two
// accounting flows behind one switch.
//
// Same shape as the WAITING reaper otherwise: single handle,
// overlap guard, unref'd interval, per-match failure isolation.

let abandonmentTimer = null;

// The post-boot-grace one-shot that schedules the FIRST durable
// abandonment pass. Held at module scope purely so stopServer()
// can clear it - a pending forfeit must not outlive the server
// that armed it.
let abandonmentBootTimer = null;
let abandonmentRunning = false;

async function runAbandonmentOnce(label) {

    // ---- CP194: NO NEW WORK AFTER SHUTDOWN BEGINS ----
    //
    // This sweep FORFEITS matches and settles them, so starting
    // one against a closing pool is worse than starting a
    // reconciliation scan: it would abandon a settlement halfway.
    // Guarded first, before the overlap check and before any
    // query.
    if (isShuttingDown()) {

        noteWorkerRejected();

        console.log(
            `[abandon] shutting down - sweep ${label} not started`
        );

        return null;

    }

    if (abandonmentRunning) {
        console.warn(
            `[abandon] sweep still running - ${label} skipped`
        );
        return null;
    }

    abandonmentRunning = true;

    // CP194. Entered after the refusals, released in the finally
    // that clears abandonmentRunning - so a crash mid-forfeit
    // cannot hold the shutdown barrier open.
    const leaveWorker = enterWorker(WORKER.ABANDONMENT);

    try {

        // Startup goes through reconcilePlayingMatches, which
        // refuses to act until the boot grace has elapsed. Ticks
        // go straight to the sweep - by then the window has
        // passed anyway, and the service re-checks regardless.
        const summary = label === "startup"
            ? await matchAbandonment.reconcilePlayingMatches()
            : await matchAbandonment.reapAbandonedMatches();

        // A sweep that did nothing says nothing - this runs every
        // 30s and must not become background noise. `stranded` is
        // added to both the gate and the line (CP63) so a crash
        // recovery is never silent: it is the one outcome that
        // means a process died holding a live board.
        if (
            summary &&
            (summary.settled > 0 ||
             summary.failed > 0 ||
             summary.bothAbandoned > 0 ||
             summary.stranded > 0 ||
             summary.tournamentCancelled > 0)
        ) {
            console.log(
                `[abandon] sweep ${label}: ` +
                `examined=${summary.examined} ` +
                `settled=${summary.settled} ` +
                `bothAbandoned=${summary.bothAbandoned} ` +
                `stranded=${summary.stranded || 0} ` +
                `tournamentCancelled=${summary.tournamentCancelled || 0} ` +
                `failed=${summary.failed}`
            );
        }

        return summary;

    } catch (error) {

        console.error(
            `[abandon] sweep ${label} crashed: ${error.message}`
        );

        return null;

    } finally {

        abandonmentRunning = false;

        // CP194. Paired with enterWorker above.
        leaveWorker();

    }

}

function startAbandonmentSweep() {

    if (abandonmentTimer) {
        return abandonmentTimer;
    }

    abandonmentTimer = setInterval(
        () => runAbandonmentOnce("tick"),
        PLAYING_ABANDONMENT_SWEEP_INTERVAL_MS
    );

    if (typeof abandonmentTimer.unref === "function") {
        abandonmentTimer.unref();
    }

    return abandonmentTimer;

}

// ============================================================
// STARTUP
// ============================================================
//
// Extracted from a bare module-scope server.listen(3000) so the
// server can be started by a test without (a) binding a fixed
// port and (b) - far more importantly - firing the UNSCOPED
// WAITING reaper and PLAYING abandonment sweep against whatever
// database the test happens to be pointed at.
//
// Production behaviour is unchanged: the auto-start at the foot
// of this file calls startServer() with no arguments, which is
// port 3000 with sweeps on, in the same order, with the same log
// lines, as before.
//
// @param {object} [options]
// @param {number} [options.port=3000] - 0 for an ephemeral port.
// @param {boolean} [options.startSweeps=true] - when false, NO
//   reaper and NO abandonment reconciliation is scheduled. This
//   is the switch that makes a real-socket integration test safe:
//   a test can drive the scoped helpers explicitly and know that
//   nothing is sweeping production rows behind it.
// @returns {Promise<{server, io, port, close}>}

export function startServer(options = {}) {

    const {
        port: explicitPort,
        startSweeps = true
    } = options;

    // Explicit argument wins (the harness passes 0 for an
    // ephemeral port), then PORT, then 3000. A malformed PORT
    // THROWS rather than falling back - a service that quietly
    // binds the wrong port fails its health check with nothing in
    // the log explaining why.
    const port = resolvePort(process.env, explicitPort);

    // CP534L: production keeps every interface (it sits behind a
    // reverse proxy); anything else binds 127.0.0.1 unless
    // DEV_LISTEN_HOST says otherwise. Resolved before anything
    // binds, so an invalid DEV_LISTEN_HOST rejects here and is
    // reported by the autostart "[boot] failed to start" handler.
    let listen;

    try {
        listen = resolveListenHost(process.env);
    } catch (error) {
        return Promise.reject(error);
    }

    // CP534L: .env no longer supplies NODE_ENV, so a .env that
    // declares one that differs from this process is a deployment
    // that expects something it will not get - e.g. a host relying
    // on .env for "production" would otherwise boot with secure
    // cookies and HTTPS enforcement off. Refuse instead.
    const declaredNodeEnv = readDeclaredNodeEnv();

    if (declaredNodeEnv !== null &&
        declaredNodeEnv !== process.env.NODE_ENV) {
        return Promise.reject(new Error(
            `.env declares NODE_ENV=${JSON.stringify(declaredNodeEnv)} ` +
            "but this process runs with NODE_ENV=" +
            `${JSON.stringify(process.env.NODE_ENV ?? null)}. Remove ` +
            "NODE_ENV from .env and start with npm start or " +
            "npm run server"));
    }

    // ---- FAIL CLOSED ON A REAL-MONEY DATABASE ----
    //
    // FIRST, before the port is bound, before a route is
    // reachable, before a sweep is scheduled.
    //
    // The posture banner further down is deliberately non-fatal
    // and stays that way: a developer on a scratch database needs
    // the dev endpoints and a hard exit there would break every
    // local workflow. That leniency is correct for a development
    // database and indefensible for a production one, which is
    // the distinction this check adds.
    //
    // It fires ONLY when both are true: DB_NAME names a
    // real-money database AND NODE_ENV is not production. Either
    // alone is fine - a dev database unarmed is normal, and a
    // production database armed is the intended deployment. The
    // conjunction is the one combination that serves real players
    // with /test-credit live, which is exactly what `npm run
    // server` against production credentials would have produced.
    //
    // process.exit rather than throw: a throw inside startServer
    // would be caught by whatever awaits it and could surface as
    // a failed-to-start log while the process lingers. This must
    // end the process.
    const moneyPosture = describeMoneyDatabasePosture();

    if (moneyPosture.refuse) {

        for (const line of moneyDatabaseRefusalLines(moneyPosture)) {
            console.error(line);
        }

        process.exit(1);

    }

    // ---- FAIL CLOSED ON A TEST-ONLY TIMING SEAM (CP532) ----
    //
    // Same position and same rule as the check above: before the
    // port is bound and before a sweep is scheduled. The module-
    // load resolvers have already logged the override by now, but
    // nothing has run on it - this exit is what stops an armed
    // process from ever forfeiting a stake on a shortened clock.
    const overridePosture = describeTestOverridePosture();

    if (overridePosture.refuse) {

        for (const line of testOverrideRefusalLines(overridePosture)) {
            console.error(line);
        }

        process.exit(1);

    }

    // Announced at boot rather than discovered by the first user
    // as an opaque CORS failure. Not fatal: a same-origin
    // deployment behind a reverse proxy sends no Origin header
    // and works with an empty allowlist.
    if (isMisconfiguredForProduction(process.env)) {

        console.error(
            "[boot] WARNING: NODE_ENV=production and " +
            "ALLOWED_ORIGINS is empty. Every browser origin will " +
            "be REFUSED by both the REST API and the socket " +
            "handshake. Set ALLOWED_ORIGINS to the deployed " +
            "frontend origin(s), comma separated."
        );

    }

    // ---- TRUST_PROXY IS LOAD-BEARING IN THIS TOPOLOGY ----
    //
    // The deployment terminates TLS at a reverse proxy, so
    // without this setting Express cannot see the real client IP
    // OR the real scheme. Three things quietly degrade at once:
    //
    //   - req.ip becomes the proxy's address, so the auth rate
    //     limiter shares ONE bucket across every user
    //   - the same wrong address is stored against every refresh
    //     token, making the audit trail useless
    //   - req.secure is always false, so HTTPS enforcement
    //     cannot run and silently does nothing
    //
    // None of those fail loudly on their own, which is exactly
    // why this warns.
    if (process.env.NODE_ENV === "production" &&
        !isTrustProxyConfigured(process.env)) {

        console.error(
            "[boot] WARNING: NODE_ENV=production and " +
            "TRUST_PROXY is unset. Behind a reverse proxy this " +
            "means the real client IP is invisible (one shared " +
            "rate-limit bucket, a useless refresh-token audit " +
            "trail) and HTTPS cannot be enforced. Set " +
            "TRUST_PROXY=1 when exactly one proxy sits in front."
        );

    }

    // Shutdown is armed once, here, so importing this module in a
    // test does not install process-wide signal handlers.
    installSignalHandlers();

    // ---- SCHEMA ----
    //
    // Asked, not applied. Deliberately not awaited: a database
    // that is briefly unreachable must not stop the process from
    // binding its port and answering a health check.
    reportSchemaStatus();

    // ---- MAIL ----
    //
    // Built now so a missing SMTP setting is reported at boot, not
    // on the first player who asks for a reset link. Reports only:
    // without mail the server still starts, and the reset and
    // verification screens say email is unavailable.
    defaultMailer();

    // ---- SPECTATE BROADCAST DELAY (Wave 5) ----
    // Read the platform config once at boot so the first
    // match created already fixes the right watcher delay.
    // Not awaited, like the schema report: a briefly
    // unreachable database must not stop the port binding,
    // and the ready handler refreshes again (TTL) before a
    // session is created. Until a read lands the OFF
    // default stands - which is also the shipped config.
    refreshSpectateDelayConfig(true);

    return new Promise((resolve, reject) => {

        server.once("error", reject);

        server.listen({ port, host: listen.host }, () => {

    const actualPort = server.address().port;

    console.log(
        `Server running on port ${actualPort}`
    );

    console.log(
        "[boot] listening on " +
        (listen.host === undefined
            ? "all interfaces (production)"
            : `${listen.host}${listen.remote ? "" : " (loopback only)"}`)
    );

    // ---- ENVIRONMENT POSTURE ----
    //
    // Deliberately loud, and deliberately NOT fatal. Local
    // development legitimately needs the dev endpoints, and a
    // hard exit here would break every existing workflow. What
    // must never happen again is a server coming up with those
    // endpoints live and nothing on screen saying so.
    //
    // `npm start` (server/start-production.js) arms production
    // before this file loads, so this banner is the tell that
    // something was started the development way.
    const posture = describeEnvironmentPosture();

    for (const line of environmentBannerLines(posture)) {
        console.warn(line);
    }

    if (posture.armed) {
        console.log(`[boot] ${posture.message}`);
    }

    // ---- SWEEPS ----
    //
    // Both of these MOVE MONEY across every row in the database,
    // unscoped. startSweeps:false is the only way a test may
    // start this server, and the early return below is what
    // guarantees it - not a promise in a comment.
    if (!startSweeps) {

        console.log(
            "[boot] sweeps DISABLED for this instance - no " +
            "WAITING reaper, no PLAYING abandonment " +
            "reconciliation. Test harness mode."
        );

        resolve(makeHandle(actualPort));

        return;

    }

    // Startup reconciliation, inside the listen callback: the
    // pool is ready by now, and this is the first opportunity
    // before meaningful traffic. Deliberately not awaited -
    // recovering old rows must not delay accepting connections,
    // and the transaction is safe against concurrent matchmaking.
    runReaperOnce("startup");

    startStaleMatchReaper();

    // Bot fills for WAITING practice matches (free only — the
    // fill itself refuses paid matches). Started with the
    // reaper because it sweeps the same WAITING rows.
    startBotFillSweeper();

    // Disclosed House Computer fallback for paid 1v1 (offer after
    // 10s, seat only on accept) and knockout (fill empty seats
    // with house bots, resolve bot-vs-bot server-side). Started
    // inside the sweeps block so test harnesses start none of it.
    startHouseFallbackSweepers();
    runHouseFallbackOnce("startup");

    // Disclosed automated World Chat. Like the fallback sweeps,
    // this is absent from startSweeps:false test instances.
    startHouseChatDirector();

    // Season rollover cadence (wired 2026-12-14). An immediate
    // boot tick plus one tick a day roll over the most recently
    // finished season, so a restart on the 1st does not leave
    // it unpaid for up to 24h; the job is idempotent, so ticks
    // after a season is paid are no-ops.
    // Inside the sweeps block on purpose: startSweeps:false (the
    // test harness) starts no cadence, exactly like the reaper
    // and the bot-fill sweeper above. The scheduler refuses a
    // second start and an overlapping tick itself, registers as
    // a WorkerTracker worker for the shutdown drain, and reports
    // instead of throwing - a boot that cannot take a rollover
    // logs and keeps serving.
    const seasonRollover = startSeasonRolloverScheduler({
        configured: true,
        db: pgPool
    });

    console.log(
        "[season] rollover scheduler " +
        (seasonRollover.started
            ? "started (boot tick + daily tick)"
            : `not started: ${seasonRollover.reason}`)
    );

    // Replay share-token housekeeping (Wave 7): one tick a day
    // deletes expired share-token rows and revoked rows past
    // their 30-day audit retention, in bounded batches. Inside
    // the sweeps block for the same reason as the rollover
    // above; safe before migration 068 (the job reports a
    // clean skip when the table is missing), registers as a
    // WorkerTracker worker, and reports instead of throwing.
    const shareTokenSweeper = startShareTokenSweeper({
        configured: true,
        db: pgPool
    });

    console.log(
        "[share-tokens] sweeper scheduler " +
        (shareTokenSweeper.started
            ? "started (daily tick)"
            : `not started: ${shareTokenSweeper.reason}`)
    );

    // ---- DURABLE PLAYING ABANDONMENT ----
    //
    // The first pass is scheduled for AFTER the boot grace rather
    // than run now. Immediately after a restart every live match
    // looks abandoned from this process's point of view, and
    // acting on that would forfeit healthy games whose only crime
    // was being in progress when the server went down. The
    // service refuses early passes on its own too; this timer
    // simply avoids a pointless one.
    //
    // Not awaited, and unref'd: recovering old rows must never
    // delay accepting connections or hold the process open.
    abandonmentBootTimer = setTimeout(() => {
        runAbandonmentOnce("startup");
        startAbandonmentSweep();
    }, PLAYING_RECONCILIATION_BOOT_GRACE_MS);

    if (typeof abandonmentBootTimer.unref === "function") {
        abandonmentBootTimer.unref();
    }

    console.log(
        "[abandon] durable PLAYING reconciliation scheduled in " +
        `${PLAYING_RECONCILIATION_BOOT_GRACE_MS}ms ` +
        "(post-restart reconnect window)."
    );

            resolve(makeHandle(actualPort));

        });

    });

}


/** The closable handle startServer() resolves with. */
function makeHandle(port) {

    return {
        server,
        io,
        port,
        close: (opts) => stopServer(opts)
    };

}


/**
 * Shuts the instance down cleanly.
 *
 * Timers first: an interval or a pending boot one-shot that
 * outlives the server would keep sweeping - or worse, forfeit a
 * match - after the test that started it has finished.
 *
 * The shared pg pool is NOT closed by default. It belongs to
 * config/database.js and other modules in the same process may
 * still be using it; a test that owns the whole process can pass
 * { closePool: true } to release it and let the event loop drain.
 *
 * @param {object} [options]
 * @param {boolean} [options.closePool=false]
 */
export async function stopServer(options = {}) {

    const {
        closePool = false,

        // 0 preserves the immediate teardown every existing test
        // harness depends on. A real signal passes a budget.
        drainMs = 0,

        // ---- SEPARATE FROM drainMs, DELIBERATELY (CP61) ----
        //
        // drainMs defaults to 0 so existing harnesses tear down
        // immediately, and the settlement drain is skipped
        // entirely at 0. The presence barrier must NOT inherit
        // that: a test calling stopServer({ closePool: true })
        // is exactly the case where closing the pool out from
        // under an in-flight left_at write does damage.
        //
        // It costs nothing when there is nothing to wait for -
        // the loop below exits on the first check at zero.
        presenceDrainMs = SHUTDOWN_PRESENCE_DRAIN_MS
    } = options;

    // ---- IDEMPOTENT ----
    //
    // Orchestrators send SIGTERM and then SIGKILL, and a human
    // pressing Ctrl-C twice is routine. A second shutdown must
    // join the first rather than racing it into a half-closed
    // server, so the in-flight promise is returned.
    if (shutdownPromise) {
        return shutdownPromise;
    }

    shutdownPromise = (async () => {
        await performShutdown({ closePool, drainMs, presenceDrainMs });
    })();

    return shutdownPromise;

}

/** True once a shutdown has begun. Never resets. */
export function isShuttingDown() {
    return shutdownPromise !== null;
}

/**
 * How many settlements are committing right now.
 *
 * Exported so shutdown behaviour is observable in a test without
 * signalling the test runner's own process.
 */
export function inFlightSettlementCount() {
    return inFlightSettlements;
}

/**
 * How many application SWEEPS are running right now.
 *
 * ---- A DIFFERENT SCOPE FROM inFlightSettlementCount ----
 *
 * Deliberately a second accessor rather than a widening of the
 * first. They count different things and shutdown waits for them
 * at different points with different budgets:
 *
 *   inFlightSettlementCount  settlement transactions moving USDT.
 *                            Drained first, for up to
 *                            SHUTDOWN_DRAIN_MS (10s), because one
 *                            must reach COMMIT or ROLLBACK.
 *   inFlightWorkerCount      the reaper and abandonment sweeps.
 *                            Drained last, for up to
 *                            SHUTDOWN_WORKER_DRAIN_MS (5s),
 *                            because they are idempotent and the
 *                            next boot runs one immediately.
 *
 * Renaming or merging them would make the shutdown log say one
 * number for two facts that fail differently.
 *
 * Exported for the same reason inFlightSettlementCount is: so
 * shutdown behaviour is observable in a test without signalling
 * the test runner's own process.
 */
export function inFlightWorkerCount() {
    return trackedWorkerCount();
}

/** The tracker's full picture. Counts and names only. */
export function describeWorkers() {
    return describeWorkerTracker();
}

async function performShutdown({
    closePool,
    drainMs,
    presenceDrainMs = SHUTDOWN_PRESENCE_DRAIN_MS
}) {

    // CP205. First statement, and deliberately inert: a counter
    // increment that swallows its own errors. It cannot throw,
    // cannot await, and touches nothing below it, so the 9-step
    // order that follows is unchanged. Placed first only so a
    // shutdown is counted even if a later step fails.
    noteShutdownStarted();

    if (reaperTimer) {
        clearInterval(reaperTimer);
        reaperTimer = null;
    }

    if (abandonmentTimer) {
        clearInterval(abandonmentTimer);
        abandonmentTimer = null;
    }

    // House Computer fallback: stop both timers and the turn runner.
    stopHouseFallbackSweepers();

    // Disclosed World Chat director: cancel pending randomized posts.
    stopHouseChatDirector();

    if (abandonmentBootTimer) {
        clearTimeout(abandonmentBootTimer);
        abandonmentBootTimer = null;
    }

    // Season rollover cadence: stop the timer and refuse new
    // ticks. An in-flight rollover is waited on by the existing
    // WorkerTracker drain below (it registered as a worker), so
    // this adds no second barrier.
    stopSeasonRolloverScheduler();

    // Wave 5: no queued watcher broadcast outlives shutdown.
    spectateBroadcast.stop();

    // Share-token housekeeping cadence: same shape - stop the
    // timer, refuse new ticks, let the WorkerTracker drain
    // below wait on an in-flight sweep.
    stopShareTokenSweeper();

    // Queued-search releases (armQueueRelease). Each already
    // checks isShuttingDown() when it fires; clearing them here
    // means none is left pending at all. A search they would have
    // released is caught by the stale-match reaper on next boot.
    for (const timer of queueReleaseTimers.values()) {
        clearTimeout(timer);
    }
    queueReleaseTimers.clear();

    // The rate limiter's prune timer. unref'd already, so this is
    // tidiness rather than necessity - but a shutdown that leaves
    // timers behind is one that cannot be reasoned about.
    if (typeof authRateLimit.stop === "function") {
        authRateLimit.stop();
    }

    // ---- STOP ACCEPTING, THEN DRAIN ----
    //
    // server.close() stops NEW connections immediately while
    // letting established ones finish. That ordering matters:
    // dropping sockets first, as this used to do unconditionally,
    // can cut a settlement off between its wallet UPDATE and its
    // COMMIT.
    //
    // Money is the reason for the wait. settlePaidMatch owns a
    // transaction that moves real USDT; it must reach COMMIT or
    // ROLLBACK on its own. The loop below waits for the in-flight
    // count to reach zero, bounded by drainMs so a wedged
    // settlement cannot hold the process past SIGKILL.
    if (drainMs > 0) {

        if (server.listening) {
            server.close();
        }

        const deadline = Date.now() + drainMs;

        while (inFlightSettlements > 0 && Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 50));
        }

        if (inFlightSettlements > 0) {

            console.error(
                `[shutdown] ${inFlightSettlements} settlement(s) ` +
                `still in flight after ${drainMs}ms - closing ` +
                "anyway. Their transactions will be rolled back " +
                "by PostgreSQL when the connection drops."
            );

        } else {

            console.log(
                "[shutdown] all settlements committed; closing.");

        }

    }

    // Drop live sockets before closing, otherwise server.close()
    // waits on keep-alive connections that will never end.
    try {
        io.disconnectSockets(true);
    } catch {
        // Older socket.io, or already closed.
    }

    await new Promise((resolve) => io.close(() => resolve()));

    if (server.listening) {
        await new Promise((resolve) => server.close(() => resolve()));
    }

    // ---- PRESENCE BARRIER (CP61) ----
    //
    // Placed HERE, and the position is the whole point. It has to
    // be after io.close(), because closing the sockets is what
    // FIRES the 'disconnect' handlers that start these writes -
    // waiting earlier would wait for nothing. And it has to be
    // before pgPool.end(), because that is what the writes were
    // racing.
    //
    // Not a sleep. It waits on the actual outstanding handlers,
    // so it costs nothing when there are none (the first check
    // exits) and never waits longer than there is work for.
    //
    // Bounded, like the settlement drain above and for the same
    // reason: a wedged write must not hold the process past the
    // SIGKILL an orchestrator will follow up with. Missing a
    // left_at marker is bad; refusing to die is worse.
    if (presenceDrainMs > 0 && inFlightPresenceWrites > 0) {

        const deadline = Date.now() + presenceDrainMs;

        while (
            inFlightPresenceWrites > 0 &&
            Date.now() < deadline
        ) {
            await new Promise((r) => setTimeout(r, 25));
        }

        if (inFlightPresenceWrites > 0) {

            // Named consequence, not a generic warning. A missing
            // left_at is the column findAbandonedMatches
            // discovers a departed player by, and a match this
            // process no longer holds is invisible to the other
            // sweep arm - so the escrows stay LOCKED. See
            // server/tests/StrandedMatchTest.js.
            console.error(
                `[shutdown] ${inFlightPresenceWrites} presence ` +
                `write(s) still in flight after ` +
                `${presenceDrainMs}ms - closing anyway. Any ` +
                "match_players.left_at they would have written is " +
                "now lost, and the abandonment sweep cannot " +
                "discover a departed player without it."
            );

        } else {

            console.log(
                "[shutdown] all presence writes committed.");

        }

    }

    // ============================================================
    // CP194: THE APPLICATION WORKER BARRIER
    // ============================================================
    //
    // ---- CP181b, CLOSED ----
    //
    // The two barriers above drain settlements and presence
    // writes. Nothing drained the SWEEPS. runReaperOnce owns five
    // PostgreSQL-touching passes - stale waiting matches, expired
    // tournaments, unfinalised tournaments, payment events, and
    // the reconciliation scan with its run-history writes - and
    // runAbandonmentOnce forfeits and settles stranded matches.
    // Shutdown cleared their timers and then closed the pool, so
    // a sweep that happened to be mid-flight had its connection
    // pulled out from under it.
    //
    // ---- WHY HERE, AND NOT EARLIER ----
    //
    // The single invariant is: NO APPLICATION WORK MAY REQUIRE
    // THE DATABASE AFTER pgPool.end(). This is the last moment
    // before that call, and sweeps need no socket, no listener
    // and no Socket.IO - so placing the wait here protects the
    // resource that is actually about to disappear without
    // disturbing the carefully-ordered socket teardown above.
    //
    // Timers were cleared at the top of this function, so nothing
    // new can be scheduled; and both workers now check
    // isShuttingDown() before they touch the database, so an
    // already-queued timer callback refuses instead of starting.
    // This wait is therefore for the ONE sweep that was already
    // running when SIGTERM arrived.
    //
    // ---- IT IS BOUNDED, AND IT DOES NOT LIE ----
    //
    // A timeout is reported as a timeout. PostgreSQL terminating
    // a connection is NOT a worker completing, and the log must
    // never let those look the same.
    if (trackedWorkerCount() > 0) {

        const drained = await drainWorkers({
            timeoutMs: SHUTDOWN_WORKER_DRAIN_MS
        });

        if (drained.result === DRAIN_RESULT.TIMED_OUT) {

            // CP205. Inert counter; swallows its own errors and
            // changes nothing about the branch it sits in.
            noteDrainResult(drained.result);

            // Named consequence, not a generic warning. An
            // interrupted reconciliation run stays visible in
            // reconciliation_runs as started-and-never-completed
            // - completed_at is written only by completeRun, so
            // nothing fabricates a CLEAN outcome - and the next
            // boot's startup sweep re-detects whatever it missed.
            console.error(
                `[shutdown] ${drained.remaining} application ` +
                `worker(s) still running after ` +
                `${SHUTDOWN_WORKER_DRAIN_MS}ms ` +
                `(${drained.names.join(", ")}) - closing the pool ` +
                "anyway. Their statements will be terminated by " +
                "PostgreSQL. Any reconciliation run in flight " +
                "stays recorded as INCOMPLETE, which is the " +
                "truth, and the next startup sweep re-detects it."
            );

        } else {

            console.log(
                "[shutdown] all application workers completed " +
                `in ${drained.waitedMs}ms.`);

        }

    }

    if (closePool) {
        await pgPool.end().catch(() => {});
    }

}

/**
 * Warns when the database schema is behind the code.
 *
 * ---- WHY THIS DOES NOT APPLY MIGRATIONS ----
 * Running them automatically at boot is the obvious idea and the
 * wrong one. With more than one instance, N processes race the
 * same DDL on startup; and a migration failing half-way does so
 * while the server is already accepting traffic. Worse, on this
 * codebase the migrations create the tables that hold real
 * escrows - not something a restart loop should be attempting
 * unattended.
 *
 * So the deploy runs `npm run migrate` as its own explicit step,
 * and this exists so the alternative - a server running happily
 * against a schema that is missing the columns its money code
 * expects - is loud instead of silent.
 *
 * Never fatal. A server that refuses to start because it cannot
 * reach the database at that instant is worse than one that
 * starts and complains.
 */
async function reportSchemaStatus() {

    try {

        const pending = await pendingMigrations({ db: pgPool });

        if (pending.length === 0) {

            console.log("[schema] up to date.");

            return pending;

        }

        console.error(
            `[schema] WARNING: ${pending.length} migration(s) ` +
            "have NOT been applied to this database:\n  " +
            pending.join("\n  ") +
            "\n  The server is running against an OLDER schema " +
            "than this code expects.\n  Apply them with:  " +
            "npm run migrate"
        );

        return pending;

    } catch (error) {

        console.error(
            "[schema] could not determine migration status: " +
            error.message
        );

        return null;

    }

}

// ============================================================
// SIGNALS
// ============================================================
//
// Installed from startServer(), never at module scope: importing
// this file in a test must not attach handlers to the test
// runner's own process.
//
// The handler does NOT call process.exit() straight away. It runs
// the full shutdown - sweeps stopped, listener closed,
// settlements drained, sockets closed, pool ended - and only then
// lets the process end. Exiting first is precisely how an
// in-flight payout gets lost.

let signalHandlersInstalled = false;

function installSignalHandlers() {

    if (signalHandlersInstalled) {
        return false;
    }

    signalHandlersInstalled = true;

    for (const signal of ["SIGTERM", "SIGINT"]) {

        process.on(signal, () => {

            if (isShuttingDown()) {

                console.warn(
                    `[shutdown] ${signal} received again - a ` +
                    "shutdown is already running. Ignoring."
                );

                return;

            }

            console.log(
                `[shutdown] ${signal} received. Draining for up ` +
                `to ${resolveShutdownDrainMs(process.env)}ms.`
            );

            stopServer({
                closePool: true,
                drainMs: resolveShutdownDrainMs(process.env)
            })
                .then(() => {

                    console.log("[shutdown] complete.");

                    // Nothing is holding the loop open now: the
                    // timers are unref'd and cleared, the pool is
                    // ended and the listener is closed. Node
                    // exits by itself, so the code is set rather
                    // than forced.
                    process.exitCode = 0;

                })
                .catch((error) => {

                    console.error(
                        `[shutdown] failed: ${error.message}`);

                    process.exitCode = 1;

                });

        });

    }

    return true;

}


// ============================================================
// TEST INTERNALS
// ============================================================
//
// Read-only handles on the in-memory state this file owns, so a
// real-socket integration test can inspect and drive it without
// waiting 90 real seconds for a grace timer or guessing at
// private state.
//
// It exposes NO new behaviour and NO protocol event: everything
// returned already exists and is already reachable from inside
// this module. Nothing here moves money - playerGrace and
// matchAbandonment both delegate to the same settlement
// transaction they always did.
//
// Refused unless NODE_ENV is exactly "test" (CP532A - it used to
// be refused only in production, which left it available on an
// unset or mistyped environment): a test hook that can be reached
// from a live process is not a test hook.
export function __testInternals() {

    if (!testHooksEnabled(process.env.NODE_ENV)) {
        throw new Error(
            "__testInternals is a test-only accessor and must " +
            "never be used outside NODE_ENV=test (including " +
            "production)."
        );
    }

    return {
        io,
        poolGames,
        paidGameSessions,
        onlinePlayers,
        playerGrace,
        matchAbandonment,
        settlePaidMatch,

        // Wave 18: the turn-stamp mirror and the restore
        // single-flight map, so RestartBoardRestoreTest can
        // simulate a crash honestly (drop board, session AND
        // stamps/clock, as a dead process would) and prove a
        // concurrent reconnect shares one restore. Same
        // test-only gate as everything here; no new behaviour.
        matchTurnStamps,
        restoreInFlight,

        // Read-only, and a FUNCTION rather than the number: a
        // counter copied at destructure time would be frozen at
        // whatever it was when the test called __testInternals(),
        // which is exactly the moment it is least interesting.
        // Exposes no new behaviour - nothing can be set through
        // this, and the barrier itself is unreachable from here.
        presenceWritesInFlight: () => inFlightPresenceWrites,

        // 2026-12-07, QueueReleaseSocketTest: one reaper tick on
        // demand (the same function the interval runs), and how
        // many queued-search releases are pending.
        runReaperOnce: (label = "test") => runReaperOnce(label),

        // Wave 5: the watcher broadcast buffer and its config
        // cache, so a real-socket test can arm a delay before
        // a match is created (the stored key needs the
        // CHECK-widening migration, so a test cannot write it
        // through the admin route yet) and prove the queue,
        // the sanitized result and OFF-equals-today on real
        // sockets. Test-gated like everything here.
        spectateBroadcast,
        setSpectateBroadcastDelayConfig: (config) => {
            const checked =
                validateSpectateBroadcastDelay(config);
            if (!checked.ok) {
                throw new Error(checked.detail);
            }
            spectateDelayConfig = checked.value;
            spectateDelayConfigAt = Date.now();
            return spectateDelayConfig;
        },
        queueReleasePending: () => queueReleaseTimers.size
    };

}


// ============================================================
// AUTO-START
// ============================================================
//
// Preserves both existing entry points exactly:
//
//   npm run server -> node server/server.js
//   npm start      -> node server/start-production.js
//                     (arms NODE_ENV, then imports this file)
//
// Neither passes options, so both get port 3000 with sweeps on.
//
// A test opts out by setting POOL_SERVER_NO_AUTOSTART=1 BEFORE
// importing this module, then calling startServer() itself. The
// "before" matters: ESM hoists static imports above statements,
// so a test must use `await import(...)` after setting the
// variable - the same hoisting trap documented in
// start-production.js and WalletApiSecurityTest.
//
// The opt-out is REFUSED in production. A misconfigured
// environment variable must never be able to bring up a
// production process that silently never listens.

const autoStartSuppressed =
    process.env.POOL_SERVER_NO_AUTOSTART === "1";

if (autoStartSuppressed && process.env.NODE_ENV === "production") {

    console.error(
        "[boot] POOL_SERVER_NO_AUTOSTART is set but NODE_ENV is " +
        "production - ignoring it and starting normally. That " +
        "variable is a test-harness switch and has no legitimate " +
        "production use."
    );

}

if (
    !autoStartSuppressed ||
    process.env.NODE_ENV === "production"
) {

    installCrashHandlers();

    startServer().catch((error) => {

        console.error(
            "[boot] failed to start: " + error.message
        );

        process.exitCode = 1;

    });

}