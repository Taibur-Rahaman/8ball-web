// ============================================================
// KEEPING THE SCREEN ON DURING A MATCH (2026-12-08)
// ============================================================
//
// A phone dims and locks after a short while without a touch, and
// waiting for an opponent's shot is exactly that. A locked phone in
// a staked match can cost the player their turn.
//
// The Screen Wake Lock API asks the browser to keep the screen on.
// The browser drops the lock whenever the page is hidden, so it is
// asked for again each time the page comes back while a match is
// still on. Where the API is missing, or the browser refuses (low
// battery, power saving), nothing happens and nothing breaks.
//
// Held only on the match and searching screens, never in the
// menus: a lobby left open should let the phone sleep.

export default class ScreenAwake {

    /**
     * @param {object} [options]
     * @param {Navigator} [options.navigator]
     * @param {Document} [options.document]
     */
    constructor(options = {}) {

        const {
            navigator: nav = (typeof navigator !== "undefined" ? navigator : null),
            document: doc = (typeof document !== "undefined" ? document : null)
        } = options;

        this.nav = nav;
        this.doc = doc;

        /** Whether the app wants the screen kept on right now. */
        this.wanted = false;

        /** The browser's lock, while it is held. */
        this.lock = null;

        this._asking = false;

        this._onVisible = () => {
            if (this.wanted && this.doc &&
                this.doc.visibilityState === "visible") {
                this._acquire();
            }
        };

        if (doc && typeof doc.addEventListener === "function") {
            doc.addEventListener("visibilitychange", this._onVisible);
        }

    }

    get supported() {
        return Boolean(this.nav && this.nav.wakeLock &&
            typeof this.nav.wakeLock.request === "function");
    }

    /** Keep the screen on (true) or let it sleep (false). Never throws. */
    set(on) {

        this.wanted = Boolean(on);

        if (this.wanted) {
            this._acquire();
        } else {
            this._release();
        }

    }

    async _acquire() {

        if (!this.supported || this.lock || this._asking) {
            return;
        }

        this._asking = true;

        try {

            const lock = await this.nav.wakeLock.request("screen");

            // No longer wanted by the time the browser answered.
            if (!this.wanted) {
                try { await lock.release(); } catch { /* already gone */ }
                return;
            }

            this.lock = lock;

            if (typeof lock.addEventListener === "function") {
                lock.addEventListener("release", () => {
                    if (this.lock === lock) {
                        this.lock = null;
                    }
                });
            }

        } catch {
            // refused: the phone decides, and may sleep as usual
        } finally {
            this._asking = false;
        }

    }

    _release() {

        const lock = this.lock;

        this.lock = null;

        if (lock && typeof lock.release === "function") {
            try {
                const done = lock.release();
                if (done && typeof done.catch === "function") {
                    done.catch(() => {});
                }
            } catch {
                // already released
            }
        }

    }

    dispose() {

        this.set(false);

        if (this.doc && typeof this.doc.removeEventListener === "function") {
            this.doc.removeEventListener("visibilitychange", this._onVisible);
        }

    }

}
