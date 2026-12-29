import * as THREE from "three";
import RAPIER from "../physics/rapier.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

import PoolTable, { TABLE } from "../table/PoolTable.js";
import { snapshotViewport } from "./viewport.js";
import {
    AdaptiveQuality,
    QUALITY_RUNGS,
    setQualityClearcoat
} from "./qualityLadder.js";

import {
    findEnvironment,
    environmentForEntryFee,
    DEFAULT_ENVIRONMENT_ID
} from "../table/TableEnvironmentConfig.js";

// ============================================================
// POOL 3D - rendering foundation
// ============================================================
//
// Owns the Three.js scene, camera, renderer, lighting and the
// render loop. Nothing else in the project should construct a
// WebGLRenderer; add features by composing with this class.
//
// Physics is deliberately NOT here. RAPIER is imported so the
// dependency is wired and the physics step has an obvious home
// (see the marked hook in _tick), but no world is created yet -
// that lands in the next step, in game3d/physics/.
//
// This is standalone: it does not touch the existing PixiJS 2D
// game in src/engine, and it does not mount itself anywhere.
// The caller supplies the container.

// Vertical padding around the table for the top-down view, so
// the rails are not flush against the viewport edge.
const VIEW_MARGIN = 1.4;

// Step448 (Sir 27 Dec 23:12): table border/rails read as thick
// pale timber against the Claude design's dark rails. Venue wood
// tints are darkened toward the design's green-black rail while
// keeping each venue's hue/grain (physics rail width untouched).
export const RAIL_DARKEN = 0.55;

// Step427 deep-QA: equipped board-design tints (catalog ids
// from server/config/rewards.js BOARD_DESIGNS). Tints multiply
// the neutral grain/cloth maps, same rule as venue tints.
// classic-green is the venue table itself (no entry); contest
// designs have no artwork yet (no entry, venue table stands).
export const BOARD_DESIGN_TINTS = Object.freeze({
    walnut: Object.freeze({
        rail: 0x8a6844, cabinet: 0x75552f,
        frame: 0x66482a, insert: 0x9a7a52
    }),
    mahogany: Object.freeze({
        rail: 0x7a3428, cabinet: 0x652a20,
        frame: 0x55231b, insert: 0x8f4636
    }),
    "midnight-blue": Object.freeze({
        cloth: 0x1d4e79, cushion: 0x163d61
    }),
    "royal-gold-board": Object.freeze({
        cloth: 0x14532d, cushion: 0x0f4023,
        rail: 0x8a6d2f, cabinet: 0x755c28,
        frame: 0x664f22, insert: 0xa8893f, brass: 0xd4af37
    })
});

// The camera-to-table distance the venues' fog numbers were authored
// at. See _syncFog().
const FOG_REFERENCE_DISTANCE = 10.5;

// How much higher than authored the three lamps hang. Their venue
// intensities are scaled by its square, so a venue's numbers still
// mean the same brightness at the middle of the cloth. See
// _createLights().
const LAMP_RAISE = 2;

// How much of the room each table material mirrors. See
// _tuneTableReflections().
const TABLE_REFLECTION = Object.freeze({
    railWood: 0.03,
    frameWood: 0.03,
    cabinetWood: 0.03,
    insertWood: 0.03,
    brass: 0.045,
    silver: 0.045,
    silverDark: 0.045,
    sight: 0.06,
    cushion: 0.1,
    pocketLeather: 0,
    pocketShaft: 0
});

// ------------------------------------------------------------
// Camera configuration
// ------------------------------------------------------------
//
// Near-top-down, but deliberately NOT orthographic. A flat ortho
// projection renders rail height, cushion rake and pocket depth
// as nothing at all - every vertical surface collapses. A narrow
// field of view keeps the view close to orthographic for aiming
// while still giving parallax on those vertical faces.
//
// Tilt trades aiming clarity against depth: past about 20 degrees
// the near rail starts occluding balls resting against it.
export const CAMERA = {
    FOV: 24,
    TILT_DEGREES: 13,

    // Multiplier on the distance needed to frame the table.
    // Above 1.0 pulls back and flattens perspective further.
    DISTANCE_SCALE: 1.0,

    // Look slightly ahead of centre so the tilt does not push
    // the far end of the table out of frame.
    TARGET_Z_OFFSET: 0.0,

    NEAR: 1,
    FAR: 200
};

export default class Pool3D {

    /**
     * @param {HTMLElement} container - element to render into.
     *   The canvas is sized to this element, not the window.
     */
    constructor(container) {

        if (!container) {

            throw new Error(
                "Pool3D requires a container element."
            );

        }

        this.container = container;

        this.running = false;
        this.frameHandle = null;

        this.clock = new THREE.Clock();

        // The previous frame's time, for _frameDelta(); null until
        // the first frame of a run.
        this._lastFrameTime = null;

        // Physics is added in the next step. Kept as an explicit
        // null so the render loop's hook reads clearly.
        this.physics = null;

        // Shadow-map invalidation (2026-12-14): the shadow map
        // is no longer re-rendered every frame. _tick compares
        // every visible shadow caster's world transform against
        // the previous frame (see _shadowCastersMoved) and only
        // then asks for a fresh map, so a static aim costs no
        // shadow pass while moving balls/cue still shadow
        // correctly. _shadowMapDirty forces one refresh on
        // state changes this class knows about (start, resize,
        // venue change, warm-up) and starts set so the first
        // frame always renders a map.
        this._shadowCasterState = new Map();
        this._shadowMapDirty = true;

        // Adaptive render quality (Wave 9): frame times are
        // fed to the ladder in _tick and the rung it returns
        // is applied by _applyQualityRung. Starts at rung 0,
        // which is exactly the fixed caps _createRenderer /
        // _createLights set below, so nothing changes until
        // the device proves it cannot hold the frame rate
        // (or main3d applies the player's High/Low override).
        // shotCriticalProvider is assigned by main3d: while
        // it reports true (stroke / balls rolling) a decided
        // change is held, never applied under the shot.
        // Step458B (Sir phone verdict): EVERY device starts
        // High/sharp (DPR cap 3, aniso 16). Phones used to
        // start Balanced (cap 2 - his screenshot was exactly
        // 2x and blurry) and one slow window dropped them
        // further. Now the ladder steps down only on proven
        // slow frames (qualityLadder DOWN_WINDOWS).
        // Step467: touch phones start Balanced (DPR2.5/PCF), not
        // High DPR3/PCFSoft - Sir: shot super slow, hang. Ladder
        // steps UP on proven headroom, down fast if still slow.
        const coarse = typeof window !== "undefined" &&
            typeof window.matchMedia === "function" &&
            window.matchMedia("(pointer: coarse)").matches;
        this.quality = new AdaptiveQuality({ rung: coarse ? 1 : 0 });
        this.shotCriticalProvider = null;
        this._appliedQualityRung = this.quality.rung; // Step452B
        this._lastRenderTime = null;

        // Set true by whoever attaches a GameplayCamera, so this
        // class stops driving the camera transform itself.
        this.externalCameraControl = false;

        this._createRenderer();
        this._createScene();
        this._createCamera();
        this._createLights();
        this._createTable();
        if (this.quality.rung > 0) {
            this._applyQualityRung(this.quality.rung);
        }

        this._onResize = this._onResize.bind(this);
        this._scheduleResize = this._scheduleResize.bind(this);
        this._tick = this._tick.bind(this);

        // Pending re-measure timers from an orientation change.
        this._resizeTimers = [];

        /**
         * Optional subscriber, invoked at the end of every
         * successful _onResize with (width, height). Used by
         * main3d.js to keep the gameplay camera's aspect in step.
         * Assign it; do not reassign _onResize itself.
         */
        this.onResize = null;

        window.addEventListener("resize", this._onResize);

        // Rotation needs more than the resize event above - see
        // _scheduleResize(). orientationchange is the widely
        // supported trigger; screen.orientation is the modern
        // one and is bound too where present. Both funnel into
        // the SAME handler, so this is not a duplicate listener.
        window.addEventListener(
            "orientationchange",
            this._scheduleResize
        );

        if (window.screen && window.screen.orientation &&
            typeof window.screen.orientation.addEventListener ===
                "function") {

            window.screen.orientation.addEventListener(
                "change",
                this._scheduleResize
            );

        }

        // ---- iOS SAFARI ----
        //
        // Safari does not resize the layout viewport when the URL
        // bar and toolbar collapse after a rotation - it resizes
        // the VISUAL viewport, and window.innerHeight lags behind
        // it. Without this the canvas keeps the taller pre-collapse
        // height and the table sits partly under the toolbar.
        //
        // visualViewport is absent on older browsers, so it is a
        // bonus signal rather than the mechanism. It funnels into
        // the same handler, so it adds no independent behaviour.
        if (window.visualViewport &&
            typeof window.visualViewport.addEventListener ===
                "function") {

            window.visualViewport.addEventListener(
                "resize",
                this._scheduleResize
            );

        }

        this._onResize();

    }

    // --------------------------------------------------------
    // Renderer
    // --------------------------------------------------------

    _createRenderer() {

        this.renderer = new THREE.WebGLRenderer({
            antialias: true,
            powerPreference: "high-performance"
        });

        // Step438: full phone DPR (cap 3). The old 1.5 cap
        // rendered a DPR-3 phone at half resolution - Sir
        // verdict 27 Dec: table/balls blurry. Adaptive ladder
        // steps down only if frame times prove it slow.
        this.renderer.setPixelRatio(
            Math.min(window.devicePixelRatio || 1,
                QUALITY_RUNGS[this.quality.rung].pixelRatioCap)
        );

        // Step427A: cue tail is clipped at the rail limit
        // (CueController3D clip plane), not axis-scaled.
        this.renderer.localClippingEnabled = true;

        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type =
            THREE.PCFSoftShadowMap;

        // Re-render the shadow map only when a caster moved or
        // state changed - _tick sets needsUpdate in those
        // frames. Aiming at a static table then skips a full
        // scene re-render per frame.
        this.renderer.shadowMap.autoUpdate = false;
        this.renderer.shadowMap.needsUpdate = true;

        this.renderer.outputColorSpace =
            THREE.SRGBColorSpace;

        // The overhead lamps use physical falloff and therefore
        // high intensity values. Without tone mapping those clip
        // straight to white and the cloth loses all detail;
        // ACES rolls the highlights off instead and keeps the
        // green readable directly under the lamp.
        this.renderer.toneMapping =
            THREE.ACESFilmicToneMapping;

        // Pulled back from 1.05: combined with the physical light
        // falloff the cloth was clipping to white across the
        // middle of the table.
        this.renderer.toneMappingExposure = 0.92;

        this.container.appendChild(
            this.renderer.domElement
        );

    }

    // --------------------------------------------------------
    // Scene
    // --------------------------------------------------------

    _createScene() {

        this.scene = new THREE.Scene();

        // Dark surround, so the lit table is the focus rather
        // than competing with a bright background.
        this.scene.background =
            new THREE.Color(0x0b0d11);

        // Falls off beyond the table, sinking the legs and floor
        // into the dark instead of ending abruptly.
        this.scene.fog = new THREE.Fog(0x0b0d11, 19, 36);

        // The venue's fog numbers, as authored (see _syncFog).
        this._fogBase = { near: 19, far: 36 };

        // Environment map. Polished mahogany and cast metal need
        // something to reflect - with punctual lights alone the
        // ornament reads as flat grey plastic, because metalness
        // has nothing to sample. RoomEnvironment is generated
        // procedurally, so this costs no download.
        const pmrem = new THREE.PMREMGenerator(this.renderer);

        this.scene.environment =
            pmrem.fromScene(
                new RoomEnvironment(),
                0.04
            ).texture;

        // Kept low: the environment is for reflections, not for
        // lighting the table. The lamps do that.
        this.scene.environmentIntensity = 0.35;

        pmrem.dispose();

    }

    // --------------------------------------------------------
    // Camera
    // --------------------------------------------------------
    //
    // Orthographic, looking straight down. An orthographic
    // projection is what makes the top-down view read as clean
    // 2D - a perspective camera would splay the rails outward
    // toward the edges of the frame.
    //
    // A perspective camera for the realistic view gets added
    // later; this class is structured so switching means
    // swapping this.camera and re-running _updateCameraFrustum.

    _createCamera() {

        this.camera = new THREE.PerspectiveCamera(
            CAMERA.FOV,
            1,
            CAMERA.NEAR,
            CAMERA.FAR
        );

        // Table length runs along Z and should read vertically
        // on screen, so the camera's up vector points along -Z.
        this.camera.up.set(0, 0, -1);

    }

    /**
     * Frames the whole table regardless of aspect ratio, then
     * applies the tilt.
     */
    _updateCameraFrustum(width, height) {

        const aspect = width / height;

        this.camera.aspect = aspect;

        // Once GameplayCamera is attached it owns position, up,
        // fov and lookAt, and re-derives them every frame.
        // Continuing to place the camera here as well meant two
        // systems fighting over one transform on every resize -
        // with this class still using the old portrait framing.
        // Aspect is all that is needed from here.
        if (this.externalCameraControl) {

            this.camera.updateProjectionMatrix();

            return;

        }

        const tableWidth =
            TABLE.PLAY_WIDTH +
            TABLE.RAIL_WIDTH * 2 +
            VIEW_MARGIN;

        const tableLength =
            TABLE.PLAY_LENGTH +
            TABLE.RAIL_WIDTH * 2 +
            VIEW_MARGIN;

        const vFov = THREE.MathUtils.degToRad(CAMERA.FOV);

        // Distance needed to fit the table's length vertically.
        const distanceForLength =
            (tableLength / 2) / Math.tan(vFov / 2);

        // ...and its width horizontally.
        const hFov =
            2 * Math.atan(Math.tan(vFov / 2) * aspect);

        const distanceForWidth =
            (tableWidth / 2) / Math.tan(hFov / 2);

        const distance =
            Math.max(distanceForLength, distanceForWidth) *
            CAMERA.DISTANCE_SCALE;

        const tilt = THREE.MathUtils.degToRad(
            CAMERA.TILT_DEGREES
        );

        // Tilt pivots the camera back along +Z while keeping it
        // aimed at the table centre.
        this.camera.position.set(
            0,
            Math.cos(tilt) * distance,
            Math.sin(tilt) * distance +
            CAMERA.TARGET_Z_OFFSET
        );

        this.camera.lookAt(0, 0, CAMERA.TARGET_Z_OFFSET);

        this.camera.updateProjectionMatrix();

    }

    /**
     * Re-reads the CAMERA config and reapplies it. Lets the view
     * be tuned live from the console.
     */
    refreshCamera() {

        this.camera.fov = CAMERA.FOV;
        this.camera.near = CAMERA.NEAR;
        this.camera.far = CAMERA.FAR;

        this._onResize();

    }

    // --------------------------------------------------------
    // Lighting
    // --------------------------------------------------------

    _createLights() {

        // Room bounce, cool so it reads as a dim club interior
        // against the warm lamps. Hemisphere rather than flat
        // ambient so ball tops pick up a different tint from
        // their undersides - flat ambient washes everything to
        // one value and reads as unlit.
        const hemisphere = new THREE.HemisphereLight(
            0x8fa6c9,
            0x2a1109,
            0.62
        );

        this.scene.add(hemisphere);

        // Overhead lamp: the dominant light, as on a real table.
        //
        // ---- ARENA (2026-12): HUNG TWICE AS HIGH ----
        //
        // At 11 units the lamps lit the two end rails to 60% of the
        // side rails, so the table's four edges never matched. All
        // three lamps now hang LAMP_RAISE times higher and burn
        // LAMP_RAISE squared brighter, which leaves the middle of
        // the cloth exactly as bright as each venue asks for and
        // brings the ends to 90% of the sides. The cones are
        // narrowed to keep the same pool of light, and so the same
        // shadow detail. The cloth's centre-to-rim falloff, which
        // the low lamp used to supply, is the cloth art's now (see
        // createClothArtTexture), where it can match the design
        // board instead of the inverse square law.
        const lamp = new THREE.SpotLight(
            0xffe9c4,
            150 * LAMP_RAISE * LAMP_RAISE,
            0,
            Math.atan(Math.tan(Math.PI / 4.2) / LAMP_RAISE),
            0.55,
            2
        );

        lamp.position.set(0, 11 * LAMP_RAISE, 0);
        lamp.target.position.set(0, 0, 0);

        lamp.castShadow = true;

        // 1024 (was 2048, 2026-12-14): a quarter of the shadow
        // texels; from top-down with radius-3 softening the
        // difference is not visible on ball shadows.
        lamp.shadow.mapSize.set(1024, 1024);
        lamp.shadow.camera.near = 2;
        lamp.shadow.camera.far = 26 + 11 * (LAMP_RAISE - 1);
        lamp.shadow.bias = -0.0008;
        lamp.shadow.normalBias = 0.012;

        // Softens the shadow edge so balls sit on the cloth
        // rather than floating above a hard silhouette.
        lamp.shadow.radius = 3;

        this.scene.add(lamp);
        this.scene.add(lamp.target);

        // Two secondary lamps along the table's length, matching
        // the multi-shade fixtures over a real 9ft table. These
        // do not cast, to keep the shadow cost to one map.
        // Collected so the venue can retune them in place.
        // Rebuilding a light would drop its target from the
        // scene graph and force a shader recompile.
        const auxLights = [];

        for (const z of [-TABLE.PLAY_LENGTH / 4,
            TABLE.PLAY_LENGTH / 4]) {

            const aux = new THREE.SpotLight(
                0xffdfb0,
                52 * LAMP_RAISE * LAMP_RAISE,
                0,
                Math.atan(Math.tan(Math.PI / 4.6) / LAMP_RAISE),
                0.6,
                2
            );

            aux.position.set(0, 9.5 * LAMP_RAISE, z);
            aux.target.position.set(0, 0, z);

            this.scene.add(aux);
            this.scene.add(aux.target);

            auxLights.push(aux);

        }

        // Cool rim from one side, so the rail timber, ornament
        // and cushion rake separate from the cloth by more than
        // colour alone. Cool against the warm lamps also stops
        // the whole scene going orange.
        const rim = new THREE.DirectionalLight(
            0xa8c6ff,
            0.5
        );

        rim.position.set(-7, 6, -4);

        this.scene.add(rim);

        // Low grazing warm light picks out the ornament relief
        // and the chamfers on the frame, which flat overhead
        // light alone leaves invisible.
        const graze = new THREE.DirectionalLight(
            0xffc98a,
            0.22
        );

        graze.position.set(6, 1.6, 5);

        this.scene.add(graze);

        this.lights = { hemisphere, lamp, rim, graze, aux: auxLights };

    }

    // --------------------------------------------------------
    // Table
    // --------------------------------------------------------

    _createTable() {

        // Cue rack off for gameplay: it sits outside the cabinet
        // at x ~ 4.1, so framing the table either crops it into a
        // detached-looking fragment at the screen edge or forces
        // the camera back and shrinks the table. The
        // implementation is kept - pass cueRack: true to bring it
        // back as room decoration once there is an environment
        // to put it in.
        this.table = new PoolTable({ cueRack: false });

        this.scene.add(this.table.group);

        this._tuneTableReflections();

        // The venue is applied once here, and again from
        // main3d.js when the server names the match's stake.
        this.applyEnvironment(DEFAULT_ENVIRONMENT_ID);

    }

    /**
     * ---- ARENA (2026-12): WHAT THE TABLE REFLECTS FROM OVERHEAD ----
     *
     * The game is played from straight above through a long lens, so
     * every flat surface of the table mirrors the same patch of the
     * room: the brightest part of RoomEnvironment's ceiling. At the
     * scene's 0.35 that turned the timber pale grey and the brass
     * white - the reflection outshone the colour underneath it.
     *
     * So the table's flat materials take the environment as their
     * OWN map, which is what makes Three read `envMapIntensity`
     * from the material (with scene.environment alone it uses
     * scene.environmentIntensity for everything and ignores the
     * material's value). Timber keeps a trace of sheen, metal keeps
     * enough to read as metal in its own colour, and the pocket
     * leather gets none, as its author intended. The balls are not
     * listed: they keep the scene's full reflection.
     */
    _tuneTableReflections() {

        const materials = this.table && this.table.materials;
        const environment = this.scene && this.scene.environment;

        if (!materials || !environment) {
            return;
        }

        for (const [key, intensity] of Object.entries(TABLE_REFLECTION)) {

            const material = materials[key];

            if (!material || !material.isMeshStandardMaterial) {
                continue;
            }

            material.envMap = environment;
            material.envMapIntensity = intensity;
            material.needsUpdate = true;

        }

    }

    // --------------------------------------------------------
    // Stake-tier venue
    // --------------------------------------------------------

    /**
     * Repaints the table and the room for a stake tier.
     *
     * ---- what this does and does not do ----
     * It writes colour, roughness, metalness and light intensity
     * onto objects that already exist. It builds nothing, loads
     * nothing, and disposes nothing, so it is safe to call at
     * match start and cheap enough that calling it twice costs
     * nothing measurable. No geometry is rebuilt and no texture
     * is regenerated - the procedural maps stay exactly as they
     * were and are simply tinted.
     *
     * It is called once per match, never per frame.
     *
     * ---- visual only ----
     * Nothing here touches physics, ball radius, pocket geometry,
     * the cue, aiming or any money value. The cloth's collider is
     * a sensor and its colour is irrelevant to it.
     *
     * @param {string} environmentId
     * @returns {object} the environment that was applied
     */
    /**
     * Equipped board design (Step427 deep-QA): the player's own
     * cloth/rail tints, applied AFTER the venue environment so
     * a bought board actually shows on their side of the match
     * (the shop copy has always promised exactly that). A look
     * only. classic-green / contest designs carry no tint map
     * (contest art does not exist yet) and leave the venue's
     * table as it is - honest, never a fake repaint.
     */
    applyBoardDesign(designId) {

        this.boardDesign = typeof designId === "string"
            ? designId : null;
        this._applyBoardDesignTints();
        return this.boardDesign;

    }

    _applyBoardDesignTints() {

        const m = this.table && this.table.materials;
        const tint = BOARD_DESIGN_TINTS[this.boardDesign];

        if (!m || !tint) {
            return;
        }

        const set = (material, hex) => {
            if (material && hex !== undefined) {
                material.color.setHex(hex);
            }
        };

        set(m.cloth, tint.cloth);
        set(m.cushion, tint.cushion);
        set(m.railWood, tint.rail);
        set(m.cabinetWood, tint.cabinet);
        set(m.frameWood, tint.frame);
        set(m.insertWood, tint.insert);
        set(m.brass, tint.brass);
        this.markShadowMapDirty();

    }

    applyEnvironment(environmentId) {

        const env = findEnvironment(environmentId);

        this.environment = env;

        this._applyEnvironmentMaterials(env);
        this._applyEnvironmentLighting(env);
        this._applyEnvironmentRoom(env);

        // ---- CP270: the venue's decoration ----
        //
        // Fourth call, same contract as the other three: it writes
        // visibility, material references and instance counts onto
        // geometry that already exists. Nothing is built, loaded or
        // disposed here, so this stays safe to run at the start of
        // a paid match.
        //
        // Guarded on the method rather than assumed, so an older
        // PoolTable - or a test double standing in for one - does
        // not turn a cosmetic step into a thrown error on a table
        // with money on it.
        if (this.table &&
            typeof this.table.applyDecor === "function") {

            this.table.applyDecor(env.decor);

        }

        // ---- 2026-12-07: the venue's own rail ----
        //
        // Last, because it overrides what the tint step above gave
        // the rail. A texture swap on the existing material - see
        // PoolTable.applyRailSkin() - painted in advance when
        // prepareEnvironment() was called for this venue.
        if (this.table &&
            typeof this.table.applyRailSkin === "function") {

            this.table.applyRailSkin(env);

        }

        // Step427: the player's equipped board design tints
        // over the venue's, last, so USE in the shop is visible
        // in the match (venue still owns room/lighting/decor).
        this._applyBoardDesignTints();

        // Decor visibility / materials may have changed under
        // the shadow map; refresh it once on the next frame.
        this.markShadowMapDirty();

        return env;

    }

    /**
     * Gets a venue ready without showing it: paints its rail now,
     * while the player waits for an opponent, so the match's
     * applyEnvironment() has nothing left to do but swap textures.
     * Cosmetic and optional - a venue that was never prepared is
     * painted when it is applied.
     *
     * @param {string} environmentId
     */
    prepareEnvironment(environmentId) {

        const env = findEnvironment(environmentId);

        if (this.table &&
            typeof this.table.prepareRailSkin === "function") {

            this.table.prepareRailSkin(env);

        }

        return env;

    }

    /** prepareEnvironment() for the venue a stake plays in. */
    prepareEnvironmentForEntryFee(entryFeeUnits) {

        return this.prepareEnvironment(
            environmentForEntryFee(entryFeeUnits).id);

    }

    /**
     * Convenience for the match path: derive the venue from the
     * entry fee the SERVER reported, rather than from anything
     * the client chose. Both players in a match therefore land on
     * the same room by construction.
     *
     * @param {number} entryFeeUnits
     */
    applyEnvironmentForEntryFee(entryFeeUnits) {

        const env = environmentForEntryFee(entryFeeUnits);

        return this.applyEnvironment(env.id);

    }

    _applyEnvironmentMaterials(env) {

        const m = this.table && this.table.materials;

        if (!m) {
            return;
        }

        // Tinting a mapped material multiplies the map, so the
        // procedural grain survives and only its hue moves.
        const tint = (material, hex) => {
            if (material && hex !== undefined) {
                material.color.setHex(hex);
            }
        };

        tint(m.cloth, env.cloth.tint);

        if (m.cloth) {
            m.cloth.roughness = env.cloth.roughness;
        }

        const tintWood = (material, hex) => {
            tint(material, hex);
            if (material && hex !== undefined) {
                material.color.multiplyScalar(RAIL_DARKEN);
            }
        };
        tintWood(m.railWood, env.wood.rail);
        tintWood(m.cabinetWood, env.wood.cabinet);
        tintWood(m.frameWood, env.wood.frame);
        tintWood(m.insertWood, env.wood.insert);

        for (const key of ["railWood", "cabinetWood",
            "frameWood", "insertWood"]) {

            if (m[key]) {
                m[key].roughness = env.wood.roughness;
                m[key].metalness = env.wood.metalness;
            }

        }

        tint(m.silver, env.trim.silver);
        tint(m.silverDark, env.trim.silverDark);
        tint(m.brass, env.trim.brass);

        for (const key of ["silver", "silverDark", "brass"]) {

            if (m[key]) {
                m[key].metalness = env.trim.metalness;
                m[key].roughness = env.trim.roughness;
            }

        }

        tint(m.pocketLeather, env.pocket.leather);
        tint(m.cushion, env.cushion.tint);
        tint(m.sight, env.accents.sight);

    }

    _applyEnvironmentLighting(env) {

        const l = this.lights;

        if (!l) {
            return;
        }

        const light = env.lighting;

        if (l.hemisphere) {
            l.hemisphere.color.setHex(light.hemisphereSky);
            l.hemisphere.groundColor.setHex(light.hemisphereGround);
            l.hemisphere.intensity = light.hemisphereIntensity;
        }

        if (l.lamp) {
            l.lamp.color.setHex(light.lampColor);
            l.lamp.intensity =
                light.lampIntensity * LAMP_RAISE * LAMP_RAISE;
        }

        // The two secondary lamps are held in an array so they
        // can be retuned without being rebuilt.
        for (const aux of (l.aux || [])) {
            aux.color.setHex(light.auxColor);
            aux.intensity =
                light.auxIntensity * LAMP_RAISE * LAMP_RAISE;
        }

        if (l.rim) {
            l.rim.color.setHex(light.rimColor);
            l.rim.intensity = light.rimIntensity;
        }

        if (l.graze) {
            l.graze.color.setHex(light.grazeColor);
            l.graze.intensity = light.grazeIntensity;
        }

        if (this.renderer) {
            this.renderer.toneMappingExposure = light.exposure;
        }

    }

    _applyEnvironmentRoom(env) {

        if (!this.scene) {
            return;
        }

        if (this.scene.background &&
            this.scene.background.setHex) {

            this.scene.background.setHex(env.background);

        }

        // Reusing the existing Fog instance rather than replacing
        // it - a new object would force Three to recompile every
        // material that reads fog.
        if (this.scene.fog) {
            this.scene.fog.color.setHex(env.fog.color);
            this._fogBase = { near: env.fog.near, far: env.fog.far };
            this._syncFog();
        }

    }

    /**
     * ---- ARENA (2026-12): THE FOG FOLLOWS THE CAMERA OUT ----
     *
     * THREE.Fog is measured from the camera. Every venue's near/far
     * was authored with the camera about FOG_REFERENCE_DISTANCE from
     * the table (the desktop framing), where 13 to 19 starts beyond
     * the cloth and only the room sinks into the dark.
     *
     * A phone held upright needs the camera 25 units up to fit the
     * table's length, and the long top-down lens needs about 64. At
     * those distances the same numbers fogged the TABLE: 35% toward
     * black at the pool hall, 54% at the pro room, more above. That
     * was the dull, dark cloth on phones.
     *
     * So the authored numbers are kept and shifted by however much
     * further out than the reference the camera really is. The table
     * is then never fogged, on any screen or lens, and the room
     * still falls away behind it exactly as authored.
     */
    _syncFog() {

        const fog = this.scene && this.scene.fog;

        if (!fog || !this._fogBase || !this.camera) {
            return;
        }

        const shift = Math.max(
            0,
            this.camera.position.length() - FOG_REFERENCE_DISTANCE
        );

        fog.near = this._fogBase.near + shift;
        fog.far = this._fogBase.far + shift;

    }

    // --------------------------------------------------------
    // Loop
    // --------------------------------------------------------

    start() {

        if (this.running) {
            return;
        }

        this.running = true;

        this.clock.start();

        // A restart measures from its own first frame, never across
        // the pause.
        this._lastFrameTime = null;
        this._lastRenderTime = null;
        this.quality.resetSamples();

        // The scene may have changed while stopped; do not trust
        // the shadow map from before the pause.
        this.markShadowMapDirty();

        this._tick();

    }

    stop() {

        this.running = false;

        if (this.frameHandle !== null) {

            cancelAnimationFrame(this.frameHandle);

            this.frameHandle = null;

        }

    }

    _tick(timestamp) {

        if (!this.running) {
            return;
        }

        this.frameHandle =
            requestAnimationFrame(this._tick);

        const delta = this._frameDelta(timestamp);

        // ---- physics hook -------------------------------
        // Next step: step the Rapier world here, then sync
        // mesh transforms from rigid bodies. Kept out of this
        // class - it will live in game3d/physics/ and be
        // assigned to this.physics.
        if (this.physics) {
            this.physics.step(delta);
        }
        // -------------------------------------------------

        // Adaptive quality: measure this frame, apply any
        // rung change the ladder returns. The ladder itself
        // holds a change while a shot is critical, so this
        // can never resize/recompile under moving balls.
        // Physics above has already stepped for this frame
        // whatever the rung - quality changes drawing only.
        const qualityChange = this.quality.sample(
            delta * 1000,
            { critical: this._shotCritical() });

        if (qualityChange) {
            this._applyQualityRung(qualityChange.rung);
        }

        // Lowest rung only: cap the DRAW at 30 FPS. rAF and
        // the physics step above keep running at display
        // rate, so simulation timing is unchanged; alternate
        // draws are skipped to halve fragment work on a
        // device that has already stepped all the way down.
        const renderCapFps =
            QUALITY_RUNGS[this._appliedQualityRung].renderCapFps;

        // Step467 emergency: frame >50ms = GPU cannot keep up;
        // skip alternate draws (physics already stepped above)
        // so balls stay real-time instead of slow-motion hang.
        if (delta > 0.05) {
            this._emergencySkip = !this._emergencySkip;
            if (this._emergencySkip) {
                return;
            }
        } else {
            this._emergencySkip = false;
        }

        if (renderCapFps && Number.isFinite(timestamp) &&
            Number.isFinite(this._lastRenderTime) &&
            timestamp - this._lastRenderTime <
                1000 / renderCapFps - 1) {
            return;
        }

        this._lastRenderTime = Number.isFinite(timestamp)
            ? timestamp
            : performance.now();

        this._syncFog();

        // Shadow map: refresh only if a caster moved since the
        // last frame or a state change marked it dirty. The
        // physics hook above has already synced ball/cue
        // transforms for this frame, so the comparison sees
        // this frame's positions, not last frame's.
        const castersMoved = this._shadowCastersMoved();

        if (this._shadowMapDirty || castersMoved) {
            this.renderer.shadowMap.needsUpdate = true;
            this._shadowMapDirty = false;
        }

        this.renderer.render(this.scene, this.camera);

    }

    /** Is a shot being powered, struck or rolling right now?
     * Assigned by main3d (same rule that defers a
     * presentation switch); no provider means never critical,
     * which is the lobby / standalone case. */
    _shotCritical() {

        try {
            return typeof this.shotCriticalProvider === "function" &&
                this.shotCriticalProvider() === true;
        } catch {
            return false;
        }

    }

    /**
     * The player's Auto/High/Low choice (Settings). Applies
     * at once unless a shot is critical, in which case the
     * ladder holds it for the first safe frame.
     */
    setQualityMode(mode) {

        const change = this.quality.requestMode(mode, {
            critical: this._shotCritical()
        });

        if (change) {
            this._applyQualityRung(change.rung);
        }

        return this.quality.snapshot();

    }

    qualitySnapshot() {
        return this.quality.snapshot();
    }

    /**
     * Draw the scene at one ladder rung: pixel-ratio cap,
     * shadow type/size (or off), ball/cue clearcoat. Only
     * ever called between shots (the ladder guarantees it),
     * because a shadow-type or clearcoat toggle recompiles
     * shader programs and a pixel-ratio change reallocates
     * the drawing buffer - a one-frame hitch that must not
     * land mid-stroke. No physics state is read or written.
     */
    _applyQualityRung(index) {

        const rung = QUALITY_RUNGS[index];

        if (!rung || !this.renderer) {
            return;
        }

        this._appliedQualityRung = index;
        setQualityClearcoat(rung.clearcoat);

        this.renderer.setPixelRatio(Math.min(
            window.devicePixelRatio || 1, rung.pixelRatioCap));

        if (this.viewport) {
            this.renderer.setSize(
                this.viewport.width, this.viewport.height, false);
        }

        const shadowsOn = rung.shadowMapSize > 0;
        const shadowType = rung.shadowType === "pcfsoft"
            ? THREE.PCFSoftShadowMap
            : THREE.PCFShadowMap;
        const shadowProgramChanged =
            this.renderer.shadowMap.enabled !== shadowsOn ||
            this.renderer.shadowMap.type !== shadowType;

        this.renderer.shadowMap.enabled = shadowsOn;
        this.renderer.shadowMap.type = shadowType;

        const lamp = this.lights && this.lights.lamp;

        if (lamp) {

            lamp.castShadow = shadowsOn;

            if (shadowsOn &&
                lamp.shadow.mapSize.x !== rung.shadowMapSize) {

                lamp.shadow.mapSize.set(
                    rung.shadowMapSize, rung.shadowMapSize);

                // The allocated map is the old size; dropping
                // it makes Three allocate at the new one.
                if (lamp.shadow.map) {
                    lamp.shadow.map.dispose();
                    lamp.shadow.map = null;
                }

            }

        }

        // Clearcoat on the materials already in the scene
        // (balls, cue). Crossing zero toggles the clearcoat
        // shader lobe, and a shadow type/enable change
        // rewrites every receiving program - both need
        // needsUpdate. Materials created later are born with
        // the rung's clearcoat via qualityClearcoat().
        if (this.scene) {

            this.scene.traverse((object) => {

                const materials = Array.isArray(object.material)
                    ? object.material
                    : (object.material ? [object.material] : []);

                for (const material of materials) {

                    if (!material) {
                        continue;
                    }

                    // Step452F: anisotropy follows the rung
                    // (was fixed 16 on every texture - pure
                    // bandwidth cost on a phone GPU).
                    if (material.map &&
                        material.map.anisotropy !== rung.anisotropy) {
                        material.map.anisotropy = rung.anisotropy;
                        material.map.needsUpdate = true;
                    }

                    let recompile = shadowProgramChanged;

                    if (material.isMeshPhysicalMaterial &&
                        material.clearcoat !== rung.clearcoat) {

                        if ((material.clearcoat === 0) !==
                            (rung.clearcoat === 0)) {
                            recompile = true;
                        }

                        material.clearcoat = rung.clearcoat;

                    }

                    if (recompile) {
                        material.needsUpdate = true;
                    }

                }

            });

        }

        this.markShadowMapDirty();

    }

    /**
     * Force one shadow-map refresh on the next rendered frame.
     *
     * _tick already detects caster movement, appearance and
     * disappearance by itself, so callers only need this for
     * changes that comparison cannot see (e.g. a caster's
     * geometry edited in place). Safe to call any time.
     */
    markShadowMapDirty() {

        this._shadowMapDirty = true;

    }

    /**
     * Did any visible shadow caster move, appear or disappear
     * since the previous call?
     *
     * Pool3D does not own the balls or the cue - GameplayScene
     * adds them to this scene - so movement is read off the
     * scene graph itself: each visible castShadow object's
     * world matrix (plus geometry/material identity, so a cue
     * skin swap counts) is compared with the previous frame's.
     * A caster that vanished (pocketed ball hidden, cue put
     * away) or appeared changes the seen set and also counts.
     * The scene is a few hundred nodes; this walk is far
     * cheaper than the shadow pass it usually saves.
     *
     * @returns {boolean}
     */
    _shadowCastersMoved() {

        if (!this.scene) {
            return false;
        }

        // World matrices must reflect this frame's transforms
        // before comparing; render() would do this anyway.
        this.scene.updateMatrixWorld();

        let moved = false;
        const seen = new Set();

        this.scene.traverseVisible((object) => {

            if (!object.castShadow || object.isLight) {
                return;
            }

            seen.add(object);

            // Step453B phone perf: numeric compare against a
            // stored Float32Array copy. The old signature built
            // a 16-number string (plus material join) for every
            // caster on every frame - thousands of number-to-
            // string conversions a second on a slow phone, for
            // a yes/no answer.
            const material = Array.isArray(object.material)
                ? object.material.map((m) => m && m.uuid).join(",")
                : (object.material && object.material.uuid);
            const elements = object.matrixWorld.elements;
            const prev = this._shadowCasterState.get(object);
            let same = prev &&
                prev.geometry === (object.geometry &&
                    object.geometry.uuid) &&
                prev.material === material;
            if (same) {
                for (let i = 0; i < 16; i++) {
                    if (prev.elements[i] !== elements[i]) {
                        same = false;
                        break;
                    }
                }
            }
            if (!same) {
                moved = true;
                this._shadowCasterState.set(object, {
                    geometry: object.geometry &&
                        object.geometry.uuid,
                    material,
                    elements: Float32Array.from(elements)
                });
            }

        });

        // A caster present last frame but not now (hidden or
        // removed) leaves a stale shadow unless refreshed.
        if (seen.size !== this._shadowCasterState.size) {

            moved = true;

            for (const object of this._shadowCasterState.keys()) {
                if (!seen.has(object)) {
                    this._shadowCasterState.delete(object);
                }
            }

        }

        return moved;

    }

    /**
     * Seconds since the previous frame, by the browser's frame
     * clock.
     *
     * ---- WHY NOT THREE.Clock (2026-12-07) ----
     *
     * clock.getDelta() reads performance.now() at whatever moment
     * this callback happens to start, and that wanders by a
     * millisecond or two from frame to frame with everything else
     * the page is doing - while the screen still shows a frame
     * every 16.7ms. Physics advances in 1/480 s substeps, so the
     * wander turned into 7, 8 or 9 substeps a frame at 60Hz and 3,
     * 4 or 5 at 120Hz, and an evenly rolling ball was drawn moving
     * up to 13% (60Hz) or 25% (120Hz) too far or too short on
     * alternate frames.
     *
     * requestAnimationFrame hands each callback the time its frame
     * began, which is locked to the display, so the physics now
     * follows the screen. GameplayScene's render interpolation
     * covers screens that are not a whole divisor of 480Hz (90Hz).
     *
     * start() calls _tick() itself, with no timestamp; that frame,
     * and any without one, read performance.now() - the same clock
     * the timestamps are on. Never negative: the first timestamp
     * after start() can be a little earlier than the
     * performance.now() reading that preceded it.
     *
     * @param {number} [timestamp] - requestAnimationFrame's, ms
     * @returns {number} seconds
     */
    _frameDelta(timestamp) {

        const now = Number.isFinite(timestamp)
            ? timestamp
            : performance.now();

        const last = this._lastFrameTime;

        this._lastFrameTime = now;

        if (!Number.isFinite(last)) {
            return 0;
        }

        return Math.max(0, (now - last) / 1000);

    }

    /**
     * ---- CP72: REALISE GPU RESOURCES BEFORE THEY ARE NEEDED ----
     *
     * CP71 named the cost exactly: 27 meshes - CueBall, Ball_1..15
     * and eleven cue/aim meshes, 24904 triangles, 22 of them
     * shadow casters, all MeshPhysicalMaterial with a map - first
     * reach the renderer on gameplay frame 3, which cost 492.9ms.
     * Warm frames either side are 2.8ms.
     *
     * PoolRack builds those meshes in the GameplayScene
     * constructor (GameplayScene.js:99), so they EXIST well before
     * that frame. What happens at frame 3 is not construction: it
     * is the first time the renderer is asked to draw them, and
     * therefore the first time their geometry is uploaded, their
     * textures are decoded and uploaded, and their two shader
     * programs - colour and shadow-depth - are compiled by
     * SwiftShader's JIT.
     *
     * ---- WHY compile() IS NOT ENOUGH ON ITS OWN ----
     *
     * renderer.compile() builds programs for the materials in the
     * scene. It does NOT upload geometry and does not reliably
     * upload every texture slot - and those are most of this cost:
     * 24904 triangles and 16 ball maps. So compile() is called
     * here for the programs AND one real render is performed for
     * everything else. Neither alone covers it.
     *
     * ---- WHY A REAL RENDER IS SAFE ----
     *
     * It draws the frame that would have been drawn anyway, with
     * the real camera and the real scene, one frame earlier. It
     * does not step physics, does not touch a ball transform, does
     * not emit a socket event, does not create an object, does not
     * move the camera and does not change any visual setting. It
     * is idempotent: calling it twice renders twice and changes
     * nothing.
     *
     * Shadow variants are covered because the render performs the
     * real shadow pass over the real casters - which is the only
     * way to compile a depth program for a material that has never
     * been drawn.
     *
     * @returns {object} timings and renderer counters, for the
     *   [CP72 RESOURCE WARMUP] diagnostic
     */
    warmUpRenderResources() {

        if (!this.renderer || !this.scene || !this.camera) {
            return { ok: false, reason: "renderer not constructed" };
        }

        // Transforms must be current before anything is compiled
        // against them. The render below would do this itself; doing
        // it explicitly keeps the order of work unambiguous.
        this.scene.updateMatrixWorld(true);

        // Programs, including depth variants for shadow casters.
        this.renderer.compile(this.scene, this.camera);

        // Geometry and texture upload - the part compile() does not
        // do, and the larger half of the cost. The shadow map is
        // not auto-updated any more, so ask for it explicitly or
        // this render would skip the depth programs it exists
        // to compile.
        this.renderer.shadowMap.needsUpdate = true;
        this.renderer.render(this.scene, this.camera);

        return { ok: true };

    }

    /**
     * ---- CP71: WHO IS IN THE SCENE, BY NAME ----
     *
     * renderer.info reports that 16 textures and 7 geometries
     * appeared between frame 1 and frame 3. It cannot say which.
     * This walks the scene and records enough per mesh to answer
     * that by diffing two captures.
     *
     * Triangles are computed from the geometry's own index/position
     * count - no rendering, no GPU query, no state change. Every
     * field is a property read.
     *
     * Bounded to the first CP71_INVENTORY_FRAMES frames.
     */
    _measureViewport() {

        const rect =
            typeof this.container.getBoundingClientRect === "function"
                ? this.container.getBoundingClientRect()
                : null;

        return snapshotViewport({
            rect,
            clientWidth: this.container.clientWidth,
            clientHeight: this.container.clientHeight,
            innerWidth: window.innerWidth,
            innerHeight: window.innerHeight,
            visualViewport: window.visualViewport || null,
            rotated: Boolean(this.container.classList &&
                this.container.classList.contains(
                    "p3d-app-rotated"))
        });

    }

    _onResize() {

        const view = this._measureViewport();

        // A rotation can deliver a 0-height frame while the
        // browser is between layouts. Rendering into it would
        // set an aspect of Infinity and blank the table, so the
        // pass is skipped - _scheduleResize() will come back.
        if (!view.usable) {
            return;
        }

        const { width, height } = view;

        // Published so the debug overlay and any orientation
        // consumer read the SAME snapshot the renderer just used,
        // rather than measuring again and possibly disagreeing.
        this.viewport = view;

        this.renderer.setSize(width, height, false);

        this.renderer.domElement.style.width = "100%";
        this.renderer.domElement.style.height = "100%";

        this._updateCameraFrustum(width, height);

        // A resize can coincide with a layout/venue change the
        // caster comparison cannot see; refresh shadows once.
        this.markShadowMapDirty();

        // ---- HOOK FOR WHOEVER OWNS THE CAMERA ----
        //
        // When externalCameraControl is set, something else is
        // rendering through its own camera and needs the new
        // aspect too. It subscribes here.
        //
        // This exists because main3d.js used to achieve the same
        // thing by REASSIGNING pool._onResize after construction.
        // That silently did nothing on the resize event: the
        // constructor had already handed the ORIGINAL bound
        // function to addEventListener, so the listener kept
        // calling the unpatched version and the gameplay camera
        // never got the new aspect. Direct calls went through the
        // patch, the event did not - so a rotation looked right
        // for a moment and then reverted on the next resize.
        //
        // A callback the handler invokes cannot drift like that.
        if (typeof this.onResize === "function") {

            try {
                this.onResize(width, height);
            } catch (error) {
                console.error("[pool3d] onResize hook failed:", error);
            }

        }

    }

    /**
     * Re-measures across an orientation change.
     *
     * ---- WHY A SINGLE RESIZE HANDLER IS NOT ENOUGH ----
     * Mobile browsers fire `resize` on rotation, but they fire it
     * while the old dimensions are still reported - and then
     * change the height again a moment later when the URL bar
     * collapses or the safe-area insets settle. Measuring once,
     * on the event, captures the pre-rotation size: the canvas
     * keeps the portrait aspect and the table looks cropped or
     * off-centre in landscape. That is the "does not reliably
     * switch into landscape" symptom.
     *
     * So this re-measures on the next frame and twice more as the
     * layout settles. _onResize() is idempotent - it sets a size
     * and a frustum from whatever the container currently is - so
     * running it repeatedly costs nothing and cannot drift.
     *
     * This does NOT add a second resize listener. There is still
     * exactly one `resize` binding, made in the constructor; this
     * is an extra trigger for the same handler.
     */
    _scheduleResize() {

        for (const id of this._resizeTimers) {
            clearTimeout(id);
        }

        this._resizeTimers = [];

        if (typeof requestAnimationFrame === "function") {
            requestAnimationFrame(() => this._onResize());
        }

        // 120ms covers the rotation animation, 350ms covers the
        // URL-bar collapse that follows it on iOS and Android.
        for (const delay of [120, 350]) {
            this._resizeTimers.push(
                setTimeout(() => this._onResize(), delay)
            );
        }

    }

    // --------------------------------------------------------
    // Cleanup
    // --------------------------------------------------------

    dispose() {

        this.stop();

        window.removeEventListener(
            "resize",
            this._onResize
        );

        window.removeEventListener(
            "orientationchange",
            this._scheduleResize
        );

        if (window.screen && window.screen.orientation &&
            typeof window.screen.orientation
                .removeEventListener === "function") {

            window.screen.orientation.removeEventListener(
                "change",
                this._scheduleResize
            );

        }

        if (window.visualViewport &&
            typeof window.visualViewport.removeEventListener ===
                "function") {

            window.visualViewport.removeEventListener(
                "resize",
                this._scheduleResize
            );

        }

        for (const id of this._resizeTimers || []) {
            clearTimeout(id);
        }

        this._resizeTimers = [];

        this.onResize = null;

        if (this.table) {
            this.table.dispose();
        }

        this.renderer.dispose();

        if (this.renderer.domElement.parentNode) {

            this.renderer.domElement.parentNode
                .removeChild(this.renderer.domElement);

        }

    }

}

// Re-exported so the physics step can build colliders from the
// same numbers the visuals use, rather than duplicating them.
export { RAPIER, TABLE };
