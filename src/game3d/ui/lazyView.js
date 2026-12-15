// ============================================================
// LAZY VIEW (Wave 8 perf, 2026-12-15)
// ============================================================
//
// Display-only pages that refetch on every entry (Seasons,
// Clubs, Replays, Coach, Affiliate) used to be static imports
// of main3d.js, so a player on the sign-in form downloaded and
// parsed all of them before first paint. This wrapper keeps
// the exact composition shape boot() already uses - an
// `element` to register/mount and refresh()/load()/open() to
// call on entry - while the real view module loads through a
// dynamic import() on first entry (or idle prefetch from the
// lobby, see main3d).
//
// On load the placeholder is swapped for the real element and,
// when a viewState + viewName were given, the real element is
// re-registered under the same view; if that view is current
// it is shown again so display + onChange sizing apply to the
// real element exactly as they did when it was eager. After
// that moment the DOM is identical to the eager build.
//
// A failed chunk load is not cached: the next entry retries.
// The placeholder stays up meanwhile (the page menu still
// works), which is the same failure shape as any other lazy
// chunk in this app.

export function createLazyView({ load, viewState = null,
    viewName = null, doc = null } = {}) {

    const documentRef = doc ||
        (typeof document !== "undefined" ? document : null);

    const element = documentRef.createElement("div");
    element.className = "p3d-lazy-placeholder";

    let view = null;
    let pending = null;

    const ensure = () => {

        if (view) {
            return Promise.resolve(view);
        }

        if (!pending) {

            pending = Promise.resolve()
                .then(load)
                .then((loaded) => {

                    view = loaded;

                    // The page menu replaces BACK TO LOBBY on
                    // these pages (main3d hides it on the eager
                    // pages at boot); a lazy page arrives after
                    // that loop, so hide it here instead.
                    if (view && view.backButton &&
                        view.backButton.style) {
                        view.backButton.style.display = "none";
                    }

                    const real = view && view.element;

                    if (real && element.parentNode) {

                        const parent = element.parentNode;

                        if (typeof parent.insertBefore ===
                            "function") {
                            parent.insertBefore(real, element);
                        } else {
                            parent.appendChild(real);
                        }

                        element.remove();

                    }

                    if (viewState && viewName && real) {

                        viewState.register(viewName, real);

                        if (typeof viewState.getCurrentView ===
                                "function" &&
                            viewState.getCurrentView() ===
                                viewName) {
                            viewState.show(viewName);
                        }

                    }

                    return view;

                })
                .catch((error) => {

                    // Retry on next entry, never cache failure.
                    pending = null;

                    console.error(
                        "[lazy-view] could not load:",
                        error && error.message);

                    return null;

                });

        }

        return pending;

    };

    const delegate = (method) => (...args) => ensure()
        .then((loaded) => {

            if (loaded &&
                typeof loaded[method] === "function") {
                return loaded[method](...args);
            }

            return null;

        });

    return {
        element,
        backButton: null,
        mount(parent) {
            if (parent) {
                parent.appendChild(element);
            }
            return element;
        },
        refresh: delegate("refresh"),
        load: delegate("load"),
        loadShared: delegate("loadShared"),
        open: delegate("open"),
        preload() {
            return ensure();
        },
        get loadedView() {
            return view;
        }
    };

}

export default createLazyView;
