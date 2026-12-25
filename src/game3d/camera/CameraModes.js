// ============================================================
// CAMERA MODES
// ============================================================
//
// Both modes render the same 3D scene through the same
// PerspectiveCamera. TOP_DOWN is not a separate 2D renderer -
// it is the same camera brought overhead with a very narrow
// field of view, which flattens perspective until the table
// reads like a 2D board while balls, cue and shadows stay fully
// 3D.

export const CameraModes = Object.freeze({
    THREE_D: "THREE_D",
    TOP_DOWN: "TOP_DOWN"
});

export const CAMERA_SETTINGS = Object.freeze({

    [CameraModes.THREE_D]: {
        // Enough angle to read rail height, cushion rake and
        // pocket depth without the near rail occluding balls
        // resting against it.
        tiltDegrees: 14,
        // Wider than before. The old 24 degrees pushed the
        // camera so far back that the table sat in a sea of
        // black; a wider lens fills the frame at a sane
        // distance.
        fov: 38,
        distanceScale: 1.0,
        // Follows the cue ball a little, so the player keeps a
        // sense of where the shot is being played from.
        followStrength: 0.25
    },

    [CameraModes.TOP_DOWN]: {
        // The view the game is played in: straight overhead.
        tiltDegrees: 0,
        // ---- ARENA (2026-12): A LONG LENS, SO EVERY EDGE MATCHES ----
        //
        // 40 degrees put the camera 25 units up on a phone, close
        // enough that the rails leaned outward: the far ends of the
        // table showed 4 px of rail wall and pocket liner that the
        // sides did not, so the two end pockets never looked like
        // the side ones. At 14 degrees the camera stands off about
        // 64 units and that lean is under a pixel and a half - the
        // table reads flat, every edge the same, the way the design
        // boards draw it - while balls, cue and shadows stay 3D.
        //
        // The earlier objection to a narrow lens ("a sea of black")
        // was the scene fog, which is measured from the camera.
        // Pool3D now anchors the fog to the camera's distance, so
        // standing off no longer dims the table.
        fov: 14,
        // Step412: was 1.02 (2% spare). The HUD safe-area insets
        // already equal the FinalMatch table rect (P free space
        // 304x560, L 600x326), so the spare only shrank the
        // board inside its slot (P dy+14.4 dh-28.8, L dx+15.2
        // dw-30.4). Exact fit now; margin in GameplayCamera
        // accounts for the timber exactly.
        distanceScale: 1.0,
        followStrength: 0.0
    }

});

// Transition duration, seconds. Inside the 300-500ms band.
export const CAMERA_TRANSITION = 0.4;

export default CameraModes;
