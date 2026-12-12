// ============================================================
// UI TICKER - display clocks only
// ============================================================
//
// The one place a view gets a repeating or delayed callback for
// DISPLAY: a countdown repainting every second, a button that
// disarms after a few seconds. Nothing that decides an outcome may
// use it; correctness never waits on a timer (TournamentUiTest T27
// pins that for the tournament screen, which imports this instead
// of touching the timer globals itself).
//
// every(ms, fn) and after(ms, fn) each return a stop function, so a
// caller cannot leak a handle it forgot to keep.
//
// Under Node (the unit tests render views headless) a handle is
// unref'd: a display clock must never be the only thing keeping a
// process alive. A browser's numeric handle has no unref and is
// left as it is.

const loose = (handle) => {
    if (handle && typeof handle.unref === "function") {
        handle.unref();
    }
    return handle;
};

export const uiTicker = Object.freeze({

    every(ms, fn) {
        const handle = loose(setInterval(fn, ms));
        return () => clearInterval(handle);
    },

    after(ms, fn) {
        const handle = loose(setTimeout(fn, ms));
        return () => clearTimeout(handle);
    }

});

export default uiTicker;
