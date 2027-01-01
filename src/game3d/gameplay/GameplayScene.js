import * as THREE from "three";

import PhysicsWorld3D from "../physics/PhysicsWorld3D.js";
import {
    FIXED_TIMESTEP,
    MAX_STEPS_PER_FRAME
} from "../physics/PhysicsConstants.js";
import { setBigBallNumbers, clearBallTextureCache } from "../balls/BallTextures.js";
import PoolRack, {
    HEAD_SPOT_Z,
    FOOT_SPOT_Z
} from "../balls/PoolRack.js";

import CueController3D, { CUE } from "./CueController3D.js";
import AimController3D from "./AimController3D.js";
import ShotController3D from "./ShotController3D.js";
import CueBallController from "./CueBallController.js";
import PocketController from "./PocketController.js";
import OffTableController from "./OffTableController.js";
import TurnController3D, {
    SHOT_STATE,
    MAX_SHOT_TIME
} from "./TurnController3D.js";
import InputController3D from "./InputController3D.js";
import RollingModel from "./RollingModel.js";
import {
    resolveShootPower,
    effectiveShootPower,
    canShootInput,
    DEFAULT_SHOOT_POWER,
    MIN_SHOT_POWER
} from "./ShotInput.js";
import CushionEnglishApplier from "../physics/CushionEnglish.js";
import { pocketPositions } from "../table/PoolTable.js";
import {
    validatePocketGeometry,
    testPocketApproach
} from "./PocketDiagnostics.js";

import GameRules from "../game/GameRules.js";
import ContactTracker from "../game/ContactTracker.js";
import BallInHandController from "../game/BallInHandController.js";
import { createShotResult } from "../game/ShotResult.js";
import { GAME_STATE } from "../game/GameState.js";

import { netGain } from "../../shared/money.js";
import {
    venueRules,
    pocketPreconditionGate
} from "../../../shared/venue/venueRules.js";

/**
 * How near the cue ball a press must land to pick it up for the
 * break, in table units (the ball's radius is about 0.14).
 */
const BREAK_GRAB_TOUCH = 0.42;
const BREAK_GRAB_MOUSE = 0.2;

/** Wall time in ms, for things shown for a moment. */
function wallClockMs() {
    return typeof performance !== "undefined" &&
        typeof performance.now === "function"
        ? performance.now() : Date.now();
}

// Pure module - no Three.js, no DOM, no socket.io - so importing
// it here does not compromise running this scene headless on the
// server. It only ever touches a socket that is handed to it.
import PoolNetworkAdapter from "../network/PoolNetworkAdapter.js";

import GameplayCamera from "../camera/GameplayCamera.js";
import { CameraModes } from "../camera/CameraModes.js";

import AimPowerUI from "../ui/AimPowerUI.js";
import ShootButton from "../ui/ShootButton.js";
import CueBallEnglishUI from "../ui/CueBallEnglishUI.js";
import PocketCallUI from "../ui/PocketCallUI.js";
import GameplayHUD from "../ui/GameplayHUD.js";
import AimGuideSkin from "../ui/AimGuideSkin.js";
import { CueHold, onCue } from "../ui/cueHold.js";
import MouseAim from "../ui/mouseAim.js";
import {
    applySeatNames,
    buildHudModel,
    displaySeatName,
    resolveLocalSeat
} from "../ui/HudModel.js";
import { WaitingFeedbackTracker } from "../ui/waitingFeedback.js";

// What the waiting strip says before the match clock starts: the
// server starts the break's thirty seconds only once both players
// have the table open. Same shape as a waitingFeedback answer.
const TABLE_WAIT_FEEDBACK = Object.freeze({
    key: "TABLE_WAIT",
    tone: "busy",
    text: "Waiting for your opponent to reach the table…",
    persist: true
});

// ============================================================
// GAMEPLAY SCENE
// ============================================================
//
// Composition root for local gameplay. Owns the physics world,
// the rack and every controller, and drives them in the right
// order each frame.
//
// Ordering matters:
//   1. physics step        - Rapier is authoritative
//   2. sync meshes         - but never for balls being animated
//   3. pockets             - detect and animate drops
//   4. turn state          - rest detection
//   5. aim + cue           - visuals follow the resolved state
//
// Meshes are only ever driven FROM physics, never the reverse.
// The single exception is the pocket drop, where the body has
// been removed and the mesh is animated on its own - and those
// balls are explicitly skipped in the sync loop.
//
// Exposes step(delta) so it can slot into Pool3D's existing
// physics hook without changing Pool3D's loop.

const _cueBallPos = new THREE.Vector3();

// Render interpolation: a ball that moved further than this in one
// substep was placed, not rolled - the fastest shot moves a ball
// 42 u/s x 1/480 s = 0.0875 - and is drawn where it is at once.
const INTERPOLATION_TELEPORT_SQ = 0.12 * 0.12;

const _interpolationFrom = new THREE.Quaternion();
const _interpolationTo = new THREE.Quaternion();

/**
 * How long the next turn's clock may run while this device is still
 * replaying the last shot, before the replay is skipped
 * (2026-12-07). See _replayIsCostingTheTurn().
 */
export const REPLAY_LAG_GRACE_MS = 1500;

export default class GameplayScene {

    constructor(physicsWorld, options = {}) {

        const {
            scene,
            camera = null,
            domElement = null,
            container = null,

            // Existing, already-authenticated NetworkManager.
            // Injected rather than imported: GameplayScene runs
            // headless on the server, and importing the client
            // network layer would drag socket.io and localStorage
            // in with it.
            networkManager = null,

            // Injected so the scene stays headless-safe and the
            // wallet read is trivially stubbable in tests.
            walletClient = null,

            // Draw balls between their last two physics substeps
            // (see _syncBallMeshes). On wherever the scene is drawn
            // - a camera and a canvas - and off for the server's
            // headless simulation, whose meshes are never seen and
            // stay exactly on their bodies.
            interpolate = camera !== null && domElement !== null
        } = options;

        this.physicsWorld = physicsWorld;
        this.scene = scene;

        this.rack = new PoolRack(physicsWorld, scene);

        // Step458B: ball numbers are canvas textures; if the
        // Barlow Condensed webfont had not landed when the
        // rack was drawn, numerals sit in a fallback face
        // forever (cached). Redraw once the font is ready.
        if (typeof document !== "undefined" && document.fonts &&
            typeof document.fonts.load === "function") {
            const drawnInFont = typeof document.fonts.check ===
                "function" &&
                document.fonts.check(
                    '800 100px "Barlow Condensed"');
            if (!drawnInFont) {
                document.fonts.load(
                    '800 100px "Barlow Condensed"'
                ).then(() => {
                    clearBallTextureCache();
                    for (const ball of this.rack.balls || []) {
                        if (typeof ball.refreshTexture ===
                            "function") {
                            ball.refreshTexture();
                        }
                    }
                }).catch(() => {});
            }
        }

        this.pockets = new PocketController(
            physicsWorld,
            this.rack
        );

        // Reads the pocket controller to know which balls are not
        // eligible - a potted, dropping or parked ball is not an
        // escaped one. It decides nothing about pockets, and
        // PocketController does not know it exists.
        this.offTable = new OffTableController(
            this.rack,
            this.pockets
        );

        // Everything that must run at SIMULATION resolution, in
        // the order it has to run in. Bound once and handed to
        // physicsWorld.step() every frame.
        //
        // Reads this.pockets / this.rolling at call time rather
        // than capturing them, so a controller swapped out later
        // cannot leave a stale reference wired to the physics
        // loop.
        //
        // ---- ORDER ----
        //
        // Detection first: a ball captured on this substep is in
        // pockets.animating by the time the rolling model looks at
        // the rack, so the model skips it instead of writing to a
        // body that is about to be removed from the world.
        //
        // Rolling second, with FIXED_TIMESTEP - the length of the
        // substep that just ran, not the frame's render delta.
        this._afterSubstep = (steps) => {

            // ---- CONTACT OBSERVATION IS A PHYSICS QUESTION ----
            //
            // This ran once per rendered FRAME. A contact pair only
            // exists while two colliders are inside the narrow
            // phase's reporting distance, and a fast cue ball
            // crosses that band in fewer than the 8 substeps a
            // frame contains - so the pair could open and close
            // entirely between two samples.
            //
            // The tracker then latched onto whatever it DID see
            // later, which is worse than seeing nothing: measured
            // on 21 straight cue-into-ball-1 shots, 2 recorded ball
            // 13 from the far parked cluster as the first contact.
            // firstContactBall feeds GameRules' foul adjudication,
            // so that is a legally potted ball scored NO_CONTACT or
            // as a wrong-ball hit.
            //
            // Runs FIRST, before detect() removes a potted ball's
            // collider, so a contact and a pot on the same substep
            // are both seen. Both of the tracker's outputs latch
            // once - firstContactBall is guarded on being null and
            // railContact returns early - so sampling more often
            // cannot double-count.
            //
            // The isBallsMoving() gate is unchanged: it is what
            // stops balls resting in contact from registering
            // before the shot starts.
            if (this.turn.isBallsMoving()) {
                this.contacts.update();
                // WS6: side-spin grip on a cushion touch, once
                // per touch. Same gate as the contact observation
                // above, so a resting ball is never nudged.
                this.cushionEnglish.apply(this.rack.balls);
                // V3 fix (2026-12-13): keep the rack awake while
                // the shot is running. Rapier puts a still ball
                // to sleep after a fixed number of still
                // substeps, and a body that slept mid-shot
                // resolves its next contact differently from one
                // that never slept (wake-on-contact path, frozen
                // warm-start impulse) - even when the sleep
                // itself is symmetric on both sides, the solver
                // state it leaves behind is not. The client
                // world and the server world step different
                // numbers of substeps between shots, so the same
                // ball sleeps at a different substep, or is
                // asleep at shot start, on one side only. Waking
                // every ball on every substep of the shot removes
                // sleep from the shot entirely: the solver then
                // sees only body state, which is bit-identical
                // on both sides. Sleep still works between
                // shots - this gate is off once the balls stop,
                // and the strike itself wakes the rack too (see
                // ShotController3D.executeShot) - so a settling
                // ball still comes to rest and sleeps as before.
                for (const ball of this.rack.balls) {

                    if (ball.body) {
                        ball.body.wakeUp();
                    }

                }
            }

            this.pockets.detect();

            // ---- AFTER detect(), AND THAT IS THE RULE ----
            //
            // The pocket sensors sit OUTSIDE the playing area - a
            // ball on its way into one is legitimately past the
            // bounds - so the only thing distinguishing a pot from
            // an escape is that the sensor claimed it first, on
            // this same substep. Move this line above detect() and
            // every potted ball is reported as having left the
            // table.
            this.offTable.detect();

            this.rolling.update(FIXED_TIMESTEP);

            // Presentation, and last: if the next substep is the
            // frame's final one, keep where every ball is now - the
            // pose that final substep starts from. Read after
            // detect(), so a ball potted on this substep (its body
            // already gone) is skipped, never read.
            if (this._interpolate && this._nextSubstepIsLast(steps)) {
                this._capturePoses(this._poseFrom);
            }
        };

        // ---- RENDER INTERPOLATION (2026-12-07) ----
        //
        // The pose each ball had one substep before the newest -
        // where the final substep of the frame started from - and
        // a second set taken as the frame begins, which is that
        // pose when the frame runs a single substep. See
        // _syncBallMeshes.
        this._interpolate = interpolate === true;
        this._poseFrom = new Map();
        this._poseStart = new Map();

        // Zero gravity plus a locked Y axis means no normal force
        // and therefore no cloth friction, so Rapier cannot turn
        // sliding into rolling on its own. This applies the
        // rolling constraint to the rigid bodies - not the meshes.
        this.rolling = new RollingModel(
            this.rack,
            this.pockets
        );

        this.aim = new AimController3D(scene);

        // §5 venue strictness profile for this match. The
        // disabled default (full guide, no precondition) is
        // today's behaviour; main3d hands the real profile
        // in via setVenueStrictness() once the config is
        // fetched. Both seats derive the same profile from
        // the same entry fee - never per-player.
        this.venueProfile = venueRules(0, null);

        // The design board's look for the aim guides (ARENA). In a
        // browser only - the headless server simulation draws
        // nothing, and the skin decides nothing.
        this.aimSkin = typeof document !== "undefined"
            ? new AimGuideSkin(this.aim)
            : null;

        this.shot = new ShotController3D(this.rack, this.aim);

        this.cueBall = new CueBallController(
            this.rack,
            this.pockets
        );

        this.turn = new TurnController3D(
            this.rack,
            this.pockets,
            this.offTable
        );

        this.cue = new CueController3D(scene);

        this.gameplayCamera = camera
            ? new GameplayCamera(camera)
            : null;

        this.input =
            domElement && camera
                ? new InputController3D(domElement, camera)
                : null;

        // The finger holding the cue, if one is (ui/cueHold.js).
        this._cueHold = null;

        // When the cue follows the mouse and when it stays still
        // (ui/mouseAim.js). Only ever used by a mouse.
        this.mouseAim = new MouseAim();

        // The last power THIS player actually fired with. It is
        // the SHOOT button's default and what the power bar shows
        // before a drag (ShotInput.effectiveShootPower), so the
        // default stroke is visible and is the player's own last
        // choice - not a hidden constant behind a bar reading 0
        // (live sweep, 15 Dec 2026). Survives resetGame on
        // purpose: it is a player preference, not match state.
        this._lastShotPower = DEFAULT_SHOOT_POWER;

        // Turn-transition wait (balls moving / opponent to act):
        // when the current wait began, so the strip can say how
        // long it has been instead of leaving a bare table with
        // the controls vanished (live sweep, 15 Dec 2026).
        this._transitionWaitKey = null;
        this._transitionWaitSince = 0;

        this.powerUI = container
            ? new AimPowerUI(container)
            : null;

        // WS6 P0: the SHOOT button - the backup to drag that is
        // visible before any gesture. Wired in _wire(), next to
        // the power meter, to the same _fireShot() the drag
        // release uses.
        this.shootButton = container
            ? new ShootButton(container)
            : null;

        // WS6: side spin off a cushion, applied once per touch.
        // Pure state + Rapier queries, no DOM: safe headless.
        this.cushionEnglish = new CushionEnglishApplier(
            physicsWorld
        );

        // WS6: zoomed pocket view (FineAim ZOOM). Null while off;
        // a THREE.Vector3 over the pocket while on.
        this._zoomPocket = null;
        this._zoomPrevMode = null;

        this.englishUI = container
            ? new CueBallEnglishUI(container)
            : null;

        this.pocketCallUI = container
            ? new PocketCallUI(container)
            : null;

        // The 8-ball call is made by tapping the pocket on the table
        // (2026-12-07), so its rings are laid over the pockets
        // through this camera, in this container's pixels.
        this._viewCamera = camera;
        this._overlay = container;

        // Last state the pocket selector was told about, so the
        // per-frame sync writes to the DOM only on a transition.
        // Same shape as _englishGate, and for the same reason.
        this._callState = null;

        // Last ball-in-hand state the english widget was told
        // about. Kept so step() can react to the TRANSITION rather
        // than writing to the DOM on every frame - five different
        // code paths call ballInHand.begin(), and one hook that
        // cannot miss any of them is safer than five that could.
        this._englishGate = null;

        this.hud = container
            ? new GameplayHUD(container, {
                onRematch: () => this.resetGame(),
                onReset: () => this.resetGame(),

                // EXIT & FORFEIT. See requestExit().
                onExit: () => {
                    this.requestExit();
                },

                // Pass-through only. The scene does not know what
                // a tournament is and does not gain a way to find
                // out - it forwards a button press to whoever
                // wired onTournamentRequested and stops there. No
                // gameplay or network behaviour is attached.
                onTournament: () => {

                    if (typeof this.onTournamentRequested ===
                        "function") {

                        this.onTournamentRequested();

                    }

                }
            })
            : null;

        // Assigned by main3d when a table is a bracket match.
        // Null on every 1v1, where the button is hidden anyway.
        this.onTournamentRequested = null;

        // ---- PRACTICE AGAINST THE COMPUTER (2026-12-07) ----
        //
        // Set by PracticeMatch for the length of a practice game: a
        // function answering whether the person at this screen may
        // aim, charge, place, spin or call a pocket right now. It
        // says no on the computer's turn, so a stray touch cannot
        // move the computer's cue. Null - the usual case, and every
        // match for money - lets everything through as before.
        this.inputGate = null;

        this.lastSummary = { potted: [], scratched: false };

        // Rules OBSERVE physics - they never drive it. Everything
        // here reads results that Rapier has already produced.
        this.rules = new GameRules();

        this.contacts = new ContactTracker(
            physicsWorld,
            this.rack
        );

        this.ballInHand = new BallInHandController(
            this.rack,
            this.pockets,
            scene
        );

        // Raised only while an INBOUND pool:cueBallPlaced is being
        // applied, so the placement hook can tell a placement this
        // player made from the server's own broadcast coming back
        // through the same code path - see _onCueBallPlaced().
        this._applyingRemotePlacement = false;

        // Network adapter, attached later by initializeNetwork().
        // Null means OFFLINE: local gameplay is the authority and
        // behaves exactly as it always has.
        this.net = null;

        // ---- WHICH SEAT THIS BROWSER OCCUPIES (CP269) ----
        //
        // Resolved once, in initializeNetwork(), from the seat map
        // the server sent with paidGame:started and the
        // authenticated user id. Null means unknown, which is the
        // true state offline and in a hot-seat game.
        //
        // Display only. canShoot() still compares user ids on the
        // adapter and the server still derives identity from the
        // socket handshake, so a wrong value here can mislabel
        // this browser's own HUD and nothing else.
        this.localSeat = null;

        this.networkManager = networkManager;
        this.walletClient = walletClient;

        // ---- CP530E: THE NETWORK WAIT ----
        //
        // Holds only the id of the shot in flight and whether it
        // has been answered. No timer, no clock, no second source
        // of truth about the board - see waitingFeedback.js.
        //
        // Constructed unconditionally, including offline: with no
        // shot ever sent it reports no wait, which is correct for a
        // game that has no server to wait for.
        this._waiting = new WaitingFeedbackTracker();

        // ---- SHOT CLOCK (server/net/ShotClock.js) ----
        //
        // The last timeout the server announced, for the HUD's
        // "TIME'S UP" banner. Display only: the server has already
        // moved the turn; this just says why. Cleared by the next
        // accepted shot.
        this._timeoutNotice = null;
        this._timeoutSeq = 0;

        // The match whose shot clock this client has seen running.
        // Until it has, a network match's break is waiting for the
        // opponent's table, and the HUD says so.
        this._clockSeenForMatch = null;

        // Server result held while the visual shot plays out -
        // see _onServerShotResult().
        this._pendingServerResult = null;
        this._placementForHeldResult = null;

        // ---- OPTIMISTIC STROKE (2026-12-14) ----
        //
        // The clientShotId of a shot this player sent AND struck
        // locally before the server answered, or null. The
        // shooter's stroke used to start only when
        // pool:shotAccepted came back, so every shot paid a full
        // round trip of dead cue before anything moved (physics
        // investigation, issue 2c). Now _fireShot() strikes at
        // release and pre-claims the id, so the accepted
        // broadcast - which echoes the same direction, power and
        // english the player just played - is recognised as the
        // shot already on screen and does not strike twice.
        //
        // Authority is unchanged: nothing local is sent back,
        // the result still reconciles the board at settle, and
        // a rejection naming this id rolls the table back to
        // the server's board (see _onShotRejected). Cleared by
        // the result, the rejection, or match end.
        this._optimisticShotId = null;

        // WALL-CLOCK time the held result has been waiting, used
        // only by _abandonStalledReplay(). Deliberately real time
        // and not simulated time: the question it answers is "has
        // the cosmetic replay stopped keeping up with the player",
        // which is a real-time question.
        this._heldResultWallClock = 0;

        // The newest server shotSequence admitted so far, or null
        // before any authoritative state has arrived. Compared
        // against on every inbound snapshot so a message that
        // crossed a newer one in flight cannot move the table
        // backwards - see _admitAuthoritativeSequence().
        this._authoritativeSequence = null;

        // WHICH MATCH that sequence belongs to. A shotSequence
        // counts shots within one PoolMatchState and restarts from
        // zero in the next, so the high-water mark above is only
        // comparable against states from the same match - see
        // _admitAuthoritativeMatch().
        this._authoritativeMatchId = null;

        this.lastServerResult = null;
        this.lastShotPayload = null;
        this.lastRejection = null;

        // ---- WHY THE SHOT DID NOT FIRE (2026-12-14) ----
        //
        // Every refusal path used to return silently, so a
        // refused shot looked exactly like a broken control.
        // _showShotNotice() parks a short banner here; the HUD
        // model carries it (shotNotice) and buildShotMessage()
        // renders it. Display only - no gate reads it.
        this._shotNotice = null;
        this._shotNoticeSeq = 0;
        this.lastReconciliation = null;
        this.lastGameOver = null;
        this.matchResult = null;

        this._wire();

        this.turn.ready();

    }

    static async create(options) {

        const physicsWorld = await PhysicsWorld3D.create();

        return new GameplayScene(physicsWorld, options);

    }

    // --------------------------------------------------------
    // Network mode
    // --------------------------------------------------------

    /**
     * Binds this scene to a live server match.
     *
     * Creates the adapter over the EXISTING authenticated socket.
     * No io() call, no token handling and no second connection -
     * NetworkManager owns all of that, and this only borrows it.
     *
     * Gameplay callbacks are deliberately NOT bound here yet; the
     * adapter's own listeners attach with null handlers, so
     * inbound events are received and dropped until the next task
     * wires them.
     *
     * @param {string} matchId - from NetworkManager.matchId,
     *   which the server supplied via paidGame:started. Never
     *   invented locally.
     * @param {string} [localPlayerId] - the authenticated user id
     *   (AuthClient.userId), passed in rather than read here so
     *   this class keeps no localStorage dependency. It drives
     *   only the client's own isMyTurn display gate: the server
     *   takes identity from socket.data.userId and ignores
     *   anything the client claims, so a forged value can do
     *   nothing except confuse the forger's own UI.
     * @param {NetworkManager} [networkManager]
     * @returns {PoolNetworkAdapter|null} null if refused.
     */
    initializeNetwork(
        matchId,
        localPlayerId = null,
        networkManager = this.networkManager
    ) {

        if (!matchId) {

            console.warn(
                "[pool-net] initializeNetwork() needs a matchId " +
                "- staying OFFLINE."
            );

            return null;

        }

        // Already bound to this match: idempotent, so a repeated
        // paidGame:started or a re-entered scene cannot stack a
        // second adapter on the same socket.
        if (this.net && this.net.matchId === matchId) {
            return this.net;
        }

        // Bound to a DIFFERENT live match. Silently switching
        // would point the adapter at another match while the
        // current one is still staked, so refuse and say so.
        if (this.isNetworkMatch) {

            console.error(
                "[pool-net] refusing to switch match: already " +
                `in ${this.net.matchId}, asked for ${matchId}. ` +
                "Leave the current match first."
            );

            return null;

        }

        const manager = networkManager || this.networkManager;

        if (!manager || !manager.socket) {

            console.error(
                "[pool-net] no authenticated socket available " +
                "- staying OFFLINE. Connect NetworkManager first."
            );

            return null;

        }

        this.networkManager = manager;

        // Reuse an adapter left over from a previous match rather
        // than allocating another one over the same socket.
        if (!this.net) {
            this.net = new PoolNetworkAdapter(manager);
        }

        // Bound BEFORE joinMatch(), which requests a sync - the
        // response would otherwise arrive with no handler.
        // Assignment, so re-initialising cannot stack listeners.
        this._bindNetworkHandlers(this.net);

        // joinMatch() sets matchId + localPlayerId, calls the
        // adapter's own connect() (which binds to the existing
        // socket and is a no-op if already bound), and requests
        // the authoritative board.
        this.net.joinMatch(matchId, localPlayerId);

        // The seat map is authoritative and already here: the
        // server's paidGame:started payload lists every userId
        // with its seatNumber, and NetworkManager stored it.
        // Until now nothing read it.
        //
        // A seat is only accepted when the id matches exactly and
        // the seat is a real integer. Anything else leaves
        // localSeat null, so the HUD stays silent rather than
        // labelling a seat it cannot identify.
        this.localSeat = resolveLocalSeat(
            manager && manager.matchPlayers,
            localPlayerId
        );

        // The same roster names the two seats, so the player cards
        // show usernames. Display only, like localSeat.
        applySeatNames(this.rules, manager && manager.matchPlayers);

        console.log(
            "[pool-net] initialised:",
            this.net.describe()
        );

        return this.net;

    }

    // --------------------------------------------------------
    // Server events
    // --------------------------------------------------------

    /**
     * Routes the adapter's callbacks into the existing gameplay
     * systems. Every handler is an assignment, so calling this
     * twice replaces rather than stacks.
     */
    _bindNetworkHandlers(net) {

        net.onShotAccepted((p) => this._startNetworkShot(p));

        net.onShotRejected((p) => this._onShotRejected(p));

        net.onShotResult((p) => this._onServerShotResult(p));

        net.onTurnChanged((p) => this._onTurnChanged(p));

        net.onBallInHand((p) => this._onBallInHand(p));

        net.onCueBallPlaced((p) => this._onCueBallPlaced(p));

        // Reconnect and mid-match sync share the ONE
        // reconstruction path with shot results.
        net.onSyncState((p) => this._onSyncState(p));

        net.onGameOver((p) => this._onGameOver(p));

        net.onMatchVoided((p) => this._onMatchVoided(p));

    }

    /**
     * Plays a server-APPROVED shot through the existing cue and
     * shot controllers.
     *
     * This is the only place a network shot becomes visible, and
     * it is identical for the local player and the opponent. The
     * local player reaches it after the server accepts what they
     * sent; the opponent reaches it from the same broadcast. That
     * is deliberate - one code path means a remote shot cannot
     * drift from a local one, and it needs no mouse input because
     * direction and power come from the payload, not the pointer.
     *
     * Payload (server/game/PoolMatchState.js beginShot()):
     *   { matchId, shotId, serverShotId, player,
     *     direction: {x, z}, power, englishX, englishY }
     *
     * `shotId` carries the clientShotId the shooter generated.
     */
    _startNetworkShot(payload) {

        // A shot is being played: whatever timeout came before it
        // is old news for the banner.
        this._timeoutNotice = null;

        const dir = payload && payload.direction;

        if (
            !dir ||
            !Number.isFinite(dir.x) ||
            !Number.isFinite(dir.z) ||
            !Number.isFinite(payload.power)
        ) {

            console.warn(
                "[pool-net] ignoring malformed shotAccepted:",
                payload
            );

            return false;

        }

        // First gate, before anything is touched. A duplicated
        // broadcast or a reconnect replay must not strike twice.
        if (!this.net.claimShot(payload.shotId)) {

            console.warn(
                "[pool-net] duplicate shotAccepted ignored:",
                payload.shotId
            );

            return false;

        }

        this.lastShotPayload = payload;

        // The SERVER's direction, not the local aim vector - on
        // the opponent's screen they are unrelated.
        this.aim.direction.set(dir.x, 0, dir.z).normalize();

        this.shot.setPower(payload.power);

        // ---- THE SERVER'S ENGLISH, AND IT IS APPLIED ----
        //
        // This used to say no spin was applied by the physics.
        // That stopped being true when the strike model landed:
        // ShotController3D now turns these two fields into an
        // angular velocity through CueStrike, so what arrives here
        // decides whether the stroke draws, follows or runs.
        //
        // Which is why it must be the SERVER's value, like the
        // direction above. The server validated it, simulated with
        // exactly it, and sends it to both browsers - so the
        // shooter and the opponent replay one shot rather than two
        // that merely started the same way.
        //
        // `|| 0` keeps an older server, which broadcast no english
        // at all, rendering as centre-ball instead of NaN.
        //
        // ---- APPLIED, NOT JUST RECORDED (2026-12-14) ----
        //
        // Until now this block only STORED the values in
        // lastShotEnglish, which nothing ever read, and never
        // called shot.setEnglish(). The shooter's replay was
        // correct only by accident - their english was still set
        // from aiming - while the opponent replayed every spin
        // shot as centre-ball and then teleported to the server
        // board at reconcile (physics investigation, issue 3).
        // The comment above described the intent; the code did
        // not do it. setEnglish() is the application.
        //
        // It cannot leak into the next player's input:
        // shot.reset() clears english, and it runs on shot
        // completion, on rejection, and on the SHOOTING
        // watchdog - every path out of this stroke.
        this.shot.setEnglish(
            payload.englishX || 0,
            payload.englishY || 0
        );

        this.lastShotEnglish = {
            x: Number.isFinite(payload.englishX) ? payload.englishX : 0,
            y: Number.isFinite(payload.englishY) ? payload.englishY : 0
        };

        // ---- THE SERVER'S CALLED POCKET ----
        //
        // Applied for the same reason as the direction and the
        // english above: both browsers must replay ONE shot. This
        // is presentation and state reconciliation only - the
        // 8-ball verdict is reached by the server's own GameRules
        // over its own physics, and nothing on this side decides
        // it.
        //
        // `?? null` rather than `|| null`, because pocket 0 is a
        // real nomination and must not be read as "no call".
        this.shot.setCalledPocket(payload.calledPocket ?? null);

        // Both browsers show the nomination the SERVER broadcast.
        // Presentation only - setSelected does not emit, so this
        // cannot write back into the controller it came from, and
        // nothing here decides the 8-ball outcome.
        if (this.pocketCallUI) {
            this.pocketCallUI.setSelected(
                payload.calledPocket ?? null);
        }

        // The opponent's shot: show which pocket they named.
        if (!this.net.isMyTurn && !this.rules.openTable &&
            Number.isInteger(payload.calledPocket)) {

            const shooter = this.rules.getCurrentPlayer();

            // Masked like their seat card (decision 12) - this
            // preview names the opponent mid-match.
            this.previewCalledPocket(
                payload.calledPocket,
                shooter && typeof shooter.name === "string"
                    ? displaySeatName(
                        shooter.name, shooter.id, this.localSeat,
                        shooter.houseBot === true
                    ).toUpperCase() : null);

        }

        // takeShot() only admits a shot from POWERING. The local
        // shooter was returned to AIMING when the release was
        // sent, and the opponent was never powering at all, so
        // both need this transition.
        this.turn.beginPowering();

        const started = this.takeShot();

        if (!started) {

            console.warn(
                "[pool-net] visual shot refused by the local " +
                "shot controller:", this.net.describeShot()
            );

        }

        return started;

    }

    _onShotRejected(payload) {

        this.lastRejection = {
            reason: (payload && payload.reason) || "UNKNOWN",
            shotId: payload && payload.clientShotId,
            at: Date.now()
        };

        // CP530E. A rejection IS an authoritative answer, so it ends
        // the wait - but only for the shot it names. answered()
        // returns false for an older id and leaves a newer shot's
        // wait standing, which is the same correlation the adapter
        // applies to pendingShot (CP530B). The id is read from the
        // same field the adapter reads, two lines above.
        const answeredMine = this._waiting.answered(payload && payload.clientShotId);

        // ---- A REJECTION THE PLAYER CAN SEE (2026-12-14) ----
        //
        // Server rejections used to reach only lastRejection
        // and the console; on screen the shot simply did not
        // happen. When the rejection answers THIS player's
        // shot, say why in the banner. Copy is mapped from the
        // stable reason code - raw server text never renders.
        if (answeredMine) {

            const detail = {
                NOT_YOUR_TURN: "It is not your turn",
                WAITING_FOR_OPPONENT:
                    "Waiting for your opponent",
                TIME_EXPIRED: "The shot clock ran out",
                SHOT_IN_PROGRESS:
                    "A shot is already in progress",
                DUPLICATE_SHOT: "That shot was already sent",
                STALE_TURN: "The turn had already moved on",
                NOT_BALL_IN_HAND:
                    "Place the cue ball first",
                MATCH_NOT_PLAYING: "The match is not playing",
                SIMULATION_FAILED:
                    "The server could not play that shot - try again"
            }[this.lastRejection.reason] ||
                "The server refused that shot";

            this._showShotNotice("SHOT REFUSED", detail);

        }

        // ---- OPTIMISTIC ROLLBACK (2026-12-14) ----
        //
        // A rejection naming the shot this player struck
        // optimistically means the balls on screen are rolling
        // through a shot that never happened. The banner above
        // says why; this puts the table back. The recovery is
        // the same one the late-rejection path below uses -
        // turn.reset() out of whatever state the stroke reached
        // (SHOOTING, BALLS_MOVING, or already settled to
        // AIMING), close the unjudged record so no local verdict
        // is derived - plus a sync request, because a
        // pre-accept rejection carries no board of its own. The
        // syncState reply is the authoritative pre-shot table
        // and applies immediately: reset() left the machine in
        // WAITING, so _receiveAuthoritativeState does not hold
        // it for a visual shot that is being abandoned.
        //
        // A rejection carrying a board falls through to the
        // existing recovery below, which applies that board
        // directly; only the flag is cleared here.
        const optimisticRefused =
            this._optimisticShotId !== null &&
            payload &&
            String(payload.clientShotId) ===
                String(this._optimisticShotId);

        if (optimisticRefused) {

            this._optimisticShotId = null;

            if (!payload.state) {

                this._pendingServerResult = null;
                this._placementForHeldResult = null;

                this.turn.reset();
                this.rules.closeUnjudgedShot();
                this.shot.reset();
                this._rearmEnglishUI();
                this._rearmPocketCallUI();

                if (this.powerUI) {
                    this.powerUI.setVisible(false);
                }

                this.aim.setVisible(true);

                // If the socket is gone this returns false and
                // the board stays wrong until the reconnect
                // sync - the same repair every other missed
                // answer already relies on.
                this.net.requestSync();

                return;

            }

        }

        // ---- A REJECTION THAT ARRIVES TOO LATE ----
        //
        // A rejection carrying a board is one the server raised
        // AFTER it had already told both clients to start the shot.
        // By the time it lands, this client is in BALLS_MOVING (or
        // SHOOTING), replaying a shot the server never simulated -
        // and the two calls below cannot help, because
        // cancelPowering() only acts from POWERING and ready() only
        // from WAITING or SHOT_COMPLETE. That is the whole of CP35
        // finding A2: the recovery existed but was guarded to
        // states the client had already left.
        //
        // ---- THE SAME RECOVERY THE STALLED REPLAY USES ----
        //
        // turn.reset() then _applyServerResult(), in that order,
        // is exactly what _abandonStalledReplay() does and for the
        // same reason: reset() leaves BALLS_MOVING by setting
        // WAITING WITHOUT going through _completeShot(), so
        // onShotComplete never fires and rules.evaluate() is never
        // reached. No local verdict is derived from a shot that did
        // not happen. _applyServerResult() then calls turn.ready(),
        // which promotes WAITING to AIMING.
        //
        // It is deliberately not shooter-only. The rejection is
        // room-scoped because pool:shotAccepted was, so BOTH
        // clients started the replay and both need the board back.
        // The opponent may be in a different turn state; reset() is
        // unconditional and ready() is idempotent, so the same
        // sequence is correct for either.
        //
        // Applied only when the state is fresh - a rejection that
        // crossed a newer result in flight must not undo it.
        if (
            payload &&
            payload.state &&
            this._admitAuthoritativeSequence(payload.state)
        ) {

            // A snapshot held for the replay that is being
            // abandoned describes a shot that never resolved.
            // Dropped BEFORE the recovery so nothing can drain it
            // over the top afterwards - and it cannot be drained
            // anyway once turn.reset() has taken the machine out of
            // BALLS_MOVING, because _completeShot() is what drains.
            this._pendingServerResult = null;
            this._placementForHeldResult = null;

            this.turn.reset();

            // ---- CLOSE THE ABANDONED SHOT'S RECORD ----
            //
            // beginShot() opened one when the impulse landed, and
            // the two things that close one are both out of reach
            // here: evaluate() must never run on this path, and
            // _reconcileRules only closes a shot when the payload
            // carries a VERDICT - which a syncState deliberately
            // does not.
            //
            // Left open, the record would still be collecting: a
            // pocket sensor firing during the drop animations that
            // outlive the abandoned replay writes into whatever
            // currentShot points at. Closed WITHOUT an argument, so
            // the state machine is not moved - the same rule
            // section H of AuthoritativeRulesTest pins for a
            // stateless payload. It judges nothing; it discards.
            this.rules.closeUnjudgedShot();

            this._applyServerResult(payload.state);

            this._releasePowerUI();
            this.aim.setVisible(true);

            return;

        }

        // ---- UNCHANGED: a rejection with no board ----
        //
        // Every pre-accept refusal - not your turn, bad power, a
        // duplicate id - reaches here. No impulse, no ball
        // movement, no turn change: the shot never started, so only
        // the local aiming state is restored.
        //
        // One exception since the optimistic stroke
        // (2026-12-14): a rejection that does NOT name the shot
        // currently struck on screen must not touch it. This
        // tail resets the shot controller, which mid-stroke
        // zeroes the power before cue contact and strands the
        // machine in SHOOTING until the watchdog - a rejection
        // about an older shot killing the live one. Correlation
        // by id, the same rule _waiting.answered() applies.
        if (this._optimisticShotId !== null) {
            return;
        }

        this.turn.cancelPowering();

        this.turn.ready();

        this.shot.reset();
        this._rearmEnglishUI();
        this._rearmPocketCallUI();

        if (this.powerUI) {
            this.powerUI.setVisible(false);
        }

        this.aim.setVisible(true);

    }

    /**
     * The authoritative outcome.
     *
     * Timing note, and the one real judgement call here: the
     * server finishes simulating a break in ~250ms, while the
     * same shot takes several seconds to watch. Reconciling the
     * instant the result lands would teleport the balls to their
     * final positions mid-roll and make every shot look broken.
     *
     * So the result is HELD while the local visual shot is still
     * playing and applied the moment it settles - see
     * _drainServerResult(), called from the existing
     * turn.onShotComplete. Authority is not weakened: the server
     * state is applied in full either way, and nothing the client
     * simulates is ever sent back or allowed to stand.
     */
    _onServerShotResult(payload) {

        if (!payload) {
            return;
        }

        this.lastServerResult = payload;

        // CP530E. The authoritative answer has arrived, so the wait
        // is over whether or not the result is applied immediately -
        // _receiveAuthoritativeState below may hold it until the
        // visual shot settles, and a held result is NOT a wait.
        //
        // Correlated by id for the same reason as the rejection
        // above: a redelivered result for an older shot must not
        // clear a newer shot's message.
        this._waiting.answered(payload.shotId);

        // The optimistic stroke is confirmed by its result;
        // from here the held-result machinery owns the board.
        if (
            this._optimisticShotId !== null &&
            String(payload.shotId) ===
                String(this._optimisticShotId)
        ) {
            this._optimisticShotId = null;
        }

        this._receiveAuthoritativeState(payload);

    }

    /**
     * True while the local visual shot is still stepping.
     *
     * This is the whole fix. Teleporting a LIVE dynamic body -
     * one in a persistent floor contact manifold, mid-simulation
     * - makes Rapier's solver inject angular velocity out of
     * nothing on the following step: measured 0 -> 99.87 rad/s at
     * substep 3, peaking at 576, with no JavaScript writer and no
     * contact change. The reconciliation itself was always exact;
     * the damage happened afterwards, inside the solver.
     *
     * The identical reconciliation applied at rest is clean every
     * time - syncs #1-3 and #9-12 of the reconnect sequence all
     * land at zero error. So the server snapshot is held until
     * the balls have stopped, and then applied unchanged.
     */
    _isVisualShotActive() {

        const state = this.turn.getState();

        return (
            state === SHOT_STATE.SHOOTING ||
            state === SHOT_STATE.BALLS_MOVING
        );

    }

    /**
     * The single entry point for authoritative state, used by
     * BOTH pool:shotResult and pool:syncState.
     *
     * One pending slot, not a queue: only the newest snapshot
     * matters, and applying an older one after a newer one would
     * move the table backwards.
     */
    _receiveAuthoritativeState(state) {

        if (!state) {
            return undefined;
        }

        if (!this._admitAuthoritativeSequence(state)) {
            return undefined;
        }

        if (this._isVisualShotActive()) {

            this._pendingServerResult = state;

            // When it arrived, so the next turn's clock - which
            // comes right behind it - can be told from the last
            // one. See _replayIsCostingTheTurn().
            this._heldResultAtLocal = Date.now();

            return undefined;

        }

        return this._applyServerResult(state);

    }

    /**
     * The freshness guard: is this snapshot at least as new as the
     * newest one already admitted?
     *
     * ---- WHY IT IS NEEDED ----
     * Authoritative state arrives on three routes now - a shot
     * result, a sync reply, and (since CP37) a post-accept
     * rejection. They are separate messages with no ordering
     * guarantee between them, and the receiver keeps ONE pending
     * slot on a last-one-wins basis. Last-received is not the same
     * as newest, so a sync reply that crossed a newer shot result
     * in flight would move the table backwards.
     *
     * ---- THE TOKEN ----
     * The server's shotSequence, which is monotonic and already on
     * every payload - under TWO names, because the two payloads
     * were built at different times: resolveShot()/beginShot() call
     * it `serverShotId`, toSyncState() calls it `shotSequence`.
     * Both are read rather than picking one and renaming a wire
     * field. No new counter is invented, and nothing on the client
     * previously tracked this.
     *
     * ---- THE RULES ----
     *   greater    admit, and remember it
     *   equal      ADMIT. A shot result and a later sync describing
     *              the same shot legitimately share a sequence, and
     *              refusing the second would drop a correction the
     *              server meant to send. MidShotReconciliationTest
     *              already relies on a same-sequence snapshot
     *              replacing an earlier one.
     *   lower      REFUSE - this is the stale case
     *   absent or
     *   non-finite ADMIT, and do not remember it. Presence guards
     *              rather than truthiness is the house rule here,
     *              and an older server, or a partial payload, must
     *              not be silently dropped. It is a freshness hint,
     *              not a validation field.
     *
     * The first state is always admitted: the tracker starts null.
     *
     * ---- THE SEQUENCE ONLY MEANS ANYTHING WITHIN ONE MATCH ----
     *
     * shotSequence counts shots in a PoolMatchState, and every match
     * gets a fresh one starting at zero. Comparing across matches is
     * comparing two different clocks.
     *
     * One GameplayScene can play more than one match: _endPaidMatch()
     * tears down the adapter but does NOT call resetGame(), and the
     * tournament "play next match" flow goes straight back through
     * initializeNetwork(). So a scene that finished match A on
     * sequence 23 would meet match B's sequence 1, read it as stale,
     * and silently refuse it - along with every authoritative state
     * until B passed 23. The board would sit on A's final rack with
     * no error anywhere. That is CP39 finding F1.
     *
     * ---- WHICH MATCH A STREAM BELONGS TO ----
     *
     * Tracked explicitly rather than inferred from teardown timing,
     * because the teardown that would have to clear it is not on
     * every path that starts a match.
     *
     *   no matchId          same stream. Preserves the CP37 contract
     *                       for partial payloads; the protocol has
     *                       always allowed them and this is not the
     *                       place to start requiring a field.
     *   nothing tracked     adopt it. The first state names its own
     *                       stream.
     *   same as tracked     same stream - compare sequences.
     *   the match this
     *   client is now in    a NEW stream. Sequences restart, so the
     *                       high-water mark is dropped rather than
     *                       compared.
     *   anything else       REFUSE. A match this client is neither
     *                       tracking nor playing is either retired
     *                       or not ours, and a late message from it
     *                       must not reopen a stream the client has
     *                       already moved past.
     *
     * That last rule is what stops the fix creating a new hole: if
     * ANY unfamiliar matchId were adopted, a straggling message from
     * match A would switch the stream back to A after the client had
     * moved to B, and A's board would overwrite B's.
     *
     * @param {object} state
     * @returns {boolean} whether the caller should proceed
     */
    _admitAuthoritativeSequence(state) {

        if (!this._admitAuthoritativeMatch(state)) {
            return false;
        }

        const sequence = state.shotSequence ?? state.serverShotId;

        if (!Number.isFinite(sequence)) {
            return true;
        }

        if (
            this._authoritativeSequence !== null &&
            sequence < this._authoritativeSequence
        ) {
            return false;
        }

        this._authoritativeSequence = sequence;

        return true;

    }

    /**
     * Settles which sequence stream this state belongs to, starting
     * a new one when the client has genuinely moved match.
     *
     * Separated from the sequence comparison because they answer
     * different questions - "is this the same clock" and "is this
     * reading newer" - and the first has to be answered first.
     *
     * @param {object} state
     * @returns {boolean} false when the state is not ours at all
     */
    _admitAuthoritativeMatch(state) {

        const matchId = state.matchId ?? null;

        if (matchId === null || matchId === this._authoritativeMatchId) {
            return true;
        }

        // The client's own view of which match it is in. The adapter
        // is the only thing that knows, and it is set by
        // initializeNetwork() and cleared by _endPaidMatch().
        const joined = this.net ? this.net.matchId : null;

        if (this._authoritativeMatchId !== null && matchId !== joined) {
            return false;
        }

        this._authoritativeMatchId = matchId;

        // A new match restarts the count, so the previous match's
        // high-water mark is meaningless against it. Dropped rather
        // than carried, which is the whole of the fix.
        this._authoritativeSequence = null;

        return true;

    }

    /**
     * ---- A SLOW PHONE MUST NOT PAY FOR ITS OWN REPLAY (2026-12-07) ----
     *
     * The server starts the next turn's thirty seconds when ITS run
     * of the shot ends, plus half a second. A device that draws
     * under ~30 frames a second replays in slow motion (the stepper
     * advances at most MAX_STEPS_PER_FRAME substeps a frame), so
     * the balls were still rolling on its screen while that clock
     * ran - and only the 30-second backstop above ended it. On a
     * cheap phone a long break could leave the next shooter a few
     * seconds, or none. Seen on staging with two slow clients: the
     * shooter after a break began with 7 seconds.
     *
     * True once the next turn's clock has been running for
     * REPLAY_LAG_GRACE_MS, so the cosmetic replay is skipped and the
     * server's board shown, and the player gets the time the server
     * is counting. A device that keeps up finishes its replay half a
     * second before that clock starts, so this never touches it.
     *
     * Only a deadline received with or after the held result counts:
     * between the shot result and the turn change, the clock still
     * holds the shooter's own, finished turn.
     */
    _replayIsCostingTheTurn() {

        const clock = this.net ? this.net.turnClock : null;

        if (
            !clock ||
            typeof clock.isRunning !== "function" ||
            !clock.isRunning() ||
            typeof clock.remainingMs !== "function"
        ) {
            return false;
        }

        const cap = clock.capMs;

        if (
            !(cap > 0) ||
            !(this._heldResultAtLocal > 0) ||
            !(clock.receivedAtLocal >= this._heldResultAtLocal)
        ) {
            return false;
        }

        const left = clock.remainingMs();

        return Number.isFinite(left) && left < cap - REPLAY_LAG_GRACE_MS;

    }

    /**
     * Network only: stop waiting for a replay that cannot finish.
     *
     * ---- THE CASE THIS EXISTS FOR ----
     * The server has already answered. _receiveAuthoritativeState
     * is holding that answer in _pendingServerResult because the
     * local visual shot is still running, and it is still running
     * because the device cannot simulate fast enough - the
     * physics stepper advances at most MAX_STEPS_PER_FRAME
     * substeps per frame, so a slow frame rate makes the replay
     * run in slow motion.
     *
     * The old behaviour was to let TurnController's watchdog
     * force-complete the shot, which routed through
     * _completeShot() -> onShotComplete -> rules.evaluate(). That
     * derived a verdict from a board the cue ball had not
     * finished crossing, and produced fouls the server never
     * reported.
     *
     * ---- WHAT THIS DOES INSTEAD ----
     * Abandons the COSMETIC replay and applies the answer that
     * already exists. The shot is not re-judged locally: it was
     * judged by the server, and that verdict is what
     * _applyServerResult carries - board, pots, and (since
     * Checkpoint 9) ball-in-hand.
     *
     * turn.reset() is the whole trick. It leaves SHOOTING /
     * BALLS_MOVING by setting WAITING, WITHOUT going through
     * _completeShot(), so onShotComplete never fires and
     * rules.evaluate() is never reached. _applyServerResult then
     * calls turn.ready(), which promotes WAITING -> AIMING, so the
     * player is armed for the authoritative next turn.
     *
     * pockets.completeShot() is deliberately NOT called: it
     * respots the cue ball on a local scratch, and the server has
     * already decided where every ball belongs. Its per-shot
     * bookkeeping is cleared by pockets.beginShot() at the start
     * of the next shot (TurnController3D.js:141), so nothing
     * leaks.
     *
     * ---- OFFLINE IS UNTOUCHED ----
     * Guarded on isNetworkMatch AND on a pending authoritative
     * result. Offline has no server, so _pendingServerResult is
     * never populated and this can never fire.
     *
     * @param {number} renderDelta - REAL seconds this frame took.
     * @returns {boolean} whether the replay was abandoned.
     */
    _abandonStalledReplay(renderDelta) {

        if (
            !this.isNetworkMatch ||
            !this._pendingServerResult ||
            !this._isVisualShotActive()
        ) {

            this._heldResultWallClock = 0;

            return false;

        }

        this._heldResultWallClock += renderDelta;

        // The same bound the watchdog uses, but measured in real
        // time. At a healthy frame rate a replay finishes long
        // before this, so it never fires; it is reachable only
        // when the device has genuinely fallen behind.
        //
        // Or sooner, once the replay is eating the next turn's
        // clock (2026-12-07) - see _replayIsCostingTheTurn().
        if (
            this._heldResultWallClock < MAX_SHOT_TIME &&
            !this._replayIsCostingTheTurn()
        ) {
            return false;
        }

        this._heldResultWallClock = 0;

        const pending = this._pendingServerResult;

        this._pendingServerResult = null;

        console.warn(
            "[pool-net] the visual replay could not keep up; " +
            "applying the authoritative result instead."
        );

        // Leave the visual shot WITHOUT _completeShot(), which is
        // the path that would re-judge the shot locally.
        this.turn.reset();

        this._applyServerResult(pending);

        return true;

    }

    /**
     * Applies authoritative rules state from the server.
     *
     * Network only. Offline has no server to be authoritative,
     * and its GameRules.evaluate() path is untouched.
     *
     * ---- WHAT IS NOT DONE HERE ----
     * rules.state is NOT overwritten from payload.gameState.
     * GAME_STATE is the client's own shot-lifecycle machine -
     * BREAK, SHOT_IN_PROGRESS, NEXT_TURN and so on are driven by
     * _setState() as the local shot runs. Forcing a server value
     * into it would fight those transitions. The DATA is
     * authoritative; the local state name is presentation.
     *
     * @param {object} payload - pool:shotResult or pool:syncState
     */
    _reconcileRules(payload) {

        if (!payload) {
            return false;
        }

        const has = (key) =>
            Object.prototype.hasOwnProperty.call(payload, key);

        // ---- per-player groups ----
        //
        // Keyed on seat, the same representation toSyncState()
        // has always used. GameRules.players is seat-ordered, so
        // seat N is players[N - 1].
        if (has("players") && Array.isArray(payload.players)) {

            for (const entry of payload.players) {

                if (!entry || typeof entry.seat !== "number") {
                    continue;
                }

                const player = this.rules.players[entry.seat - 1];

                if (player && entry.group !== undefined) {
                    player.group = entry.group;
                }

            }

        }

        if (has("openTable")) {
            this.rules.openTable = payload.openTable;
        }

        // ---- CUMULATIVE, not this shot ----
        //
        // isEightBallAvailable() is computed from this list, so
        // confusing it with the per-shot pocketedBalls would let
        // a player shoot the 8 far too early.
        if (has("pottedBalls") &&
            Array.isArray(payload.pottedBalls)) {

            this.rules.pottedBalls = [...payload.pottedBalls];

        }

        // ---- whose turn, as a SEAT ----
        //
        // rules.currentPlayerId is a seat number; the adapter
        // holds the user id for canShoot(). Different
        // representations of the same authority, not a second
        // source of it - the HUD reads the seat.
        const seat = has("nextPlayerSeat")
            ? payload.nextPlayerSeat
            : (has("currentPlayerSeat")
                ? payload.currentPlayerSeat
                : null);

        if (typeof seat === "number") {
            this.rules.currentPlayerId = seat;
        }

        if (has("gameOver")) {

            // Load-bearing: beginShot() refuses to open a shot
            // once this is set, so a server-declared game over
            // stops the client starting another one.
            this.rules.gameOver = payload.gameOver;

        }

        // ---- winner, mapped back to a seat ----
        //
        // The payload names a USER; rules.winner is a seat. The
        // mapping comes from the roster in the same payload, so
        // nothing is guessed. Money never reads this - settlement
        // uses payload.winnerId directly - it is here so local
        // rules state is not left contradicting the server.
        if (has("winnerId")) {

            if (payload.winnerId === null) {

                this.rules.winner = null;

            } else if (Array.isArray(payload.players)) {

                const match = payload.players.find(
                    (p) => p && p.userId === payload.winnerId);

                if (match && typeof match.seat === "number") {
                    this.rules.winner = match.seat;
                }

            }

        }

        // ---- the shot verdict ----
        //
        // Only when the payload actually carries one. A
        // pool:syncState has no foul/legal/continuesTurn, and
        // fabricating them would put a foul on the HUD that no
        // shot produced.
        const verdictKeys = [
            "foul", "foulReason", "legal", "continuesTurn",
            "firstContactBall", "pocketedBalls", "scratch",
            "railContact", "assignedGroup", "rerack",
            "offTableBalls"
        ];

        if (!verdictKeys.some(has)) {
            return true;
        }

        // ---- A FRESH RECORD FOR EVERY SHOT ----
        //
        // This used to reuse this.rules.lastResult when one
        // existed, and mutate it in place. Since createShotResult
        // was then reached only on the FIRST network shot, one
        // object served the whole match: the nine verdict fields
        // below were overwritten each time, but every field NOT in
        // that list - player, playerGroup, openTable, isBreak,
        // calledPocket, pocketedIn, winner, gameOver - kept the
        // values it was born with and went on describing the
        // opening shot for the rest of the game.
        //
        // A new record also matches the contract the SERVER already
        // depends on: ServerPoolSimulation.executeShot detects that
        // a shot has settled by comparing rules.lastResult by
        // IDENTITY against the value it held before stepping. On
        // that side evaluate() supplies a new object per shot; this
        // makes the client agree rather than quietly differ.
        //
        // ---- WHAT THE WIRE DOES NOT CARRY ----
        // playerGroup, openTable, isBreak and calledPocket are the
        // PRE-shot snapshot beginShot() takes, and no server
        // payload contains them. They are deliberately left at
        // createShotResult's documented defaults rather than filled
        // in from post-shot values that happen to be nearby, which
        // would be a different fact wearing the right name. Nothing
        // reads them on this path: they are inputs to evaluate(),
        // which never runs on an authoritative client.
        const verdict = createShotResult({
            player: this._shooterSeat(payload)
        });

        if (has("foul")) { verdict.foul = payload.foul; }
        if (has("foulReason")) {
            verdict.foulReason = payload.foulReason;
        }
        if (has("legal")) { verdict.legal = payload.legal; }
        if (has("continuesTurn")) {
            verdict.continuesTurn = payload.continuesTurn;
        }
        if (has("firstContactBall")) {
            verdict.firstContactBall = payload.firstContactBall;
        }
        if (has("assignedGroup")) {
            verdict.assignedGroup = payload.assignedGroup;
        }
        if (has("railContact")) {
            verdict.railContact = payload.railContact;
        }

        // The 8 went down on the break and the rack was played
        // again. Carried onto the record so the HUD can say so;
        // the state machine reads it from the payload directly,
        // in _authoritativeShotState.
        if (has("rerack")) {
            verdict.rerack = payload.rerack;
        }

        // PER SHOT, and copied rather than aliased - the same
        // treatment pocketedBalls gets, for the same reason. The
        // client never derives this: it is told which balls the
        // SERVER saw leave the table, and the foul that followed
        // is already in foul/foulReason above.
        if (has("offTableBalls") &&
            Array.isArray(payload.offTableBalls)) {

            verdict.offTableBalls = [...payload.offTableBalls];

        }

        // The wire calls it `scratch`; the shot record calls it
        // cueBallScratch. Same fact, existing names on both
        // sides - renamed here rather than duplicated on either.
        if (has("scratch")) {
            verdict.cueBallScratch = payload.scratch;
        }

        // PER-SHOT. The HUD spreads this, so it must stay an
        // array even when the shot potted nothing.
        if (has("pocketedBalls") &&
            Array.isArray(payload.pocketedBalls)) {

            verdict.pocketedBalls = [...payload.pocketedBalls];

        }

        this.rules.lastResult = verdict;
        this.lastShotResult = verdict;

        // ---- CLOSE THE SHOT THE SERVER ALREADY JUDGED ----
        //
        // beginShot() opened a record on this client when the
        // impulse landed, and evaluate() - the only thing that ever
        // closed one - is deliberately never reached here. So the
        // record stayed open for the whole match and the state
        // machine never left SHOT_IN_PROGRESS after the first
        // stroke.
        //
        // This is NOT evaluate() and reaches no verdict: see
        // GameRules.closeUnjudgedShot. The state it is given is
        // derived from the authoritative booleans reconciled above,
        // not read from payload.gameState - that field is still
        // ignored, which is what section H of AuthoritativeRulesTest
        // pins.
        this.rules.closeUnjudgedShot(
            this._authoritativeShotState(payload)
        );

        return true;

    }

    /**
     * Which seat took the shot this payload describes.
     *
     * The wire names the shooter as a USER (`playerId`), and the
     * roster in the same payload maps it to a seat - the same
     * mapping the winnerId block above already uses, so nothing is
     * guessed and no second roster is consulted.
     *
     * Falls back to the current seat when either field is absent.
     * That is only reachable from a synthetic partial payload; a
     * real pool:shotResult always carries both.
     *
     * @param {object} payload
     * @returns {number} seat number
     */
    _shooterSeat(payload) {

        if (payload.playerId && Array.isArray(payload.players)) {

            const match = payload.players.find(
                (p) => p && p.userId === payload.playerId);

            if (match && typeof match.seat === "number") {
                return match.seat;
            }

        }

        return this.rules.currentPlayerId;

    }

    /**
     * The local state name for a shot the SERVER has judged.
     *
     * ---- THIS DECIDES NOTHING ----
     * Every term is an authoritative boolean that arrived in the
     * payload and was reconciled a few lines above. No foul is
     * detected, no turn is switched and no winner is chosen here -
     * this only names the state the machine should now be sitting
     * in, in the same order of precedence GameRules itself uses:
     * a finished game outranks a ball in hand, which outranks a
     * continued turn.
     *
     * Deliberately not read from payload.gameState. That field is
     * the SERVER's own copy of the same machine, and taking it
     * would make the client's shot lifecycle a network value
     * rather than a local one - the distinction H6 pins.
     *
     * A partial payload carrying none of the three falls through to
     * NEXT_TURN, which is the correct reading of "the shot is over
     * and nothing says otherwise".
     *
     * @param {object} payload
     * @returns {string} a GAME_STATE
     */
    _authoritativeShotState(payload) {

        // ---- BEFORE GAME_OVER, AND THAT IS THE POINT ----
        //
        // A re-rack is the outcome where gameOver is false, so the
        // two can never both be set by a correct server and the
        // order is not a tie-break. It is first so that a server
        // which somehow sent both could not end a match on a shot
        // that is meant to be replayed - the safe direction.
        //
        // BREAK, not NEXT_TURN: the same player shoots again and
        // the shot they take is a break. beginShot() reads exactly
        // this state to set isBreak, which is what stops a pot on
        // the re-break from assigning groups.
        if (payload.rerack) {
            return GAME_STATE.BREAK;
        }

        if (payload.gameOver) {
            return GAME_STATE.GAME_OVER;
        }

        if (payload.ballInHand) {
            return GAME_STATE.BALL_IN_HAND;
        }

        if (payload.continuesTurn) {
            return GAME_STATE.PLAYER_TURN;
        }

        return GAME_STATE.NEXT_TURN;

    }

    /** Applies a result held during the visual shot, if any. */
    _drainServerResult() {

        const pending = this._pendingServerResult;

        if (!pending) {
            return;
        }

        this._pendingServerResult = null;

        this._applyServerResult(pending);

    }

    /**
     * THE single reconciliation path. Ball positions, rotations,
     * pots and cue-ball state all come from
     * applyAuthoritativeState() - there is no second
     * reconstruction routine anywhere.
     */
    _applyServerResult(payload) {

        // Belt and braces: if a stroke is somehow still swinging
        // when state is applied, drop it, or the tip would reach
        // the ball a few frames later and strike a board the
        // server already considers final.
        if (this.cue.isStroking()) {
            this.cue.cancelStroke();
        }

        const diff = this.applyAuthoritativeState(payload);

        if (this.net) {

            this.net.maxReconciliationError = Math.max(
                this.net.maxReconciliationError || 0,
                diff.maxPositionError
            );

        }

        this.lastReconciliation = diff;

        // ---- THE SERVER OWNS THE RULES STATE ----
        //
        // Everything below used to be re-derived locally by
        // rules.evaluate() over the cosmetic replay, with no
        // correction path. Two browsers could hold different
        // groups for the rest of the game.
        //
        // PRESENCE guards, never truthiness: false, 0 and [] are
        // all legitimate authoritative values. `openTable: false`
        // is the whole point of the shot that closes the table,
        // and an empty pottedBalls array is the correct state at
        // the start of a game.
        //
        // Reached by BOTH pool:shotResult and pool:syncState -
        // _applyServerResult is already the single commit point -
        // so the two payloads share one reconciliation. They
        // carry different subsets, which is exactly why each
        // field is guarded independently: a syncState with no
        // shot verdict must not invent one.
        if (this.isNetworkMatch) {
            this._reconcileRules(payload);
        }

        // ---- THE SERVER OWNS BALL-IN-HAND ----
        //
        // Positions were already reconciled above; this closes
        // the one piece of shot outcome that was still decided
        // locally and never corrected.
        //
        // ---- WHY THIS IS NEEDED ----
        // turn.onShotComplete runs rules.evaluate() on whatever
        // the LOCAL visual replay produced, and calls
        // ballInHand.begin() from its verdict. That replay is not
        // guaranteed to match the server: TurnController
        // force-completes any shot still running after
        // MAX_SHOT_TIME, and a force-completed break has recorded
        // no contact at all. Observed in a real two-browser run -
        // the server reported foul=false, both clients derived
        // FOUL / NO_CONTACT, both entered placement, and nothing
        // ever took them out of it. The next player's mouse was
        // consumed by the placement preview, no pool:shot was
        // emitted, and the match deadlocked until the abandonment
        // sweep.
        //
        // The two exits that existed - a completed placeCueBall()
        // and resetGame() - both require the player to act. There
        // was no authoritative path at all.
        //
        // ---- WHY HERE ----
        // This is the single commit point for authoritative
        // state, reached by BOTH pool:shotResult and
        // pool:syncState, and by both the immediate and the
        // deferred path. It runs AFTER turn.onShotComplete has
        // had its say (onShotComplete calls _drainServerResult()
        // last), so a locally-derived begin() is corrected rather
        // than racing it. It is also after
        // applyAuthoritativeState, so begin() previews from the
        // reconciled cue-ball position rather than a stale one.
        //
        // ---- NETWORK ONLY ----
        // Offline play has no server to be authoritative, so
        // local rules remain the only authority there and this
        // block is skipped entirely.
        if (
            this.isNetworkMatch &&
            typeof payload.ballInHand === "boolean"
        ) {

            // pool:shotResult names the player who is next;
            // pool:syncState names the player who is current.
            // Same question, two field names.
            const holder =
                payload.nextPlayerId ||
                payload.currentPlayerId ||
                null;

            const mine = Boolean(
                holder &&
                this.net &&
                holder === this.net.localPlayerId
            );

            // The game-state flag follows the server outright.
            // Only the PLACEMENT UI is gated on whose ball it is,
            // which is the same rule _onBallInHand already
            // applies - not a second ball-in-hand system.
            if (payload.ballInHand) {

                this.rules.ballInHand = true;

                // The zone too (2026-12-08): the cue ball may be
                // picked up again after it is placed, and it must
                // be offered the zone the server gave.
                this.rules.ballInHandZone =
                    payload.ballInHandZone === "BEHIND_HEAD_STRING"
                        ? "BEHIND_HEAD_STRING" : "ANYWHERE";

            } else {

                this.rules.clearBallInHand();

            }

            if (payload.ballInHand && mine) {

                if (!this.ballInHand.active) {
                    this.ballInHand.begin(payload.ballInHandZone);
                }

            } else if (this.ballInHand.active) {

                this.ballInHand.end();

            }

        }

        // See _onCueBallPlaced(): a placement confirmed while
        // this result was held is re-applied over it.
        const heldPlacement = this._placementForHeldResult;

        this._placementForHeldResult = null;

        if (heldPlacement && heldPlacement.result === payload) {

            this._onCueBallPlaced({
                x: heldPlacement.x,
                z: heldPlacement.z
            });

        }

        // Re-arm for the next stroke. Turn ownership is NOT
        // decided here - it arrives separately on
        // pool:turnChanged and is stored on the adapter.
        this.shot.reset();
        this._rearmEnglishUI();
        this._rearmPocketCallUI();

        this.turn.ready();

        if (payload.gameOver && this.hud) {
            this.hud.render(buildHudModel(this.rules, {
                placementValid: this.ballInHand.lastCheck.valid,
                localSeat: this.localSeat
            }));
        }

        return diff;

    }

    _onTurnChanged() {

        // The adapter already stored currentPlayerId before this
        // ran; canPlayerShoot() reads it from there, so there is
        // no local copy to fall out of step. Nothing to decide
        // here - the server owns the turn.
        this.turn.ready();

    }

    _onBallInHand(payload) {

        const forMe =
            payload &&
            this.net &&
            payload.playerId === this.net.localPlayerId;

        if (!forMe) {
            return;
        }

        // Existing controller, unchanged. Placement is still
        // validated server-side before it counts. The zone (kitchen
        // after a break foul) comes from the server's payload.
        this.ballInHand.begin(payload.ballInHandZone);

    }

    _onCueBallPlaced(payload) {

        if (
            !payload ||
            !Number.isFinite(payload.x) ||
            !Number.isFinite(payload.z)
        ) {
            return;
        }

        // A placement can be made, and confirmed, while the shot
        // result that granted it is still held for the replay.
        // Draining that result afterwards would restore the
        // pre-placement cue ball and begin ball-in-hand again,
        // and the server refuses a second placement as
        // NOT_BALL_IN_HAND - the turn could never be shot. Keep
        // the confirmed position against THAT held result so
        // _applyServerResult() re-applies it. A newer result
        // replacing the held one already includes the placement,
        // and the identity check drops this.
        if (this._pendingServerResult) {
            this._placementForHeldResult = {
                result: this._pendingServerResult,
                x: payload.x,
                z: payload.z
            };
        }

        // The opponent never had ball-in-hand activated locally,
        // so arm it first. Both screens then finish through the
        // SAME existing placeCueBall() path, which clears the
        // rules flag and re-arms the turn - rather than a second
        // placement routine that could end in a different state.
        if (!this.ballInHand.active) {
            this.ballInHand.begin();
        }

        // The server-confirmed position, not the local preview.
        //
        // try/finally, not a plain pair of assignments: place()
        // can throw out of the physics body update, and a guard
        // left raised would silently stop every LATER placement
        // this player makes from ever reaching the server - the
        // exact defect this checkpoint exists to remove, made
        // permanent instead of intermittent.
        this._applyingRemotePlacement = true;

        try {

            return this.placeCueBall({ x: payload.x, z: payload.z });

        } finally {

            this._applyingRemotePlacement = false;

        }

    }

    _onSyncState(payload) {

        if (!payload) {
            return;
        }

        // A shot-clock timeout arrives as a sync of the whole board
        // with a note of what happened; keep the note for the
        // banner. The board itself goes the usual way below.
        if (payload.timeout) {
            this._noteTimeout(payload.timeout);
        }

        // Goes through the SAME deferral as a shot result - one
        // pending slot, not two queues. Applying a sync mid-shot
        // is what produced the reconnect bug: see
        // _isVisualShotActive().
        return this._receiveAuthoritativeState(payload);

    }

    /**
     * The server says a turn ran out of time. The board in the
     * same message already carries the consequence (whose turn,
     * ball in hand); this only keeps what the banner needs to say
     * - who, and what happens next.
     *
     * @param {{seat: number, streak: number, limit: number,
     *          breakPassed: boolean, forfeit: boolean}} timeout
     */
    _noteTimeout(timeout) {

        if (!timeout || !Number.isInteger(timeout.seat)) {
            return;
        }

        const player = this.rules && this.rules.players
            ? this.rules.players[timeout.seat - 1]
            : null;

        this._timeoutSeq += 1;

        this._timeoutNotice = {
            seq: this._timeoutSeq,
            mine: Number.isInteger(this.localSeat) &&
                timeout.seat === this.localSeat,
            name: player && typeof player.name === "string"
                ? player.name
                : null,
            streak: Number.isInteger(timeout.streak) ? timeout.streak : 1,
            limit: Number.isInteger(timeout.limit) ? timeout.limit : null,
            breakPassed: timeout.breakPassed === true,
            forfeit: timeout.forfeit === true
        };

    }

    /**
     * The turn countdown, as HUD model fields.
     *
     * ---- WHY THE OFFLINE CASE RETURNS NULLS ----
     *
     * There is no adapter in local play at /pool3d.html, and no
     * forfeit either - nobody's stake is at risk, so there is
     * nothing to count down to. Returning nulls means the HUD
     * shows no clock at all, which is the truth. Inventing a
     * 30-second timer for an offline game would be threatening a
     * player with a consequence that cannot happen.
     *
     * ---- AND WHY GAME OVER IS CHECKED HERE TOO ----
     *
     * The adapter already clears on pool:gameOver, and the server
     * already sends a null deadline with the final turn change.
     * This is a third, purely local guard: the rules object is
     * the thing the HUD is drawing, and if IT says the game is
     * over then no countdown can be correct, whatever the network
     * last said. Cheap, and it closes the case where a settle
     * arrives by a path that emits neither event.
     */
    _turnClockModel() {

        // Online the server's clock; offline whatever clock the
        // mode handed over (practice has one since 2026-12-08).
        const clock = this.isNetworkMatch
            ? (this.net ? this.net.turnClock : null)
            : (this.localTurnClock || null);

        if (!clock || (this.rules && this.rules.gameOver)) {
            return {
                turnSecondsLeft: null,
                turnPhase: null,
                turnWindowSeconds: null
            };
        }

        // The window to draw the ring against: the shot clock's
        // own length when the server sends it (the deadline can be
        // further off while the last shot's balls are still
        // rolling), otherwise the whole window this turn was given.
        const windowMs = typeof clock.displayWindowMs === "function"
            ? clock.displayWindowMs()
            : clock.windowMs;

        if (clock.isRunning() && this.net) {
            this._clockSeenForMatch = this.net.matchId;
        }

        return {
            turnSecondsLeft: clock.remainingSeconds(),
            turnPhase: clock.phase,
            // The window this turn was given, for the HUD's ring.
            turnWindowSeconds:
                Number.isFinite(windowMs) && windowMs > 0
                    ? windowMs / 1000
                    : null
        };

    }

    /**
     * True while a network match's shot clock has never run: the
     * break is waiting for the opponent to reach the table, and
     * the server refuses a shot until they do (see
     * server/net/ShotClock.js). Once the clock has run in this
     * match it is never true again for it.
     */
    _awaitingBreakClock() {

        if (!this.isNetworkMatch || !this.net || !this.net.turnClock) {
            return false;
        }

        if (this.rules && this.rules.gameOver) {
            return false;
        }

        if (this.net.turnClock.isRunning()) {
            this._clockSeenForMatch = this.net.matchId;
            return false;
        }

        return this._clockSeenForMatch !== this.net.matchId;

    }


    /**
     * The network wait, as a HUD model field.
     *
     * ---- THE DECISION IS NOT MADE HERE ----
     *
     * waitingFeedback.js owns it. This resolves the two facts the
     * tracker cannot hold - the held result and game over, both of
     * which live on this scene - and asks. Duplicating the
     * precedence or the stale-answer rules here would mean two
     * copies of a decision that already has 34 assertions against
     * it.
     *
     * ---- WHY _pendingServerResult IS PASSED, NOT TESTED ----
     *
     * It is NOT the waiting indicator. A held result means the
     * authoritative answer ARRIVED and is queued behind the visual
     * replay (see the note at the top of _receiveAuthoritativeState)
     * - so the wait is over. The reducer treats it as an end
     * condition, which is why it is handed over rather than read as
     * "still waiting".
     *
     * Mirrors _turnClockModel(): resolved values in, nothing for
     * the HUD to compute.
     */
    _waitingModel() {

        if (!this._waiting) {
            return { waiting: null };
        }

        let waiting = this._waiting.feedback({
            pendingServerResult: this._pendingServerResult,
            gameOver: Boolean(this.rules && this.rules.gameOver)
        });

        // Nothing in flight, but the match clock has not started:
        // say what play is waiting for, so nobody wonders why the
        // break will not go.
        if (!waiting && this._awaitingBreakClock()) {
            return { waiting: TABLE_WAIT_FEEDBACK };
        }

        // ---- THE TURN TRANSITION SAYS SO (2026-12-15) ----
        //
        // The wait above only ever covered a network shot in
        // flight. In practice (and on an opponent's network turn)
        // the 8-15s between shots - balls rolling out, the
        // computer thinking, aiming, stroking - showed NOTHING:
        // SHOOT and the power bar vanished and no banner replaced
        // them, so the table read as frozen. The transition now
        // names itself, with elapsed seconds once it is more
        // than a moment, and the HUD draws a progress bar under
        // it (indeterminate: no honest percentage exists for
        // "balls still rolling", so none is invented).
        if (!waiting && !(this.rules && this.rules.gameOver)) {
            waiting = this._transitionWait();
        } else {
            this._transitionWaitKey = null;
        }

        return { waiting };

    }

    /**
     * What the turn transition is waiting for, or null when the
     * local player may act. Display only - every fact is read
     * from the same gates the fire path checks.
     */
    _transitionWait() {

        // Step458B (Sir: remove extra text like waiting /
        // ball moving): the transition no longer names
        // itself in the strip or heading. The ONE turn
        // indicator is the active profile card (YOUR SHOT /
        // SHOOTING + shot seconds) plus the tray; genuine
        // network waits (WAITING_RESULT, TABLE_WAIT) still
        // surface through _waitingModel above.
        this._transitionWaitKey = null;
        return null;

    }

    /** Why the shot controls are held, as button copy, or null. */
    _controlsHeldReason(aiming, strictGate) {

        // Step458B: only the actionable hold is named on
        // SHOOT ("Select pocket first"). OPPONENT'S TURN /
        // BALLS MOVING / WAITING duplicated the active card
        // and cluttered the board (Sir screenshot) - the
        // dimmed SHOOT + active card already say it.
        if (aiming) {
            return strictGate ? strictGate.reason : null;
        }

        return null;

    }

    /**
     * Hides and disables every shot control at once. Called when
     * the table leaves the screen: the per-frame sync stops with
     * the render loop, so without this the last frame's SHOOT
     * button stayed in the DOM over the lobby (live sweep,
     * 15 Dec 2026 - main3d's off-table list named the power and
     * english controls and omitted this one).
     */
    hideShotControls() {

        if (this.powerUI) {
            this.powerUI.setVisible(false);
            if (typeof this.powerUI.setEnabled === "function") {
                this.powerUI.setEnabled(false);
            }
        }

        if (this.shootButton) {
            this.shootButton.setVisible(false);
            this.shootButton.setEnabled(false);
        }

        if (this.englishUI) {
            this.englishUI.setVisible(false);
        }

    }

    /**
     * Authoritative end of a paid match.
     *
     * Arrives TWICE by design: once the instant the server
     * resolves the game (so the result is immediate), and again
     * once settlement has actually run. Same event, same handler,
     * same card - the second call transitions the existing UI
     * from "pending" to a final state rather than opening a
     * second screen.
     */
    _onGameOver(payload) {

        if (!payload) {
            return;
        }

        this.lastGameOver = payload;

        // CP530E. Nothing pending matters once the match is over,
        // and a spinner surviving the end of a match is the exact
        // stale-message bug this integration has to avoid. Cleared
        // unconditionally: game over arrives by several paths - a
        // won rack, a disconnect forfeit, a timeout forfeit, a void
        // - and none of them leaves a shot worth waiting for.
        this._waiting.matchEnded();
        this._optimisticShotId = null;

        // WHO WON comes from payload.winnerId - the server's own
        // verdict. Local GameRules is not consulted here: it may
        // agree (parity is exact), but a money result must not
        // depend on the client agreeing.
        const localId = this.net ? this.net.localPlayerId : null;

        const won =
            payload.winnerId && localId
                ? payload.winnerId === localId
                : undefined;

        // Which stake is MINE depends on which side the server
        // put me on. Using the wrong one would misreport the
        // player's own loss, so it is keyed off payload.winnerId.
        const ownStake = won === undefined
            ? undefined
            : (won ? payload.winnerStake : payload.loserStake);

        // Net gain, not gross. The winner already had their stake
        // debited at lock time, so totalPot includes money that
        // was always theirs. A loser's "net" is simply their
        // stake, shown negative.
        let net;

        if (Number.isFinite(ownStake)) {
            net = won
                ? netGain(payload.totalPot, ownStake)
                : -ownStake;
        }

        this.matchResult = {
            winnerId: payload.winnerId || null,
            won,
            settled: payload.settled === true,
            settlementPending: payload.settlementPending === true,
            totalPot: payload.totalPot,
            ownStake,
            net,

            // Filled in only by the authoritative wallet read.
            balance: undefined,
            balanceUnavailable: false
        };

        // ---- CP313.3A: THE HUD IS NOT THE RESULT SURFACE ----
        //
        // This used to call this.hud.setSettlementState(...).
        // GameplayHUD has never implemented that method - its
        // whole public surface is setTournamentAvailable,
        // setActive, setConnectionState and render - so the
        // `&& this.hud.setSettlementState` guard was always false
        // and the call was a permanent no-op.
        //
        // The settled result is owned by MatchResultView, which
        // main3d.js:305-388 drives from the pool:gameOver payload
        // directly, gated by MatchResultView.accepts()
        // (:156-165). It does not read scene.matchResult, so
        // there was nothing for the HUD to forward.
        //
        // matchResult itself is KEPT: it is the client's record
        // of the authoritative outcome and the tests assert its
        // construction. Only the dead notification is gone.

        // Only a CONFIRMED settlement ends the match client-side.
        // While settlement is pending or failed the server may
        // still be holding live state, so nothing is torn down.
        if (payload.settled === true) {

            this._endPaidMatch();

            // The balance is READ from the server, never derived.
            // Fire-and-forget: the result card is already correct
            // without it, and a slow wallet read must not delay
            // showing the player their outcome.
            this._refreshBalance();

        }

    }

    /**
     * The match was VOIDED - both players abandoned it.
     *
     * Terminal, and deliberately not routed through
     * _onGameOver(): there is no winner, no pot and no result to
     * render, and reusing the game-over card would have to invent
     * a "you win"/"you lose" that did not happen.
     *
     * The refund has ALREADY committed server-side before this
     * event is emitted (MatchVoidService, 17.11d). Nothing here
     * moves money, computes a balance, or asks the server to -
     * the client's whole job is to stop showing a live table.
     *
     * Arrives from two places, and must behave identically for
     * both: the broadcast at void time, and pool:syncState when a
     * player reconnects into a match that is already gone.
     */
    _onMatchVoided(payload) {

        if (!payload) {
            return false;
        }

        // Belongs to THIS match, or it is not ours to act on. The
        // adapter is bound to one match at a time, but a
        // late-delivered event from a previous match must not
        // tear down the current one.
        const active = this.net ? this.net.matchId : null;

        if (
            payload.matchId &&
            active &&
            payload.matchId !== active
        ) {
            return false;
        }

        // Idempotent. A duplicate broadcast, or a reconnect that
        // re-reports a void already handled, must not transition
        // twice - _endPaidMatch() clears the adapter's matchId
        // and the pending shot state, and running it again on a
        // torn-down scene achieves nothing.
        //
        // CP313.3C: this comment used to say _endPaidMatch()
        // "disables the post-game buttons". It never did - that
        // was the dead hud.disableMatchActions call. The buttons
        // go away with the whole HUD when the view leaves
        // VIEW.MATCH; see the note in _endPaidMatch().
        if (this.matchResult && this.matchResult.voided === true) {
            return false;
        }

        // CP530E. Placed AFTER both guards on purpose: a void from a
        // PREVIOUS match returned above, so it cannot clear the wait
        // on a shot in the current one. Same reason the guards are
        // there at all.
        this._waiting.matchEnded();
        this._optimisticShotId = null;

        this.lastGameOver = payload;

        this.matchResult = {
            winnerId: null,
            won: undefined,
            voided: true,
            reason: payload.reason || "BOTH_PLAYERS_ABANDONED",

            // Settled in the sense that the server has finished
            // with the match: there is nothing pending.
            settled: false,
            settlementPending: false,

            // No amounts. The stake was returned, and the exact
            // figure belongs to the wallet read below, not to a
            // number this client worked out.
            totalPot: undefined,
            ownStake: undefined,
            net: undefined,
            balance: undefined,
            balanceUnavailable: false
        };

        // CP313.3A: the dead hud.setSettlementState notification
        // was removed here too. See the note in _onGameOver.
        // matchResult still records the void authoritatively.

        // Same teardown a settled match uses. One cleanup path.
        this._endPaidMatch();

        // Authoritative balance, read from the server exactly as
        // it is after a normal settlement. Fire-and-forget: the
        // message is already correct without it.
        this._refreshBalance();

        return true;

    }

    /**
     * Authoritative balance for the result card.
     *
     * The only source is GET /api/wallet/me. There is deliberately
     * no fallback that computes balance + payout: a number the
     * client invented is not a balance, and showing one after a
     * failed read would be worse than admitting we do not know.
     */
    async _refreshBalance(client = this.walletClient) {

        if (!client || !this.matchResult) {
            return null;
        }

        const result = await client.getMyWallet();

        // The card may have been replaced while the request was
        // in flight.
        if (!this.matchResult) {
            return null;
        }

        if (result && result.ok) {

            this.matchResult.balance =
                result.wallet.availableBalance;

            this.matchResult.balanceUnavailable = false;

        } else {

            this.matchResult.balance = undefined;
            this.matchResult.balanceUnavailable = true;

        }

        // CP313.3A: the dead hud.setSettlementState notification
        // was removed here too. See the note in _onGameOver.
        //
        // NOTE for a later checkpoint: with that call gone, the
        // authoritative balance this method fetches is written to
        // matchResult.balance and read by NOTHING in production -
        // MatchResultView has no balance display and is fed from
        // the socket payload, not from matchResult. The read is
        // left in place rather than removed, because deciding
        // where the post-match balance should be shown belongs
        // with the MatchResultView work, not here.

        return result;

    }

    /**
     * Tears down client match state once the server has settled.
     *
     * The server deletes poolGames/paidGameSessions at the same
     * moment, so keeping matchId bound here would leave the
     * client believing it is in a live match that no longer
     * exists - shots would be sent into the void and syncState
     * would be answered with silence.
     */
    _endPaidMatch() {

        // ---- CP313.4C: DRAIN BEFORE TEARING DOWN ----
        //
        // Measured in a real two-browser run (CP313.4B). The
        // server resolved the terminal shot and settled the
        // match, the client rendered the correct settled result
        // card - and GameRules stayed at the BREAK's state:
        //
        //   rulesState      "NEXT_TURN"
        //   rulesGameOver   false
        //   rulesWinnerSeat null
        //   rulesPottedBalls []
        //   matchResult     {settled:true, winnerId:..., won:true}
        //
        // Two mechanisms, one ordering bug. The server emits
        // pool:shotResult (terminal) and then pool:gameOver in
        // the same dispatch. The shotResult arrives while the
        // visual replay is still running, so
        // _receiveAuthoritativeState HOLDS it in
        // _pendingServerResult rather than applying it. Moments
        // later the settled pool:gameOver lands here, and the
        // teardown below:
        //
        //   1. net.disconnect() nulls net.matchId, so
        //      isNetworkMatch becomes false - and
        //      _applyServerResult only calls _reconcileRules
        //      when isNetworkMatch is true;
        //   2. _pendingServerResult = null DESTROYS the held
        //      terminal result outright.
        //
        // So _drainServerResult(), which turn.onShotComplete
        // calls a moment later, finds nothing, and the one
        // payload carrying gameOver, winnerId and the seat
        // roster is discarded. The client is left believing the
        // game is still in progress while showing the result.
        //
        // Draining HERE, first, fixes both: nothing has been
        // torn down yet, so isNetworkMatch is still true and the
        // held result is still intact. It reuses the existing
        // single reconciliation path - _drainServerResult ->
        // _applyServerResult -> _reconcileRules - rather than
        // adding a second game-over path in _onGameOver.
        // _reconcileRules already maps winnerId to a seat using
        // the roster in that same payload, so nothing is
        // guessed and no username is involved.
        //
        // ---- WHAT THIS DOES NOT CHANGE ----
        //
        // A no-op whenever there is nothing held, which is every
        // other case: an offline game-over never reaches
        // _applyServerResult at all, a forfeit and a void have
        // no preceding shotResult, and a replay that finished
        // before the event applied its result already. So the
        // fix is active ONLY in the race it was written for.
        // _drainServerResult clears the slot before applying, so
        // the later drain from onShotComplete cannot double it.
        this._drainServerResult();

        if (this.net) {

            // Adapter's own teardown: clears matchId and stops
            // routing gameplay events. Not a hand-rolled null.
            this.net.disconnect();

            this.net.pendingShot = null;
            this.net.shotInProgress = false;

        }

        if (this.networkManager) {
            this.networkManager.matchId = null;
            this.networkManager.matchPlayers = [];
        }

        this._pendingServerResult = null;
        this._placementForHeldResult = null;
        this.lastShotPayload = null;

        // CP530E. The definitional match boundary, so the wait is
        // discarded here regardless of which path ended the match.
        // _onGameOver and _onMatchVoided both already call
        // matchEnded() before reaching here; this makes "a second
        // match does not inherit the first one's spinner" a
        // property of the teardown rather than of which event
        // happened to fire.
        this._waiting.matchEnded();
        this._optimisticShotId = null;

        this.shot.reset();
        this._rearmEnglishUI();
        this._rearmPocketCallUI();

        // ---- CP313.3C: THE HUD ALREADY HIDES ITSELF ----
        //
        // This used to call
        //
        //   this.hud.disableMatchActions(
        //       "Rematch is not available for paid matches yet.")
        //
        // GameplayHUD has never implemented disableMatchActions.
        // Its whole public surface is setTournamentAvailable,
        // setActive, setConnectionState, render and dispose, so
        // the `&& this.hud.disableMatchActions` guard was always
        // false and the call was a permanent no-op - the same
        // dead-API shape CP313.3A removed for setSettlementState.
        //
        // The concern behind it was real: REMATCH and RESET on
        // the HUD's game-over card both call resetGame(), which
        // assumes a live session that is gone by the time this
        // runs. An EXISTING mechanism already answers it, and
        // has since CP272:
        //
        //   main3d.js wraps viewState.show() (:829-843) so every
        //   view change runs syncEngineToView() (:664). That
        //   computes shouldRun = current view === VIEW.MATCH and
        //   calls hud.setActive(shouldRun) (:690). setActive
        //   toggles .p3d-hud--inactive, which is
        //   `display: none` on the HUD root - the game-over card
        //   and both its buttons included.
        //
        // Every path that reaches this function leaves
        // VIEW.MATCH in the same synchronous socket dispatch:
        // a settled game-over and a settlement-pending game-over
        // both run backToLobby() in main3d's pool:gameOver
        // handler, and a void runs it from pool:matchVoided.
        // backToLobby -> AppShell.onMatchEnded ->
        // _leaveSearching -> viewState.show(VIEW.LOBBY). The
        // player cannot click between two listeners on one
        // event, so there is no window in which the buttons are
        // both visible and dead.
        //
        // Shooting is stopped separately and independently, by
        // the teardown above: net.disconnect() nulls matchId, so
        // isAuthoritative() and canShoot() both go false.
        //
        // A LOCAL game-over is deliberately untouched by any of
        // this. It never calls _endPaidMatch(), the view stays
        // VIEW.MATCH, and REMATCH/RESET keep working - which is
        // the behaviour they exist for.

    }

    /**
     * Full network gameplay state. Reads through to the adapter
     * wherever the adapter already owns the value, so there is
     * one copy of each fact rather than a mirrored set that can
     * disagree.
     */
    debugNetworkGame() {

        const net = this.net;

        const info = {
            connected: Boolean(net && net.connected),
            authoritative: Boolean(net && net.isAuthoritative()),
            matchId: net ? net.matchId : null,
            localPlayerId: net ? net.localPlayerId : null,
            serverTurn: net ? net.currentPlayerId : null,
            localCanShoot: this.canPlayerShoot(),
            shotInProgress: Boolean(net && net.shotInProgress),
            pendingShot: net ? net.pendingShot : null,
            lastShotId: net ? net.lastShotId : null,
            lastServerResult: this.lastServerResult,
            lastRejection: this.lastRejection,
            resultHeldForAnimation:
                Boolean(this._pendingServerResult),
            pendingAuthoritativeState:
                Boolean(this._pendingServerResult),
            visualShotActive: this._isVisualShotActive(),
            maxReconciliationError:
                net ? net.maxReconciliationError : 0,
            turnState: this.turn.getState(),
            networkStatus: this.networkStatus,
            reconnecting: this.networkStatus === "RECONNECTING",

            // Server-derived, read where the server put them.
            // Not recomputed locally - the client has no say in
            // any of these three.
            serverGameState: net ? net.gameState : null,
            ballInHand: this.lastServerResult
                ? Boolean(this.lastServerResult.ballInHand)
                : null,
            gameOver: this.lastGameOver,
            matchResult: this.matchResult || null
        };

        console.log("[pool-net] game state:", info);

        return info;

    }

    /** Initialisation state only - see debugNetworkGame(). */
    debugNetworkInit() {

        const info = {
            initialized: this.isNetworkMatch,
            matchId: this.net ? this.net.matchId : null,
            localPlayerId: this.net ? this.net.localPlayerId : null,
            adapterExists: Boolean(this.net),
            socketConnected: Boolean(this.net && this.net.connected)
        };

        console.table(info);

        return info;

    }

    /**
     * EXIT & FORFEIT was pressed (2026-12-07).
     *
     * Online, the server is told and settles the match to the
     * opponent; the result card follows as the usual settled
     * pool:gameOver. Until now the adapter had no sendForfeit, so
     * the button closed its dialog and play simply went on.
     *
     * A live match is never reset locally. If the forfeit cannot be
     * sent (the connection is down) nothing happens here: resetting
     * the board would show a fresh rack over a match the server is
     * still running. Offline practice resets as before.
     *
     * @returns {"delegated"|"forfeit"|"unsent"|"reset"} what happened
     */
    /**
     * Leaves a match this client was only WATCHING (2026-12-08).
     *
     * The same teardown a finished match uses - the adapter stops
     * listening and the scene forgets the match - and nothing else:
     * no forfeit is sent, because a watcher holds no seat. Returns
     * false when no network match is on the table.
     */
    leaveWatchedMatch() {

        if (!this.isNetworkMatch) {
            return false;
        }

        this._endPaidMatch();

        return true;

    }

    requestExit() {

        if (typeof this.onExitRequested === "function") {
            this.onExitRequested();
            return "delegated";
        }

        if (this.net && typeof this.net.sendForfeit === "function"
            && this.net.sendForfeit()) {
            return "forfeit";
        }

        if (this.isNetworkMatch) {
            return "unsent";
        }

        this.resetGame();

        return "reset";

    }

    /**
     * True once an adapter has been bound to a real match.
     *
     * Deliberately keyed on matchId rather than on the adapter
     * merely existing, so an adapter that has been disconnected
     * (which clears matchId) does not leave the scene in a
     * half-network state.
     */
    get isNetworkMatch() {
        return Boolean(this.net && this.net.matchId);
    }

    /**
     * CONNECTED / RECONNECTING / OFFLINE.
     *
     * RECONNECTING rather than DISCONNECTED whenever a match is
     * live, because NetworkManager configures socket.io with
     * reconnection: Infinity - the client really is trying. It is
     * still a hard block on shooting either way; the distinction
     * is only what the player is told.
     */
    get networkStatus() {

        if (!this.isNetworkMatch) {
            return "OFFLINE";
        }

        return this.net.connected ? "CONNECTED" : "RECONNECTING";

    }

    /**
     * The single shooting gate. Every shot decision goes through
     * here so there is exactly one place where authority is
     * decided.
     *
     * OFFLINE: the existing local permission - the same two
     * conditions takeShot() already enforces before it mutates
     * anything.
     *
     * NETWORK: the server must be reachable and must agree it is
     * this player's turn. If the socket has gone, isAuthoritative()
     * is false and this returns false - it does NOT fall through
     * to the local path. A real-money match must never become
     * client-authoritative because a socket dropped.
     */
    canPlayerShoot() {

        if (this.ballInHand.active) {
            return false;
        }

        if (!this.isNetworkMatch) {
            return this.shot.canShoot();
        }

        return Boolean(
            this.net.isAuthoritative() &&
            this.net.canShoot()
        );

    }

    /**
     * Practice only (see inputGate): false while the computer is
     * taking its turn. True whenever no gate is set.
     */
    _humanMayAct() {
        return typeof this.inputGate !== "function" ||
            this.inputGate() === true;
    }

    /**
     * Shows the player why a shot did not fire (2026-12-14).
     * Parked on the scene and carried into the HUD model as
     * shotNotice; buildShotMessage() turns it into the banner.
     * A fresh sequence number per notice so the same refusal
     * twice still shows twice.
     */
    _showShotNotice(title, detail) {

        this._shotNoticeSeq += 1;

        this._shotNotice = {
            title,
            detail: detail || null,
            seq: this._shotNoticeSeq,
            until: Date.now() + 2500
        };

    }

    /** The live shot notice for the HUD model, or null. */
    _shotNoticeModel() {

        if (!this._shotNotice) {
            return null;
        }

        if (Date.now() > this._shotNotice.until) {
            this._shotNotice = null;
            return null;
        }

        return this._shotNotice;

    }

    /**
     * Why a shot cannot fire right now, as banner copy, or
     * null when nothing here blocks it. Read from the same
     * facts the fire path checks, in the order a player would
     * ask about them: placement, whose turn, connection, a
     * shot already in flight, the clock, balls still moving.
     * The called-pocket refusal has its own warning UI and is
     * deliberately not duplicated here.
     *
     * @returns {{title: string, detail: string}|null}
     */
    _shotRefusalReason() {

        if (this.ballInHand.active) {
            return {
                title: "BALL IN HAND",
                detail: "Drag the cue ball, then release to place it"
            };
        }

        if (!this._humanMayAct()) {
            return {
                title: "NOT YOUR SHOT",
                detail: "Wait for your turn"
            };
        }

        if (this.isNetworkMatch) {

            if (!this.net || !this.net.isAuthoritative()) {
                return {
                    title: "RECONNECTING",
                    detail: "Connection lost - shot not sent"
                };
            }

            if (!this.net.isMyTurn) {
                return {
                    title: "OPPONENT'S SHOT",
                    detail: "Wait for your turn"
                };
            }

            if (this.net.pendingShot) {
                return {
                    title: "SHOT SENT",
                    detail: "Waiting for the server"
                };
            }

            if (this.net.shotInProgress) {
                return {
                    title: "BALLS MOVING",
                    detail: "Wait for the balls to stop"
                };
            }

            if (this._awaitingBreakClock()) {
                return {
                    title: "WAITING",
                    detail: "Waiting for your opponent"
                };
            }

            const clock = this.net.turnClock;

            if (
                clock &&
                typeof clock.isRunning === "function" &&
                clock.isRunning() &&
                typeof clock.remainingMs === "function" &&
                clock.remainingMs() <= 0
            ) {
                return {
                    title: "TIME'S UP",
                    detail: "The shot clock has run out"
                };
            }

        }

        if (this._isVisualShotActive() || !this.turn.canAim()) {
            return {
                title: "BALLS MOVING",
                detail: "Wait for the balls to stop"
            };
        }

        return null;

    }

    /**
     * Refuses a shot attempt out loud: banner with the reason,
     * never a silent return (2026-12-14).
     *
     * @returns {false} always, so callers can `return` it
     */
    _refuseShotVisibly() {

        const reason = this._shotRefusalReason();

        if (reason) {
            this._showShotNotice(reason.title, reason.detail);
        }

        return false;

    }

    // --------------------------------------------------------
    // Wiring
    // --------------------------------------------------------

    _wire() {

        // Pots reach the rules as they happen, but nothing is
        // decided until every ball has stopped - see evaluate().
        this.pockets.onPocket = (event) => {

            // The pocket index comes from the sensor that fired,
            // so it is the authoritative answer to WHICH pocket -
            // it used to be dropped here. It is forwarded into
            // GameRules, which stores it per ball and compares
            // pocketedIn[8] against the nominated pocket to
            // resolve the 8-ball.
            this.rules.recordPocketed(
                event.number,
                event.isCueBall,
                event.pocketIndex
            );

            // Step427A: pocket burst at DROP START (this hook
            // fires when the sensor catches the ball, cue ball
            // included), at the authoritative pocket - not from
            // ImpactListener after the 300ms drop hid the mesh.
            // Display only; a visual failure must not reach rules.
            try {
                this.pocketFlash?.pocketAt?.(event);
            } catch { /* look only */ }

        };

        // ---- THE PLACEMENT THE SERVER NEVER HEARD ABOUT ----
        //
        // BallInHandController fires this once the cue ball has
        // actually moved, with the position it actually used -
        // not the pointer position that requested it. The two
        // differ: place() re-checks legality and reports what it
        // settled on.
        //
        // Until now nothing listened. The hook existed, and
        // PoolNetworkAdapter.sendCueBallPlacement() existed, and
        // server.js has handled pool:cueBallPlaced all along - but
        // no line joined them, so in a NETWORK match the client
        // cleared ball-in-hand locally and the server never knew.
        // Its own rules.ballInHand stayed true, and validateShot
        // then refused every subsequent shot with
        // NOT_BALL_IN_HAND. The player could not play, and the
        // turn timeout eventually forfeited their stake for it.
        //
        // Offline play is unaffected: there is no adapter, so
        // nothing is sent and placement stays purely local, which
        // is correct - there is no second party to inform.
        //
        // Input only, like every other outbound message here. The
        // server re-validates through validatePlacement() and
        // remains the authority on whether the ball may go there;
        // this reports what the client did, it does not ask for
        // it to be ratified.
        //
        // ---- ONLY A PLACEMENT THIS PLAYER MADE ----
        //
        // place() fires this hook on BOTH paths, and the second
        // one is inbound: _onCueBallPlaced() applies the server's
        // broadcast by calling placeCueBall(), which reaches
        // place() and would fire this again - sending the
        // server's own message back to it.
        //
        // That is not a harmless duplicate. The echo arrives
        // after the server has already cleared ball-in-hand, so
        // validatePlacement() refuses it, and the refusal comes
        // back as a rejection that resets a board which was
        // correct. The opponent - who never placed anything -
        // would emit one too, and be told off for it.
        //
        // So the guard is set around the inbound application
        // only, and this hook stays what it claims to be: the
        // report of a placement made HERE.
        this.ballInHand.onCueBallPlaced = (position) => {

            if (this._applyingRemotePlacement) {
                return;
            }

            if (!this.isNetworkMatch || !this.net || !position) {
                return;
            }

            this.net.sendCueBallPlacement(position.x, position.z);

        };

        // Same shape as onPocket: the detector reports, the rules
        // decide. Nothing about the foul is settled here.
        this.offTable.onOffTable = (event) => {

            this.rules.recordOffTable(
                event.number,
                event.isCueBall
            );

        };

        // SHOOTING watchdog recovery (2026-12-14): the turn
        // machine has already returned to AIMING; reset the
        // shot controller so power/hasFired do not strand the
        // next attempt.
        this.turn.onShootingTimeout = () => this.shot.reset();

        this.turn.onShotComplete = (summary) => {

            this.lastSummary = summary;

            // Balls have stopped and drops have finished, so the
            // shot can now be judged as a whole.
            //
            // ---- OFFLINE ONLY ----
            //
            // In a network match the server has ALREADY judged
            // this shot, on its own authoritative simulation, and
            // that verdict arrives on pool:shotResult. Judging it
            // again here produced a second, competing answer with
            // no correction path: measured in a real two-browser
            // run, the server reported foul=false while both
            // clients derived FOUL / No ball contact from a replay
            // the watchdog had truncated.
            //
            // The local replay is cosmetic. It is driven at the
            // browser's frame rate, it can be force-completed, and
            // it is reconciled to the server's board afterwards -
            // so it is not a sound basis for a verdict even when
            // it happens to agree.
            //
            // _applyServerResult() applies the authoritative
            // verdict instead. Offline has no server, so nothing
            // changes there: the branch below is byte-for-byte
            // what ran before.
            if (this.rules.currentShot && !this.isNetworkMatch) {

                this.rules.recordFirstContact(
                    this.contacts.firstContactBall
                );

                if (this.contacts.railContact) {
                    this.rules.recordRailContact();
                    for (const number of this.contacts.railBalls) {
                        this.rules.recordRailContact(number);
                    }
                }

                this.lastShotResult = this.rules.evaluate();

                // ---- THE 8 WENT DOWN ON THE BREAK ----
                //
                // Restore the physical rack HERE, inside the shot
                // completion, and not later.
                //
                // This method runs inside gameplay.step(), which
                // is the call ServerPoolSimulation is stepping
                // when it sees rules.lastResult change and leaves
                // its loop. snapshot() is taken immediately after
                // that, and it SKIPS any ball that is pocketed or
                // whose body is null - so a rack restored any
                // later would be a snapshot with the 8 missing,
                // broadcast to both clients as the authoritative
                // board.
                //
                // Before ballInHand.begin() below for the same
                // reason it is before anything else: a re-rack
                // never grants ball-in-hand, and rules.ballInHand
                // has already been cleared by rules.rerack().
                if (
                    this.lastShotResult &&
                    this.lastShotResult.rerack
                ) {

                    // A re-rack rebuilds every ball anyway, so it
                    // subsumes any off-table restoration - and it
                    // must run instead of it, not after it, or the
                    // two would fight over the same bodies.
                    this._applyRerack();

                } else if (this.offTable.hasAny()) {

                    this._restoreOffTableBalls();

                }

                // The rules decide THAT ball-in-hand applies;
                // the controller decides where it may go.
                if (this.rules.ballInHand) {
                    this.ballInHand.begin(this.rules.ballInHandZone);
                }

            }

            // Pocketed balls lose their colliders, so the
            // contact index has to be rebuilt.
            this.contacts.rebuildIndex();

            // Re-arm for the next stroke.
            this.shot.reset();
            this._rearmEnglishUI();
            this._rearmPocketCallUI();

            // The balls have stopped, so an authoritative result
            // that arrived mid-animation can now be applied
            // without teleporting anything mid-roll. No-op
            // offline, and no-op when nothing is held.
            this._drainServerResult();

        };

        if (!this.input) {
            return;
        }

        this.input.onAim = (point, gesture, mouse) => {

            // A new finger: whether it holds the cue is decided
            // below, once it is known that it may aim at all.
            if (gesture && gesture.start) {
                this._cueHold = null;
            }

            if (!this._humanMayAct()) {
                return;
            }

            // Aiming belongs to the player whose shot it is
            // (2026-12-14): on the opponent's turn, while
            // reconnecting, or during the replay, the guides
            // used to follow the pointer and the release was
            // then refused silently. Placement is exempt -
            // ball in hand is exactly when _localOnTurn() is
            // false and the preview must still move.
            if (!this.ballInHand.active && !this._localOnTurn()) {
                return;
            }

            this._lastAimPoint = { x: point.x, z: point.z };

            // ---- THE BREAK: A FINGER ON THE CUE BALL MOVES IT ----
            // (2026-12-08) Before the break the cue ball may be
            // placed behind the head string. A touch that STARTS on
            // it takes it in hand; the same drag then carries it,
            // through the placement branch just below.
            if (gesture && gesture.start) {
                // a new finger never inherits an old pick-up
                this._grabOffset = null;
                this._grabCueBallForBreak(point);
            }

            // While placing, pointer movement drives the preview
            // rather than the aim line. Same ray, same cloth
            // plane intersection - so it works identically in
            // top-down and 3D.
            if (this.ballInHand.active) {

                // Step488: a finger drags RELATIVELY - the
                // preview moves by what the finger moves from
                // where it landed, starting from the (valid)
                // seed, instead of jumping under the fingertip
                // where it cannot be seen. A mouse is precise
                // and follows absolutely (keeping the break
                // grab's offset for that press).
                if (gesture && gesture.touch) {

                    if (gesture.start || !this._placeTouch) {
                        this._placeTouch = {
                            startX: point.x,
                            startZ: point.z,
                            previewX:
                                this.ballInHand.previewPosition.x,
                            previewZ:
                                this.ballInHand.previewPosition.z
                        };
                    }

                    const drag = this._placeTouch;

                    this.ballInHand.updatePreview({
                        x: drag.previewX + (point.x - drag.startX),
                        z: drag.previewZ + (point.z - drag.startZ)
                    });

                } else {

                    const held = this._grabOffset;

                    this.ballInHand.updatePreview({
                        x: point.x + (held ? held.x : 0),
                        z: point.z + (held ? held.z : 0)
                    });

                }

                return;

            }

            this._placeTouch = null;

            this._grabOffset = null;

            if (!this.turn.canAim()) {
                return;
            }

            const ball = this.cueBall.getPosition();

            // ---- HOLDING THE CUE (2026-12-07) ----
            //
            // A finger that lands on the cue - the stick, or the cue
            // ball - takes hold of it: the stick turns round the ball
            // with the finger, as a real one in the hand would. It
            // used to swing round to point at the finger instead,
            // the reverse of what the hand did (the owner's report).
            // Anywhere else a finger points the shot at itself, as
            // before. See ui/cueHold.js.
            if (gesture && gesture.touch) {

                // A finger aims now: what the mouse held is let go.
                this.mouseAim.reset();

                if (gesture.start && onCue(ball, point, this.aim.direction)) {
                    this._cueHold = new CueHold();
                }

                if (this._cueHold) {
                    const angle = this._cueHold.angleFor(ball, point, this.aim.getAngle());
                    if (angle !== null) {
                        this.aim.setAngle(angle);
                    }
                    return;
                }

            }

            // ---- A HELD AIM STAYS WHERE IT IS (2027-01-01) ----
            if (mouse && !this.mouseAim.move(mouse, this.aim.getAngle(),
                this.aim.prediction.ball !== null)) {
                return;
            }

            this.aim.aimAtPoint(ball, point);

        };

        // ---- THE MOUSE WENT TO A CONTROL (2027-01-01) ----
        //
        // On its way to the power bar the mouse took the cue along,
        // and the shot went towards the bar. Once it is there the cue
        // goes back to what the player had aimed at, and stays.
        this.input.onAimAway = (mouse) => {

            // The bar's own press must not take up a cue ball the
            // mouse happened to pass over on its way.
            this._lastAimPoint = null;

            if (!this._mayTurnCue()) {
                return;
            }

            const angle = this.mouseAim.leave(mouse);

            if (angle !== null) {
                this.aim.setAngle(angle);
            }

        };

        // ---- ONE CLICK HOLDS THE AIM, THE NEXT LETS GO ----
        //
        // (2027-01-01) A press that wasn't pulled used to do nothing.
        // `_clickHolds` is set by the press itself: a click that puts
        // the cue ball down, or picks it up, is not about the aim.
        this.input.onClick = (point, mouse) => {

            const holds = this._clickHolds === true;

            this._clickHolds = false;

            if (!holds || !this._mayTurnCue()) {
                return;
            }

            // Held: the aim is the one on the screen, to the hair, also
            // after a trim with the fine-aim keys. Only a pen, which
            // comes down without hovering first, still has to point
            // the cue. Let go: the cue points at the mouse again.
            const held = this.mouseAim.click();

            if (!held || !(mouse && mouse.hovered)) {
                this.aim.aimAtPoint(this.cueBall.getPosition(), point);
            }

        };

        // ---- TOUCH REVEALS THE POWER CONTROL ----
        //
        // Step488: the meter is interactive from construction
        // (mouse and a first touch on the meter itself), and
        // _syncShotControls owns its visibility every frame -
        // forcing it visible here showed it during placement /
        // the opponent's turn until the next frame. This latch
        // now only brings the english widget with it.
        this.input.onTouchMode = () => {

            if (this.powerUI) {
                this.powerUI.setInteractive(true);
            }

            // Already interactive on desktop; this keeps the touch
            // latch honest rather than granting anything new.
            if (this.englishUI) {
                this.englishUI.setInteractive(true);
            }

        };

        // ---- THE TIP OFFSET ----
        //
        // The widget owns the pointer gesture and the disc clamp;
        // the scene owns nothing but this hand-off. setEnglish
        // normalises again on the controller side, so a
        // programmatic caller gets the same bound the drag does.
        //
        // Bound whether or not the device is touch: english has no
        // canvas gesture on either, so unlike the power meter this
        // control is the ONLY way to choose an offset.
        if (this.englishUI) {

            this.englishUI.onEnglish = (x, y) => {
                if (!this._humanMayAct() || !this._localOnTurn()) {
                    return;
                }
                this.shot.setEnglish(x, y);
            };

        }

        // ---- THE 8-BALL NOMINATION ----
        //
        // The widget reports an index; the controller is the one
        // source of truth for what was called, exactly as it is
        // for english. Nothing about the rule lives here.
        if (this.pocketCallUI) {

            // The prompt keeps quiet while GROUPS DECIDED is on screen:
            // both are cards in the same spot, and the groups are the
            // news (found in the 2026-12-08 scan: they overlapped on
            // the shot that set the groups).
            this.pocketCallUI.noteGate = () => !(
                this.hud && this.hud._groupCallUntil > Date.now());

            this.pocketCallUI.onCall = (index) => {

                // The widget shows the ring selected only when
                // this returns true (2026-12-14): a dropped call
                // used to leave the ring lit while
                // shot.calledPocket stayed null, and the next
                // shot was refused despite the visual.
                if (!this._humanMayAct() || !this._localOnTurn()) {
                    return false;
                }

                this.shot.setCalledPocket(index);

                return true;

            };

        }

        // Step488: returning false refuses the charge BEFORE
        // it builds. InputController3D turns a refused mouse
        // press into an aim/placement drag; AimPowerUI aborts
        // its gesture. `point` is the cloth point of a canvas
        // press (null from the power meter / keyboard).
        this.input.onPowerStart = (point) => {

            // Whether a click with this press would be about the aim.
            this._clickHolds = false;

            if (!this._humanMayAct()) {
                return false;
            }

            // No charging a shot while the ball is in hand.
            // A canvas press lands the preview where it was
            // clicked; the drag that follows moves it and the
            // release places it (onAimEnd).
            if (this.ballInHand.active) {
                if (point) {
                    const held = this._grabOffset;
                    this.ballInHand.updatePreview({
                        x: point.x + (held ? held.x : 0),
                        z: point.z + (held ? held.z : 0)
                    });
                }
                return false;
            }

            // No charging a shot that cannot fire (2026-12-14):
            // opponent's turn, reconnecting, replay still
            // rolling. The press is answered with the reason
            // instead of a charge that dies silently on
            // release.
            if (this.isNetworkMatch && !this._localOnTurn()) {
                this._refuseShotVisibly();
                return false;
            }

            // With a mouse, a press ON the cue ball before the break
            // picks it up instead of charging a shot. A click's
            // release must not put it straight back down (see
            // onAimEnd); a drag-release places it, and so does
            // the next click.
            const grabPoint = point || this._lastAimPoint;
            if (!(this.input && this.input.touchMode) &&
                grabPoint &&
                this._grabCueBallForBreak(grabPoint)) {
                this._breakGrabPress = true;
                return false;
            }

            // Step488: warn BEFORE the charge, not after a full
            // drag is refused on release. The rings/bar are
            // synced first so the warning has somewhere to land.
            if (this._localMustCallPocket() &&
                this.shot.calledPocket === null) {
                this._syncPocketCallUI();
                this._refuseUncalledEight();
                this._clickHolds = Boolean(point);
                return false;
            }

            this._clickHolds = Boolean(point);

            this.turn.beginPowering();

            return true;

        };

        this.input.onPower = (value) => {

            if (!this._humanMayAct()) {
                return;
            }

            // A placement drag must not charge power, and a
            // charge must not build on a turn that cannot fire
            // (2026-12-14). No banner here: the press already
            // said why, and this runs per pointer move.
            if (this.ballInHand.active) {
                return;
            }

            if (this.isNetworkMatch && !this._localOnTurn()) {
                return;
            }

            this.shot.setPower(value);

            if (this.powerUI) {

                this.powerUI.setVisible(true);

                this.powerUI.update(
                    value,
                    this.shot.speedInMetres(value)
                );

            }

        };

        // ---- A PHONE PUTS THE BALL DOWN BY LETTING GO (2026-12-07) ----
        //
        // A finger drags the cue ball's preview round the table, but
        // nothing on a touch screen ever placed it: lifting did
        // nothing, a tap did nothing, and the one gesture that did -
        // a tap on the power meter - was nowhere explained. A player
        // on a phone could sit in ball in hand until the clock ran
        // out. Now letting go places it, through the same
        // placeCueBall() a mouse click uses; an illegal spot is
        // refused there exactly as for a click, and the player drags
        // again.
        this.input.onAimEnd = (info) => {

            this._placeTouch = null;

            if (!this._humanMayAct()) {
                return;
            }

            if (this.ballInHand.active) {

                // Step488: the mouse click that picked the cue
                // ball up for the break does not put it back
                // down; dragging it and letting go does. After
                // the click the grab offset is spent, so the
                // preview follows the mouse absolutely.
                if (this._breakGrabPress &&
                    !(info && info.movedPx > 6)) {
                    this._breakGrabPress = false;
                    this._grabOffset = null;
                    return;
                }

                this._breakGrabPress = false;
                this.placeCueBall();
            }

        };

        this.input.onCancel = () => {

            if (!this._humanMayAct()) {
                return;
            }

            // The click that picked the cue ball up for the break
            // does not also put it down.
            if (this._breakGrabPress) {
                this._breakGrabPress = false;
                return;
            }

            // A click without a drag is how the ball is placed.
            if (this.ballInHand.active) {

                this.placeCueBall();

                return;

            }

            this.turn.cancelPowering();

            this._releasePowerUI();

        };

        this.input.onRelease = (power) => {

            // A break grab that ends in a drag-release is over
            // (2026-12-14): the flag used to survive it and eat
            // the NEXT click's cancel, so the placement click
            // after a drag did nothing. _fireShot() places the
            // ball for this release; the flag must not outlive
            // the press that set it.
            this._breakGrabPress = false;

            this._fireShot(power);

        };

        this.input.onOrbit = (delta) => {

            if (this.gameplayCamera) {
                this.gameplayCamera.addOrbit(delta);
            }

        };

        // ---- ONE SET OF HANDLERS, TWO INPUT SOURCES ----
        //
        // The power meter emits the same four callbacks the
        // pointer controller does, so it is bound to the SAME
        // functions rather than given a parallel implementation.
        // Turn state, ball-in-hand rules, the network branch and
        // the duplicate-shot lock are therefore identical on
        // mouse and touch by construction, not by agreement.
        if (this.powerUI) {

            this.powerUI.onPowerStart = this.input.onPowerStart;
            this.powerUI.onPower = this.input.onPower;
            this.powerUI.onRelease = this.input.onRelease;
            this.powerUI.onCancel = this.input.onCancel;

        }

        // ---- WS6: THE SHOOT BUTTON, THIRD SOURCE, SAME SHOT ----
        //
        // Bound to shootFromButton() rather than to a parallel
        // implementation: the button, the meter and the canvas
        // drag all arrive at _fireShot(), so the network branch,
        // the 8-ball call gate, ball-in-hand and the duplicate
        // lock are identical on all three by construction.
        if (this.shootButton) {

            this.shootButton.onShoot = () => this.shootFromButton();

        }

    }

    // --------------------------------------------------------
    // WS6: firing a shot, from any input source
    // --------------------------------------------------------
    //
    // This is the body the drag release used to own, moved here
    // so the SHOOT button and the drag share it exactly. Nothing
    // about the shot changed: the same guards, in the same
    // order, and the same two branches.
    //
    // The one addition is the power resolution at the top:
    // resolveShootPower() returns a dragged charge unchanged and
    // falls back to DEFAULT_SHOOT_POWER only when nothing usable
    // is charged - which is exactly the button's case, and a
    // no-op for a drag release (a release below MIN_SHOT_POWER
    // never reaches here; it is onCancel).
    //
    // @param {number} power - charged power, 0..1
    // @returns {boolean} whether a shot was sent / struck
    _fireShot(power) {

        if (!this._humanMayAct()) {
            return this._refuseShotVisibly();
        }

        // ---- BALL IN HAND: RELEASE PLACES THE BALL
        // ---- (2026-12-14)
        //
        // The natural desktop gesture - press, drag the ball
        // to a spot, release - used to land here and be
        // refused, forever: only a press-release under 4.4px
        // (onCancel) placed the ball, and nothing said so.
        // Touch already places on finger-lift (onAimEnd); a
        // drag release now does the same through the same
        // placeCueBall(). An illegal spot is refused there
        // with its reason shown, and the player drags again.
        if (this.ballInHand.active) {

            this.turn.cancelPowering();

            this._releasePowerUI();

            const placed = this.placeCueBall();

            return Boolean(placed && placed.placed);

        }

        const resolved = resolveShootPower(power, this._lastShotPower);

        this.shot.setPower(resolved);

        // ---- THE 8 MUST BE CALLED ----
        //
        // Placed before _releasePowerUI() and before either
        // branch below, so the shot simply does not happen:
        // nothing is sent, nothing is struck, and the turn
        // machine is left where it was. See
        // _refuseUncalledEight() for why the test lives there
        // rather than inline.
        //
        // The charge is unwound here because this path had
        // one; breakRack() refuses the same question without
        // touching the power state, because it does not.
        if (this._refuseUncalledEight()) {

            this.turn.cancelPowering();

            this._releasePowerUI();

            return false;

        }

        this._releasePowerUI();

        // ---- NETWORK MATCH ----
        //
        // The stroke is a request, not an outcome. Only
        // direction and power leave the client; the server
        // decides everything else.
        //
        // ---- OPTIMISTIC STROKE (2026-12-14) ----
        //
        // This branch used to send and stop: the shooter's cue
        // did not move until pool:shotAccepted returned, so
        // every shot began with a round trip of dead time and
        // then the full stroke theatre on top. Now a sent shot
        // is struck locally at release, with exactly the
        // direction/power/english that were sent. The id is
        // pre-claimed so the accepted broadcast does not strike
        // it a second time; the authoritative result still
        // reconciles the board at settle, and a rejection
        // naming this id rolls back to the server's board
        // (_onShotRejected). If the local strike refuses (cue
        // ball creeping), nothing is claimed and the accepted
        // broadcast plays the shot exactly as before - the
        // optimistic path is an optimisation, never a gate.
        if (this.isNetworkMatch) {

            // Nothing local is started YET, so the turn machine
            // must not be left sitting in POWERING while the
            // gates below run - that state hides the aim guides
            // and would strand the player after a refused shot.
            // Same call the existing onCancel handler uses. The
            // optimistic strike re-enters POWERING itself.
            this.turn.cancelPowering();

            if (!this.canPlayerShoot()) {
                return this._refuseShotVisibly();
            }

            // A snapshot, not the live aim vector. The
            // adapter keeps the object in pendingShot, and the
            // shared vector keeps mutating as the player aims.
            const direction = {
                x: this.aim.direction.x,
                z: this.aim.direction.z
            };

            // sendShot() owns the duplicate-shot lock: it sets
            // pendingShot before emitting, so a second release
            // fails canShoot() until the server replies. No
            // second de-duplication scheme here.
            // Read at RELEASE, exactly like direction above.
            // The controller holds the normalised offset, so
            // what is sent is what the widget clamped and what
            // the local strike would have used.
            const sentShotId = this.net.sendShot({
                direction,
                power: resolved,
                englishX: this.shot.englishX,
                englishY: this.shot.englishY,
                calledPocket: this.shot.calledPocket
            });

            // ---- CP530E: THE WAIT STARTS HERE, NOT EARLIER ----
            //
            // sendShot() returns the clientShotId it generated,
            // or null when canShoot() refused. Keying the wait
            // on the RETURN value means a refused release shows
            // nothing - the player is not told to wait for an
            // answer to a shot that was never sent.
            //
            // That id is the same one the server echoes back as
            // `shotId` on a result and `clientShotId` on a
            // rejection (CP530B), so the tracker correlates on
            // exactly what the adapter correlates on.
            if (sentShotId) {

                this._lastShotPower = resolved;
                this._waiting.shotSent(sentShotId);

                // Strike now, reconcile later. takeShot() reads
                // power/english/aim from the controllers, which
                // still hold exactly what was sent - nothing has
                // had a chance to overwrite them.
                this.turn.beginPowering();

                if (this.takeShot()) {

                    // Pre-claim: the accepted broadcast for this
                    // id is this shot, already on screen.
                    this.net.claimShot(sentShotId);

                    this._optimisticShotId = sentShotId;

                    this.lastShotPayload = {
                        shotId: sentShotId,
                        direction,
                        power: resolved,
                        englishX: this.shot.englishX,
                        englishY: this.shot.englishY,
                        calledPocket: this.shot.calledPocket,
                        optimistic: true
                    };

                    this.lastShotEnglish = {
                        x: this.shot.englishX,
                        y: this.shot.englishY
                    };

                } else {

                    // Local strike refused; the shot is still
                    // sent and unclaimed, so the accepted
                    // broadcast plays it as it always did.
                    this.turn.cancelPowering();

                }

            } else {
                // canShoot() refused inside the adapter (a shot
                // already in flight): say so, never silent.
                this._refuseShotVisibly();
            }

            return Boolean(sentShotId);

        }

        // ---- OFFLINE ----
        //
        // A drag release arrives here already POWERING (its
        // press began the charge); a SHOOT tap arrives in
        // AIMING, with no charge to have begun it. beginShot()
        // inside takeShot() only fires from POWERING, so the
        // tap begins it here - a no-op for the drag, which is
        // already there.
        this.turn.beginPowering();

        const struck = this.takeShot();

        if (struck) {
            this._lastShotPower = resolved;
        }

        if (!struck) {

            // takeShot() refused (cue ball still creeping, a
            // stroke already fired): unwind the charge it
            // began and say why, instead of a silent no-fire
            // with the powering state left standing.
            this.turn.cancelPowering();

            this._releasePowerUI();

            this._showShotNotice(
                "BALLS MOVING",
                "Wait for the balls to stop"
            );

        }

        return struck;

    }

    /**
     * The SHOOT button's tap: fire with the charged power, or
     * with DEFAULT_SHOOT_POWER when nothing is charged.
     *
     * @returns {boolean} whether a shot was sent / struck
     */
    shootFromButton() {

        if (!this._humanMayAct() || this.ballInHand.active) {
            return this._refuseShotVisibly();
        }

        return this._fireShot(this.shot.getPower());

    }

    /**
     * Adopt this match's venue-strictness profile (§5).
     *
     * Derived from the entry fee alone, so a challenge at
     * the same fee is as strict as the venue, and both
     * seats get the identical profile. Practice is always
     * the full guide. While the platform config is null
     * (the shipped state) this resolves to full guide / no
     * precondition at every fee, whatever is passed.
     *
     * @param {number} entryFeeUnits smallest units
     * @param {object|null} config venue strictness config
     * @param {object} [options] { practice }
     * @returns {object} the adopted profile
     */
    /** Step420B issue 11: Big ball numbers, live re-skin. */
    setBigBallNumbers(on) {
        if (setBigBallNumbers(on) && this.rack) {
            for (const ball of this.rack.balls || []) {
                if (typeof ball.refreshTexture === "function") {
                    ball.refreshTexture();
                }
            }
        }
    }

    setVenueStrictness(entryFeeUnits, config, options = {}) {

        this.venueProfile = venueRules(
            entryFeeUnits, config, options);

        if (this.aim) {
            this.aim.setGuideLevel(this.venueProfile.guideLevel);
        }

        return this.venueProfile;

    }

    /**
     * The strict-venue pocket precondition for the local
     * shot right now: ready unless a strict venue owes a
     * pocket selection that has not been made. Break and
     * open-table shots stay exempt, exactly as the call
     * rule already exempts them.
     */
    _strictPocketGate() {

        return pocketPreconditionGate({
            profile: this.venueProfile,
            mustCallPocket: this._localMustCallPocket(),
            calledPocket: this.shot.calledPocket,
            isBreak: this.rules.state === GAME_STATE.BREAK,
            openTable: this.rules.openTable === true
        });

    }

    /**
     * Keeps the shot controls visible and honest, every frame.
     *
     * WS6 P0: the power bar and the SHOOT button are ALWAYS
     * visible while the player may aim - they are how the
     * player knows how to shoot, and hiding them until a drag
     * is under way was the defect. They hide only when there
     * is no shot to take (balls moving, ball in hand, not this
     * player's turn), and the button disables itself rather
     * than swallowing a tap when a shot cannot fire yet.
     *
     * Also keeps the aim preview's spin in step with the tip
     * offset the player has chosen.
     */
    _syncShotControls() {

        // ---- THE CONTROLS READ THE SAME FACTS THE FIRE PATH
        // ---- CHECKS (2026-12-14)
        //
        // This used to read local facts only: turn.canAim()
        // runs on BOTH clients and _humanMayAct() is the
        // practice gate, so in a network match SHOOT and the
        // power bar looked live on the opponent's turn, while
        // reconnecting, and with a shot already in flight -
        // and every release was then refused silently by
        // canPlayerShoot(). _localOnTurn() is the network half
        // of that gate (authoritative + my turn + nothing in
        // flight); offline it is canAim + humanMayAct, which
        // the terms below already say, so it is folded in only
        // for network matches.
        const networkReady = !this.isNetworkMatch ||
            (this._localOnTurn() && !this._awaitingBreakClock());

        const aiming = this.turn.canAim() &&
            !this.ballInHand.active &&
            this._humanMayAct() &&
            !this._isVisualShotActive() &&
            networkReady;

        // ---- CONTROLS STAY, HONESTLY DISABLED (2026-12-15) ----
        //
        // They used to vanish for the whole turn transition,
        // which read as a frozen game. Now they stay on screen
        // through balls-moving and the opponent's turn, disabled
        // with the reason on the button, beside the waiting
        // strip's progress bar. They hide only when there is no
        // shot to wait for: ball in hand (the strip owns that
        // instruction) and game over.
        const controlsVisible = !this.ballInHand.active &&
            !(this.rules && this.rules.gameOver);

        // Step455A (Claude design): the power handle rests at
        // the TOP, 0, between shots - the bar shows the charge
        // being pulled, not the remembered SHOOT power. A SHOOT
        // tap still fires the remembered/default power
        // (resolveShootPower at fire time, unchanged).
        const effectivePower =
            this.turn.getState() === SHOT_STATE.POWERING
                ? this.shot.getPower() : 0;

        if (this.powerUI) {

            this.powerUI.setVisible(controlsVisible);

            if (typeof this.powerUI.setEnabled === "function") {
                this.powerUI.setEnabled(aiming);
            }

            if (controlsVisible) {
                this.powerUI.update(effectivePower);
            }

        }

        if (this.shootButton) {

            const strictGate = this._strictPocketGate();

            this.shootButton.setVisible(controlsVisible);

            this.shootButton.setEnabled(aiming && canShootInput({
                hasFired: this.shot.hasFired,
                cueResting: this.rack.cueBall
                    ? this.rack.cueBall.isResting()
                    : false,
                ballInHand: this.ballInHand.active,
                turnCanAim: this.turn.canAim(),
                humanMayAct: this._humanMayAct(),
                // A shot that still owes a pocket call is not
                // ready, however live the button looks.
                pocketReady: !this._localMustCallPocket() ||
                    this.shot.calledPocket !== null,
                networkReady,
                // §5: at a strict venue SHOOT additionally
                // waits for the pocket selection. Always
                // ready while strictness is config-disabled.
                strictPocketReady: strictGate.ready
            }));

            // Name only the actionable hold on the button
            // ("Select pocket first"); turn/moving holds stay
            // unlabelled (Step458B, Sir extra-text removal).
            if (typeof this.shootButton.setBlockedReason ===
                "function") {
                this.shootButton.setBlockedReason(
                    this._controlsHeldReason(aiming, strictGate));
            }

            this.shootButton.setCharged(
                effectivePower >= MIN_SHOT_POWER
            );

        }

        if (this.aim) {
            this.aim.englishY = this.shot.englishY;
        }

        // A shot, a ball in hand or another turn: the next aim is a
        // new one.
        if (!this._mayTurnCue()) {
            this.mouseAim.reset();
        }

    }

    /**
     * May the player at this screen turn the cue right now? The same
     * questions input.onAim asks before it does.
     */
    _mayTurnCue() {
        return this._humanMayAct() && this._localOnTurn() &&
            this.turn.canAim();
    }

    /**
     * FineAim ZOOM: look down at the pocket the object ball is
     * heading for, and back again.
     *
     * A toggle. Zooming in switches the camera to TOP_DOWN and
     * points its follow at the predicted pocket; zooming out
     * restores the previous mode. With no pocket predicted
     * (nothing hit, or the line names no pocket) there is
     * nothing to zoom to, and the toggle does nothing rather
     * than swinging the camera at the table centre.
     *
     * @returns {boolean} whether the zoomed view is now on
     */
    togglePocketZoom() {

        if (!this.gameplayCamera) {
            return false;
        }

        if (this._zoomPocket) {

            this._zoomPocket = null;

            this.gameplayCamera.setMode(
                this._zoomPrevMode || CameraModes.THREE_D
            );

            this._zoomPrevMode = null;

            return false;

        }

        const index = this.aim &&
            this.aim.prediction
            ? this.aim.prediction.objectPocket
            : null;

        if (index === null || index === undefined) {
            return false;
        }

        const pocket = pocketPositions()[index];

        if (!pocket) {
            return false;
        }

        this._zoomPrevMode = this.gameplayCamera.mode;

        this._zoomPocket = new THREE.Vector3(
            pocket.x, 0, pocket.z
        );

        this.gameplayCamera.setMode(CameraModes.TOP_DOWN);

        return true;

    }

    /**
     * Ends a power gesture on the meter.
     *
     * On desktop the meter is a transient readout and hides. In
     * touch mode it IS the shot control, so it stays on screen
     * and simply returns to zero - hiding it would leave the
     * player with no way to take the next shot.
     */
    /**
     * Returns the english indicator to centre.
     *
     * Called beside every shot.reset(), because reset() clears
     * englishX/englishY on the controller and a widget still
     * showing the old dot would be telling the player something
     * untrue about the shot they are about to take.
     *
     * NOT called when a power drag is cancelled: cancelling a
     * charge is not resetting the shot, and the tip offset the
     * player chose should survive it.
     */
    _rearmEnglishUI() {

        if (!this.englishUI) {
            return;
        }

        this.englishUI.reset();

        // Step451B: re-arm means VISIBLE again. PracticeMatch
        // stop() hides the shot controls, and start() for the
        // next level runs resetGame() while the view is already
        // MATCH, so main3d's view-change sync never re-shows
        // spin - the disc stayed gone for the whole next game
        // (real-game probe P+L: power/shoot returned, spin did
        // not). stop() hides AFTER its resetGame(), so leaving
        // the table still hides it.
        if (typeof this.englishUI.setVisible === "function") {
            this.englishUI.setVisible(true);
        }

    }

    /**
     * Ball-in-hand owns the pointer while the cue ball is being
     * placed, and there is no shot yet to put english on.
     *
     * Driven from the transition rather than from each of the five
     * ballInHand.begin() call sites - one hook cannot miss a path
     * a later change adds, and the cached flag means nothing is
     * written to the DOM on a frame where nothing changed.
     */
    /**
     * Is the LOCAL player entitled to shoot the 8 right now?
     *
     * Every term is read from the authoritative rules and turn
     * state - nothing here re-implements a rule. In particular
     * isEightBallAvailable() is GameRules', called rather than
     * copied.
     *
     * In a network match the shooter is whoever the SERVER says,
     * mapped to a seat; offline it is simply the current player.
     */
    _localOnTurn() {

        if (this.rules.gameOver || this.ballInHand.active) {
            return false;
        }

        // ---- TURN OWNERSHIP, NOT SHOT READINESS ----
        //
        // Deliberately NOT canPlayerShoot(). That asks "is a shot
        // ready to fire", which offline means shot.canShoot() and
        // therefore power >= MIN_POWER - only true once the
        // player is already pulling back. The selector has to be
        // on screen BEFORE that, or there is nothing to choose
        // with. Measured: canPlayerShoot() is false at rest, so
        // the widget would never have appeared.
        //
        // What is wanted is "is it this player's turn to act":
        // the turn machine offline, and the server's own view of
        // whose turn it is online.
        const mine = this.isNetworkMatch
            ? Boolean(
                this.net.isAuthoritative() &&
                this.net.isMyTurn &&
                !this.net.shotInProgress &&
                !this.net.pendingShot)
            : this.turn.canAim() && this._humanMayAct();

        if (!mine) {
            return false;
        }

        // Mid-shot: the selector must not be offering a choice
        // while balls are still moving.
        if (this._isVisualShotActive()) {
            return false;
        }

        return true;

    }

    /** Is the LOCAL player entitled to shoot the 8 right now? */
    _localMayShootEight() {

        if (!this._localOnTurn()) {
            return false;
        }

        const player = this.rules.getCurrentPlayer();

        if (!player) {
            return false;
        }

        return this.rules.isEightBallAvailable(player);

    }

    /**
     * ---- THE CUE DRAWS BACK AS THE SHOT IS CHARGED (2026-12-08) ----
     *
     * While the local player is charging, the stick moves back from
     * the ball in step with the power, to the very distance the
     * stroke's own backswing reaches for that power
     * (CueController3D's PULLING phase), so release carries straight
     * on into the strike. It used to sit still at the ball until
     * release - the only sign of power was the meter.
     *
     * Looks only, and from outside the controller: it writes the
     * cue's offset after the controller's own update, while the
     * controller is idle. Nothing is struck here and no power is
     * decided here. Headless (the server) never charges, so this
     * never runs there.
     */
    _chargeCue(delta) {

        const charging = this.turn.getState() === SHOT_STATE.POWERING &&
            this._humanMayAct() &&
            this.cue.phase === "IDLE";

        if (!charging) {

            // the controller's idle easing brings it back to the ball
            if (this.cue.phase === "IDLE") {
                this._cueCharged = false;
            }

            return;

        }

        const power = Math.max(0, Math.min(1, this.shot.getPower()));

        // Below a tenth it grows from nothing, so a thumb that has
        // only just landed does not jerk the cue a quarter way back.
        const back = CUE.CUE_STRIKE_DISTANCE +
            CUE.CUE_PULLBACK_DISTANCE * (0.25 + 0.75 * power) *
            Math.min(1, power / 0.1);

        const from = Number.isFinite(this._cueChargeOffset) && this._cueCharged
            ? this._cueChargeOffset
            : this.cue.offset;

        const k = 1 - Math.exp(-28 * Math.max(0, delta));

        this._cueChargeOffset = from + (back - from) * k;
        this.cue.offset = this._cueChargeOffset;
        this._cueCharged = power > 0;

        // The controller placed the stick during its own update, at
        // the offset it had then; place it again at this one.
        if (typeof this.cue._applyTransform === "function") {
            this.cue._applyTransform();
        }

    }

    /**
     * May the LOCAL player pick the cue ball up for the break?
     * The rule is GameRules' (mayPlaceForBreak); this adds only
     * "is it this player's turn, at rest, not already charging".
     */
    _mayGrabForBreak() {

        // Before the break, and again after any ball-in-hand
        // placement until the shot is struck (mayPlaceCueBall).
        return this._localOnTurn() &&
            this.rules.mayPlaceCueBall() !== null &&
            this.turn.getState() === SHOT_STATE.AIMING;

    }

    /**
     * Takes the cue ball in hand for the break if `point` (on the
     * cloth) is on it. A finger is wider than a mouse pointer, so
     * it gets more room.
     *
     * @returns {boolean} whether the cue ball was picked up
     */
    _grabCueBallForBreak(point) {

        if (!point || !this._mayGrabForBreak()) {
            return false;
        }

        const ball = this.cueBall.getPosition();
        const reach = this.input && this.input.touchMode
            ? BREAK_GRAB_TOUCH : BREAK_GRAB_MOUSE;

        if (Math.hypot(point.x - ball.x, point.z - ball.z) > reach) {
            return false;
        }

        if (!this.rules.beginPlacement()) {
            return false;
        }

        this.ballInHand.begin(this.rules.ballInHandZone);

        // ---- THE BALL STAYS UNDER THE FINGER WHERE IT WAS TAKEN ----
        // A finger rarely lands on the ball's exact centre. Without
        // this, the ball jumped to the fingertip the moment it was
        // picked up - so a TAP beside the cue ball moved it by up to
        // the grab's reach, and a player who only meant to touch near
        // it had their placement shifted (found in the 2026-12-08
        // scan). The offset between finger and ball at the pick-up is
        // kept for the whole drag: a tap now leaves the ball exactly
        // where it was, and a drag moves it by what the finger moves.
        this._grabOffset = { x: ball.x - point.x, z: ball.z - point.z };

        return true;

    }

    /**
     * Shows the pocket the OTHER player called, for a moment
     * (2026-12-08): the computer in practice, the opponent online.
     * Looks only - it selects nothing in the shot controller and the
     * rings cannot be tapped while it shows.
     *
     * @param {number|null} index - the pocket, 0-5
     * @param {string} [name] - whose call it is
     * @param {number} [ms] - how long it stays
     */
    previewCalledPocket(index, name = null, ms = 2200) {

        if (!this.pocketCallUI || !Number.isInteger(index) ||
            index < 0 || index > 5) {
            return false;
        }

        this._callPreviewSeq = (this._callPreviewSeq || 0) + 1;

        this._callPreview = {
            seq: this._callPreviewSeq,
            index,
            title: typeof name === "string" && name !== ""
                ? `${name} CALLS` : "CALLED POCKET",
            until: wallClockMs() + ms
        };

        return true;

    }

    /**
     * Must the LOCAL player name a pocket before this shot?
     *
     * Call-shot (2026-12-08): on every shot after the break, in
     * every mode. The rule itself is GameRules' (callShots and
     * _judgeCalledPocket); this only decides when the selector is
     * on screen and when an uncalled shot is refused. With the rule
     * off it is the old answer: only for the 8.
     *
     * The break is the rules' own state, read rather than worked
     * out - offline it is GameRules', online it is the state the
     * server's verdict set.
     */
    _localMustCallPocket() {

        if (this.rules.callShots !== true) {
            return this._localMayShootEight();
        }

        if (!this._localOnTurn()) {
            return false;
        }

        if (this.rules.state === GAME_STATE.BREAK) {
            return false;
        }

        // Calling starts once the groups are decided: an open table
        // asks for nothing (the owner, 2026-12-08).
        const player = this.rules.getCurrentPlayer();

        return Boolean(player) && !this.rules.openTable &&
            typeof player.hasGroup === "function" && player.hasGroup();

    }

    /**
     * A shot clock that ran out OFFLINE (practice, 2026-12-08): the
     * turn passes with ball in hand, exactly as GameRules'
     * passTurnOnTimeout() says, and the HUD is told as it is for a
     * server timeout. Online the server owns the clock and this
     * refuses.
     *
     * @returns {object|null} what passTurnOnTimeout() returned
     */
    passTurnOnLocalTimeout() {

        if (this.isNetworkMatch || this.rules.gameOver ||
            this._isVisualShotActive() || !this.turn.canAim()) {
            return null;
        }

        const seat = this.rules.currentPlayerId;

        // a charge being pulled is let go; nothing is struck
        this.turn.cancelPowering();
        this._releasePowerUI();

        const passed = this.rules.passTurnOnTimeout();

        if (!passed) {
            return null;
        }

        this.shot.reset();
        this._rearmPocketCallUI();

        if (passed.ballInHand) {
            this.ballInHand.begin(passed.ballInHandZone);
        } else {
            this.ballInHand.end();
        }

        this._noteTimeout({
            seat, streak: 1, limit: null,
            breakPassed: passed.breakPassed === true, forfeit: false
        });

        return passed;

    }

    /**
     * Shows the pocket selector exactly while the 8 is legally
     * on, and hides it otherwise.
     *
     * Driven from the transition rather than written every frame,
     * and deliberately does NOT touch shot.calledPocket: the
     * controller is reset through the shot lifecycle, not by a
     * visibility check. Clearing it here would wipe a legitimate
     * selection the moment anything else changed.
     */
    _syncPocketCallUI() {

        if (!this.pocketCallUI) {
            return;
        }

        const mine = this._localMustCallPocket();

        // The other player's call, shown for a moment and not
        // tappable (see previewCalledPocket).
        const preview = !mine && this._callPreview &&
            wallClockMs() < this._callPreview.until
            ? this._callPreview
            : null;

        if (!preview) {
            this._callPreview = null;
        }

        const showing = mine || Boolean(preview);

        // Step488: the call bar/chip exist only while a call
        // must be made or the opponent's call is previewed -
        // never as a permanent NOT CALLED / last-shot bar.
        if (typeof this.pocketCallUI.setChipVisible === "function") {
            this.pocketCallUI.setChipVisible(showing);
        }
        if (typeof this.pocketCallUI.setLastShot === "function") {
            this.pocketCallUI.setLastShot(
                this.rules ? this.rules.lastResult : null,
                this.localSeat);
        }

        const placing = Boolean(
            this.ballInHand && this.ballInHand.active);

        // The 8 keeps its own wording: it is the call that can
        // lose the game.
        const eight = mine && this._localMayShootEight();

        const next = `${showing}:${placing}:${eight}:` +
            `${preview ? preview.seq : 0}`;

        if (this._callState === next) {
            return;
        }

        this._callState = next;

        if (typeof this.pocketCallUI.setTitle === "function") {
            this.pocketCallUI.setTitle(
                preview ? preview.title
                    : eight ? "CALL THE 8" : "CALL YOUR POCKET");
        }

        if (typeof this.pocketCallUI.setKind === "function") {
            this.pocketCallUI.setKind(eight ? "eight" : "any");
        }

        // Their call is a ring on the board, not a message.
        if (typeof this.pocketCallUI.setPreview === "function") {
            this.pocketCallUI.setPreview(Boolean(preview));
        }

        this.pocketCallUI.setEnabled(!placing && !preview);
        this.pocketCallUI.setVisible(showing);

        if (preview) {

            this.pocketCallUI.setSelected(preview.index);
            this._showedCallPreview = true;

        } else if (this._showedCallPreview) {

            // Their ring must not be left looking like MY call: the
            // rings go back to what the shot controller really holds.
            this._showedCallPreview = false;
            this.pocketCallUI.setSelected(this.shot.calledPocket);

        }

    }

    /**
     * Returns the pocket selector to "no pocket named".
     *
     * Called beside every shot.reset(), for the same reason
     * _rearmEnglishUI is: reset() clears the controller, and a
     * widget still showing the old nomination would be telling
     * the player something untrue about the shot they are about
     * to take.
     */
    _rearmPocketCallUI() {

        if (!this.pocketCallUI) {
            return;
        }

        this.pocketCallUI.reset();

    }

    /**
     * The required-call gate, as ONE predicate with its warning.
     *
     * Returns true when this shot must not fire: the 8 is legally
     * on for the local player and no pocket has been named. Warns
     * as it refuses, so the reason is on screen rather than the
     * cue silently doing nothing.
     *
     * ---- WHY IT LIVES HERE AND NOT IN A HANDLER ----
     * There is more than one way to start a shot - the pointer
     * release and the debug break - and the gate was originally
     * written into only the first. A player on the 8 could press
     * B and fire an uncalled shot. Every entry point now asks
     * this one question, so a future third path has one obvious
     * thing to call rather than a block to copy.
     *
     * UX protection, not a security boundary. The server still
     * ACCEPTS a missing call and GameRules still resolves an
     * uncalled 8 as a loss; that authority is untouched, and this
     * exists so a player cannot lose a money game to a control
     * they did not know they had to use.
     *
     * Cleanup after a refusal belongs to the caller: a pointer
     * release has a charge to unwind, and the debug break does
     * not.
     */
    _refuseUncalledEight() {

        if (
            !this._localMustCallPocket() ||
            this.shot.calledPocket !== null
        ) {
            return false;
        }

        if (this.pocketCallUI) {
            this.pocketCallUI.warnRequired();
        }

        return true;

    }

    _syncEnglishGate() {

        if (!this.englishUI) {
            return;
        }

        const placing = Boolean(
            this.ballInHand && this.ballInHand.active);

        // Practice: the computer's turn is not the person's to spin.
        const blocked = placing || !this._humanMayAct();

        if (this._englishGate === blocked) {
            return;
        }

        this._englishGate = blocked;

        this.englishUI.setEnabled(!blocked);

    }

    _releasePowerUI() {

        if (!this.powerUI) {
            return;
        }

        // Step488: the meter is the shot control for mouse and
        // touch alike and _syncShotControls owns visibility;
        // releasing a charge only zeroes it, never hides it
        // out from under the next press.
        this.powerUI.update(0, null);

    }

    // --------------------------------------------------------
    // Shooting
    // --------------------------------------------------------

    /**
     * Starts the cue stroke. The impulse is not applied here -
     * it lands when the cue animation reports contact, so the
     * ball moves exactly when the tip reaches it.
     */
    takeShot() {

        // Shooting is impossible until the ball is placed.
        if (this.ballInHand.active) {
            return false;
        }

        if (!this.shot.canShoot()) {
            return false;
        }

        if (!this.turn.beginShot()) {
            return false;
        }

        this.cue.startStroke(this.shot.getPower());

        // The player has already drawn the cue back by charging the
        // shot: the stroke starts from there, at the top of its
        // backswing, so the cue goes FORWARD on release and does
        // not first jump to the ball to draw back a second time.
        // Only the picture's timing; the strike itself is the
        // controller's, at the power it was given.
        if (this._cueCharged) {
            this.cue.phaseTime = CUE.PULLBACK_TIME;
            this._cueCharged = false;
        }

        this.aim.setVisible(false);

        return true;

    }

    /** Immediate shot without the stroke animation, for tests. */
    takeShotInstant(power) {

        if (this.ballInHand.active) {
            return null;
        }

        if (power !== undefined) {
            this.shot.setPower(power);
        }

        this.turn.beginPowering();

        if (!this.turn.beginShot()) {
            return null;
        }

        const record = this.shot.executeShot();

        if (record) {

            this.contacts.reset();

            // Seeded from the RECORD, so the rules receive
            // exactly what the strike held rather than a second
            // read of the controller. Passed on every shot,
            // including null, so a previous nomination cannot
            // stand into this one.
            this.rules.beginShot({
                calledPocket: record.calledPocket
            });

            this.turn.ballsStruck();

        }

        return record;

    }

    // --------------------------------------------------------
    // Frame
    // --------------------------------------------------------

    /**
     * @param {number} delta - seconds
     */
    step(delta) {

        // 1. Physics is authoritative.
        //
        // ---- THE STEP COUNT IS THE REAL CLOCK ----
        //
        // step() advances at most MAX_STEPS_PER_FRAME substeps of
        // FIXED_TIMESTEP, and discards the remaining accumulator
        // when it hits that cap (PhysicsWorld3D.js:273-289). So
        // the simulation can advance no more than
        // 32 * 1/480 = 66.7ms per rendered frame (cap raised
        // 16 -> 32 on 2026-12-14, real-time down to ~15fps),
        // however long
        // that frame actually took.
        //
        // The number it returns is therefore the ONLY honest
        // measure of how much game time just elapsed. See the
        // note on turn.update() below for why that matters.
        // Pocket detection rides the substep loop inside this
        // call - see PhysicsWorld3D.step()'s onSubstep contract.
        // A ball can cross a capture region in less than one
        // rendered frame, so detecting once per frame lost pots
        // outright and made the outcome depend on the client's
        // frame rate. The drop ANIMATION stays on render time,
        // further down.
        // Pocket detection AND the rolling model both ride the
        // substep loop inside this call - see _afterSubstep in the
        // constructor and PhysicsWorld3D.step()'s onSubstep
        // contract.
        //
        // ---- WHY ROLLING MOVED IN HERE (CP15) ----
        //
        // It used to run once per rendered frame, right here, with
        // the frame's aggregated simulatedDelta. That was already
        // simulated TIME rather than wall clock (CP10/CP12), but
        // it was still applied at render CADENCE: one velocity
        // write after 8 substeps at 60fps, after 16 at 30fps.
        //
        // The model writes velocity, and the integrator runs
        // between writes, so N small corrections interleaved with
        // the substeps are not the same trajectory as one large
        // correction afterwards - the ball coasts un-decelerated
        // for a different span of simulated time before each
        // correction, and any collision landing inside that span
        // resolves against a different velocity. Measured on the
        // same shot advanced to 480 substeps, 1/30 against 1/60:
        //
        //   straight roll     0.0023u position, 0.91 rad/s spin
        //   cushion rebound   0.0409u, 2.33 rad/s
        //   multi-ball roll   0.0351u, 6.78 rad/s
        //   break             0.8816u, 21.45 rad/s
        //
        // With the model disabled entirely the same comparison was
        // bit-identical, which is what identified it.
        //
        // No constant changed. Constant deceleration is linear in
        // time, so a*dt applied 8 times is exactly a*(8dt); the
        // angular blend is 1-exp(-dt/T), and exp(-dt/T)^8 is
        // exactly exp(-8dt/T). Sub-dividing is the same physics,
        // evaluated where the integrator can see it.
        // Cheap, and a no-op unless the ball-in-hand state
        // actually changed since the last frame.
        this._syncEnglishGate();

        // Same shape: a no-op unless the 8-ball availability or
        // the ball-in-hand state actually changed.
        this._syncPocketCallUI();

        // Where every ball is as the frame begins: the pose its
        // final substep starts from, if it runs only one.
        if (this._interpolate) {
            this._capturePoses(this._poseStart);
        }

        const physicsSteps = this.physicsWorld.step(
            delta,
            this._afterSubstep
        );

        const simulatedDelta = physicsSteps * FIXED_TIMESTEP;

        // 2. Meshes follow bodies - except balls mid-drop, whose
        //    bodies have been removed.
        this._syncBallMeshes(physicsSteps);

        // Sound (2026-12-07): the listener reads ball velocities and
        // the pocketed set after the step and changes nothing. Off
        // the table (tests, the server's headless run) it is absent.
        if (this.impacts && physicsSteps > 0) {
            this.impacts.update(this);
        }

        // 3. Drop animation only. Detection already happened, once
        //    per physics substep, inside step 1. This is the one
        //    part of pocketing that is genuinely render work: a
        //    drop should last the same 300ms at 30fps and 144fps,
        //    so it keeps the raw render delta and must advance
        //    exactly once per frame.
        this.pockets.updateAnimation(delta);

        // 4. Rest detection / state machine.
        //
        // ---- SIMULATED TIME, NOT WALL CLOCK ----
        //
        // TurnController measures two things against this delta:
        // REST_STABLE_TIME (0.28s of sustained rest) and
        // MAX_SHOT_TIME (the 30s watchdog). Both are statements
        // about how long the SHOT has run - its own comment says
        // "a full-power break settles in well under this", which
        // is simulated-time reasoning.
        //
        // It used to be handed the raw render delta, and that is
        // the same delta the physics stepper CAPS. At 60fps the
        // two agree exactly. Under load they diverge without
        // bound: at 1.5s frames the simulation advances 66.7ms
        // while the watchdog counts 1500ms, so the watchdog fired
        // after ~0.67s of simulated play - about 8% of a break -
        // and force-completed a shot in which the cue ball had
        // never reached the rack.
        //
        // GameRules then evaluated THAT board and produced a
        // foul the server never reported. Measured in a real
        // two-browser run: the server said foul=false while both
        // clients showed FOUL / No ball contact.
        //
        // Feeding the simulated delta restores the intended
        // meaning. Above ~15fps this is a no-op, because the
        // physics never hits its cap and simulatedDelta equals
        // the render delta; below it, the watchdog now measures
        // the thing it was always supposed to measure.
        this.turn.update(simulatedDelta);

        // 4b. Network only: give up on a replay that cannot keep
        //     up, rather than deriving a verdict from it.
        this._abandonStalledReplay(delta);

        // 5. Cue stroke.
        //
        // aimAt() MUST run before update(): update() rebuilds the
        // cue transform from ballPosition and aimDirection, so
        // feeding it stale values leaves the cue a frame behind
        // the ball. On the very first frame ballPosition is still
        // (0,0,0), which parked the whole cue at the table centre
        // with its tip 2.19 units from the cue ball.
        const cueBallPosition = this.cueBall.getPosition();

        _cueBallPos.set(
            cueBallPosition.x,
            cueBallPosition.y,
            cueBallPosition.z
        );

        this.cue.aimAt(_cueBallPos, this.aim.direction);

        // Contact is reported for exactly one frame, and that is
        // when the impulse is applied.
        this.cue.update(delta);

        // The cue draws back with the power being charged
        // (2026-12-08) - see _chargeCue.
        this._chargeCue(delta);

        if (this.cue.contactFrame &&
            this.turn.getState() === SHOT_STATE.SHOOTING) {

            const record = this.shot.executeShot();

            if (record) {

                this.contacts.reset();

                // Same as the instant path: the rules are seeded
                // from the strike record, on every shot.
                this.rules.beginShot({
                    calledPocket: record.calledPocket
                });

                this.turn.ballsStruck();

            }

        }

        // Contact observation moved into the substep loop - see
        // _afterSubstep in the constructor. Sampling it here, once
        // per frame, missed brief contacts entirely.

        this._updateVisuals(delta);

    }

    /**
     * Whether the ball-in-hand hint names the finger gesture
     * (2026-12-07). True once the player has touched the table, and
     * from the start on a device whose main pointer is a finger: a
     * phone's first ball in hand can come before its first touch on
     * the table, when the opponent scratches on the break. A laptop
     * with a touch screen has a fine main pointer, so it is told to
     * click until it touches the table. Display only.
     */
    _touchHint() {

        if (this.input && this.input.touchMode) {
            return true;
        }

        if (this._coarsePointer === undefined) {
            try {
                this._coarsePointer =
                    typeof globalThis.matchMedia === "function" &&
                    globalThis.matchMedia("(pointer: coarse)").matches === true;
            } catch {
                this._coarsePointer = false;
            }
        }

        return this._coarsePointer;

    }

    _updateVisuals(delta) {

        const position = this.cueBall.getPosition();

        // _cueBallPos was already filled in step() before the cue
        // was updated - see the ordering note there.

        const placing = this.ballInHand.active;

        // Nobody aims at a finished game (2027-01-01): the table
        // stays in sight after the last shot, without a cue on it.
        const aiming = this.turn.canAim() && !placing &&
            !this.rules.gameOver;

        // Guides vanish while the balls are moving, and while the
        // cue ball has no settled position to aim from.
        this.aim.setVisible(aiming);

        // Cue is hidden during placement - it has nothing
        // meaningful to point at yet - and while the balls are
        // moving. It stays visible through the stroke itself,
        // which is the animation the player is watching.
        //
        // Without the BALLS_MOVING half the cue sat on the table
        // for the whole shot. It no longer TRACKS the ball (the
        // stroke anchor handles that), but a cue lying across a
        // live table is still wrong.
        this.cue.group.visible =
            this.cue.visible &&
            !placing &&
            (aiming || this.cue.isStroking());

        if (aiming) {

            this.aim.predict(
                position,
                this.pockets.activeObjectBalls()
            );

            this.aim.updateGuides(position);

            if (this.aimSkin) {
                this.aimSkin.update();
            }

        }

        if (this.gameplayCamera) {

            // WS6 zoom: while the pocket view is on, the camera
            // follows the pocket instead of the cue ball.
            this.gameplayCamera.update(
                delta,
                this._zoomPocket ??
                    (this.turn.isBallsMoving() ? null : _cueBallPos)
            );

        }

        // WS6 P0: power bar + SHOOT button, always visible while
        // aiming. Runs every frame, like the HUD below.
        this._syncShotControls();

        // After the camera has moved, so the rings sit on the
        // pockets as this frame draws them. A no-op while hidden,
        // and it writes to the DOM only when a ring moves.
        if (this.pocketCallUI && this.pocketCallUI.visible && this._overlay) {

            this.pocketCallUI.follow(
                this._viewCamera,
                this._overlay.clientWidth,
                this._overlay.clientHeight
            );

        }

        if (this.hud) {

            // Connection state is separate from the rules model:
            // it is not a game fact, and it must survive the
            // banner being replaced by the next shot message.
            if (this.hud.setConnectionState) {
                this.hud.setConnectionState(this.networkStatus);
            }

            // Every value comes from GameRules via the model -
            // the HUD derives nothing itself.
            //
            // The turn clock is the one exception, and it is not
            // really one: it comes from the SERVER, mirrored on
            // the adapter. GameRules has no clock and no idea
            // that money is at stake, so there is nothing there
            // to derive it from.
            //
            // Read fresh every frame rather than cached on a turn
            // change, because the value it returns is a function
            // of elapsed time - a cached copy would simply be
            // wrong a second later. The HUD memoizes the DOM
            // write, so this costs one subtraction per frame.
            this.hud.render(
                buildHudModel(this.rules, {
                    placementValid:
                        this.ballInHand.lastCheck.valid,
                    touch: this._touchHint(),
                    ...this._turnClockModel(),
                    ...this._waitingModel(),
                    localSeat: this.localSeat,
                    timeoutNotice: this._timeoutNotice,
                    trayBalls: this.pockets &&
                        this.pockets.pocketed
                        ? [...this.pockets.pocketed]
                            .map((b) => b && b.number)
                            .filter((n) => n >= 1 && n <= 15)
                        : null,
                    shotNotice: this._shotNoticeModel(),
                    breakPlacement: this._mayGrabForBreak(),
                    aimHeld: this.mouseAim.held
                })
            );

        }

    }

    // --------------------------------------------------------
    // Debug helpers
    // --------------------------------------------------------

    setCameraMode(mode) {

        if (this.gameplayCamera) {
            this.gameplayCamera.setMode(mode);
        }

    }

    breakRack(power = 0.95) {

        // ---- THE SAME REQUIRED-CALL GATE AS A REAL RELEASE ----
        //
        // Before either branch, so it covers the network send and
        // the offline strike alike. Pressing B on the 8 without a
        // nominated pocket used to fire an uncalled shot straight
        // past the gate in onRelease - a UX bypass of exactly the
        // protection Phase 5 exists for.
        //
        // No power state to unwind here: this helper does not
        // charge a stroke. `null` is the refusal value breakRack
        // already returns for a shot it declines.
        if (this._refuseUncalledEight()) {
            return null;
        }

        // Debug break must obey the same authority boundary as the
        // real input path. The old helper called takeShotInstant()
        // directly, which is correct for offline testing but
        // bypasses the server in a live paid match. That allowed
        // pressing B to break only the local browser.
        if (this.isNetworkMatch) {

            if (!this.canPlayerShoot()) {
                console.warn(
                    "[pool-net] debug break refused: not connected " +
                    "or not your turn."
                );
                return null;
            }

            const clampedPower = THREE.MathUtils.clamp(
                power,
                0,
                1
            );

            if (clampedPower < 0.02) {
                return null;
            }

            const direction = {
                x: this.aim.direction.x,
                z: this.aim.direction.z
            };

            console.log(
                "[pool-net] debug break -> server",
                { direction, power: clampedPower }
            );

            return this.net.sendShot({
                direction,
                power: clampedPower,
                englishX: this.shot.englishX,
                englishY: this.shot.englishY,
                calledPocket: this.shot.calledPocket
            });

        }

        return this.takeShotInstant(power);

    }

    /**
     * Temporary pocket geometry diagnostic - see
     * PocketDiagnostics.js. Requires the PoolTable instance,
     * which Pool3D owns.
     */
    validatePocketGeometry(table) {

        return validatePocketGeometry(
            table || this.table,
            this.physicsWorld
        );

    }

    /** Temporary pocket approach diagnostic. */
    testPocketApproach(pocket, direction, startDistance) {

        return testPocketApproach(
            this,
            pocket,
            direction,
            startDistance
        );

    }

    /**
     * Temporary ball diagnostic. The important column is
     * quatError: the mesh must be a faithful copy of the rigid
     * body's rotation, so anything above ~0 means something is
     * rotating a mesh outside sync().
     */
    debugBalls() {

        const rows = [];

        for (const ball of this.rack.balls) {

            if (
                this.pockets.isPocketed(ball) ||
                this.pockets.isAnimating(ball)
            ) {

                rows.push({
                    ball: ball.number,
                    state: "pocketed"
                });

                continue;

            }

            const p = ball.getPosition();
            const v = ball.getVelocity();
            const w = ball.getAngularVelocity();
            const r = ball.body.rotation();

            const quatError = Math.max(
                Math.abs(r.x - ball.mesh.quaternion.x),
                Math.abs(r.y - ball.mesh.quaternion.y),
                Math.abs(r.z - ball.mesh.quaternion.z),
                Math.abs(r.w - ball.mesh.quaternion.w)
            );

            rows.push({
                ball: ball.number,
                x: Number(p.x.toFixed(3)),
                z: Number(p.z.toFixed(3)),
                speed: Number(
                    Math.hypot(v.x, v.y, v.z).toFixed(3)
                ),
                angular: Number(
                    Math.hypot(w.x, w.y, w.z).toFixed(3)
                ),
                quatError: Number(quatError.toFixed(9))
            });

        }

        if (typeof console.table === "function") {
            console.table(rows);
        }

        return rows;

    }

    /**
     * Temporary cue diagnostic. The three numbers that matter:
     * alignment (must exceed 0.999), tip penetration (must stay
     * negative - the tip outside the ball), and the parent link
     * (must be false).
     */
    debugCue() {

        const tip = this.cue.getTipPosition();
        const butt = this.cue.getButtPosition();

        const ball = this.cueBall.getPosition();

        // Butt -> tip is the cue's forward axis.
        const forward = tip.clone().sub(butt).normalize();

        const shotDir = this.aim.direction.clone().normalize();

        // Compare in the cloth plane: the cue is elevated a few
        // degrees, so a raw 3D dot can never reach 1.0 even when
        // the aim is perfect.
        const flatForward = forward.clone();
        flatForward.y = 0;
        flatForward.normalize();

        const alignment = flatForward.dot(shotDir);

        const tipToCentre = Math.hypot(
            tip.x - ball.x,
            tip.y - ball.y,
            tip.z - ball.z
        );

        // Positive means the tip is inside the ball.
        const penetration =
            this.rack.cueBall.radius - tipToCentre;

        const attached =
            this.cue.group.parent === this.rack.cueBall.mesh;

        const report = {
            cuePhase: this.cue.phase,
            shotState: this.turn.getState(),
            cuePosition: {
                x: +butt.x.toFixed(4),
                y: +butt.y.toFixed(4),
                z: +butt.z.toFixed(4)
            },
            tipPosition: {
                x: +tip.x.toFixed(4),
                y: +tip.y.toFixed(4),
                z: +tip.z.toFixed(4)
            },
            cueBallPosition: {
                x: +ball.x.toFixed(4),
                z: +ball.z.toFixed(4)
            },
            tipToBallCentre: +tipToCentre.toFixed(4),
            tipPenetration: +penetration.toFixed(6),
            cueForward: {
                x: +flatForward.x.toFixed(4),
                z: +flatForward.z.toFixed(4)
            },
            shotDirection: {
                x: +shotDir.x.toFixed(4),
                z: +shotDir.z.toFixed(4)
            },
            alignment: +alignment.toFixed(6),
            cueParentedToBall: attached,
            impulses: this.shot.impulseCount
        };

        console.log(report);

        return report;

    }

    /**
     * Places the cue ball at the previewed position. Input calls
     * this; it never decides legality itself.
     */
    placeCueBall(position) {

        if (!this.ballInHand.active) {
            return { placed: false, reason: "NOT_ACTIVE" };
        }

        const result = this.ballInHand.place(position);

        if (!result.placed && !this._applyingRemotePlacement) {

            // An illegal spot used to refuse silently
            // (2026-12-14): name the reason so the player
            // knows what to change, then drag again. A remote
            // (opponent/server-confirmed) placement is not
            // this player's attempt, so it stays quiet.
            const detail = {
                OUTSIDE_TABLE: "That spot is off the table",
                OUTSIDE_KITCHEN:
                    "Behind the head string only",
                IN_POCKET: "Too close to a pocket",
                BALL_OVERLAP: "Too close to another ball",
                CUSHION_OVERLAP: "Too close to the cushion"
            }[result.reason] || "That spot is not legal";

            this._showShotNotice("CANNOT PLACE THERE", detail);

        }

        if (result.placed) {
            this._grabOffset = null;
        }

        if (result.placed) {

            // GameRules remains authoritative over the state.
            this.rules.clearBallInHand();

            this.turn.ready();

        }

        return result;

    }

    /**
     * Puts back every ball that left the playing area.
     *
     * ---- WHEN ----
     * At shot completion, before the authoritative snapshot, for
     * the same reason the re-rack is: snapshot() skips any ball
     * that is pocketed or has no body, and reports the positions
     * it finds. A ball restored later would be broadcast to both
     * clients as still sitting outside the rails.
     *
     * ---- WHERE ----
     * The cue ball to the HEAD spot, an object ball to the FOOT
     * spot - the canonical spots the rack itself is built from, not
     * new coordinates. Neither is placed blindly: both go through
     * CueBallController's existing search, which starts at the
     * spot and walks outward in fixed rings until it finds
     * somewhere the ball actually fits.
     *
     * That is what makes two balls off the table at once safe.
     * They are restored in ascending ball order, the first takes
     * the foot spot, and the second finds it occupied and takes
     * the first free ring position - deterministically, because
     * the search order is fixed. No ball is ever placed on top of
     * another, and nothing here invents a spotting rule.
     */
    _restoreOffTableBalls() {

        for (const ball of this.offTable.balls()) {

            const spot = ball.isCueBall
                ? { x: 0, z: HEAD_SPOT_Z }
                : { x: 0, z: FOOT_SPOT_Z };

            const at = this.cueBall.findRespotPosition(spot, ball);

            // rebuildBody rather than setTranslation: a ball that
            // left the table may have been travelling fast enough
            // to be mid-CCD, and rebuilding gives it the same
            // collider settings a fresh ball has with no velocity,
            // no spin and no stale contact manifold.
            ball.rebuildBody(at.x, at.z);

            // The collider is new, so every index keyed on the old
            // handle has to learn about it - the same bookkeeping
            // applyAuthoritativeState does when it resurrects a
            // ball the server still has in play.
            this.pockets.ballsByCollider.set(
                ball.collider.handle,
                ball
            );

        }

        // The contact index is keyed on colliders that no longer
        // exist.
        this.contacts.rebuildIndex();

        // The balls are back on the table, so the latch has been
        // acted on. Cleared here as well as at beginShot() so the
        // detector cannot re-report them on any remaining substep
        // of this shot.
        this.offTable.beginShot();

    }

    /**
     * Rebuilds the rack after the 8 was potted on the break.
     *
     * ---- THE PHYSICAL HALF OF GameRules.rerack() ----
     * The rules layer decided; it owns no bodies and must not.
     * This owns the bodies and decides nothing - it is not
     * conditional on any rule, because its one caller has already
     * asked the only question.
     *
     * ---- WHY IT IS NOT resetGame() ----
     * resetGame() starts a new GAME. It calls turn.reset(), which
     * would drop the turn machine out of the shot that is still
     * completing around this call, and rules.reset(), which is the
     * exact method GameRules.rerack() exists to avoid. It also
     * clears _pendingServerResult - a held authoritative result
     * that a re-rack has no business discarding.
     *
     * ---- ORDER ----
     * rack.reset() first: it calls rebuildBody on every ball,
     * which removes the old body (or creates one from scratch
     * where the ball had been potted and its body nulled) and
     * makes new colliders. pockets.reset() must follow, because it
     * rebuilds its collider index from the colliders that now
     * exist - the old handles died with the old bodies. This is
     * the same ordering, and the same reason, as resetGame().
     */
    _applyRerack() {

        // Every one of the 16, including any that were potted:
        // rebuildBody handles a null body by simply creating one.
        // The cue ball goes back to HEAD_SPOT_Z, which also undoes
        // the parking position a scratch left it in.
        this.rack.reset();

        // Clears pocketed and animating, restores mesh visibility,
        // and re-indexes against the new colliders.
        this.pockets.reset();

        // The contact index is keyed on colliders that no longer
        // exist. Cleared and rebuilt rather than left to the
        // caller: the caller's rebuildIndex() runs after this and
        // would be indexing the right colliders anyway, but a
        // stale firstContactBall from the break must not survive
        // into the re-break.
        this.contacts.reset();
        this.contacts.rebuildIndex();

        // A re-break aims at the rack again, not wherever the
        // shot that potted the 8 was pointing.
        this.aim.aimAtRack(this.cueBall.getPosition());

    }

    /**
     * Full reset / rematch. Restores the table to exactly the
     * state of a freshly loaded match without recreating the
     * renderer, scene, camera, lighting, table or HUD.
     *
     * Order matters. Physics objects are restored BEFORE the
     * rules, because PocketController rebuilds its collider index
     * from the new colliders - resetting rules first would leave
     * it indexing handles that died with the old bodies.
     */
    resetGame() {

        // 1-3. Stop anything in flight.
        this.turn.reset();

        this.cue.phase = "IDLE";
        this.cue.phaseTime = 0;
        this.cue.contactFrame = false;
        this.cue.offset = 0.12;
        this.cue.setVisible(true);

        this.ballInHand.end();

        // A new rack asks for no pocket and shows nobody's call: the
        // rings come down now, not on the next frame that happens to
        // be drawn (leaving a game stops the frames).
        this._callPreview = null;
        this._callState = null;
        this._showedCallPreview = false;

        if (this.pocketCallUI) {
            if (typeof this.pocketCallUI.setPreview === "function") {
                this.pocketCallUI.setPreview(false);
            }
            this.pocketCallUI.setVisible(false);
        }

        // 4-9. Rebuild every ball: destroyed bodies recreated,
        // survivors moved back, meshes shown, rotations cleared.
        // rebuildBody() removes before it creates, so the world
        // cannot accumulate duplicates across resets.
        this.rack.reset();

        // 10. Pocket state, re-indexed against the NEW colliders.
        this.pockets.reset();

        // Every ball has just been rebuilt on the table, so no
        // escape from the old game can still be outstanding.
        this.offTable.reset();

        this.contacts.reset();
        this.contacts.rebuildIndex();

        // 11. Rules are authoritative - call their own reset, do
        // not hand-clear groups, fouls or the winner.
        this.rules.reset();

        // 12-15. Shot and aim.
        this.shot.reset();
        this._rearmEnglishUI();
        this._rearmPocketCallUI();
        // The break aims at the rack. Without this a reused
        // scene kept the previous game's last angle (the
        // constructor default only covers a fresh scene).
        this.aim.aimAtRack(this.cueBall.getPosition());
        this.aim.setVisible(true);

        this.lastSummary = { potted: [], scratched: false };
        this.lastShotResult = null;

        // A snapshot from the previous game must never survive
        // into a rematch and teleport the fresh rack.
        this._pendingServerResult = null;
        this._placementForHeldResult = null;

        // Same argument for the freshness token: a new game starts
        // a new sequence, and keeping the old high-water mark would
        // make the first authoritative states of the new game look
        // stale and be refused.
        //
        // The match identity goes with it. Kept here as well as in
        // _admitAuthoritativeMatch() because resetGame() is the
        // offline path - it starts a new game with no server and no
        // adapter to name a match, so the stream has to be forgotten
        // outright rather than re-identified.
        this._authoritativeSequence = null;
        this._authoritativeMatchId = null;

        this.turn.ready();

        return this.debugReset();

    }

    // --------------------------------------------------------
    // Render interpolation (presentation only)
    // --------------------------------------------------------

    /**
     * Puts every ball's mesh on its body - or, where the scene is
     * drawn, a fraction of a substep behind it.
     *
     * ---- WHY (2026-12-07) ----
     *
     * Physics advances in 1/480 s substeps, as many as fit into
     * the time since the last frame, and the meshes used to be
     * copied straight from the bodies after the last one. So what
     * was drawn moved by a whole number of substeps per frame:
     * 8 at 60Hz, but 5 or 6 at 90Hz, and whenever a frame came a
     * little early or late, 7 or 9 (60Hz) and 3 or 5 (120Hz). A
     * ball rolling evenly was drawn moving 13-25% too far, then
     * too short, from one frame to the next - a fine stutter on
     * every moving ball, worst on the 90 and 120Hz screens of
     * newer phones.
     *
     * Interpolation is the standard cure. Each ball is drawn
     * between where it was one substep before the newest and the
     * newest, by the share of a substep that is pending in the
     * physics world's accumulator. The time drawn is then always
     * "now, less one substep" (about 2ms), so it advances exactly
     * with the screen, whatever the substep count. Pool3D now
     * feeds the browser's frame clock too; between them a ball
     * moving evenly is drawn moving evenly.
     *
     * ---- WHAT IT CANNOT CHANGE ----
     *
     * Only meshes. Bodies, contacts, pockets, rules and the server
     * never see it - the server's scene is built with
     * interpolation off - and at rest the two poses are the same,
     * so a still ball is drawn exactly on its body.
     *
     * A ball that moved further than any ball can in one substep
     * was put there (a respot, ball in hand, a server correction,
     * a re-rack) and is drawn there at once, not slid across.
     *
     * @param {number} physicsSteps - substeps the frame ran
     */
    _syncBallMeshes(physicsSteps) {

        // A frame of exactly one substep started from the frame's
        // own first pose; a frame of more had it captured in
        // _afterSubstep; a frame of none keeps the last frame's.
        if (this._interpolate && physicsSteps === 1) {
            const swap = this._poseFrom;
            this._poseFrom = this._poseStart;
            this._poseStart = swap;
        }

        const pending = this.physicsWorld.pendingTime;
        const alpha = Number.isFinite(pending)
            ? Math.min(1, Math.max(0, pending / FIXED_TIMESTEP))
            : 1;

        for (const ball of this.rack.balls) {

            if (
                this.pockets.isPocketed(ball) ||
                this.pockets.isAnimating(ball)
            ) {
                continue;
            }

            const from = this._interpolate
                ? this._poseFrom.get(ball)
                : null;

            if (!from || !from.taken || from.body !== ball.body) {
                ball.sync();
                continue;
            }

            const t = ball.body.translation();
            const dx = t.x - from.x;
            const dy = t.y - from.y;
            const dz = t.z - from.z;

            if (dx * dx + dy * dy + dz * dz > INTERPOLATION_TELEPORT_SQ) {
                ball.sync();
                continue;
            }

            const r = ball.body.rotation();

            ball.mesh.position.set(
                from.x + dx * alpha,
                from.y + dy * alpha,
                from.z + dz * alpha
            );

            _interpolationFrom.set(from.qx, from.qy, from.qz, from.qw);
            _interpolationTo.set(r.x, r.y, r.z, r.w);

            ball.mesh.quaternion.slerpQuaternions(
                _interpolationFrom,
                _interpolationTo,
                alpha
            );

        }

    }

    /**
     * Whether the substep loop will run exactly one more substep
     * this frame. Mirrors PhysicsWorld3D.step()'s own loop test,
     * so the answer is the loop's, float for float. Called from
     * _afterSubstep with the count of substeps run so far.
     */
    _nextSubstepIsLast(steps) {

        const pending = this.physicsWorld.pendingTime;

        if (!(pending >= FIXED_TIMESTEP) || steps >= MAX_STEPS_PER_FRAME) {
            return false;
        }

        const after = pending - FIXED_TIMESTEP;

        return !(after >= FIXED_TIMESTEP) ||
            steps + 1 >= MAX_STEPS_PER_FRAME;

    }

    /**
     * Records every live ball's body pose into `poses`. Balls that
     * are potted, dropping or bodiless are marked not taken, and
     * are then simply synced.
     */
    _capturePoses(poses) {

        for (const ball of this.rack.balls) {

            let pose = poses.get(ball);

            if (!pose) {
                pose = {
                    taken: false, body: null,
                    x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1
                };
                poses.set(ball, pose);
            }

            if (
                !ball.body ||
                this.pockets.isPocketed(ball) ||
                this.pockets.isAnimating(ball)
            ) {
                pose.taken = false;
                pose.body = null;
                continue;
            }

            const t = ball.body.translation();
            const r = ball.body.rotation();

            pose.taken = true;
            pose.body = ball.body;
            pose.x = t.x;
            pose.y = t.y;
            pose.z = t.z;
            pose.qx = r.x;
            pose.qy = r.y;
            pose.qz = r.z;
            pose.qw = r.w;

        }

    }

    /**
     * Applies SERVER state to the local scene. The single entry
     * point for authoritative state - used by both shot results
     * and reconnect sync, so there is one reconstruction path.
     *
     * Returns the reconciliation error so the caller can tell a
     * float wobble from a real desync.
     *
     * @param {object} state - server snapshot
     * @param {number} [threshold] - below this, local state is
     *   left alone; above it, the server position wins.
     */
    applyAuthoritativeState(
        state,
        threshold = 0.001,
        rotationThreshold = 1e-9
    ) {

        if (!state) {
            return { maxPositionError: 0, corrected: 0 };
        }

        const incoming = new Map();

        if (state.cueBall) {
            incoming.set(0, state.cueBall);
        }

        for (const b of state.balls || []) {
            incoming.set(b.id, b);
        }

        let maxPositionError = 0;
        let maxRotationError = 0;
        let corrected = 0;

        const report = [];

        for (const ball of this.rack.balls) {

            const server = incoming.get(ball.number);

            // ---- server says this ball is off the table ----
            if (!server) {

                if (
                    !this.pockets.isPocketed(ball) &&
                    ball.body
                ) {

                    // The client still had it in play. The server
                    // is authoritative, so remove it - a ball the
                    // server has potted must never stay active.
                    this.physicsWorld.world.removeRigidBody(
                        ball.body
                    );

                    this.pockets.ballsByCollider.delete(
                        ball.collider.handle
                    );

                    ball.body = null;
                    ball.collider = null;
                    ball.mesh.visible = false;

                    this.pockets.pocketed.add(ball);

                    corrected += 1;

                }

                continue;

            }

            // ---- server says this ball is in play ----

            // ---- A DROP THAT IS NO LONGER HAPPENING (CP38) ----
            //
            // Cancelled here, for EVERY in-play ball, rather than
            // only for the ones resurrected below. The two are not
            // the same set: the resurrect branch keys on
            // `!ball.body`, which is true for a potted OBJECT ball
            // but never for the cue ball - a scratched cue keeps
            // its body and is merely parked. So a cue ball caught
            // mid-drop by authoritative recovery would have kept a
            // stale animation under the narrower rule, and with it
            // a suppressed sync() and a mesh drifting toward a
            // pocket the server says it is not in.
            //
            // Keyed on the ONE fact that matters: the server has
            // this ball in play, so it is not going into a pocket.
            // A ball the server still has potted never reaches
            // here - it takes the `!server` branch above - so a
            // legitimate drop is never interrupted.
            //
            // Idempotent and allocation-free, and this runs once
            // per authoritative message, never in the physics loop.
            this.pockets.cancelAnimation(ball);

            // 15 Dec 2026 (fix-batch merge): a ball potted
            // locally may still hold its body (parked/animating),
            // so keying resurrection on !ball.body left it in the
            // pocketed set when the server put it back in play
            // (rematch after a potting shot: client board 14/16).
            // The server snapshot is authoritative for in-play
            // too: clear the pocketed mark and show the mesh.
            if (this.pockets.pocketed.delete(ball)) {
                ball.mesh.visible = true;
                corrected += 1;
            }

            if (!ball.body) {

                // Client had potted it but the server disagrees.
                ball.rebuildBody(server.x, server.z);

                this.pockets.pocketed.delete(ball);

                this.pockets.ballsByCollider.set(
                    ball.collider.handle,
                    ball
                );

                corrected += 1;

            }

            // ---- the server snapshot is always a REST state ----
            //
            // Stop every reconciled ball, not just the ones far
            // enough out to be repositioned. Previously stop()
            // lived inside the correction branch, so a ball that
            // happened to be within the threshold kept its
            // velocity and carried on rolling after the state had
            // been applied.
            //
            // Harmless in the normal flow, where results are
            // applied at rest - but on a mid-shot reconnect the
            // balls were still flying, and the board drifted away
            // from the server the moment it had been corrected.
            // Measured: 0.0019 position and 0.41 rotation error
            // after a sync that had just been applied exactly.
            ball.stop();

            const p = ball.getPosition();

            const positionError = Math.hypot(
                p.x - server.x,
                p.y - server.y,
                p.z - server.z
            );

            maxPositionError = Math.max(
                maxPositionError,
                positionError
            );

            // ---- rotation, measured independently ----
            //
            // Previously rotation was only corrected as a side
            // effect of a position correction, so two clients
            // whose positions agreed could still hold different
            // spins indefinitely - and maxRotationError was
            // returned as a permanent 0. Measured for real here:
            // 1 - |dot| is the sign-insensitive angular distance
            // between two unit quaternions.
            let rotationError = 0;

            if (server.qw !== undefined) {

                const q = ball.body.rotation();

                const dot = Math.abs(
                    q.x * server.qx + q.y * server.qy +
                    q.z * server.qz + q.w * server.qw
                );

                rotationError = 1 - Math.min(1, dot);

                maxRotationError = Math.max(
                    maxRotationError,
                    rotationError
                );

            }

            if (
                positionError > threshold ||
                rotationError > rotationThreshold
            ) {

                ball.stop();

                ball.body.setTranslation(
                    { x: server.x, y: server.y, z: server.z },
                    true
                );

                if (server.qw !== undefined) {

                    ball.body.setRotation(
                        {
                            x: server.qx,
                            y: server.qy,
                            z: server.qz,
                            w: server.qw
                        },
                        true
                    );

                }

                ball.stop();
                ball.sync();

                corrected += 1;

                // Only a genuine positional divergence is worth
                // shouting about; a rotation-only nudge is
                // routine housekeeping between two clients.
                if (positionError > threshold) {

                    report.push({
                        ballId: ball.number,
                        positionError: Number(
                            positionError.toFixed(6)
                        )
                    });

                }

            }

        }

        // PocketController's collider map is maintained inline
        // above as balls are removed/restored; only the contact
        // tracker needs a full rebuild.
        this.contacts.rebuildIndex();

        // Never swallow a large divergence.
        if (report.length > 0) {

            console.warn(
                "[reconcile] corrected to server state:",
                report
            );

        }

        return {
            maxPositionError,
            maxRotationError,
            corrected,
            report
        };

    }

    /** Temporary reset diagnostic. */
    debugReset() {

        const world = this.physicsWorld.world;

        const report = {
            objectBallCount: this.rack.objectBalls.filter(
                (b) => b.body !== null
            ).length,
            totalBallCount: this.rack.balls.filter(
                (b) => b.body !== null
            ).length,
            cueBallExists:
                this.rack.cueBall.body !== null,
            activeRigidBodies: world ? world.bodies.len() : 0,
            activeColliders: world ? world.colliders.len() : 0,
            pottedBalls: this.pockets.pocketed.size,
            gameState: this.rules.state,
            currentPlayer: this.rules.currentPlayerId,
            gameOver: this.rules.gameOver,
            ballInHand: this.rules.ballInHand
        };

        console.log(report);

        return report;

    }

    /** Temporary HUD diagnostic. */
    debugHUD() {

        const model = buildHudModel(this.rules, {
            placementValid: this.ballInHand.lastCheck.valid
        });

        const report = {
            currentPlayer: model.currentPlayer,
            player1Group: model.player1Group,
            player2Group: model.player2Group,
            player1Remaining: model.player1Remaining,
            player2Remaining: model.player2Remaining,
            openTable: model.openTable,
            ballInHand: model.ballInHand,
            foul: model.foul,
            eightBallAvailable: model.eightBallAvailable,
            gameState: model.gameState,
            gameOver: model.gameOver,
            winner: model.winner
        };

        console.log(report);

        return report;

    }

    /** Temporary placement diagnostic. */
    debugCueBallPlacement() {

        const report = this.ballInHand.describe();

        console.log(report);

        return report;

    }

    /** Temporary rules diagnostic. */
    debugGame() {

        const placement = this.ballInHand.describe();

        const report = {
            ...this.rules.describe(),
            ballInHand: this.ballInHand.active,
            cueBallPosition: placement.position,
            cueBallPlacementValid: placement.valid,
            cueBallPlacementReason: placement.reason
        };

        console.log(report);

        return report;

    }

    physicsState() {

        const balls = this.rack.balls
            .filter((b) => !this.pockets.isPocketed(b))
            .map((b) => {

                if (this.pockets.isAnimating(b)) {

                    return {
                        number: b.number,
                        state: "dropping"
                    };

                }

                const p = b.getPosition();

                return {
                    number: b.number,
                    x: Number(p.x.toFixed(4)),
                    z: Number(p.z.toFixed(4)),
                    speed: Number(b.getSpeed().toFixed(4))
                };

            });

        return {
            state: this.turn.getState(),
            shotCount: this.turn.shotCount,
            impulses: this.shot.impulseCount,
            potted: this.lastSummary.potted,
            scratched: this.lastSummary.scratched,
            inPlay: balls.length,
            balls
        };

    }

    dispose() {

        if (this.input) {
            this.input.dispose();
        }

        if (this.powerUI) {
            this.powerUI.dispose();
        }

        if (this.shootButton) {
            this.shootButton.dispose();
        }

        if (this.englishUI) {
            this.englishUI.dispose();
        }

        if (this.pocketCallUI) {
            this.pocketCallUI.dispose();
        }

        if (this.hud) {
            this.hud.dispose();
        }

        this.cue.dispose();

        if (this.aimSkin) {
            this.aimSkin.dispose();
            this.aimSkin = null;
        }

        this.aim.dispose();
        this.ballInHand.dispose();

        this.rack.dispose();

        this.physicsWorld.dispose();

    }

}

export { SHOT_STATE, CameraModes };
