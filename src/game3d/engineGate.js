// ============================================================
// ENGINE GATE (Wave 9, 2026-12-15): WHEN the 3D engine starts
// ============================================================
//
// startEngine() in main3d.js dynamic-imports Pool3D and
// GameplayScene, which pull in three (~568 kB) and Rapier
// (Wave 10: ~201 kB glue + 2,021 kB binary .wasm; before that
// rapier3d-compat was ~2,852 kB of base64 WASM) - about
// 1.0 MB gzip together. Until Wave 9 boot() kicked that off
// immediately, in parallel with the sign-in form: first paint
// no longer waited for it (Phase 6J), but a signed-out visitor
// still downloaded and parsed the whole physics engine before
// they could even sign in, competing for bandwidth and the
// main thread with the form itself.
//
// This gate is the one place that decides when the engine may
// start. Two doors in, exactly one start ever:
//
//   schedule()  - the lobby was shown (sign-in succeeded, or a
//                 stored session restored straight to it). The
//                 start is deferred to idle so it does not
//                 compete with the lobby's own first paint and
//                 data fetches; by the time the player picks a
//                 venue the table is warm, as before.
//   ensure()    - something NEEDS the table now: PRACTICE, PLAY,
//                 a bot fill, a network match arriving, a watch
//                 tap. Starts immediately if it has not, and
//                 returns the one shared promise every waiter
//                 awaits. This is what makes deferring safe: no
//                 entry path can find a table that was never
//                 asked for, it just waits on the loading state
//                 it already shows ("Setting up the table…",
//                 the SEARCHING screen, the held-match card).
//
// A scheduled start re-checks canStart() when idle fires: a
// player who signs in and straight back out must not download
// the engine on the sign-in screen after all. If the check
// fails nothing is latched - the next lobby schedules again.
//
// The start's own failure handling stays in startEngine();
// ensure() resolves either way (as engineReady always did), so
// waiters check for the table itself, not for a rejection.
//
// DOM-free and injectable (start / canStart / scheduleIdle) so
// the timing rules are testable without a browser, WebGL or
// Rapier: see tests/EngineGateTest.js.

/**
 * Idle scheduling, the same shape the Wave 8 lazy-view
 * prefetch uses: requestIdleCallback with a 3 s ceiling so a
 * busy lobby still warms the table, setTimeout where idle
 * callbacks do not exist (Safari).
 */
export function defaultScheduleIdle(run) {

    if (typeof requestIdleCallback === "function") {
        requestIdleCallback(run, { timeout: 3000 });
    } else {
        setTimeout(run, 1500);
    }

}

export function createEngineGate({
    start,
    canStart = () => true,
    scheduleIdle = defaultScheduleIdle
} = {}) {

    if (typeof start !== "function") {
        throw new TypeError("createEngineGate requires a start()");
    }

    // The one shared start promise; null until ensure() (or a
    // fired schedule) begins it. Never reset: the engine is
    // built once and never disposed, so a second start would
    // build a second table.
    let ready = null;

    // An idle start is queued but has not fired yet.
    let scheduled = false;

    function ensure() {

        if (!ready) {

            // Deferred a microtask so a synchronous throw in
            // start() becomes the same handled rejection as an
            // async one, and so callers always get the promise
            // before any engine code runs.
            ready = Promise.resolve()
                .then(() => start())
                .catch((error) => {
                    console.error(
                        "Gameplay engine failed to start:", error);
                });

        }

        return ready;

    }

    function schedule() {

        if (ready || scheduled) {
            return false;
        }

        scheduled = true;

        scheduleIdle(() => {

            scheduled = false;

            // Signed back out (or never signed in) by the time
            // idle arrived: do not download the engine onto
            // the sign-in screen. Not latched - the next lobby
            // schedules again.
            if (!canStart()) {
                return;
            }

            ensure();

        });

        return true;

    }

    return {
        ensure,
        schedule,
        get started() { return ready !== null; },
        get scheduled() { return scheduled; },
        get ready() { return ready; }
    };

}
